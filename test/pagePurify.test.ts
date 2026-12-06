/** @jest-environment jsdom */
import { PageType } from "../src/types";

const cleanupCallbacks: Array<() => void> = [];
let mockCurrentPageType = PageType.Video;

jest.mock("../src/utils/", () => ({ isFirefox: () => false }));
jest.mock("../src/utils/video", () => ({
    getPageType: () => mockCurrentPageType,
}));
jest.mock("../src/utils/cleanup", () => ({
    addCleanupListener: (cb: () => void) => {
        cleanupCallbacks.push(cb);
    },
}));

const globalScope = globalThis as unknown as {
    chrome?: unknown;
};

globalScope.chrome = {
    runtime: { id: "test-extension-id" },
    storage: {
        onChanged: { addListener: jest.fn() },
        sync: {
            get: (_keys: unknown, cb: (result: Record<string, unknown>) => void) => cb({}),
            set: (_items: unknown, cb?: () => void) => cb?.(),
            remove: (_keys: unknown, cb?: () => void) => cb?.(),
        },
        local: {
            get: (_keys: unknown, cb: (result: Record<string, unknown>) => void) => cb({}),
            set: (_items: unknown, cb?: () => void) => cb?.(),
            remove: (_keys: unknown, cb?: () => void) => cb?.(),
        },
    },
};

// eslint-disable-next-line @typescript-eslint/no-var-requires
const Config = require("../src/config").default;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { applyPagePurify, registerPagePurify } = require("../src/content/pagePurify") as typeof import("../src/content/pagePurify");

const PURIFY_ATTRS = [
    "data-bfd-purify-player-popups",
    "data-bfd-purify-player-link-cards",
    "data-bfd-purify-player-ending",
    "data-bfd-purify-sidebar-ads",
    "data-bfd-purify-under-banner",
    "data-bfd-purify-comment-ads",
    "data-bfd-purify-related-videos",
] as const;

function resetPurifyConfig(): void {
    if (!Config.config) {
        Config.config = { ...Config.syncDefaults };
    }
    Config.config.purifyHidePlayerPopups = false;
    Config.config.purifyHidePlayerLinkCards = false;
    Config.config.purifyHidePlayerEndingPanel = false;
    Config.config.purifyHideSidebarAds = false;
    Config.config.purifyHideVideoUnderBanner = false;
    Config.config.purifyHideCommentAds = false;
    Config.config.purifyHideRelatedVideos = false;
}

