import {
    AutoModelForTokenClassification,
    AutoTokenizer,
    env,
    Tensor,
} from "@huggingface/transformers";
import { buildFullWindowBenchmarkCues, LocalAiBenchmarkRowResult } from "../benchmark";
import { ExecutionPlanError, probeDeviceCaps, resolveExecutionPlan, variantSupportsDevice } from "../device";
import { inspectCachedModel } from "../modelStore";
import {
    aggregateCueProbs,
    buildSlidingWindows,
    logitsToSponsorProbs,
    mergeAndFilterCues,
    normalizeWindowOverlap,
    sensitivityToThreshold,
    stitchBidirectionalTokenProbs,
    tokenizeCuesWithSpans,
} from "../postprocess";
import {
    LocalAiDetectResult,
    LocalAiDevice,
    ModelVariant,
    PostprocessConfig,
    TRANSFORMERS_CACHE_NAME,
} from "../types";
import { CANONICAL_MODEL_HOST } from "../urls";
import { LOCAL_AI_SELF_TEST_CUES, WorkerReply, WorkerRequest } from "./protocol";

interface WorkerGlobalLike {
    addEventListener(type: "message", listener: (event: MessageEvent<WorkerRequest>) => void): void;
    postMessage(message: WorkerReply): void;
}

const workerScope = self as unknown as WorkerGlobalLike;

interface LoadedRuntime {
    repo: string;
    device: LocalAiDevice;
    variant: ModelVariant;
    wasmThreads: number;
    tokenizer: Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>>;
    model: Awaited<ReturnType<typeof AutoModelForTokenClassification.from_pretrained>>;
    nlTokenIds: number[];
    padTokenId: number;
    postprocessConfig: PostprocessConfig;
}

let loadedRuntime: LoadedRuntime | null = null;
let fetchPatched = false;

/**
 * Prevent the offscreen worker from ever hitting the network for model weights.
 * Weights must be explicitly downloaded or imported via Options into Cache Storage.
 * If `@huggingface/transformers` misses its internal cache bucket (e.g. if an upstream
 * upgrade renames its bucket), fall back to reading our canonical `TRANSFORMERS_CACHE_NAME`
 * bucket directly before rejecting with `model-missing`.
 */
function ensureCacheOnlyFetchGuard(): void {
    if (fetchPatched) return;
    fetchPatched = true;
    const originalFetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url.startsWith(CANONICAL_MODEL_HOST)) {
            try {
                const cache = await caches.open(TRANSFORMERS_CACHE_NAME);
                const cached = await cache.match(url);
                if (cached) {
                    return cached;
                }
            } catch {
                // Fall through to explicit model-missing error.
            }
            throw new ExecutionPlanError("model-missing", `Model file missing from Cache Storage: ${url}`);
        }
        return originalFetch(input, init);
    };
}

function configureEnv(ortMjsUrl: string, ortWasmUrl: string, wasmThreads: number): void {
    ensureCacheOnlyFetchGuard();
    env.allowLocalModels = false;
    env.allowRemoteModels = true;
    env.useBrowserCache = true;
    env.remoteHost = CANONICAL_MODEL_HOST;
    env.remotePathTemplate = "{model}/resolve/{revision}/";
    env.backends.onnx.logLevel = "error";
    const wasm = env.backends.onnx.wasm;
    if (wasm) {
        wasm.simd = true;
        wasm.numThreads = wasmThreads;
        wasm.wasmPaths = {
            mjs: ortMjsUrl,
            wasm: ortWasmUrl,
        };
    }
}

async function disposeLoadedRuntime(): Promise<void> {
    if (!loadedRuntime) return;
    const prev = loadedRuntime;
    loadedRuntime = null;
    try {
        await prev.model.dispose();
    } catch {
        // Ignore disposal errors during cleanup.
    }
}

