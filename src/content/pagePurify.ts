import Config from "../config";
import { PageType } from "../types";
import { addCleanupListener } from "../utils/cleanup";
import { getPageType } from "../utils/video";

const PLAYBACK_PAGE_TYPES = new Set<PageType>([
    PageType.Video,
    PageType.List,
    PageType.Festival,
    PageType.Anime,
]);

export type PurifyConfigKey =
    | "purifyHidePlayerPopups"
    | "purifyHidePlayerLinkCards"
    | "purifyHidePlayerEndingPanel"
    | "purifyHideSidebarAds"
    | "purifyHideVideoUnderBanner"
    | "purifyHideCommentAds"
    | "purifyHideRelatedVideos";

const PURIFY_ATTRIBUTES: ReadonlyArray<readonly [PurifyConfigKey, string]> = [
    ["purifyHidePlayerPopups", "data-bfd-purify-player-popups"],
    ["purifyHidePlayerLinkCards", "data-bfd-purify-player-link-cards"],
    ["purifyHidePlayerEndingPanel", "data-bfd-purify-player-ending"],
    ["purifyHideSidebarAds", "data-bfd-purify-sidebar-ads"],
    ["purifyHideVideoUnderBanner", "data-bfd-purify-under-banner"],
    ["purifyHideCommentAds", "data-bfd-purify-comment-ads"],
    ["purifyHideRelatedVideos", "data-bfd-purify-related-videos"],
];

const PURIFY_KEYS = new Set<string>(PURIFY_ATTRIBUTES.map(([key]) => key));

const COMMENT_STYLE_ATTR = "data-bfd-purify-comment-ads";
const COMMENT_SHADOW_HOST_SELECTOR = [
    "bili-comments",
    "bili-comments-header-renderer",
    "bili-comment-thread-renderer",
    "bili-comment-renderer",
    "bili-comment-replies-renderer",
    "bili-comment-reply-renderer",
    "bili-rich-text",
].join(", ");

const HEADER_NOTICE_CSS = "#notice, .notice, bili-comments-notice { display: none !important; }";
const RICH_TEXT_SEARCH_WORD_CSS = [
    'a[data-type="search"] { color: inherit !important; pointer-events: none !important; cursor: text !important; text-decoration: none !important; }',
    'a[data-type="search"] img, a[data-type="search"] svg, a[data-type="search"] i { display: none !important; }',
].join("\n");

let commentPurifyActive = false;
let documentObserver: MutationObserver | null = null;
const shadowObservers = new Map<HTMLElement, { shadow: ShadowRoot; observer: MutationObserver }>();
const injectedStyles = new Set<HTMLStyleElement>();
let syncListenerRegistered = false;

function getCommentShadowStyleText(tagName: string): string | null {
    switch (tagName.toLowerCase()) {
        case "bili-comments-header-renderer":
            return HEADER_NOTICE_CSS;
        case "bili-rich-text":
            return RICH_TEXT_SEARCH_WORD_CSS;
        default:
            return null;
    }
}

function ensureShadowStyle(host: HTMLElement, shadow: ShadowRoot): void {
    const cssText = getCommentShadowStyleText(host.tagName);
    if (!cssText) return;

    let style = shadow.querySelector<HTMLStyleElement>(`style[${COMMENT_STYLE_ATTR}="1"]`);
    if (!style) {
        style = document.createElement("style");
        style.setAttribute(COMMENT_STYLE_ATTR, "1");
        shadow.appendChild(style);
    }
    if (style.textContent !== cssText) {
        style.textContent = cssText;
    }
    injectedStyles.add(style);
}

function observeCommentTree(root: Document | ShadowRoot): void {
    for (const host of root.querySelectorAll<HTMLElement>(COMMENT_SHADOW_HOST_SELECTOR)) {
        const shadow = host.shadowRoot;
        if (!shadow) continue;

        ensureShadowStyle(host, shadow);

        const existing = shadowObservers.get(host);
        if (existing?.shadow !== shadow) {
            existing?.observer.disconnect();
            const observer = new MutationObserver(() => {
                if (commentPurifyActive) {
                    observeCommentTree(shadow);
                }
            });
            observer.observe(shadow, { childList: true, subtree: true });
            shadowObservers.set(host, { shadow, observer });
        }

        observeCommentTree(shadow);
    }
}

function pruneDisconnectedShadowObservers(): void {
    for (const [host, entry] of shadowObservers) {
        if (!host.isConnected) {
            entry.observer.disconnect();
            shadowObservers.delete(host);
        }
    }
    for (const style of injectedStyles) {
        if (!style.isConnected) {
            injectedStyles.delete(style);
        }
    }
}

function scanCommentShadows(): void {
    if (!commentPurifyActive) return;
    pruneDisconnectedShadowObservers();
    observeCommentTree(document);
}

function enableCommentPurify(): void {
    if (!commentPurifyActive) {
        commentPurifyActive = true;
        if (!documentObserver) {
            documentObserver = new MutationObserver(() => {
                scanCommentShadows();
            });
            if (document.documentElement) {
                documentObserver.observe(document.documentElement, { childList: true, subtree: true });
            }
        }
    }
    scanCommentShadows();
}

function disableCommentPurify(): void {
    commentPurifyActive = false;
    documentObserver?.disconnect();
    documentObserver = null;

    for (const entry of shadowObservers.values()) {
        entry.observer.disconnect();
    }
    shadowObservers.clear();

    for (const style of injectedStyles) {
        style.remove();
    }
    injectedStyles.clear();
}

function clearPurifyAttributes(): void {
    const root = document.documentElement;
    if (!root) return;
    for (const [, attr] of PURIFY_ATTRIBUTES) {
        root.removeAttribute(attr);
    }
}

export function applyPagePurify(pageType?: PageType): void {
    const root = document.documentElement;
    if (!root) return;

    const resolvedPageType = pageType ?? getPageType();
    if (!PLAYBACK_PAGE_TYPES.has(resolvedPageType)) {
        clearPurifyAttributes();
        disableCommentPurify();
        return;
    }

    const config = Config.config;
    for (const [key, attr] of PURIFY_ATTRIBUTES) {
        if (config?.[key]) {
            root.setAttribute(attr, "1");
        } else {
            root.removeAttribute(attr);
        }
    }

    if (config?.purifyHideCommentAds) {
        enableCommentPurify();
    } else {
        disableCommentPurify();
    }
}

function onConfigSync(changes: Record<string, unknown>): void {
    if (Object.keys(changes).some((key) => PURIFY_KEYS.has(key))) {
        applyPagePurify();
    }
}

export function registerPagePurify(): void {
    applyPagePurify();

    if (!syncListenerRegistered) {
        Config.configSyncListeners.push(onConfigSync);
        syncListenerRegistered = true;
    }

    addCleanupListener(() => {
        clearPurifyAttributes();
        disableCommentPurify();
        if (syncListenerRegistered) {
            const idx = Config.configSyncListeners.indexOf(onConfigSync);
            if (idx !== -1) {
                Config.configSyncListeners.splice(idx, 1);
            }
            syncListenerRegistered = false;
        }
    });
}
