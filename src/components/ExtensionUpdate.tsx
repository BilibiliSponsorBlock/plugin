import * as React from "react";
import Config from "../config";
import { availableExtensionRelease, normalizeUpdateFrequency, readUpdateState, updateStatusMessage } from "../config/extensionUpdate";

export default function ExtensionUpdate({ compact = false }: { compact?: boolean }): JSX.Element {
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
    const release = availableExtensionRelease(state, currentVersion);
    const message = (key: string) => chrome.i18n.getMessage(key);
    const download = release && <a id="extension-update-download" href={release.releaseUrl} target="_blank" rel="noopener noreferrer">
        {message("extensionUpdateDownload")} ({release.version})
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

    return <>
        <h3 id="extension-update-heading">{message("extensionUpdateTitle")}</h3>
        <div className="extension-update-description">
            <div className="small-description">{message("extensionUpdateDescription")}</div>
        </div>
        <div className="extension-update-row">
            <label className="optionLabel" htmlFor="extension-update-channel">{message("extensionUpdateChannel")}</label>
            <select id="extension-update-channel" className="optionsSelector" value="stable"
                onChange={() => { Config.config.extensionUpdateChannel = "stable"; }}>
                <option value="stable">{message("extensionUpdateStable")}</option>
            </select>
        </div>
        <div className="extension-update-row">
            <label className="optionLabel" htmlFor="extension-update-frequency">{message("extensionUpdateFrequency")}</label>
            <select id="extension-update-frequency" className="optionsSelector" value={normalizeUpdateFrequency(Config.config.extensionUpdateFrequency)}
                onChange={event => {
                    Config.config.extensionUpdateFrequency = normalizeUpdateFrequency(event.target.value);
                    refresh();
                }}>
                <option value="daily">{message("extensionUpdateDaily")}</option>
                <option value="weekly">{message("extensionUpdateWeekly")}</option>
                <option value="monthly">{message("extensionUpdateMonthly")}</option>
            </select>
        </div>
        <div className="extension-update-row">
            <span className="optionLabel">{message("extensionUpdateInstalled")}</span>
            <span id="extension-update-installed">{currentVersion}</span>
        </div>
        <div className="extension-update-row">
            <span className="optionLabel">{message("extensionUpdateLatest")}</span>
            <span id="extension-update-latest">{state.release?.version ?? message("extensionUpdateUnknown")}</span>
        </div>
        <div className="extension-update-row">
            <span className="optionLabel">{message("extensionUpdateLastCheck")}</span>
            <span id="extension-update-last-check">{state.lastCheck ? new Date(state.lastCheck).toLocaleString() : message("extensionUpdateNever")}</span>
        </div>
        <div>
            <div className="extension-update-actions">
                <button id="extension-update-check" className="option-button" type="button"
                    disabled={busy || state.status === "checking"} onClick={() => void check()}>
                    {message("extensionUpdateCheck")}
                </button>
                {download}
            </div>
            <div id="extension-update-status" className="small-description" role="status" aria-live="polite">
                {message(busy ? "extensionUpdateChecking" : requestFailed ? "extensionUpdateFailed" : updateStatusMessage(state, currentVersion))}
            </div>
        </div>
    </>;
}
