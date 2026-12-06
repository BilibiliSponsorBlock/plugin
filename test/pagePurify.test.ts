/** @jest-environment jsdom */
import { PageType } from "../src/types";

const cleanupCallbacks: Array<() => void> = [];
let mockCurrentPageType = PageType.Video;
let mockSurfaces: Array<{ document: Document }> = [];
const surfaceObservers = new Set<(surface: { document: Document }) => () => void>();
const surfaceDisposers = new Map<Document, () => void>();

jest.mock("../src/utils/", () => ({ isFirefox: () => false }));
jest.mock("../src/utils/video", () => ({
    getPageType: () => mockCurrentPageType,
}));
jest.mock("../src/utils/cleanup", () => ({
    addCleanupListener: (cb: () => void) => {
        cleanupCallbacks.push(cb);
    },
}));
jest.mock("../src/player/PlayerSurface", () => ({
    getPlayerSurfaces: () => mockSurfaces,
    observePlayerSurfaces: (attach: (surface: { document: Document }) => () => void) => {
        surfaceObservers.add(attach);
        for (const surface of mockSurfaces) {
            surfaceDisposers.set(surface.document, attach(surface));
        }
        return () => {
            surfaceObservers.delete(attach);
            for (const dispose of surfaceDisposers.values()) {
                dispose();
            }
            surfaceDisposers.clear();
        };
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
const {
    applyPagePurify,
    PURIFY_CONFIG_KEYS,
    RECOMMENDED_PURIFY_CONFIG_KEYS,
    registerPagePurify,
} = require("../src/content/pagePurify") as typeof import("../src/content/pagePurify");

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
    for (const key of PURIFY_CONFIG_KEYS) {
        Config.config[key] = false;
    }
}

describe("pagePurify", () => {
    beforeAll(async () => {
        await Config.ready;
    });

    beforeEach(() => {
        mockCurrentPageType = PageType.Video;
        mockSurfaces = [{ document }];
        surfaceObservers.clear();
        surfaceDisposers.clear();
        resetPurifyConfig();
        document.body.innerHTML = "";
        for (const attr of PURIFY_ATTRS) {
            document.documentElement.removeAttribute(attr);
        }
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
        while (cleanupCallbacks.length > 0) {
            cleanupCallbacks.pop()?.();
        }
        document.body.innerHTML = "";
        for (const attr of PURIFY_ATTRS) {
            document.documentElement.removeAttribute(attr);
        }
    });

    it("defaults all 7 playback purify flags to false in Config.syncDefaults", () => {
        for (const key of PURIFY_CONFIG_KEYS) {
            expect(Config.syncDefaults[key]).toBe(false);
        }
        expect(RECOMMENDED_PURIFY_CONFIG_KEYS).toHaveLength(6);
        expect(RECOMMENDED_PURIFY_CONFIG_KEYS).not.toContain("purifyHideRelatedVideos");
    });

    it("sets and clears exact html attributes only on playback pages", () => {
        applyPagePurify(PageType.Video);
        for (const attr of PURIFY_ATTRS) {
            expect(document.documentElement.hasAttribute(attr)).toBe(false);
        }

        for (const key of PURIFY_CONFIG_KEYS) {
            Config.config[key] = true;
        }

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
        expect(richStyle?.textContent).toContain("a.search-word");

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

    it("ignores unrelated danmaku DOM mutations without rescanning comment shadows", async () => {
        const commentsRoot = document.createElement("bili-comments");
        const commentsShadow = commentsRoot.attachShadow({ mode: "open" });
        document.body.appendChild(commentsRoot);

        Config.config.purifyHideCommentAds = true;
        applyPagePurify(PageType.Video);

        const querySpy = jest.spyOn(commentsShadow, "querySelectorAll");
        const docQuerySpy = jest.spyOn(document, "querySelectorAll");

        const dmItem = document.createElement("div");
        dmItem.className = "bpx-player-dm-item";
        dmItem.textContent = "danmaku";
        document.body.appendChild(dmItem);

        await new Promise((resolve) => setTimeout(resolve, 25));

        expect(querySpy).not.toHaveBeenCalled();
        expect(docQuerySpy).not.toHaveBeenCalled();
    });

    it("does not attach MutationObservers to leaf bili-rich-text or header shadow roots", () => {
        const OriginalObserver = globalThis.MutationObserver;
        const observedTargets: Node[] = [];
        class TrackingObserver extends OriginalObserver {
            override observe(target: Node, options?: MutationObserverInit): void {
                observedTargets.push(target);
                super.observe(target, options);
            }
        }
        globalThis.MutationObserver = TrackingObserver as typeof MutationObserver;

        try {
            const commentsRoot = document.createElement("bili-comments");
            const commentsShadow = commentsRoot.attachShadow({ mode: "open" });
            const headerRenderer = document.createElement("bili-comments-header-renderer");
            const headerShadow = headerRenderer.attachShadow({ mode: "open" });
            const richText = document.createElement("bili-rich-text");
            const richShadow = richText.attachShadow({ mode: "open" });

            commentsShadow.appendChild(headerRenderer);
            commentsShadow.appendChild(richText);
            document.body.appendChild(commentsRoot);

            Config.config.purifyHideCommentAds = true;
            applyPagePurify(PageType.Video);

            expect(observedTargets).toContain(commentsShadow);
            expect(observedTargets).not.toContain(headerShadow);
            expect(observedTargets).not.toContain(richShadow);
            expect(headerShadow.querySelector('style[data-bfd-purify-comment-ads="1"]')).not.toBeNull();
            expect(richShadow.querySelector('style[data-bfd-purify-comment-ads="1"]')).not.toBeNull();
        } finally {
            globalThis.MutationObserver = OriginalObserver;
        }
    });

    it("retries styling when a comment host attaches its shadowRoot slightly after insertion", () => {
        jest.useFakeTimers();

        const commentsRoot = document.createElement("bili-comments");
        const commentsShadow = commentsRoot.attachShadow({ mode: "open" });
        const richText = document.createElement("bili-rich-text");
        commentsShadow.appendChild(richText);
        document.body.appendChild(commentsRoot);

        Config.config.purifyHideCommentAds = true;
        applyPagePurify(PageType.Video);

        const richShadow = richText.attachShadow({ mode: "open" });
        expect(richShadow.querySelector('style[data-bfd-purify-comment-ads="1"]')).toBeNull();

        jest.advanceTimersByTime(125);
        expect(richShadow.querySelector('style[data-bfd-purify-comment-ads="1"]')).not.toBeNull();
    });

    it("syncs purify attributes to Document PiP surfaces and clears them on leave or cleanup", () => {
        const pipDoc = document.implementation.createHTMLDocument("pip");
        Config.config.purifyHidePlayerPopups = true;

        registerPagePurify();
        expect(document.documentElement.getAttribute("data-bfd-purify-player-popups")).toBe("1");

        const pipSurface = { document: pipDoc };
        mockSurfaces = [pipSurface, { document }];
        for (const attach of surfaceObservers) {
            surfaceDisposers.set(pipDoc, attach(pipSurface));
        }
        expect(pipDoc.documentElement.getAttribute("data-bfd-purify-player-popups")).toBe("1");

        applyPagePurify(PageType.Main);
        expect(document.documentElement.hasAttribute("data-bfd-purify-player-popups")).toBe(false);
        expect(pipDoc.documentElement.hasAttribute("data-bfd-purify-player-popups")).toBe(false);

        applyPagePurify(PageType.Video);
        expect(pipDoc.documentElement.getAttribute("data-bfd-purify-player-popups")).toBe("1");

        cleanupCallbacks.pop()?.();
        expect(pipDoc.documentElement.hasAttribute("data-bfd-purify-player-popups")).toBe(false);
    });
});
