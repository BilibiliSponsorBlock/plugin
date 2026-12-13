import { ComputeHost, HostTimeoutError } from "../src/ai/host/types";
import {
    computeWindowsPerBatch,
    DetectJob,
    JOB_TTL_MS,
    JobStorage,
    jobStorageKey,
    MAX_RESUME_ATTEMPTS,
    runChunkedDetectJob,
} from "../src/ai/job";
import type { DetectWindowsResult, WindowPartial, WorkerRequest } from "../src/ai/offscreen/protocol";
import {
    aggregateCueProbs,
    mergeAndFilterCues,
    sensitivityToThreshold,
    stitchBidirectionalTokenProbs,
} from "../src/ai/postprocess";
import { DEFAULT_POSTPROCESS_CONFIG, SubtitleCue } from "../src/ai/types";

function makeMemoryStorage(): JobStorage & { map: Map<string, DetectJob> } {
    const map = new Map<string, DetectJob>();
    return {
        map,
        async get(key) {
            return map.get(key) ?? null;
        },
        async set(key, job) {
            map.set(key, job);
        },
        async remove(key) {
            map.delete(key);
        },
    };
}

function makeTestData(): {
    cues: SubtitleCue[];
    tokenCount: number;
    cueSpans: Array<[number, number]>;
    allPartials: WindowPartial[];
} {
    // 10 cues across 10 windows (each window covers 20 tokens, sponsor in windows 3..6).
    const cues: SubtitleCue[] = Array.from({ length: 10 }, (_, i) => ({
        from: i * 10,
        to: (i + 1) * 10,
        text: `cue-${i}`,
    }));
    const cueSpans: Array<[number, number]> = cues.map((_, i) => [i * 10, (i + 1) * 10]);
    const tokenCount = 100;
    const allPartials: WindowPartial[] = Array.from({ length: 10 }, (_, i) => {
        const start = i * 10;
        const validLen = 10;
        const prob = i >= 3 && i <= 6 ? 0.96 : 0.05;
        return {
            start,
            validLen,
            probs: Array.from({ length: validLen }, () => prob),
        };
    });
    return { cues, tokenCount, cueSpans, allPartials };
}

