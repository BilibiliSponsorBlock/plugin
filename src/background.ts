import { isCommunityStats } from "./contributions/communityModel";
import { contributionValidator } from "./contributions/model";
import "content-scripts-register-polyfill";
import Config from "./config";
import { extensionUpdateCheckEnabled } from "./config/updateSource";
import { reportCidReplacement } from "./requests/background/cidReplacement";
import { checkExtensionUpdate, setupExtensionUpdates } from "./requests/background/extensionUpdate";
import { checkSponsorRegexConfigUpdate } from "./requests/background/sponsorRegexConfigUpdate";
import { callAPI, serverRouter } from "./requests/background-request-proxy";
import { LocalAiDetectCoordinator } from "./ai/detectCoordinator";
import { localAiEngine } from "./ai/engine";
import { clearAllLocalAiJobs } from "./ai/job";
import { LOCAL_AI_KEEPALIVE_PORT, LocalAiKeepaliveTracker } from "./ai/keepalive";
import { LOCAL_AI_SELF_TEST_CUES } from "./ai/offscreen/protocol";
import { normalizeWindowOverlap } from "./ai/postprocess";
import {
    DEFAULT_LOCAL_AI_REPO,
    LocalAiDevice,
    LocalAiDevicePreference,
    LocalAiSensitivity,
    ModelVariant,
    SubtitleCue,
} from "./ai/types";
import { clearAllCacheBackground, localAiResultCache, segmentsCache, videoLabelCache } from "./requests/background/backgroundCache";
import { getSegmentsBackground } from "./requests/background/segmentRequest";
import { getVideoLabelBackground } from "./requests/background/videoLabelRequest";
import { submitVote } from "./requests/background/voteRequest";
import { CacheStats, NewVideoID, Registration } from "./types";
import { setupWebDavAutoBackup } from "./backup/webdavAutoBackup";
import { chromeP } from "./utils/browserApi";
import { getHash } from "./utils/hash";
import { initI18n, isExplicitLocale, loadLocaleCatalog } from "./utils/i18n";
import { generateUserID } from "./utils/setup";
import { setupTabUpdates } from "./utils/tab-updates";

const popupPort: Record<string, chrome.runtime.Port> = {};
const localAiKeepalive = new LocalAiKeepaliveTracker();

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

// Used only on Firefox, which does not support non persistent background pages.
const contentScriptRegistrations = {};

setupBackgroundRequestProxy();
if (extensionUpdateCheckEnabled()) {
    setupExtensionUpdates();
}
setupTabUpdates(Config);
setupWebDavAutoBackup({
    ready: Config.ready,
    sync: () => Config.cachedSyncConfig as unknown as Record<string, unknown>,
    local: () => Config.cachedLocalStorage as unknown as Record<string, unknown>,
});

// 后台唤醒不保证持续运行，检查间隔由持久化的时间戳控制。
void initI18n().catch((error) => console.warn("[BSB] i18n init failed", error));
void Config.ready
    .then(() => checkSponsorRegexConfigUpdate())
    .catch((error) => console.warn("[BSB] OTA config check failed", error));

if (chrome.runtime.getManifest().manifest_version === 3) {
    // Dynamic MAIN-world injection supports Chromium 102+, unlike the static manifest entry (111+).
    void (async () => {
        const script: chrome.scripting.RegisteredContentScript = {
            id: "bsb-document-main",
            js: ["js/document.js"],
            matches: ["https://*.bilibili.com/*"],
            excludeMatches: ["https://live.bilibili.com/*"],
            allFrames: true,
            runAt: "document_start",
            world: "MAIN",
            persistAcrossSessions: true,
        };
        const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [script.id] });
        if (existing.length) {
            await chrome.scripting.updateContentScripts([script]);
        } else {
            await chrome.scripting.registerContentScripts([script]);
        }
    })().catch((error) => console.error("[BSB] Failed to register page script", error));
}

