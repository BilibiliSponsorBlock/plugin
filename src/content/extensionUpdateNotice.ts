import Config from "../config";
import { availableExtensionRelease, ExtensionRelease, parseExtensionRelease } from "../config/extensionUpdate";
import { isExtensionUpdatePlaybackUrl, readExtensionUpdateNotices, updateNoticeVersionKey } from "../config/extensionUpdateNotice";
import { addCleanupListener } from "../utils/cleanup";
import { getVideo, getVideoID } from "../utils/video";
import { getContentApp } from "./app";
import { CONTENT_EVENTS } from "./app/events";
import { getPageLoaded } from "./state";

/** Page-level notice, independent of skip notices and their playback countdowns. */
export function registerExtensionUpdateNotice(): void {
    let disposed = false;
    let pending = false;
    let notice: HTMLElement | null = null;
    let granted: ExtensionRelease | null = null;
    let layoutFrame = 0;
    let routeTimer: ReturnType<typeof setTimeout>;
    let midnightTimer: ReturnType<typeof setTimeout>;
    const installedVersion = chrome.runtime.getManifest().version;
    const send = <T>(message: string, version: string) => new Promise<T | null>(resolve => {
        chrome.runtime.sendMessage({ message, version }, (response: T) => {
            resolve(chrome.runtime.lastError ? null : response);
        });
    });
    const eligible = () => !disposed && document.visibilityState === "visible" && window.top === window
        && !document.fullscreenElement
        && isExtensionUpdatePlaybackUrl(location.href) && getPageLoaded() && Boolean(getVideoID())
        && getVideo()?.isConnected && getVideo().readyState >= HTMLMediaElement.HAVE_METADATA;
    const release = () => availableExtensionRelease(Config.local.extensionUpdate, installedVersion);
    const remove = () => {
        notice?.remove();
        notice = null;
        granted = null;
    };

    const layout = () => {
        layoutFrame = 0;
        if (!notice) return;
        notice.hidden = !eligible() || Boolean(document.fullscreenElement);
        if (notice.hidden) return;
        const margin = 16;
        notice.style.bottom = `${margin}px`;
        const box = notice.getBoundingClientRect();
        let bottom = window.innerHeight - margin;
        // Respect existing skip cards and Bilibili's controls, including narrow/web-fullscreen layouts.
        const obstacles = Array.from(document.querySelectorAll<HTMLElement>(
            ".sponsorSkipNoticeParent, .sponsorSkipStack, .bpx-player-control-bottom, .bpx-player-control-bottom-left, .bpx-player-control-bottom-right, .bpx-player-progress"
        )).filter(node => getComputedStyle(node).visibility !== "hidden" && getComputedStyle(node).display !== "none")
            .map(node => node.getBoundingClientRect()).sort((a, b) => b.bottom - a.bottom);
        for (const obstacle of obstacles) {
            if (obstacle.width && obstacle.height && box.left < obstacle.right && box.right > obstacle.left
                && bottom > obstacle.top && bottom - box.height < obstacle.bottom) bottom = obstacle.top - margin;
        }
        notice.style.bottom = `${window.innerHeight - bottom}px`;
        // Fullscreen/short windows may leave no room; retain this granted notice without claiming again.
        notice.hidden = bottom - box.height < margin;
    };
    const scheduleLayout = () => { if (!layoutFrame) layoutFrame = requestAnimationFrame(layout); };

    const render = (update: ExtensionRelease) => {
        granted = update;
        const element = document.createElement("section");
        element.id = "bsb-extension-update-notice";
        element.className = "bsbExtensionUpdateNotice sponsorSkipNoticeTableContainer";
        element.setAttribute("role", "status");
        element.setAttribute("aria-live", "polite");
        const title = document.createElement("strong");
        title.id = "bsb-extension-update-title";
        title.textContent = chrome.i18n.getMessage("extensionUpdateNoticeTitle", update.version);
        element.setAttribute("aria-labelledby", title.id);
        const close = document.createElement("button");
        close.type = "button";
        close.className = "bsbExtensionUpdateClose";
        close.dataset.action = "close";
        close.setAttribute("aria-label", chrome.i18n.getMessage("close"));
        close.textContent = "×";
        close.addEventListener("click", remove);
        const description = document.createElement("p");
        description.textContent = chrome.i18n.getMessage("extensionUpdateNoticeDescription");
        const actions = document.createElement("div");
        actions.className = "bsbExtensionUpdateActions";
        const download = document.createElement("a");
        download.className = "sponsorSkipNoticeButton";
        download.textContent = chrome.i18n.getMessage("extensionUpdateDownload");
        download.href = update.releaseUrl;
        download.target = "_blank";
        download.rel = "noopener noreferrer";
        const ignore = document.createElement("button");
        ignore.type = "button";
        ignore.className = "sponsorSkipNoticeButton";
        ignore.dataset.action = "ignore";
        ignore.textContent = chrome.i18n.getMessage("extensionUpdateNoticeIgnore");
        ignore.addEventListener("click", () => {
            ignore.disabled = true;
            void send<{ ignored?: boolean }>("ignoreExtensionUpdateNotice", update.version)
                .then(result => {
                    if (result?.ignored && granted?.version === update.version) remove();
                }).catch(() => undefined).finally(() => { ignore.disabled = false; });
        });
        actions.append(download, ignore);
        element.append(title, close, description, actions);
        notice = element;
        document.body.append(element);
        layout();
    };

    const refresh = async () => {
        const update = release();
        if (granted && (update?.version !== granted.version
            || readExtensionUpdateNotices(Config.local.extensionUpdateNotices)[updateNoticeVersionKey(granted.version)!]?.ignored)) remove();
        if (notice) { layout(); return; }
        if (pending || !eligible() || !update) return;
        pending = true;
        try {
            const response = parseExtensionRelease(await send("claimExtensionUpdateNotice", update.version));
            if (!disposed && response?.version === update.version && release()?.version === response.version) render(response);
        } catch {
            // Background restarts/storage failures should not interrupt playback.
        } finally {
            pending = false;
            if (!disposed && release()?.version !== update.version) run();
        }
    };
    const run = () => { void refresh(); };
    const onStorage = (changes: Record<string, chrome.storage.StorageChange>) => {
        if (changes.extensionUpdate || changes.extensionUpdateNotices) run();
    };
    const confirm = (request: { message?: string; version?: unknown }, _sender: chrome.runtime.MessageSender, respond: (ready: boolean) => void) => {
        if (request.message === "confirmExtensionUpdateNotice") respond(Boolean(eligible() && release()?.version === request.version));
    };
    chrome.runtime.onMessage.addListener(confirm);
    Config.configLocalListeners.push(onStorage);
    const off = [CONTENT_EVENTS.APP_PAGE_READY, CONTENT_EVENTS.VIDEO_ID_CHANGED,
        CONTENT_EVENTS.VIDEO_ELEMENT_CHANGED, CONTENT_EVENTS.PLAYER_VIDEO_READY, CONTENT_EVENTS.PLAYER_UI_READY]
        .map(event => getContentApp().bus.on(event, run));
    off.push(getContentApp().bus.on(CONTENT_EVENTS.PAGE_CONTEXT_CHANGED, ({ url }) => {
        // Navigation API announces destinations before location.href is committed.
        if (notice && !isExtensionUpdatePlaybackUrl(url)) notice.hidden = true;
        clearTimeout(routeTimer);
        routeTimer = setTimeout(run, 0);
    }));
    document.addEventListener("visibilitychange", run);
    document.addEventListener("fullscreenchange", run);
    window.addEventListener("resize", scheduleLayout);
    window.addEventListener("scroll", scheduleLayout, true);
    const observer = new MutationObserver(records => {
        if (notice && records.some(record => record.target !== notice && !notice.contains(record.target))) scheduleLayout();
    });
    // document.body does not exist yet when init runs at document_start; the root
    // element is always present and subtree covers every later body mutation.
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style"] });
    const nextDay = () => {
        const midnight = new Date();
        midnight.setHours(24, 0, 0, 0);
        midnightTimer = setTimeout(() => { run(); nextDay(); }, midnight.getTime() - Date.now() + 100);
    };
    nextDay();
    run();
    addCleanupListener(() => {
        disposed = true;
        remove();
        off.forEach(unsubscribe => unsubscribe());
        Config.configLocalListeners = Config.configLocalListeners.filter(listener => listener !== onStorage);
        chrome.runtime.onMessage.removeListener(confirm);
        document.removeEventListener("visibilitychange", run);
        document.removeEventListener("fullscreenchange", run);
        window.removeEventListener("resize", scheduleLayout);
        window.removeEventListener("scroll", scheduleLayout, true);
        observer.disconnect();
        cancelAnimationFrame(layoutFrame);
        clearTimeout(midnightTimer);
        clearTimeout(routeTimer);
    });
}
