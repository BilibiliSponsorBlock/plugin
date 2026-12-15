import {
    LOCAL_AI_MODEL_VERSION,
    LocalAiDetectResult,
    LocalAiDetectSuccess,
    LocalAiDevicePreference,
    LocalAiSensitivity,
    LocalAiWindowOverlap,
    ModelVariant,
    SubtitleCue,
} from "./types";

export interface LocalAiDetectRequestParams {
    videoID: string;
    cid: string;
    cues: SubtitleCue[];
    sensitivity: LocalAiSensitivity;
    windowOverlap: LocalAiWindowOverlap;
    devicePreference: LocalAiDevicePreference;
    preferredVariant: ModelVariant | "auto";
    repo: string;
    ignoreCache: boolean;
    isAutoResume?: boolean;
    tabId?: number;
}

export interface LocalAiEngineDetectParams {
    cues: SubtitleCue[];
    sensitivity: LocalAiSensitivity;
    windowOverlap: LocalAiWindowOverlap;
    devicePreference: LocalAiDevicePreference;
    preferredVariant: ModelVariant | "auto";
    repo: string;
    cacheKey: string;
    resetJob: boolean;
    onProgress: (progress: { done: number; total: number }) => void;
}

export interface LocalAiResultCacheStore {
    get(key: string, countAsHit?: boolean): Promise<LocalAiDetectSuccess | undefined>;
    set(key: string, value: LocalAiDetectSuccess): Promise<void>;
    clear(): Promise<void>;
}

export interface LocalAiProgressPayload {
    videoID: string;
    cid: string;
    done: number;
    total: number;
}

export interface LocalAiDetectCoordinatorDeps {
    runDetect: (params: LocalAiEngineDetectParams) => Promise<LocalAiDetectResult>;
    resultCache: LocalAiResultCacheStore;
    clearJobs: () => Promise<void>;
    disposeEngine: () => Promise<void>;
    publishProgress: (tabId: number, payload: LocalAiProgressPayload) => void;
}

interface InFlightRun {
    readonly promise: Promise<LocalAiDetectResult>;
    readonly generation: number;
    readonly tabRefCounts: Map<number, number>;
}

export function quickSubtitleFingerprint(cues: readonly SubtitleCue[]): string {
    let hash = 2166136261;
    for (let i = 0; i < cues.length; i++) {
        const line = `${cues[i].from}:${cues[i].to}:${cues[i].text}`;
        for (let j = 0; j < line.length; j++) {
            hash ^= line.charCodeAt(j);
            hash = Math.imul(hash, 16777619);
        }
    }
    return `${cues.length}_${(hash >>> 0).toString(16)}`;
}

export function buildLocalAiDetectCacheKey(params: {
    repo: string;
    videoID: string;
    cid: string;
    sensitivity: LocalAiSensitivity;
    windowOverlap: LocalAiWindowOverlap;
    preferredVariant: ModelVariant | "auto";
    cues: readonly SubtitleCue[];
}): string {
    // Exclude `devicePreference` from the cache key because WebGPU vs WASM produce equivalent
    // detections for the same weights, while keeping `preferredVariant` and `windowOverlap` since
    // quantization levels and window overlap directly alter boundary probabilities.
    return [
        LOCAL_AI_MODEL_VERSION,
        params.repo,
        params.videoID,
        params.cid,
        params.sensitivity,
        `ov${params.windowOverlap}`,
        params.preferredVariant,
        quickSubtitleFingerprint(params.cues),
    ].join("|");
}

/**
 * Coordinates background local-AI detection requests: deduplicates concurrent runs by cache key,
 * routes progress notifications to subscribed tabs with per-run isolation, and guards cache writes
 * against concurrent invalidation or cache clears.
 */
export class LocalAiDetectCoordinator {
    private readonly inFlight = new Map<string, InFlightRun>();
    private generation = 0;
    private cacheEpoch = 0;

    constructor(private readonly deps: LocalAiDetectCoordinatorDeps) {}

