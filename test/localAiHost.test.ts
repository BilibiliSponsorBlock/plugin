import { InlineWorkerHost } from "../src/ai/host/inlineWorkerHost";
import { HostTimeoutError } from "../src/ai/host/types";

class FakeWorker {
    static instances: FakeWorker[] = [];
    private listeners = new Map<string, Array<(ev: unknown) => void>>();
    terminated = false;
    posted: unknown[] = [];

    constructor(public readonly url: string) {
        FakeWorker.instances.push(this);
    }

    addEventListener(type: string, cb: (ev: unknown) => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(cb);
        this.listeners.set(type, list);
    }

    postMessage(msg: unknown): void {
        this.posted.push(msg);
    }

    emitMessage(data: unknown): void {
        for (const cb of this.listeners.get("message") ?? []) {
            cb({ data });
        }
    }

    terminate(): void {
        this.terminated = true;
    }
}

const flushMicrotasks = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
};

describe("InlineWorkerHost", () => {
    beforeEach(() => {
        FakeWorker.instances = [];
        (globalThis as unknown as { Worker: unknown }).Worker = FakeWorker;
        (globalThis as unknown as { chrome: unknown }).chrome = {
            runtime: {
                getURL: (p: string) => `moz-extension://test-id/${p}`,
            },
        };
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    test("creates worker lazily, routes probe/detect, resets on device switch and benchmark", async () => {
        const host = new InlineWorkerHost();
        expect(host.kind).toBe("inline-worker");
        expect(host.ephemeral).toBe(true);

        const detectPromise = host.request(
            {
                type: "detect",
                id: "req-1",
                repo: "r",
                cues: [{ from: 0, to: 4, text: "hi" }],
                sensitivity: "balanced",
                devicePreference: "webgpu",
                preferredVariant: "fp16",
                ortMjsUrl: "m",
                ortWasmUrl: "w",
            },
            10_000
        );
        await flushMicrotasks();
        expect(FakeWorker.instances).toHaveLength(1);
        expect(FakeWorker.instances[0].url).toBe("moz-extension://test-id/js/aiInferenceWorker.js");

        FakeWorker.instances[0].emitMessage({
            type: "detect",
            id: "req-1",
            result: { ok: true, spans: [], device: "webgpu", variant: "fp16", threads: 1, latencyMs: 10, loadMs: 5, windowCount: 1 },
        });
        await expect(detectPromise).resolves.toMatchObject({ ok: true, device: "webgpu" });

        // Switching devicePreference recreates the worker.
        const detect2 = host.request(
            {
                type: "detect",
                id: "req-2",
                repo: "r",
                cues: [{ from: 0, to: 4, text: "hi" }],
                sensitivity: "balanced",
                devicePreference: "auto",
                preferredVariant: "fp16",
                ortMjsUrl: "m",
                ortWasmUrl: "w",
            },
            10_000
        );
        await flushMicrotasks();
        expect(FakeWorker.instances[0].terminated).toBe(true);
        expect(FakeWorker.instances).toHaveLength(2);
        FakeWorker.instances[1].emitMessage({
            type: "detect",
            id: "req-2",
            result: { ok: true, spans: [], device: "webgpu", variant: "fp16", threads: 1, latencyMs: 10, loadMs: 5, windowCount: 1 },
        });
        await expect(detect2).resolves.toMatchObject({ ok: true });

        await host.dispose();
        expect(FakeWorker.instances[1].terminated).toBe(true);
    });

    test("terminates stalled worker on timeout", async () => {
        jest.useFakeTimers();
        const host = new InlineWorkerHost();

        const p = host.request(
            {
                type: "probe",
                id: "req-timeout",
                repo: "r",
            },
            5000
        );
        const assertion = expect(p).rejects.toBeInstanceOf(HostTimeoutError);

        await jest.advanceTimersByTimeAsync(5001);
        await assertion;
        expect(FakeWorker.instances[0].terminated).toBe(true);
    });
});