chrome.runtime.onMessage.addListener(function (request, sender, callback) {
    switch (request.message) {
        case "openConfig":
            chrome.tabs.create({
                url: chrome.runtime.getURL("options/options.html" + (request.hash ? "#" + request.hash : "")),
            });
            return false;
        case "openHelp":
            chrome.tabs.create({ url: chrome.runtime.getURL("help/index.html") });
            return false;
        case "openPage":
            chrome.tabs.create({ url: chrome.runtime.getURL(request.url) });
            return false;
        case "registerContentScript":
            registerFirefoxContentScript(request);
            return false;
        case "unregisterContentScript":
            unregisterFirefoxContentScript(request.id);
            return false;
        case "tabs": {
            chrome.tabs.query(
                {
                    active: true,
                    currentWindow: true,
                },
                (tabs) => {
                    chrome.tabs.sendMessage(tabs[0].id, request.data, (response) => {
                        callback(response);
                    });
                }
            );
            return true;
        }
        case "time":
        case "infoUpdated":
        case "videoChanged":
            if (sender.tab) {
                try {
                    popupPort[sender.tab.id]?.postMessage(request);
                } catch (e) {
                    // This can happen if the popup is closed
                }
            }
            return false;
        default:
            return false;
    }
});

chrome.runtime.onConnect.addListener((port) => {
    if (port.name === "popup") {
        chrome.tabs.query(
            {
                active: true,
                currentWindow: true,
            },
            (tabs) => {
                popupPort[tabs[0].id] = port;
            }
        );
        return;
    }

    if (port.name === LOCAL_AI_KEEPALIVE_PORT) {
        localAiKeepalive.attachPort(port);
    }
});

//add help page on install
chrome.runtime.onInstalled.addListener(function () {
    // This let's the config sync to run fully before checking.
    // This is required on Firefox
    setTimeout(async () => {
        const userID = Config.config.userID;

        // If there is no userID, then it is the first install.
        if (!userID && !Config.local.alreadyInstalled) {
            //open up the install page
            chrome.tabs.create({ url: chrome.runtime.getURL("/help/index.html") });

            //generate a userID
            const newUserID = generateUserID();
            //save this UUID
            Config.config.userID = newUserID;
            Config.local.alreadyInstalled = true;

            // Don't show update notification
            Config.config.categoryPillUpdate = true;
        }
    }, 1500);
});

/**
 * Only works on Firefox.
 * Firefox requires that it be applied after every extension restart.
 *
 * @param {JSON} options
 */
async function registerFirefoxContentScript(options: Registration) {
    if ("scripting" in chrome && "getRegisteredContentScripts" in chrome.scripting) {
        const existingRegistrations = await chromeP.scripting
            .getRegisteredContentScripts({
                ids: [options.id],
            })
            .catch(() => []);

        if (
            existingRegistrations &&
            existingRegistrations.length > 0 &&
            options.matches.every((match) => existingRegistrations[0].matches.includes(match))
        ) {
            // No need to register another script, already registered
            return;
        }
    }

    await unregisterFirefoxContentScript(options.id);

    if ("scripting" in chrome && "getRegisteredContentScripts" in chrome.scripting) {
        await chromeP.scripting.registerContentScripts([
            {
                id: options.id,
                runAt: "document_start",
                matches: options.matches,
                allFrames: options.allFrames,
                js: options.js,
                css: options.css,
                persistAcrossSessions: true,
            },
        ]);
    } else {
        chrome.contentScripts
            .register({
                allFrames: options.allFrames,
                js: options.js?.map?.((file) => ({ file })),
                css: options.css?.map?.((file) => ({ file })),
                matches: options.matches,
            })
            .then((registration) => void (contentScriptRegistrations[options.id] = registration));
    }
}

/**
 * Only works on Firefox.
 * Firefox requires that this is handled by the background script
 */
async function unregisterFirefoxContentScript(id: string) {
    if ("scripting" in chrome && "getRegisteredContentScripts" in chrome.scripting) {
        try {
            await chromeP.scripting.unregisterContentScripts({
                ids: [id],
            });
        } catch (e) {
            // Not registered yet
        }
    } else {
        if (contentScriptRegistrations[id]) {
            contentScriptRegistrations[id].unregister();
            delete contentScriptRegistrations[id];
        }
    }
}