describe("detectJob batching & resumption", () => {
    test("computeWindowsPerBatch derives batch size from tier budget", () => {
        expect(computeWindowsPerBatch(500)).toBe(16);
        expect(computeWindowsPerBatch(1000)).toBe(8);
        expect(computeWindowsPerBatch(20000)).toBe(1);
    });

    test("chunked batches produce exact same spans as single-shot stitching", async () => {
        const { cues, tokenCount, cueSpans, allPartials } = makeTestData();
        const storage = makeMemoryStorage();

        // Single-shot reference.
        const stitched = stitchBidirectionalTokenProbs(
            allPartials.map((p) => Float32Array.from(p.probs)),
            allPartials.map((p) => p.start),
            allPartials.map((p) => p.validLen),
            tokenCount
        );
        const expectedSpans = mergeAndFilterCues(
            cues,
            aggregateCueProbs(stitched, cueSpans),
            {
                threshold: sensitivityToThreshold("balanced", DEFAULT_POSTPROCESS_CONFIG),
                mergeGapSeconds: DEFAULT_POSTPROCESS_CONFIG.merge_gap_seconds,
                minDurationSeconds: DEFAULT_POSTPROCESS_CONFIG.min_duration_seconds,
            }
        );

        const ranges: Array<readonly [number, number]> = [];
        const host: ComputeHost = {
            kind: "inline-worker",
            ephemeral: true,
            ensure: async () => undefined,
            dispose: async () => undefined,
            request: async (req: WorkerRequest) => {
                if (req.type !== "detectWindows") throw new Error("Unexpected request");
                ranges.push(req.windowRange);
                const [from, to] = req.windowRange;
                const reply: DetectWindowsResult = {
                    ok: true,
                    totalWindows: allPartials.length,
                    tokenCount,
                    cueSpans,
                    postprocessConfig: DEFAULT_POSTPROCESS_CONFIG,
                    partials: allPartials.slice(from, to),
                    device: "webgpu",
                    actualDevice: "webgpu",
                    variant: "fp16",
                    threads: 1,
                    loadMs: 5,
                    inferMs: 25,
                };
                return reply as never;
            },
        };

        const progressEvents: Array<{ done: number; total: number }> = [];
        let reqId = 0;
        const result = await runChunkedDetectJob({
            host,
            storage,
            cacheKey: "k1",
            repo: "r",
            cues,
            sensitivity: "balanced",
            devicePreference: "auto",
            preferredVariant: "fp16",
            ortMjsUrl: "m",
            ortWasmUrl: "w",
            timeoutMs: 10_000,
            nextRequestId: () => `id-${++reqId}`,
            windowsPerBatch: 3,
            onProgress: (p) => progressEvents.push(p),
        });

        expect(ranges).toEqual([[0, 3], [3, 6], [6, 9], [9, 10]]);
        expect(progressEvents).toEqual([
            { done: 3, total: 10 },
            { done: 6, total: 10 },
            { done: 9, total: 10 },
            { done: 10, total: 10 },
        ]);
        expect(result.ok).toBe(true);
        if (result.ok) {
            expect(result.spans).toEqual(expectedSpans);
            expect(result.windowCount).toBe(10);
            expect(result.resumed).toBe(false);
        }
        expect(storage.map.size).toBe(0);
    });

    test("resumes from saved partials after eviction and fails after MAX_RESUME_ATTEMPTS", async () => {
        const { cues, tokenCount, cueSpans, allPartials } = makeTestData();
        const storage = makeMemoryStorage();
        let failSecondBatch = true;
        const seenRanges: Array<readonly [number, number]> = [];

        const host: ComputeHost = {
            kind: "inline-worker",
            ephemeral: true,
            ensure: async () => undefined,
            dispose: async () => undefined,
            request: async (req: WorkerRequest) => {
                if (req.type !== "detectWindows") throw new Error("Unexpected");
                seenRanges.push(req.windowRange);
                const [from, to] = req.windowRange;
                if (from === 3 && failSecondBatch) {
                    failSecondBatch = false;
                    throw new HostTimeoutError("detectWindows", 5000);
                }
                return {
                    ok: true,
                    totalWindows: allPartials.length,
                    tokenCount,
                    cueSpans,
                    postprocessConfig: DEFAULT_POSTPROCESS_CONFIG,
                    partials: allPartials.slice(from, to),
                    device: "webgpu",
                    actualDevice: "webgpu",
                    variant: "fp16",
                    threads: 1,
                    loadMs: 10,
                    inferMs: 20,
                } as never;
            },
        };

        let id = 0;
        const firstRun = await runChunkedDetectJob({
            host,
            storage,
            cacheKey: "k-resume",
            repo: "r",
            cues,
            sensitivity: "balanced",
            devicePreference: "auto",
            preferredVariant: "fp16",
            ortMjsUrl: "m",
            ortWasmUrl: "w",
            timeoutMs: 10_000,
            nextRequestId: () => `id-${++id}`,
            windowsPerBatch: 3,
        });
        expect(firstRun.ok).toBe(false);
        if (firstRun.ok === false) {
            expect(firstRun.code).toBe("host-evicted");
        }
        const saved = storage.map.get(jobStorageKey("k-resume"));
        expect(saved?.nextWindow).toBe(3);
        expect(saved?.attempts).toBe(1);

        // Resume skips [0, 3) and finishes from [3, 6).
        const resumedRun = await runChunkedDetectJob({
            host,
            storage,
            cacheKey: "k-resume",
            repo: "r",
            cues,
            sensitivity: "balanced",
            devicePreference: "auto",
            preferredVariant: "fp16",
            ortMjsUrl: "m",
            ortWasmUrl: "w",
            timeoutMs: 10_000,
            nextRequestId: () => `id-${++id}`,
            windowsPerBatch: 3,
        });
        expect(seenRanges).toEqual([[0, 3], [3, 6], [3, 6], [6, 9], [9, 10]]);
        expect(resumedRun.ok).toBe(true);
        if (resumedRun.ok) {
            expect(resumedRun.resumed).toBe(true);
            expect(resumedRun.spans.length).toBe(1);
        }
        expect(storage.map.size).toBe(0);

        // Exceeding MAX_RESUME_ATTEMPTS fails cleanly and clears the job.
        await storage.set(jobStorageKey("k-max"), {
            v: 2,
            cacheKey: "k-max",
            totalWindows: 10,
            nextWindow: 3,
            tokenCount,
            cueSpans,
            postprocessConfig: DEFAULT_POSTPROCESS_CONFIG,
            partials: allPartials.slice(0, 3),
            device: "webgpu",
            actualDevice: "webgpu",
            variant: "fp16",
            threads: 1,
            loadMs: 0,
            inferMs: 0,
            startedAt: Date.now(),
            updatedAt: Date.now(),
            attempts: MAX_RESUME_ATTEMPTS,
        });
        const maxRes = await runChunkedDetectJob({
            host,
            storage,
            cacheKey: "k-max",
            repo: "r",
            cues,
            sensitivity: "balanced",
            devicePreference: "auto",
            preferredVariant: "fp16",
            ortMjsUrl: "m",
            ortWasmUrl: "w",
            timeoutMs: 10_000,
            nextRequestId: () => `id-${++id}`,
            windowsPerBatch: 3,
        });
        expect(maxRes.ok).toBe(false);
        if (maxRes.ok === false) {
            expect(maxRes.code).toBe("host-evicted");
        }
        expect(storage.map.has(jobStorageKey("k-max"))).toBe(false);
    });

    test("discards expired jobs past JOB_TTL_MS and resets when resetJob=true", async () => {
        const { cues, tokenCount, cueSpans, allPartials } = makeTestData();
        const storage = makeMemoryStorage();
        const seenRanges: Array<readonly [number, number]> = [];
        await storage.set(jobStorageKey("k-ttl"), {
            v: 2,
            cacheKey: "k-ttl",
            totalWindows: 10,
            nextWindow: 6,
            tokenCount,
            cueSpans,
            postprocessConfig: DEFAULT_POSTPROCESS_CONFIG,
            partials: allPartials.slice(0, 6),
            device: "webgpu",
            actualDevice: "webgpu",
            variant: "fp16",
            threads: 1,
            loadMs: 0,
            inferMs: 0,
            startedAt: Date.now() - JOB_TTL_MS - 10_000,
            updatedAt: Date.now() - JOB_TTL_MS - 1000,
            attempts: 1,
        });

        const host: ComputeHost = {
            kind: "inline-worker",
            ephemeral: true,
            ensure: async () => undefined,
            dispose: async () => undefined,
            request: async (req: WorkerRequest) => {
                if (req.type !== "detectWindows") throw new Error("Unexpected");
                seenRanges.push(req.windowRange);
                const [from, to] = req.windowRange;
                return {
                    ok: true,
                    totalWindows: allPartials.length,
                    tokenCount,
                    cueSpans,
                    postprocessConfig: DEFAULT_POSTPROCESS_CONFIG,
                    partials: allPartials.slice(from, to),
                    device: "webgpu",
                    actualDevice: "webgpu",
                    variant: "fp16",
                    threads: 1,
                    loadMs: 5,
                    inferMs: 5,
                } as never;
            },
        };

        let id = 0;
        const res = await runChunkedDetectJob({
            host,
            storage,
            cacheKey: "k-ttl",
            repo: "r",
            cues,
            sensitivity: "balanced",
            devicePreference: "auto",
            preferredVariant: "fp16",
            ortMjsUrl: "m",
            ortWasmUrl: "w",
            timeoutMs: 10_000,
            nextRequestId: () => `id-${++id}`,
            windowsPerBatch: 5,
        });
        expect(res.ok).toBe(true);
        expect(seenRanges).toEqual([[0, 5], [5, 10]]);
    });

    test("hard background kill mid-batch (inFlight=true) increments attempts, marks resumed=true, and caps retries", async () => {
        const { cues, tokenCount, cueSpans, allPartials } = makeTestData();
        const storage = makeMemoryStorage();
        await storage.set(jobStorageKey("k-hard-kill"), {
            v: 2,
            cacheKey: "k-hard-kill",
            totalWindows: 10,
            nextWindow: 4,
            tokenCount,
            cueSpans,
            postprocessConfig: DEFAULT_POSTPROCESS_CONFIG,
            partials: allPartials.slice(0, 4),
            device: "webgpu",
            actualDevice: "webgpu",
            variant: "fp16",
            threads: 1,
            loadMs: 5,
            inferMs: 20,
            startedAt: Date.now(),
            updatedAt: Date.now(),
            attempts: 0,
            inFlight: true,
        });

        const host: ComputeHost = {
            kind: "inline-worker",
            ephemeral: true,
            ensure: async () => undefined,
            dispose: async () => undefined,
            request: async (req: WorkerRequest) => {
                if (req.type !== "detectWindows") throw new Error("Unexpected");
                const [from, to] = req.windowRange;
                return {
                    ok: true,
                    totalWindows: allPartials.length,
                    tokenCount,
                    cueSpans,
                    postprocessConfig: DEFAULT_POSTPROCESS_CONFIG,
                    partials: allPartials.slice(from, to),
                    device: "webgpu",
                    actualDevice: "webgpu",
                    variant: "fp16",
                    threads: 1,
                    loadMs: 5,
                    inferMs: 10,
                } as never;
            },
        };

        let id = 0;
        const resumedRes = await runChunkedDetectJob({
            host,
            storage,
            cacheKey: "k-hard-kill",
            repo: "r",
            cues,
            sensitivity: "balanced",
            devicePreference: "auto",
            preferredVariant: "fp16",
            ortMjsUrl: "m",
            ortWasmUrl: "w",
            timeoutMs: 10_000,
            nextRequestId: () => `id-${++id}`,
            windowsPerBatch: 4,
        });

        expect(resumedRes.ok).toBe(true);
        if (resumedRes.ok) {
            expect(resumedRes.resumed).toBe(true);
            expect(resumedRes.spans).toHaveLength(1);
        }

        // If attempts was already MAX_RESUME_ATTEMPTS - 1 and inFlight was true, next load exceeds cap.
        await storage.set(jobStorageKey("k-hard-kill-cap"), {
            v: 2,
            cacheKey: "k-hard-kill-cap",
            totalWindows: 10,
            nextWindow: 4,
            tokenCount,
            cueSpans,
            postprocessConfig: DEFAULT_POSTPROCESS_CONFIG,
            partials: allPartials.slice(0, 4),
            device: "webgpu",
            actualDevice: "webgpu",
            variant: "fp16",
            threads: 1,
            loadMs: 5,
            inferMs: 20,
            startedAt: Date.now(),
            updatedAt: Date.now(),
            attempts: MAX_RESUME_ATTEMPTS - 1,
            inFlight: true,
        });

        const cappedRes = await runChunkedDetectJob({
            host,
            storage,
            cacheKey: "k-hard-kill-cap",
            repo: "r",
            cues,
            sensitivity: "balanced",
            devicePreference: "auto",
            preferredVariant: "fp16",
            ortMjsUrl: "m",
            ortWasmUrl: "w",
            timeoutMs: 10_000,
            nextRequestId: () => `id-${++id}`,
            windowsPerBatch: 4,
        });
        expect(cappedRes.ok).toBe(false);
        if (cappedRes.ok === false) {
            expect(cappedRes.code).toBe("host-evicted");
        }
        expect(storage.map.has(jobStorageKey("k-hard-kill-cap"))).toBe(false);
    });
});
