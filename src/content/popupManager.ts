import { getContentApp } from "./app";
import { CONTENT_EVENTS } from "./app/events";

let popup: HTMLDivElement = null;
let observer: MutationObserver = null;
let popupFrameMessageCleanup: (() => void) | null = null;
let initialised = false;
let closingPopup: HTMLDivElement = null;
let closingPopupTimer: number | null = null;

export function registerPopupManager(): void {
    const app = getContentApp();
    app.commands.register("popup/openInfoMenu", openInfoMenu);
    app.commands.register("popup/closeInfoMenu", (options) => {
        if (!options || !options.onlyOverlay || popup?.classList.contains("sb-popup-floating")) closeInfoMenu();
    });
    app.bus.on(CONTENT_EVENTS.VIDEO_RESET_REQUESTED, closeInfoMenu);
}

export function handlePopupInfoRequest(updating: boolean): void {
    // A new popup's initial request closes an already-initialised embedded popup.
    if (!updating && initialised && popup?.isConnected) closeInfoMenu();
    initialised = true;
}

function openInfoMenu(): void {
    if (popup) return;
    finishPopupClose();
    initialised = false;
    popup = document.createElement("div");
    popup.id = "sponsorBlockPopupContainer";
    popup.classList.add("sb-popup-floating", "sb-popup-loading");
    popup.setAttribute("aria-hidden", "true");
    popup.inert = true;
    const popupContainer = popup;

    const frame = document.createElement("iframe");
    frame.width = "374";
    frame.style.height = "150px";
    frame.style.border = "0";
    frame.style.borderRadius = "6px";
    popup.appendChild(frame);
    popupFrameMessageCleanup = listenForPopupFrameSize(frame, popupContainer);
    frame.addEventListener("load", () => {
        if (popup !== popupContainer || !frame.isConnected) return;
        frame.contentWindow.postMessage("", "*");
        const stylusStyle = document.querySelector(".stylus");
        if (stylusStyle) {
            frame.contentWindow.postMessage({ type: "style", css: stylusStyle.textContent }, "*");
        }
    });
    frame.src = chrome.runtime.getURL("popup.html");
    updateHost();
    observer = new MutationObserver(() => {
        if (popup && !popup.isConnected) updateHost();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    document.addEventListener("fullscreenchange", updateHost);
}

function updateHost(): void {
    if (!popup) return;
    const fullscreen = document.fullscreenElement as HTMLElement | null;
    const player = document.querySelector<HTMLElement>(".bpx-player-container");
    const fullscreenPlayer = fullscreen?.isConnected && !(fullscreen instanceof HTMLVideoElement) && player &&
        (player.contains(fullscreen) || fullscreen.contains(player));
    const host = fullscreenPlayer ? fullscreen : document.documentElement;
    if (popup.parentElement === host) return;

    // Preserve iframe state where supported; detached hosts require a reload.
    const movableHost = host as HTMLElement & { moveBefore?: (node: Node, child: Node | null) => void };
    if (popup.isConnected && movableHost.moveBefore) {
        movableHost.moveBefore(popup, host.firstChild);
    } else {
        initialised = false;
        host.prepend(popup);
    }
}

function closeInfoMenu(): void {
    if (!popup) return;
    observer?.disconnect();
    observer = null;
    popupFrameMessageCleanup?.();
    popupFrameMessageCleanup = null;
    document.removeEventListener("fullscreenchange", updateHost);
    const closing = popup;
    popup = null;
    initialised = false;
    if (
        closing.classList.contains("sb-popup-loading") ||
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
        closing.remove();
    } else {
        closingPopup = closing;
        closing.classList.add("sb-popup-exiting");
        closing.addEventListener("animationend", finishPopupClose, { once: true });
        closingPopupTimer = window.setTimeout(finishPopupClose, 500);
    }
    window.dispatchEvent(new Event("closePopupMenu"));
    getContentApp().bus.emit(CONTENT_EVENTS.UI_POPUP_CLOSED, {}, { source: "popupManager.closeInfoMenu" });
}

function listenForPopupFrameSize(frame: HTMLIFrameElement, popupContainer: HTMLDivElement): () => void {
    const extensionOrigin = new URL(chrome.runtime.getURL("popup.html")).origin;
    let contentHeight = 150;
    let hasReportedSize = false;

    const updateFrameHeight = () => {
        if (popup !== popupContainer || !frame.isConnected) return;

        const maxHeight = Math.max(1, Math.min(598, window.innerHeight - 26));
        frame.style.height = `${Math.ceil(Math.min(contentHeight, maxHeight))}px`;
    };

    const onMessage = (event: MessageEvent) => {
        if (event.origin !== extensionOrigin || event.source !== frame.contentWindow) return;
        if (event.data?.type !== "SB_POPUP_RESIZE") return;

        const height = event.data.height;
        if (typeof height !== "number" || !Number.isFinite(height) || height < 1 || height > 10000) return;
        contentHeight = Math.ceil(height);
        const isFirstSize = !hasReportedSize;
        hasReportedSize = true;

        const borderColor = event.data.borderColor;
        if (typeof borderColor === "string" && CSS.supports("color", borderColor)) {
            frame.style.border = `1px solid ${borderColor}`;
        }

        updateFrameHeight();
        if (isFirstSize && popup === popupContainer) {
            popupContainer.removeAttribute("aria-hidden");
            popupContainer.inert = false;
            popupContainer.classList.remove("sb-popup-loading");
        }
    };

    window.addEventListener("message", onMessage);
    window.addEventListener("resize", updateFrameHeight);
    updateFrameHeight();

    return () => {
        window.removeEventListener("message", onMessage);
        window.removeEventListener("resize", updateFrameHeight);
    };
}

function finishPopupClose(event?: AnimationEvent): void {
    if (event && (event.target !== closingPopup || event.animationName !== "sb-popup-exit")) return;
    if (closingPopupTimer !== null) window.clearTimeout(closingPopupTimer);
    closingPopupTimer = null;
    closingPopup?.removeEventListener("animationend", finishPopupClose);
    closingPopup?.remove();
    closingPopup = null;
}