function setupBackgroundRequestProxy() {
    chrome.runtime.onMessage.addListener((request, sender, callback) => {
        if (request.message === "getLocaleMessages") {
            if (!isExplicitLocale(request.locale)) {
                callback({ catalog: null });
                return false;
            }
            loadLocaleCatalog(request.locale)
                .then((catalog) => callback({ catalog }))
                .catch(() => callback({ catalog: null }));
            return true;
        }
        if (request.message === "checkExtensionUpdate") {
            if (!extensionUpdateCheckEnabled()) {
                callback({ status: "unpublished" });
                return false;
            }
            checkExtensionUpdate(true).then(callback).catch(() => callback({ status: "failed" }));
            return true;
        }
        if (request.message === "checkSponsorRegexConfigUpdate") {
            checkSponsorRegexConfigUpdate(true).then(callback).catch(() => callback({ status: "failed" }));
            return true;
        }
        if (request.message === "reportCidReplacement") {
            reportCidReplacement(request.candidates).then(callback).catch(() => callback({ migrated: false }));
            return true;
        }
        if (request.message === "sendRequest") {
            const contributionRequest = request.type === "GET" && ["/api/contributionStats", "/api/communityStats"].includes(request.endpoint);
            const capabilitiesRequest = request.type === "GET" && request.endpoint === "/api/capabilities";
            const apiRequest = contributionRequest
                ? callAPI(request.type, request.endpoint, request.data, false, request.headers, {
                    retry: true, recordFailure: false, switchOnRetrySuccess: false,
                    timeoutMs: 5000, maxResponseBytes: 128 * 1024,
                    validateResponse: response => {
                        if (response.status !== 200) return true;
                        try {
                            const data: unknown = JSON.parse(response.responseText);
                            if (request.endpoint === "/api/communityStats") return isCommunityStats(data);
                            const validate = contributionValidator(request.data?.fields);
                            return validate(data, request.data?.publicUserID, Number(request.data?.year));
                        } catch {
                            return false;
                        }
                    },
                })
                : capabilitiesRequest
                    ? callAPI(request.type, request.endpoint, request.data, false, request.headers, {
                        retry: true, recordFailure: false, switchOnRetrySuccess: false,
                        timeoutMs: 5000, maxResponseBytes: 32 * 1024,
                    })
                    : callAPI(request.type, request.endpoint, request.data, false, request.headers);
            apiRequest.then(callback)
                .catch(() => {
                    callback({ responseText: "", status: -1, ok: false });
                });
            return true;
        }

        if (request.message === "getHash") {
            getHash(request.value, request.times)
                .then(callback)
                .catch((e) => {
                    callback({ error: e?.message });
                });
            return true;
        }

        if (request.message === "getServerStatus") {
            serverRouter
                .getStatus()
                .then(callback)
                .catch(() => callback({ activeAddress: "", nodes: [] }));
            return true;
        }

        if (request.message === "probeServerNode") {
            serverRouter
                .probe(request.address)
                .then(callback)
                .catch(() => callback({ activeAddress: "", nodes: [] }));
            return true;
        }

        if (request.message === "checkServerAddress") {
            serverRouter
                .checkAddress(request.address)
                .then(callback)
                .catch(() => callback({ address: request.address, healthState: "open" }));
            return true;
        }

        // ============ Request Handlers ============
        if (request.message === "getVideoLabel") {
            getVideoLabelBackground(request.videoID as NewVideoID, Boolean(request.refreshCache))
                .then((category) => callback({ category }))
                .catch(() => callback({ category: null }));
            return true;
        }

        if (request.message === "getSegments") {
            getSegmentsBackground(
                request.videoID as NewVideoID,
                Boolean(request.ignoreCache)
            )
                .then((response) => callback({ response }))
                .catch(() => callback({ response: { segments: null, status: -1 } }));
            return true;
        }

        if (request.message === "submitVote") {
            submitVote(request.type, request.UUID, request.category).then(callback);
            return true;
        }

        // ============ Cache Management Handlers ============
        if (request.message === "getCacheStats") {
            getCacheStatsBackground()
                .then((stats) => callback({ stats }))
                .catch(() => callback({ stats: null }));
            return true;
        }

        if (request.message === "clearAllCache") {
            localAiDetectCoordinator.onCacheCleared();
            clearAllCacheBackground()
                .then(() => callback({ ok: true }))
                .catch((error: Error) => callback({ ok: false, error: error.message }));
            return true;
        }

        // ============ Local AI Inference Handlers ============
        if (request.message === "localAiDetect") {
            return respondTrackedLocalAi(
                callback,
                () =>
                    localAiDetectCoordinator.detect({
                        videoID: String(request.videoID || ""),
                        cid: String(request.cid || ""),
                        cues: Array.isArray(request.cues) ? (request.cues as SubtitleCue[]) : [],
                        sensitivity: (request.sensitivity || Config.config.localAiSensitivity) as LocalAiSensitivity,
                        windowOverlap: normalizeWindowOverlap(request.windowOverlap ?? Config.config.localAiWindowOverlap),
                        devicePreference: (request.devicePreference || Config.config.localAiDevicePreference) as LocalAiDevicePreference,
                        preferredVariant: (request.preferredVariant || Config.config.localAiPreferredVariant) as ModelVariant | "auto",
                        repo: String(request.repo || Config.config.localAiModelRepo || DEFAULT_LOCAL_AI_REPO),
                        ignoreCache: Boolean(request.ignoreCache),
                        isAutoResume: Boolean(request.isAutoResume),
                        tabId: sender?.tab?.id,
                    }),
                (message) => ({ ok: false, code: "worker-error", message })
            );
        }

        if (request.message === "localAiProbe") {
            localAiEngine
                .probe(String(request.repo || Config.config.localAiModelRepo || DEFAULT_LOCAL_AI_REPO))
                .then(callback)
                .catch((error: Error) => callback({ ok: false, message: error?.message || String(error) }));
            return true;
        }

        if (request.message === "localAiSelfTest") {
            return respondTrackedLocalAi(
                callback,
                () =>
                    localAiEngine.detect({
                        cues: [...LOCAL_AI_SELF_TEST_CUES],
                        sensitivity: (request.sensitivity || Config.config.localAiSensitivity) as LocalAiSensitivity,
                        windowOverlap: normalizeWindowOverlap(request.windowOverlap ?? Config.config.localAiWindowOverlap),
                        devicePreference: (request.devicePreference || Config.config.localAiDevicePreference) as LocalAiDevicePreference,
                        preferredVariant: (request.preferredVariant || Config.config.localAiPreferredVariant) as ModelVariant | "auto",
                        repo: String(request.repo || Config.config.localAiModelRepo || DEFAULT_LOCAL_AI_REPO),
                    }),
                (message) => ({ ok: false, code: "worker-error", message })
            );
        }

        if (request.message === "localAiBenchmark") {
            return respondTrackedLocalAi(
                callback,
                () =>
                    localAiEngine.benchmark({
                        variant: request.variant as ModelVariant,
                        device: request.device as LocalAiDevice,
                        sensitivity: (request.sensitivity || Config.config.localAiSensitivity) as LocalAiSensitivity,
                        repo: String(request.repo || Config.config.localAiModelRepo || DEFAULT_LOCAL_AI_REPO),
                    }),
                (error) => ({
                    key: `${request.variant}:${request.device}`,
                    ok: false,
                    variant: request.variant,
                    device: request.device,
                    threads: 1,
                    error,
                })
            );
        }

        if (request.message === "localAiInvalidate") {
            localAiDetectCoordinator
                .invalidate()
                .then(() => callback({ ok: true }))
                .catch((error: Error) => callback({ ok: false, error: error?.message || String(error) }));
            return true;
        }

        return false;
    });
}

/**
 * Get cache statistics for segments and video labels caches
 */
async function getCacheStatsBackground(): Promise<{ segments: CacheStats; videoLabels: CacheStats }> {
    const segmentStats = segmentsCache.getCacheStats();
    const videoLabelStats = videoLabelCache.getCacheStats();

    return {
        segments: segmentStats,
        videoLabels: videoLabelStats,
    };
}