    async detect(params: LocalAiDetectRequestParams): Promise<LocalAiDetectResult> {
        if (!params.cues.length) {
            return { ok: false, code: "invalid-input", message: "No subtitle cues provided." };
        }

        const cacheKey = buildLocalAiDetectCacheKey(params);

        if (!params.ignoreCache) {
            const existing = this.inFlight.get(cacheKey);
            if (existing) {
                return this.awaitRun(existing, params.tabId);
            }
        }

        const run = this.createRun(cacheKey, params);
        if (params.ignoreCache) {
            return this.awaitRun(run, params.tabId);
        }

        this.inFlight.set(cacheKey, run);
        try {
            return await this.awaitRun(run, params.tabId);
        } finally {
            if (this.inFlight.get(cacheKey) === run) {
                this.inFlight.delete(cacheKey);
            }
        }
    }

    /**
     * Invalidate all in-flight runs, clear persisted caches/jobs, and dispose the AI host.
     */
    async invalidate(): Promise<void> {
        this.generation += 1;
        this.cacheEpoch += 1;
        this.inFlight.clear();
        await Promise.all([
            this.deps.resultCache.clear(),
            this.deps.clearJobs(),
            this.deps.disposeEngine(),
        ]);
    }

    /**
     * Advance cache coherence epoch when external cache clearing runs (e.g. `clearAllCache`)
     * so pre-clear in-flight runs do not write stale entries back or keep serving stale hits,
     * and clear persisted local-AI result/job storage without disposing the engine.
     */
    async onCacheCleared(): Promise<void> {
        this.cacheEpoch += 1;
        this.inFlight.clear();
        await Promise.all([
            this.deps.resultCache.clear(),
            this.deps.clearJobs(),
        ]);
    }

    private createRun(cacheKey: string, params: LocalAiDetectRequestParams): InFlightRun {
        const tabRefCounts = new Map<number, number>();
        const runGeneration = this.generation;
        const runCacheEpoch = this.cacheEpoch;

        const promise = (async (): Promise<LocalAiDetectResult> => {
            if (!params.ignoreCache) {
                const cached = await this.deps.resultCache.get(cacheKey, true);
                if (cached && runGeneration === this.generation && runCacheEpoch === this.cacheEpoch) {
                    return { ...cached, cached: true };
                }
            }

            if (runGeneration !== this.generation) {
                return { ok: false, code: "cancelled", message: "Local AI detection invalidated." };
            }

            const result = await this.deps.runDetect({
                cues: params.cues,
                sensitivity: params.sensitivity,
                windowOverlap: params.windowOverlap,
                devicePreference: params.devicePreference,
                preferredVariant: params.preferredVariant,
                repo: params.repo,
                cacheKey,
                resetJob: params.ignoreCache && !params.isAutoResume,
                onProgress: ({ done, total }) => {
                    if (runGeneration !== this.generation) return;
                    this.notifyTabs(tabRefCounts, {
                        videoID: params.videoID,
                        cid: params.cid,
                        done,
                        total,
                    });
                },
            });

            if (result.ok && runGeneration === this.generation && runCacheEpoch === this.cacheEpoch) {
                await this.deps.resultCache.set(cacheKey, result);
            }
            return result;
        })();

        return {
            promise,
            generation: runGeneration,
            tabRefCounts,
        };
    }

    private async awaitRun(run: InFlightRun, tabId: number | undefined): Promise<LocalAiDetectResult> {
        this.subscribeTab(run.tabRefCounts, tabId);
        try {
            return await run.promise;
        } finally {
            this.unsubscribeTab(run.tabRefCounts, tabId);
        }
    }

    private subscribeTab(tabRefCounts: Map<number, number>, tabId: number | undefined): void {
        if (typeof tabId !== "number") return;
        tabRefCounts.set(tabId, (tabRefCounts.get(tabId) ?? 0) + 1);
    }

    private unsubscribeTab(tabRefCounts: Map<number, number>, tabId: number | undefined): void {
        if (typeof tabId !== "number") return;
        const count = tabRefCounts.get(tabId);
        if (count === undefined) return;
        if (count <= 1) {
            tabRefCounts.delete(tabId);
        } else {
            tabRefCounts.set(tabId, count - 1);
        }
    }

    private notifyTabs(tabRefCounts: Map<number, number>, payload: LocalAiProgressPayload): void {
        for (const tabId of tabRefCounts.keys()) {
            try {
                this.deps.publishProgress(tabId, payload);
            } catch {
                // Ignore tab messaging errors if tab navigated away.
            }
        }
    }
}
