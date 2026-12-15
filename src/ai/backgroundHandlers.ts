import Config from "../config";
import { ConfigAwareCacheWrapper } from "../requests/background/backgroundCache";
import { PersistentTTLCache } from "../requests/apiCache";
import { LocalAiDetectCoordinator } from "./detectCoordinator";
import { localAiEngine } from "./engine";
import { clearAllLocalAiJobs } from "./job";
import { LocalAiKeepaliveTracker } from "./keepalive";
import { LOCAL_AI_SELF_TEST_CUES } from "./offscreen/protocol";
import { normalizeWindowOverlap } from "./postprocess";
import {
    DEFAULT_LOCAL_AI_REPO,
    LocalAiDetectSuccess,
    LocalAiDevice,
    LocalAiDevicePreference,
    LocalAiSensitivity,
    ModelVariant,
    SubtitleCue,
} from "./types";

const HOUR_MS = 60 * 60 * 1000;
const LOCAL_AI_RESULT_CACHE_KEY = "local_ai_results";

const rawLocalAiResultCache = new PersistentTTLCache<string, LocalAiDetectSuccess>(
    LOCAL_AI_RESULT_CACHE_KEY,
    24 * HOUR_MS,
    500,
    256 * 1024
);
export const localAiResultCache = new ConfigAwareCacheWrapper(rawLocalAiResultCache);

const localAiKeepalive = new LocalAiKeepaliveTracker();

const localAiDetectCoordinator = new LocalAiDetectCoordinator({
    runDetect: (params) => localAiEngine.detect(params),
    resultCache: localAiResultCache,
    clearJobs: () => clearAllLocalAiJobs(),
    disposeEngine: () => localAiEngine.disposeAndClose(),
    publishProgress: (tabId, payload) => {
        if (typeof chrome.tabs?.sendMessage !== "function") return;
        chrome.tabs.sendMessage(
            tabId,
            {
                message: "localAiProgress",
                videoID: payload.videoID,
                cid: payload.cid,
                done: payload.done,
                total: payload.total,
            },
            () => {
                void chrome.runtime?.lastError;
            }
        );
    },
});

function respondTrackedLocalAi<T>(
    callback: (response: unknown) => void,
    fn: () => Promise<T>,
    onError: (message: string) => unknown
): true {
    localAiKeepalive
        .track(fn)
        .then(callback)
        .catch((error: Error) => callback(onError(error?.message || String(error))));
    return true;
}

function resolveInferenceOptions(request: Record<string, unknown>) {
    return {
        sensitivity: (request.sensitivity || Config.config.localAiSensitivity) as LocalAiSensitivity,
        windowOverlap: normalizeWindowOverlap(request.windowOverlap ?? Config.config.localAiWindowOverlap),
        devicePreference: (request.devicePreference || Config.config.localAiDevicePreference) as LocalAiDevicePreference,
        preferredVariant: (request.preferredVariant || Config.config.localAiPreferredVariant) as ModelVariant | "auto",
        repo: DEFAULT_LOCAL_AI_REPO,
    };
}

export function attachLocalAiKeepalivePort(port: chrome.runtime.Port): void {
    localAiKeepalive.attachPort(port);
}

export function clearLocalAiCache(): Promise<void> {
    return localAiDetectCoordinator.onCacheCleared();
}

export function handleLocalAiMessage(
    request: Record<string, unknown>,
    sender: chrome.runtime.MessageSender,
    callback: (response: unknown) => void
): boolean | undefined {
    switch (request.message) {
        case "localAiDetect":
            return respondTrackedLocalAi(
                callback,
                () =>
                    localAiDetectCoordinator.detect({
                        videoID: String(request.videoID || ""),
                        cid: String(request.cid || ""),
                        cues: Array.isArray(request.cues) ? (request.cues as SubtitleCue[]) : [],
                        ...resolveInferenceOptions(request),
                        ignoreCache: Boolean(request.ignoreCache),
                        isAutoResume: Boolean(request.isAutoResume),
                        tabId: sender?.tab?.id,
                    }),
                (message) => ({ ok: false, code: "worker-error", message })
            );

        case "localAiProbe":
            localAiEngine
                .probe(DEFAULT_LOCAL_AI_REPO)
                .then(callback)
                .catch((error: Error) => callback({ ok: false, message: error?.message || String(error) }));
            return true;

        case "localAiSelfTest":
            return respondTrackedLocalAi(
                callback,
                () =>
                    localAiEngine.detect({
                        cues: [...LOCAL_AI_SELF_TEST_CUES],
                        ...resolveInferenceOptions(request),
                    }),
                (message) => ({ ok: false, code: "worker-error", message })
            );

        case "localAiBenchmark":
            return respondTrackedLocalAi(
                callback,
                () =>
                    localAiEngine.benchmark({
                        variant: request.variant as ModelVariant,
                        device: request.device as LocalAiDevice,
                        sensitivity: (request.sensitivity || Config.config.localAiSensitivity) as LocalAiSensitivity,
                        repo: DEFAULT_LOCAL_AI_REPO,
                    }),
                (error) => ({
                    key: `${String(request.variant)}:${String(request.device)}`,
                    ok: false,
                    variant: request.variant,
                    device: request.device,
                    threads: 1,
                    error,
                })
            );

        case "localAiInvalidate":
            localAiDetectCoordinator
                .invalidate()
                .then(() => callback({ ok: true }))
                .catch((error: Error) => callback({ ok: false, error: error?.message || String(error) }));
            return true;

        default:
            return undefined;
    }
}