async function handleDetect(req: Extract<WorkerRequest, { type: "detect" }>): Promise<LocalAiDetectResult> {
    if (!req.cues || req.cues.length === 0) {
        return { ok: false, code: "invalid-input", message: "No subtitle cues provided." };
    }

    try {
        const [caps, cacheStatus] = await Promise.all([
            probeDeviceCaps(),
            inspectCachedModel(caches, req.repo),
        ]);

        if (!cacheStatus.ready) {
            return {
                ok: false,
                code: "model-missing",
                message: cacheStatus.missingShared.length > 0
                    ? `Missing model files: ${cacheStatus.missingShared.join(", ")}`
                    : "No complete ONNX weights installed in Cache Storage.",
            };
        }

        const plan = resolveExecutionPlan({
            devicePreference: req.devicePreference,
            installedVariants: cacheStatus.installedVariants,
            preferredVariant: req.preferredVariant,
            caps,
        });

        let loadMs = 0;
        const needsReload =
            !loadedRuntime ||
            loadedRuntime.repo !== req.repo ||
            loadedRuntime.device !== plan.device ||
            loadedRuntime.variant !== plan.variant ||
            loadedRuntime.wasmThreads !== plan.wasmThreads;

        if (needsReload) {
            await disposeLoadedRuntime();
            configureEnv(req.ortMjsUrl, req.ortWasmUrl, plan.wasmThreads);
            const tLoad0 = performance.now();
            const tokenizer = await AutoTokenizer.from_pretrained(req.repo);
            const model = await AutoModelForTokenClassification.from_pretrained(req.repo, {
                dtype: plan.variant,
                device: plan.device,
            });
            loadMs = Math.round((performance.now() - tLoad0) * 10) / 10;

            const nlTokenIds = tokenizer.encode("\n", { add_special_tokens: false });
            const padTokenId = typeof tokenizer.pad_token_id === "number" ? tokenizer.pad_token_id : 0;

            loadedRuntime = {
                repo: req.repo,
                device: plan.device,
                variant: plan.variant,
                wasmThreads: plan.wasmThreads,
                tokenizer,
                model,
                nlTokenIds: nlTokenIds.length > 0 ? nlTokenIds : [108],
                padTokenId,
                postprocessConfig: cacheStatus.postprocessConfig,
            };
        }

        const rt = loadedRuntime!;
        const tInfer0 = performance.now();

        const { tokenIds, cueSpans } = tokenizeCuesWithSpans(
            req.cues,
            (text) => rt.tokenizer.encode(text, { add_special_tokens: false }),
            rt.nlTokenIds
        );

        if (tokenIds.length === 0) {
            return {
                ok: true,
                spans: [],
                device: rt.device,
                variant: rt.variant,
                threads: rt.wasmThreads,
                latencyMs: 0,
                loadMs,
                windowCount: 0,
            };
        }

        const windowOverlap =
            typeof req.windowOverlap === "number" && Number.isFinite(req.windowOverlap)
                ? normalizeWindowOverlap(req.windowOverlap, 128)
                : rt.postprocessConfig.window_overlap;
        // Dynamic tail window (`padToWindowSize: false`) avoids padding overhead (60-75% faster
        // on WASM & Metal WebGPU with <0.0002 probability drift vs padded 1024).
        const windows = buildSlidingWindows(tokenIds, {
            windowSize: rt.postprocessConfig.window_size,
            overlap: windowOverlap,
            padTokenId: rt.padTokenId,
            padToWindowSize: false,
        });

        const windowProbs: Float32Array[] = [];
        const windowStarts: number[] = [];
        const windowValidLens: number[] = [];

        for (let i = 0; i < windows.length; i++) {
            const w = windows[i];
            const inputTensor = new Tensor(
                "int64",
                BigInt64Array.from(w.inputIds, (v) => BigInt(v)),
                [1, w.seqLen]
            );
            const maskTensor = new Tensor(
                "int64",
                BigInt64Array.from(w.attentionMask, (v) => BigInt(v)),
                [1, w.seqLen]
            );

            const output = await rt.model({
                input_ids: inputTensor,
                attention_mask: maskTensor,
            });
            const logits = output.logits as { data: Float32Array | Uint16Array };
            const isFloat16 = logits.data instanceof Uint16Array;
            windowProbs.push(logitsToSponsorProbs(logits.data, w.validLen, isFloat16));
            windowStarts.push(w.start);
            windowValidLens.push(w.validLen);
        }

        const stitched = stitchBidirectionalTokenProbs(
            windowProbs,
            windowStarts,
            windowValidLens,
            tokenIds.length
        );
        const cueProbs = aggregateCueProbs(stitched, cueSpans);
        const threshold = sensitivityToThreshold(req.sensitivity, rt.postprocessConfig);
        const spans = mergeAndFilterCues(req.cues, cueProbs, {
            threshold,
            mergeGapSeconds: rt.postprocessConfig.merge_gap_seconds,
            minDurationSeconds: rt.postprocessConfig.min_duration_seconds,
        });

        const latencyMs = Math.round((performance.now() - tInfer0) * 10) / 10;

        return {
            ok: true,
            spans,
            device: rt.device,
            variant: rt.variant,
            threads: rt.wasmThreads,
            latencyMs,
            loadMs,
            windowCount: windows.length,
        };
    } catch (error) {
        if (error instanceof ExecutionPlanError) {
            return { ok: false, code: error.code, message: error.message };
        }
        const message = error instanceof Error ? error.message : String(error);
        return { ok: false, code: "worker-error", message };
    }
}

