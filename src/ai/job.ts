import type { ComputeHost } from "./host/types";
import type { DetectWindowsResult, WindowPartial } from "./offscreen/protocol";
import { LOCAL_AI_PROTOCOL } from "./offscreen/protocol";
import {
    aggregateCueProbs,
    mergeAndFilterCues,
    sensitivityToThreshold,
    stitchBidirectionalTokenProbs,
} from "./postprocess";
import type {
    LocalAiDetectResult,
    LocalAiDevice,
    LocalAiDevicePreference,
    LocalAiSensitivity,
    ModelVariant,
    PostprocessConfig,
    SubtitleCue,
} from "./types";

export const JOB_TTL_MS = 10 * 60 * 1000;
export const MAX_RESUME_ATTEMPTS = 3;
export const DEFAULT_GPU_TIER_BUDGET_MS = 500;

export interface DetectJob {
    readonly v: 2;
    readonly cacheKey: string;
    readonly totalWindows: number;
    readonly nextWindow: number;
    readonly tokenCount: number;
    readonly cueSpans: Array<[number, number]>;
    readonly postprocessConfig: PostprocessConfig;
    readonly partials: WindowPartial[];
    readonly device: LocalAiDevice;
    readonly actualDevice: LocalAiDevice;
    readonly variant: ModelVariant;
    readonly threads: number;
    readonly loadMs: number;
    readonly inferMs: number;
    readonly startedAt: number;
    readonly updatedAt: number;
    readonly attempts: number;
    readonly inFlight?: boolean;
}

export interface JobStorage {
    get(key: string): Promise<DetectJob | null>;
    set(key: string, job: DetectJob): Promise<void>;
    remove(key: string): Promise<void>;
}

const memoryFallbackStore = new Map<string, DetectJob>();

function getChromeSessionStorage(): chrome.storage.SessionStorageArea | null {
    if (typeof chrome === "undefined") return null;
    const session = (chrome.storage as unknown as { session?: chrome.storage.SessionStorageArea })?.session;
    return session && typeof session.get === "function" && typeof session.set === "function" ? session : null;
}

export function createSessionJobStorage(): JobStorage {
    return {
        async get(key: string): Promise<DetectJob | null> {
            const session = getChromeSessionStorage();
            if (!session) return memoryFallbackStore.get(key) ?? null;
            return new Promise<DetectJob | null>((resolve) => {
                session.get(key, (items) => {
                    const err = chrome.runtime?.lastError;
                    if (err) {
                        resolve(memoryFallbackStore.get(key) ?? null);
                        return;
                    }
                    const val = items?.[key] as DetectJob | undefined;
                    resolve(val && val.v === 2 ? val : null);
                });
            });
        },
        async set(key: string, job: DetectJob): Promise<void> {
            const session = getChromeSessionStorage();
            if (!session) {
                memoryFallbackStore.set(key, job);
                return;
            }
            return new Promise<void>((resolve) => {
                session.set({ [key]: job }, () => {
                    if (chrome.runtime?.lastError) {
                        memoryFallbackStore.set(key, job);
                    }
                    resolve();
                });
            });
        },
        async remove(key: string): Promise<void> {
            memoryFallbackStore.delete(key);
            const session = getChromeSessionStorage();
            if (!session) return;
            return new Promise<void>((resolve) => {
                session.remove(key, () => resolve());
            });
        },
    };
}

export function jobStorageKey(cacheKey: string): string {
    return `localAiJob:${cacheKey}`;
}

const JOB_STORAGE_PREFIX = "localAiJob:";

export async function clearAllLocalAiJobs(): Promise<void> {
    memoryFallbackStore.clear();
    const session = getChromeSessionStorage();
    if (!session) return;
    await new Promise<void>((resolve) => {
        try {
            session.get(null, (items) => {
                if (chrome.runtime?.lastError || !items || typeof items !== "object") {
                    resolve();
                    return;
                }
                const keys = Object.keys(items).filter((k) => k.startsWith(JOB_STORAGE_PREFIX));
                if (keys.length === 0) {
                    resolve();
                    return;
                }
                session.remove(keys, () => resolve());
            });
        } catch {
            resolve();
        }
    });
}

export function computeWindowsPerBatch(tierBudgetMs: number = DEFAULT_GPU_TIER_BUDGET_MS): number {
    return Math.max(1, Math.floor(8000 / Math.max(1, tierBudgetMs)));
}

export function finalizeDetectJob(
    job: DetectJob,
    cues: readonly SubtitleCue[],
    sensitivity: LocalAiSensitivity,
    resumedFromStorage: boolean = false
): LocalAiDetectResult {
    const resumed = resumedFromStorage || job.attempts > 0;
    if (job.tokenCount === 0 || job.partials.length === 0) {
        return {
            ok: true,
            spans: [],
            device: job.device,
            actualDevice: job.actualDevice,
            variant: job.variant,
            threads: job.threads,
            latencyMs: Math.round(job.inferMs * 10) / 10,
            loadMs: Math.round(job.loadMs * 10) / 10,
            windowCount: job.totalWindows,
            resumed,
        };
    }

    const windowProbs = job.partials.map((p) => Float32Array.from(p.probs));
    const windowStarts = job.partials.map((p) => p.start);
    const windowValidLens = job.partials.map((p) => p.validLen);

    const stitched = stitchBidirectionalTokenProbs(
        windowProbs,
        windowStarts,
        windowValidLens,
        job.tokenCount
    );
    const cueProbs = aggregateCueProbs(stitched, job.cueSpans);
    const threshold = sensitivityToThreshold(sensitivity, job.postprocessConfig);
    const spans = mergeAndFilterCues(cues, cueProbs, {
        threshold,
        mergeGapSeconds: job.postprocessConfig.merge_gap_seconds,
        minDurationSeconds: job.postprocessConfig.min_duration_seconds,
    });

    return {
        ok: true,
        spans,
        device: job.device,
        actualDevice: job.actualDevice,
        variant: job.variant,
        threads: job.threads,
        latencyMs: Math.round(job.inferMs * 10) / 10,
        loadMs: Math.round(job.loadMs * 10) / 10,
        windowCount: job.totalWindows,
        resumed,
    };
}

