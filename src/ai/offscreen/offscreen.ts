import { OFFSCREEN_TARGET, OffscreenCommand, OffscreenReply, WorkerRequest } from "./protocol";
import { WorkerRunner } from "./workerRunner";

const runner = new WorkerRunner(() => chrome.runtime.getURL("js/aiInferenceWorker.js"));

function isOffscreenCommand(value: unknown): value is OffscreenCommand {
    return (
        typeof value === "object" &&
        value !== null &&
        (value as { target?: unknown }).target === OFFSCREEN_TARGET &&
        typeof (value as { command?: unknown }).command === "string"
    );
}

function toWorkerRequest(message: OffscreenCommand): WorkerRequest {
    switch (message.command) {
        case "probe":
            return { type: "probe", id: message.requestId, repo: message.repo };
        case "dispose":
            return { type: "dispose", id: message.requestId };
        case "detect":
            return {
                type: "detect",
                id: message.requestId,
                protocol: message.protocol,
                repo: message.repo,
                cues: message.cues,
                sensitivity: message.sensitivity,
                windowOverlap: message.windowOverlap,
                devicePreference: message.devicePreference,
                preferredVariant: message.preferredVariant,
                ortMjsUrl: message.ortMjsUrl,
                ortWasmUrl: message.ortWasmUrl,
            };
        case "benchmark":
            return {
                type: "benchmark",
                id: message.requestId,
                repo: message.repo,
                variant: message.variant,
                device: message.device,
                sensitivity: message.sensitivity,
                ortMjsUrl: message.ortMjsUrl,
                ortWasmUrl: message.ortWasmUrl,
            };
    }
}

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    // Only accept commands from our own background service worker (never from web tabs).
    if (sender.id !== chrome.runtime.id || sender.tab) {
        return false;
    }
    if (!isOffscreenCommand(message)) {
        return false;
    }

    if (message.command === "dispose") {
        runner.dispose();
        sendResponse({ ok: true } as OffscreenReply);
        return false;
    }

    void runner.request(toWorkerRequest(message)).then(sendResponse);
    return true;
});