async function handleBenchmark(
    req: Extract<WorkerRequest, { type: "benchmark" }>
): Promise<LocalAiBenchmarkRowResult> {
    const key = `${req.variant}:${req.device}`;
    try {
        const [caps, cacheStatus] = await Promise.all([
            probeDeviceCaps(),
            inspectCachedModel(caches, req.repo),
        ]);

        const threads = req.device === "wasm" ? caps.recommendedWasmThreads : 1;

        if (!cacheStatus.ready || !cacheStatus.installedVariants.includes(req.variant)) {
            return {
                key,
                ok: false,
                variant: req.variant,
                device: req.device,
                threads,
                error: `Variant ${req.variant} is not installed`,
            };
        }
        if (req.device === "webgpu" && !caps.webgpu) {
            return {
                key,
                ok: false,
                variant: req.variant,
                device: req.device,
                threads,
                error: "WebGPU is unavailable on this device",
            };
        }
        if (!variantSupportsDevice(req.variant, req.device)) {
            return {
                key,
                ok: false,
                variant: req.variant,
                device: req.device,
                threads,
                error: `${req.variant} does not support ${req.device}`,
            };
        }

        // Always cold-load from Cache Storage for fair per-combination timing.
        await disposeLoadedRuntime();
        configureEnv(req.ortMjsUrl, req.ortWasmUrl, threads);

        const tLoad0 = performance.now();
        const tokenizer = await AutoTokenizer.from_pretrained(req.repo);
        const model = await AutoModelForTokenClassification.from_pretrained(req.repo, {
            dtype: req.variant,
            device: req.device,
        });
        const loadMs = Math.round((performance.now() - tLoad0) * 10) / 10;

        const nlTokenIds = tokenizer.encode("\n", { add_special_tokens: false });
        const padTokenId = typeof tokenizer.pad_token_id === "number" ? tokenizer.pad_token_id : 0;
        const sepIds = nlTokenIds.length > 0 ? nlTokenIds : [108];
        const postCfg = cacheStatus.postprocessConfig;

        loadedRuntime = {
            repo: req.repo,
            device: req.device,
            variant: req.variant,
            wasmThreads: threads,
            tokenizer,
            model,
            nlTokenIds: sepIds,
            padTokenId,
            postprocessConfig: postCfg,
        };

        const runOneWindow = async (ids: number[], mask: number[], validLen: number) => {
            const inputTensor = new Tensor(
                "int64",
                BigInt64Array.from(ids, (v) => BigInt(v)),
                [1, ids.length]
            );
            const maskTensor = new Tensor(
                "int64",
                BigInt64Array.from(mask, (v) => BigInt(v)),
                [1, mask.length]
            );
            const t0 = performance.now();
            const output = await model({ input_ids: inputTensor, attention_mask: maskTensor });
            const ms = Math.round((performance.now() - t0) * 10) / 10;
            const logits = output.logits as { data: Float32Array | Uint16Array };
            const isFloat16 = logits.data instanceof Uint16Array;
            const probs = logitsToSponsorProbs(logits.data, validLen, isFloat16);
            return { ms, probs };
        };

        // 1. Short sample (~180-220 tokens): warmup + measured run + accuracy sanity check
        const shortTok = tokenizeCuesWithSpans(
            LOCAL_AI_SELF_TEST_CUES,
            (text) => tokenizer.encode(text, { add_special_tokens: false }),
            sepIds
        );
        const shortWin = buildSlidingWindows(shortTok.tokenIds, {
            windowSize: postCfg.window_size,
            overlap: postCfg.window_overlap,
            padTokenId,
            padToWindowSize: false,
        })[0];

        const warmupRun = await runOneWindow(shortWin.inputIds, shortWin.attentionMask, shortWin.validLen);
        const shortRun = await runOneWindow(shortWin.inputIds, shortWin.attentionMask, shortWin.validLen);

        const shortCueProbs = aggregateCueProbs(shortRun.probs, shortTok.cueSpans);
        const threshold = sensitivityToThreshold(req.sensitivity, postCfg);
        const spans = mergeAndFilterCues(LOCAL_AI_SELF_TEST_CUES, shortCueProbs, {
            threshold,
            mergeGapSeconds: postCfg.merge_gap_seconds,
            minDurationSeconds: postCfg.min_duration_seconds,
        });

        // 2. Full 1024-token window benchmark (true encoder prefill throughput)
        const fullCues = buildFullWindowBenchmarkCues();
        const fullTok = tokenizeCuesWithSpans(
            fullCues,
            (text) => tokenizer.encode(text, { add_special_tokens: false }),
            sepIds
        );
        const fullWin = buildSlidingWindows(fullTok.tokenIds, {
            windowSize: postCfg.window_size,
            overlap: postCfg.window_overlap,
            padTokenId,
            padToWindowSize: true,
        })[0];
        const fullRun = await runOneWindow(fullWin.inputIds, fullWin.attentionMask, fullWin.validLen);

        // Median Bilibili video (test50.json): 2,598 tokens ~= 2 full 1024 windows + 1 short tail window.
        const estimatedMedianVideoMs = Math.round((fullRun.ms * 2 + shortRun.ms) * 10) / 10;
        const topConfidence = spans.length > 0 ? Math.max(...spans.map((s) => s.confidence)) : 0;

        // Release session right after each benchmark cell so subsequent cells start with clean
        // memory and Options does not hold 350-600 MB resident afterward. Tradeoff: the first
        // real video detection after running Benchmark will pay a one-time cold model load.
        await disposeLoadedRuntime();

        return {
            key,
            ok: true,
            variant: req.variant,
            device: req.device,
            threads,
            loadMs,
            warmupMs: warmupRun.ms,
            shortMs: shortRun.ms,
            shortTokens: shortWin.seqLen,
            full1024Ms: fullRun.ms,
            full1024Tokens: fullWin.seqLen,
            estimatedMedianVideoMs,
            detectedSpans: spans.length,
            topConfidence,
            sanityPassed: spans.length >= 1,
        };
    } catch (error) {
        await disposeLoadedRuntime();
        return {
            key,
            ok: false,
            variant: req.variant,
            device: req.device,
            threads: req.device === "wasm" ? 4 : 1,
            error: error instanceof Error ? error.message : String(error),
        };
    }
}

workerScope.addEventListener("message", (event: MessageEvent<WorkerRequest>) => {
    const req = event.data;
    if (!req || typeof req !== "object") return;

    void (async () => {
        if (req.type === "probe") {
            const [caps, cache] = await Promise.all([
                probeDeviceCaps(),
                inspectCachedModel(caches, req.repo),
            ]);
            workerScope.postMessage({
                type: "probe",
                id: req.id,
                result: { ok: true, caps, cache },
            });
            return;
        }

        if (req.type === "dispose") {
            await disposeLoadedRuntime();
            workerScope.postMessage({
                type: "dispose",
                id: req.id,
                result: { ok: true },
            });
            return;
        }

        if (req.type === "detect") {
            const result = await handleDetect(req);
            workerScope.postMessage({
                type: "detect",
                id: req.id,
                result,
            });
            return;
        }

        if (req.type === "benchmark") {
            const result = await handleBenchmark(req);
            workerScope.postMessage({
                type: "benchmark",
                id: req.id,
                result,
            });
        }
    })();
});
