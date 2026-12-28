import * as React from "react";
import Config from "../config";
import {
    availableExtensionRelease, normalizeUpdateFrequency, readUpdateState, releaseSource, updateStatusMessage,
} from "../config/extensionUpdate";
import { currentUpdateSource, extensionUpdateCheckEnabled } from "../config/updateSource";

export default function ExtensionUpdate(props: { compact?: boolean }): React.JSX.Element {
    if (!extensionUpdateCheckEnabled()) return null;
    return <ExtensionUpdateContent {...props} />;
}

function ExtensionUpdateContent({ compact = false }: { compact?: boolean }): React.JSX.Element {
    const [, refresh] = React.useReducer(value => value + 1, 0);
    const [busy, setBusy] = React.useState(false);
    const [requestFailed, setRequestFailed] = React.useState(false);
    React.useEffect(() => {
        const changed = () => {
            setRequestFailed(false);
            refresh();
        };
        Config.configLocalListeners.push(changed);
        Config.configSyncListeners.push(changed);
        return () => {
            Config.configLocalListeners = Config.configLocalListeners.filter(listener => listener !== changed);
            Config.configSyncListeners = Config.configSyncListeners.filter(listener => listener !== changed);
        };
    }, []);
    const currentVersion = chrome.runtime.getManifest().version;
    const state = readUpdateState(Config.local?.extensionUpdate);
    const source = currentUpdateSource();
    const release = availableExtensionRelease(state, currentVersion, source);
    const latestVersion = state.release && releaseSource(state.release) === source ? state.release.version : null;
    const message = (key: string) => chrome.i18n.getMessage(key);
    const download = release && <a id="extension-update-download" href={release.releaseUrl} target="_blank" rel="noopener noreferrer">
        {message(source === "amo" ? "extensionUpdateOpenStore" : "extensionUpdateDownload")} ({release.version})
    </a>;
    if (compact) return release ? <div className="extension-update-notice" role="status">
        <span>{message("extensionUpdateAvailable")} </span>{download}
    </div> : null;

    async function check(): Promise<void> {
        setBusy(true);
        setRequestFailed(false);
        try {
            const responded = await new Promise<boolean>(resolve => {
                chrome.runtime.sendMessage({ message: "checkExtensionUpdate" }, response => {
                    resolve(!chrome.runtime.lastError && Boolean(response) && response.status !== "failed");
                });
            });
            if (!responded) setRequestFailed(true);
        } catch {
            setRequestFailed(true);
        } finally {
            setBusy(false);
        }
    }

    return <section className="extension-update-settings" aria-labelledby="extension-update-heading">
        <h3 id="extension-update-heading">{message("extensionUpdateTitle")}</h3>
        <p className="small-description">{message("extensionUpdateDescription")}</p>
        <p><label htmlFor="extension-update-channel">{message("extensionUpdateChannel")} </label>
            <select id="extension-update-channel" value="stable" onChange={() => { Config.config.extensionUpdateChannel = "stable"; }}>
                <option value="stable">{message("extensionUpdateStable")}</option>
            </select>
        </p>
        <p><label htmlFor="extension-update-frequency">{message("extensionUpdateFrequency")} </label>
            <select id="extension-update-frequency" value={normalizeUpdateFrequency(Config.config.extensionUpdateFrequency)}
                onChange={event => {
                    Config.config.extensionUpdateFrequency = normalizeUpdateFrequency(event.target.value);
                    refresh();
                }}>
                <option value="daily">{message("extensionUpdateDaily")}</option>
                <option value="weekly">{message("extensionUpdateWeekly")}</option>
                <option value="monthly">{message("extensionUpdateMonthly")}</option>
            </select>
        </p>
        <p>{message("extensionUpdateInstalled")}: <span id="extension-update-installed">{currentVersion}</span></p>
        <p>{message("extensionUpdateLatest")}: <span id="extension-update-latest">{latestVersion ?? message("extensionUpdateUnknown")}</span></p>
        <p>{message("extensionUpdateLastCheck")}: <span id="extension-update-last-check">
            {state.lastCheck ? new Date(state.lastCheck).toLocaleString() : message("extensionUpdateNever")}
        </span></p>
        <p id="extension-update-status" role="status" aria-live="polite">{message(busy ? "extensionUpdateChecking"
            : requestFailed ? "extensionUpdateFailed" : updateStatusMessage(state, currentVersion, source))}</p>
        <button id="extension-update-check" className="option-button" disabled={busy || state.status === "checking"} onClick={() => void check()}>
            {message("extensionUpdateCheck")}
        </button>
        {download && <p>{download}</p>}
    </section>;
}
