import Config from "../../config";
import { ExtensionUpdateState, compareVersions, parseExtensionRelease, readUpdateState, updateInterval } from "../../config/extensionUpdate";
import { chromeP } from "../../utils/browserApi";
import { callAPI } from "../background-request-proxy";

export const EXTENSION_UPDATE_ALARM = "bsb-extension-update";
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

async function fetchExtensionUpdate(state: ExtensionUpdateState): Promise<ExtensionUpdateState> {
    let result: ExtensionUpdateState = { ...state, status: "failed" };
    try {
        const response = await callAPI("GET", "/api/update", { channel: "stable" }, false, {}, {
            httpsOnly: true, retry: true, recordFailure: false, switchOnRetrySuccess: false,
            timeoutMs: 5000, maxResponseBytes: 8 * 1024,
            validateResponse: response => {
                if (response.status === 404) return true;
                if (response.status !== 200 || !response.ok) return false;
                try { return Boolean(parseExtensionRelease(JSON.parse(response.responseText))); }
                catch { return false; }
            },
        });
        if (response.status === 404) {
            result.status = "unpublished";
        } else if (response.status === 200 && response.ok) {
            const release = parseExtensionRelease(JSON.parse(response.responseText));
            if (release) {
                // Mirrors can lag behind a previously checked node. Never downgrade a known release.
                const latest = state.release && compareVersions(release.version, state.release.version) === -1
                    ? state.release : release;
                result = { ...state, status: "success", release: latest };
            }
        }
    } catch {
        // Retain only validated cache, and keep failures distinct from successful checks.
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