export async function runChunkedDetectJob(params: {
    host: ComputeHost;
    storage: JobStorage;
    cacheKey: string;
    repo: string;
    cues: SubtitleCue[];
    sensitivity: LocalAiSensitivity;
    windowOverlap?: number;
    devicePreference: LocalAiDevicePreference;
    preferredVariant: ModelVariant | "auto";
    ortMjsUrl: string;
    ortWasmUrl: string;
    timeoutMs: number;
    nextRequestId: () => string;
    windowsPerBatch?: number;
    resetJob?: boolean;
    onProgress?: (progress: { done: number; total: number }) => void;
    onBatchDone?: () => void;
}): Promise<LocalAiDetectResult> {
    const key = jobStorageKey(params.cacheKey);
    const batchSize = params.windowsPerBatch ?? computeWindowsPerBatch();

    if (params.resetJob) {
        await params.storage.remove(key);
    }

    let job: DetectJob | null = await params.storage.get(key);
    const now = Date.now();
    if (job && now - job.updatedAt > JOB_TTL_MS) {
        await params.storage.remove(key);
        job = null;
    }
    const resumedFromStorage = job !== null;
    if (job?.inFlight) {
        // Previous run was hard-killed mid-batch before its catch block could run.
        job = {
            ...job,
            inFlight: false,
            attempts: job.attempts + 1,
            updatedAt: now,
        };
        await params.storage.set(key, job);
    }
    if (job && job.attempts >= MAX_RESUME_ATTEMPTS) {
        await params.storage.remove(key);
        return {
            ok: false,
            code: "host-evicted",
            message: "Detection was interrupted repeatedly by the browser. Please retry.",
        };
    }

    if (job && job.nextWindow >= job.totalWindows) {
        await params.storage.remove(key);
        return finalizeDetectJob(job, params.cues, params.sensitivity, resumedFromStorage);
    }

    if (job) {
        params.onProgress?.({ done: job.nextWindow, total: job.totalWindows });
    }

    while (!job || job.nextWindow < job.totalWindows) {
        const from = job ? job.nextWindow : 0;
        const to = job ? Math.min(job.totalWindows, from + batchSize) : from + batchSize;
        if (job) {
            job = {
                ...job,
                inFlight: true,
                updatedAt: Date.now(),
            };
            await params.storage.set(key, job);
        }
        let reply: DetectWindowsResult;
        try {
            reply = await params.host.request<DetectWindowsResult>(
                {
                    type: "detectWindows",
                    id: params.nextRequestId(),
                    protocol: LOCAL_AI_PROTOCOL,
                    repo: params.repo,
                    cues: params.cues,
                    windowOverlap: params.windowOverlap,
                    windowRange: [from, to],
                    devicePreference: params.devicePreference,
                    preferredVariant: params.preferredVariant,
                    ortMjsUrl: params.ortMjsUrl,
                    ortWasmUrl: params.ortWasmUrl,
                },
                params.timeoutMs
            );
            params.onBatchDone?.();
        } catch (err) {
            if (job) {
                await params.storage.set(key, {
                    ...job,
                    inFlight: false,
                    attempts: job.attempts + 1,
                    updatedAt: Date.now(),
                });
            }
            const message = err instanceof Error ? err.message : String(err);
            return {
                ok: false,
                code: "host-evicted",
                message,
            };
        }

        if (reply.ok === false) {
            if (reply.code === "host-evicted") {
                if (job) {
                    await params.storage.set(key, {
                        ...job,
                        inFlight: false,
                        attempts: job.attempts + 1,
                        updatedAt: Date.now(),
                    });
                }
            } else {
                await params.storage.remove(key);
            }
            return reply;
        }

        if (reply.totalWindows === 0) {
            await params.storage.remove(key);
            return {
                ok: true,
                spans: [],
                device: reply.device,
                actualDevice: reply.actualDevice,
                variant: reply.variant,
                threads: reply.threads,
                latencyMs: 0,
                loadMs: reply.loadMs,
                windowCount: 0,
                resumed: resumedFromStorage || Boolean(job && job.attempts > 0),
            };
        }

        const mergedPartials = job
            ? job.partials.slice(0, from).concat(reply.partials)
            : reply.partials;

        job = {
            v: 2,
            cacheKey: params.cacheKey,
            totalWindows: reply.totalWindows,
            nextWindow: from + reply.partials.length,
            tokenCount: reply.tokenCount,
            cueSpans: reply.cueSpans,
            postprocessConfig: reply.postprocessConfig,
            partials: mergedPartials,
            device: reply.device,
            actualDevice: reply.actualDevice,
            variant: reply.variant,
            threads: reply.threads,
            loadMs: (job?.loadMs ?? 0) + reply.loadMs,
            inferMs: (job?.inferMs ?? 0) + reply.inferMs,
            startedAt: job?.startedAt ?? Date.now(),
            updatedAt: Date.now(),
            attempts: job?.attempts ?? 0,
            inFlight: false,
        };

        await params.storage.set(key, job);
        params.onProgress?.({ done: job.nextWindow, total: job.totalWindows });

        if (reply.partials.length === 0) {
            break;
        }
    }

    await params.storage.remove(key);
    return finalizeDetectJob(job, params.cues, params.sensitivity, resumedFromStorage);
}
