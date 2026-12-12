import {
    OFFSCREEN_TARGET,
    OffscreenCommand,
    OffscreenReply,
    WorkerReply,
    WorkerRequest,
} from "./protocol";

let worker: Worker | null = null;
let lastWorkerDevice: string | null = null;
const pending = new Map<string, (reply: OffscreenReply) => void>();

// Serialize detect/benchmark calls so only one model run executes at a time.
let queueTail: Promise<void> = Promise.resolve();

function resetWorker(reason: string): void {
    if (worker) {
        worker.terminate();
        worker = null;
    }
    lastWorkerDevice = null;
    for (const [, resolve] of pending) {
        resolve({
            ok: false,
            code: "worker-error",
            message: reason,
        });
    }
    pending.clear();
}

function getWorker(): Worker {
    if (worker) return worker;
    worker = new Worker(chrome.runtime.getURL("js/aiInferenceWorker.js"));
    worker.addEventListener("message", (event: MessageEvent<WorkerReply>) => {
        const msg = event.data;
        if (!msg || typeof msg !== "object" || !msg.id) return;
        const resolve = pending.get(msg.id);
        if (!resolve) return;
        pending.delete(msg.id);
        resolve(msg.result);
    });
    worker.addEventListener("error", (event: ErrorEvent) => {
        resetWorker(event.message || "Inference worker crashed.");
    });
    return worker;
}

function callWorker(req: WorkerRequest): Promise<OffscreenReply> {
    return new Promise<OffscreenReply>((resolve) => {
        const w = getWorker();
        pending.set(req.id, resolve);
        w.postMessage(req);
    });
}

function enqueue<T extends OffscreenReply>(task: () => Promise<T>): Promise<T> {
    const run = queueTail.then(task, task);
    queueTail = run.then(
        () => undefined,
        () => undefined
    );
    return run;
}

function isOffscreenCommand(value: unknown): value is OffscreenCommand {
    return (
        typeof value === "object" &&
        value !== null &&
        (value as { target?: unknown }).target === OFFSCREEN_TARGET &&
        typeof (value as { command?: unknown }).command === "string"
    );
}

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    // Only accept commands from our own background service worker (never from web tabs).
    if (sender.id !== chrome.runtime.id || sender.tab) {
        return false;
    }
    if (!isOffscreenCommand(message)) {
        return false;
    }

    if (message.command === "probe") {
        void callWorker({
            type: "probe",
            id: message.requestId,
            repo: message.repo,
        }).then(sendResponse);
        return true;
    }

    if (message.command === "dispose") {
        // Bypass `queueTail` so a hung WebGPU/WASM worker can always be terminated immediately.
        // `resetWorker` resolves all pending requests, which unblocks `queueTail` cleanly.
        resetWorker("Disposed");
        sendResponse({ ok: true } as OffscreenReply);
        return false;
    }

    if (message.command === "detect") {
        void enqueue(async () => {
            // Recreate worker when switching between webgpu (1T) and wasm (4T) so Emscripten
            // initializes its pthread pool cleanly for WASM multi-threading.
            if (lastWorkerDevice && lastWorkerDevice !== message.devicePreference) {
                resetWorker("Switching execution device");
            }
            lastWorkerDevice = message.devicePreference;
            return callWorker({
                type: "detect",
                id: message.requestId,
                repo: message.repo,
                cues: message.cues,
                sensitivity: message.sensitivity,
                windowOverlap: message.windowOverlap,
                devicePreference: message.devicePreference,
                preferredVariant: message.preferredVariant,
                ortMjsUrl: message.ortMjsUrl,
                ortWasmUrl: message.ortWasmUrl,
            });
        }).then(sendResponse);
        return true;
    }

    if (message.command === "benchmark") {
        void enqueue(async () => {
            // Always start each benchmark cell in a fresh Worker so ORT WASM pthread pool
            // and WebGPU shader/memory caches don't leak across (variant, device) combinations.
            resetWorker("Fresh worker for benchmark");
            lastWorkerDevice = message.device;
            const res = await callWorker({
                type: "benchmark",
                id: message.requestId,
                repo: message.repo,
                variant: message.variant,
                device: message.device,
                sensitivity: message.sensitivity,
                ortMjsUrl: message.ortMjsUrl,
                ortWasmUrl: message.ortWasmUrl,
            });
            resetWorker("Benchmark cell complete");
            return res;
        }).then(sendResponse);
        return true;
    }

    return false;
});