describe("pagePurify", () => {
    beforeAll(async () => {
        await Config.ready;
    });

    beforeEach(() => {
        mockCurrentPageType = PageType.Video;
        resetPurifyConfig();
        document.body.innerHTML = "";
        for (const attr of PURIFY_ATTRS) {
            document.documentElement.removeAttribute(attr);
        }
    });

    afterEach(() => {
        while (cleanupCallbacks.length > 0) {
            cleanupCallbacks.pop()?.();
        }
        document.body.innerHTML = "";
        for (const attr of PURIFY_ATTRS) {
            document.documentElement.removeAttribute(attr);
        }
    });

    it("defaults all 7 playback purify flags to false in Config.syncDefaults", () => {
        expect(Config.syncDefaults.purifyHidePlayerPopups).toBe(false);
        expect(Config.syncDefaults.purifyHidePlayerLinkCards).toBe(false);
        expect(Config.syncDefaults.purifyHidePlayerEndingPanel).toBe(false);
        expect(Config.syncDefaults.purifyHideSidebarAds).toBe(false);
        expect(Config.syncDefaults.purifyHideVideoUnderBanner).toBe(false);
        expect(Config.syncDefaults.purifyHideCommentAds).toBe(false);
        expect(Config.syncDefaults.purifyHideRelatedVideos).toBe(false);
    });

    it("sets and clears exact html attributes only on playback pages", () => {
        applyPagePurify(PageType.Video);
        for (const attr of PURIFY_ATTRS) {
            expect(document.documentElement.hasAttribute(attr)).toBe(false);
        }

        Config.config.purifyHidePlayerPopups = true;
        Config.config.purifyHidePlayerLinkCards = true;
        Config.config.purifyHidePlayerEndingPanel = true;
        Config.config.purifyHideSidebarAds = true;
        Config.config.purifyHideVideoUnderBanner = true;
        Config.config.purifyHideCommentAds = true;
        Config.config.purifyHideRelatedVideos = true;

        applyPagePurify(PageType.Video);
        for (const attr of PURIFY_ATTRS) {
            expect(document.documentElement.getAttribute(attr)).toBe("1");
        }

        for (const nonPlayback of [PageType.Main, PageType.Search, PageType.Dynamic, PageType.Channel]) {
            applyPagePurify(nonPlayback);
            for (const attr of PURIFY_ATTRS) {
                expect(document.documentElement.hasAttribute(attr)).toBe(false);
            }
        }

        applyPagePurify(PageType.Anime);
        expect(document.documentElement.getAttribute("data-bfd-purify-related-videos")).toBe("1");

        Config.config.purifyHideRelatedVideos = false;
        applyPagePurify(PageType.Anime);
        expect(document.documentElement.hasAttribute("data-bfd-purify-related-videos")).toBe(false);
        expect(document.documentElement.getAttribute("data-bfd-purify-player-popups")).toBe("1");
    });

    it("injects and removes Shadow DOM comment styles when purifyHideCommentAds toggles", () => {
        const commentsRoot = document.createElement("bili-comments");
        const commentsShadow = commentsRoot.attachShadow({ mode: "open" });

        const headerRenderer = document.createElement("bili-comments-header-renderer");
        const headerShadow = headerRenderer.attachShadow({ mode: "open" });
        commentsShadow.appendChild(headerRenderer);

        const threadRenderer = document.createElement("bili-comment-thread-renderer");
        const threadShadow = threadRenderer.attachShadow({ mode: "open" });
        const richText = document.createElement("bili-rich-text");
        const richShadow = richText.attachShadow({ mode: "open" });
        threadShadow.appendChild(richText);
        commentsShadow.appendChild(threadRenderer);

        document.body.appendChild(commentsRoot);

        Config.config.purifyHideCommentAds = true;
        applyPagePurify(PageType.Video);

        const headerStyle = headerShadow.querySelector('style[data-bfd-purify-comment-ads="1"]');
        const richStyle = richShadow.querySelector('style[data-bfd-purify-comment-ads="1"]');
        expect(headerStyle).not.toBeNull();
        expect(headerStyle?.textContent).toContain("bili-comments-notice");
        expect(richStyle).not.toBeNull();
        expect(richStyle?.textContent).toContain('a[data-type="search"]');

        Config.config.purifyHideCommentAds = false;
        applyPagePurify(PageType.Video);

        expect(headerShadow.querySelector('style[data-bfd-purify-comment-ads="1"]')).toBeNull();
        expect(richShadow.querySelector('style[data-bfd-purify-comment-ads="1"]')).toBeNull();
    });

    it("reacts to Config.configSyncListeners updates and cleans up via cleanup listener", () => {
        registerPagePurify();
        expect(document.documentElement.hasAttribute("data-bfd-purify-sidebar-ads")).toBe(false);
        expect(cleanupCallbacks).toHaveLength(1);

        Config.config.purifyHideSidebarAds = true;
        for (const listener of Config.configSyncListeners) {
            listener({ purifyHideSidebarAds: { oldValue: false, newValue: true } });
        }
        expect(document.documentElement.getAttribute("data-bfd-purify-sidebar-ads")).toBe("1");

        cleanupCallbacks.pop()?.();
        expect(document.documentElement.hasAttribute("data-bfd-purify-sidebar-ads")).toBe(false);
    });
});
