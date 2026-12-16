import * as React from "react";
import { createRoot, Root } from "react-dom/client";
import PlayerButtonComponent from "../components/playerButtons/PlayerButtonComponent";
import Config from "../config";
import { DouyinPlayback, getDouyinRightControls } from "./player";

interface ButtonState {
    hasDraft: boolean;
    recording: boolean;
    canSubmit: boolean;
    submitting: boolean;
}

interface ButtonActions {
    openPanel: () => void;
    toggleCapture: () => void;
    cancelCapture: () => void;
    reviewDraft: () => void;
    confirmClear: () => void;
}

export function createDouyinPlayerButtons(playback: DouyinPlayback, actions: ButtonActions) {
    const doc = playback.player.ownerDocument;
    const group = doc.createElement("div");
    group.setAttribute("data-bsb-douyin-player-buttons", "");
    const shadow = group.attachShadow({ mode: "open" });
    const style = doc.createElement("style");
    style.textContent = `
        :host { display: inline-flex; flex: 0 0 auto; align-items: center; position: relative; }
        :host([hidden]) { display: none; }
        .buttons { display: inline-flex; align-items: center; }
        .playerButton { border: 0; background: transparent; padding: 0; width: clamp(26px, 2.5vw, 34px);
            height: 32px; position: relative; cursor: pointer; vertical-align: middle; color: #fff; }
        .playerButton:disabled { opacity: .45; cursor: default; }
        .playerButtonImage { width: 22px; height: 22px; object-fit: contain; vertical-align: middle; opacity: .9; }
        .playerButton:hover .playerButtonImage { opacity: 1; }
        .playerButtonTooltip { position: absolute; bottom: calc(100% + 8px); left: 50%; transform: translateX(-50%);
            opacity: 0; pointer-events: none; white-space: nowrap; border-radius: 4px; padding: 6px 8px;
            color: #fff; background: #17191e; font: 12px/1.5 system-ui, sans-serif; z-index: 2; }
        .playerButton:hover .playerButtonTooltip, .playerButton:focus-visible .playerButtonTooltip {
            opacity: 1; transition: opacity .15s ease;
        }
        .status { position: absolute; bottom: calc(100% + 10px); right: 0; min-width: 110px;
            width: max-content; max-width: min(280px, 55vw); pointer-events: none; border-radius: 4px;
            padding: 6px 8px; color: #fff; background: #17191e; font: 12px/1.5 system-ui, sans-serif; z-index: 1; }
    `;
    const buttons = doc.createElement("div");
    buttons.className = "buttons";
    const status = doc.createElement("span");
    status.className = "status";
    status.setAttribute("role", "status");
    status.hidden = true;
    shadow.append(style, buttons, status);
    group.addEventListener("click", (event) => event.stopPropagation());

    let disposed = false;
    let root: Root | null = null;
    let noticeTimer: ReturnType<typeof setTimeout>;
    let state: ButtonState = { hasDraft: false, recording: false, canSubmit: false, submitting: false };

    function render(): void {
        if (!root) return;
        const config = Config.config;
        group.hidden = config.hideVideoPlayerControls;
        root.render(<>
            <PlayerButtonComponent baseID="douyinInfo" title="openPopup"
                imageName="PlayerInfoIconSponsorBlocker.svg" show={!config.hideInfoButtonPlayerControls} onClick={actions.openPanel} />
            <PlayerButtonComponent baseID="douyinReview" title="OpenSubmissionMenu"
                imageName="PlayerUploadIconSponsorBlocker.svg" show={state.hasDraft && !config.hideUploadButtonPlayerControls}
                disabled={!state.canSubmit} onClick={actions.reviewDraft} />
            <PlayerButtonComponent baseID="douyinDelete" title="clearTimes"
                imageName="PlayerDeleteIconSponsorBlocker.svg"
                show={state.hasDraft && !state.recording && !config.hideUploadButtonPlayerControls}
                disabled={state.submitting} onClick={actions.confirmClear} />
            <PlayerButtonComponent baseID="douyinCancel" title="sponsorCancel"
                imageName="PlayerCancelSegmentIconSponsorBlocker.svg" show={state.recording} onClick={actions.cancelCapture} />
            <PlayerButtonComponent baseID="douyinCapture" title={state.recording ? "sponsorEnd" : "sponsorStart"}
                imageName={state.recording ? "PlayerStopIconSponsorBlocker.svg" : "PlayerStartIconSponsorBlocker.svg"}
                disabled={state.submitting} onClick={actions.toggleCapture} />
        </>);
    }

    function mount(): void {
        if (disposed || !Config.config) return;
        const controls = getDouyinRightControls(playback);
        if (!controls) return;
        if (group.parentElement !== controls) controls.prepend(group);
        if (!root) {
            root = createRoot(buttons);
            render();
        }
    }

    const configChanged: typeof Config.configSyncListeners[number] = (changes) => {
        if (Object.keys(changes).some((key) => ["hideVideoPlayerControls", "hideUploadButtonPlayerControls",
            "hideInfoButtonPlayerControls", "showNewIcon"].includes(key))) render();
    };
    Config.configSyncListeners.push(configChanged);
    void Config.ready.then(mount);

    return {
        mount,
        update(next: ButtonState): void {
            if (next.hasDraft === state.hasDraft && next.recording === state.recording &&
                next.canSubmit === state.canSubmit && next.submitting === state.submitting) return;
            state = next;
            render();
        },
        announce(text: string): void {
            clearTimeout(noticeTimer);
            status.textContent = text;
            status.hidden = false;
            noticeTimer = setTimeout(() => { status.hidden = true; }, 3200);
        },
        dispose(): void {
            disposed = true;
            clearTimeout(noticeTimer);
            const index = Config.configSyncListeners.indexOf(configChanged);
            if (index >= 0) Config.configSyncListeners.splice(index, 1);
            root?.unmount();
            group.remove();
        },
    };
}
