import Config from "../../config";
import {
    AMO_UPDATE_ENDPOINT,
    ExtensionRelease,
    ExtensionUpdateState,
    compareVersions,
    parseAmoAddon,
    parseExtensionRelease,
    parseGitHubLatestRelease,
    readUpdateState,
    releaseSource,
    updateEndpoints,
    updateInterval,
} from "../../config/extensionUpdate";
import { currentUpdateSource } from "../../config/updateSource";
import { chromeP } from "../../utils/browserApi";
import { readResponseText } from "../readResponseText";

export const EXTENSION_UPDATE_ALARM = "bsb-extension-update";
const UPDATE_REQUEST_TIMEOUT_MS = 5000;
const PROXY_MAX_BYTES = 8 * 1024;
const GITHUB_MAX_BYTES = 64 * 1024;
const AMO_MAX_BYTES = 256 * 1024;
let inFlight: Promise<ExtensionUpdateState> | null = null;

/** A repeating alarm survives idle background suspension; startup recreates it if the browser removed it. */
export function scheduleExtensionUpdate(): void {
    const interval = updateInterval(Config.config.extensionUpdateFrequency);
    const state = readUpdateState(Config.local.extensionUpdate);
    void chromeP.alarms.create(EXTENSION_UPDATE_ALARM, {
        when: Math.max(Date.now() + 60_000, Math.min(state.lastCheck, Date.now()) + interval),
        periodInMinutes: interval / 60_000,
    });
}

async function queryUpdateEndpoint(
    url: string
): Promise<{ kind: "release"; release: ExtensionRelease } | { kind: "unpublished" } | { kind: "failed" }> {
    const isGitHub = url.startsWith("https://api.github.com/");
    const isAmo = url === AMO_UPDATE_ENDPOINT;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPDATE_REQUEST_TIMEOUT_MS);
    try {
        const response = await fetch(url, {
            method: "GET",
            cache: "no-store",
            headers: {
                Accept: isGitHub ? "application/vnd.github+json" : "application/json",
            },
            signal: controller.signal,
        });
        if (response.status === 404) {
            return { kind: "unpublished" };
        }
        if (response.status !== 200 || !response.ok) {
            return { kind: "failed" };
        }
        const text = await readResponseText(response, isAmo ? AMO_MAX_BYTES : isGitHub ? GITHUB_MAX_BYTES : PROXY_MAX_BYTES);
        const parsedJson: unknown = JSON.parse(text);
        const release = isAmo
            ? parseAmoAddon(parsedJson)
            : isGitHub
                ? parseGitHubLatestRelease(parsedJson)
                : parseExtensionRelease(parsedJson);
        return release ? { kind: "release", release } : { kind: "failed" };
    } catch {
        return { kind: "failed" };
    } finally {
        clearTimeout(timer);
    }
}

async function fetchExtensionUpdate(state: ExtensionUpdateState): Promise<ExtensionUpdateState> {
    let result: ExtensionUpdateState = { ...state, status: "failed" };
    let allUnpublished = true;

    const source = currentUpdateSource();
    // A release remembered from another source (GitHub before AMO) must not outrank this one.
    const known = state.release && releaseSource(state.release) === source ? state.release : null;
    state = { ...state, release: known };
    for (const url of updateEndpoints(source)) {
        const outcome = await queryUpdateEndpoint(url);
        if (outcome.kind === "release") {
            // Mirrors or caches can lag behind a previously checked release. Never downgrade a known release.
            const latest =
                state.release && compareVersions(outcome.release.version, state.release.version) === -1
                    ? state.release
                    : outcome.release;
            result = { ...state, status: "success", release: latest };
            allUnpublished = false;
            break;
        }
        if (outcome.kind !== "unpublished") {
            allUnpublished = false;
        }
    }

    if (result.status !== "success" && allUnpublished) {
        result = { ...state, status: "unpublished" };
    }

    Config.local.extensionUpdate = result;
    return result;
}

/** Manual requests bypass the persisted interval but share any request already in progress. */
export async function checkExtensionUpdate(force = false): Promise<ExtensionUpdateState> {
    await Config.ready;
    if (inFlight) return inFlight;
    const now = Date.now();
    const state = readUpdateState(Config.local.extensionUpdate);
    if (!force && state.lastCheck > 0 && now >= state.lastCheck
        && now - state.lastCheck < updateInterval(Config.config.extensionUpdateFrequency)) return state;

    const pending: ExtensionUpdateState = { ...state, lastCheck: now, status: "checking" };
    Config.local.extensionUpdate = pending;
    inFlight = fetchExtensionUpdate(pending);
    try {
        return await inFlight;
    } finally {
        inFlight = null;
        scheduleExtensionUpdate();
    }
}

export function setupExtensionUpdates(): void {
    const refresh = async () => {
        await Config.ready;
        // Keep an alarm registered even if this background lifetime ends during the request.
        scheduleExtensionUpdate();
        await checkExtensionUpdate();
        scheduleExtensionUpdate();
    };
    const run = () => { void refresh().catch(error => console.warn("[BSB] Update check failed", error)); };
    chrome.alarms.onAlarm.addListener(alarm => {
        if (alarm.name === EXTENSION_UPDATE_ALARM) run();
    });
    chrome.runtime.onStartup.addListener(run);
    Config.configSyncListeners.push(changes => {
        if (changes.extensionUpdateChannel || changes.extensionUpdateFrequency) run();
    });
    void Config.ready.then(() => {
        const state = readUpdateState(Config.local.extensionUpdate);
        // A service worker may have stopped during a request. Do not leave a permanent busy state.
        Config.local.extensionUpdate = state.status === "checking" ? { ...state, status: "failed" } : state;
        run();
    }).catch(error => console.warn("[BSB] Update initialization failed", error));
}
