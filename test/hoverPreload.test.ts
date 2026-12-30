/** @jest-environment jsdom */
import Config from "../src/config";
import { preloadSegmentsByVideoID } from "../src/requests/segments";
import {
    HOVER_PRELOAD_DELAY_MS,
    PRELOAD_COOLDOWN_MS,
    resetRecentPreloadsForTest,
    ThumbnailHoverPreloader,
} from "../src/thumbnail-utils/hoverPreload";
import { HideFullVideoLabels } from "../src/types";

jest.mock("../src/config", () => ({
    __esModule: true,
    default: {
        config: {
            enableCache: true,
            preloadSegmentsOnHover: true,
            fullVideoSegments: false,
            fullVideoLabelsOnThumbnailsMode: 0,
        },
    },
}));

jest.mock("../src/requests/segments", () => ({
    preloadSegmentsByVideoID: jest.fn(async () => true),
}));

const mockedPreload = preloadSegmentsByVideoID as jest.MockedFunction<typeof preloadSegmentsByVideoID>;

let container: HTMLElement;
let card: HTMLElement;
let coverImg: HTMLElement;
let coverBadge: HTMLElement;
let titleLink: HTMLElement;
let preloader: ThumbnailHoverPreloader;

function dispatchPointer(
    target: Element,
    type: "pointerover" | "pointerout" | "pointerleave" | "pointerdown",
    options: { pointerType?: string; relatedTarget?: Element | null; button?: number; bubbles?: boolean; clientX?: number; clientY?: number } = {}
): void {
    const bubbles = options.bubbles ?? type !== "pointerleave";
    const event = new Event(type, { bubbles });
    Object.defineProperty(event, "pointerType", { value: options.pointerType ?? "mouse" });
    if ("relatedTarget" in options) {
        Object.defineProperty(event, "relatedTarget", { value: options.relatedTarget });
    }
    if ("button" in options) {
        Object.defineProperty(event, "button", { value: options.button });
    }
    if ("clientX" in options) {
        Object.defineProperty(event, "clientX", { value: options.clientX });
    }
    if ("clientY" in options) {
        Object.defineProperty(event, "clientY", { value: options.clientY });
    }
    target.dispatchEvent(event);
}

async function flushMicrotasks(): Promise<void> {
    for (let i = 0; i < 6; i++) {
        await Promise.resolve();
    }
}

beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    resetRecentPreloadsForTest();

    Config.config.enableCache = true;
    Config.config.preloadSegmentsOnHover = true;
    Config.config.fullVideoSegments = false;
    Config.config.fullVideoLabelsOnThumbnailsMode = HideFullVideoLabels.Disabled;

    document.body.innerHTML =
        '<div class="recommended-container_floor-aside"><div class="container">' +
        '<div class="bili-video-card">' +
        '<a href="https://www.bilibili.com/video/BV1JfLg6qEtf/">' +
        '<div class="bili-video-card__image"><picture><img src="cover.jpg" /></picture><span class="duration">02:00</span></div>' +
        "</a>" +
        '<div class="bili-video-card__info">' +
        '<a class="title" href="https://www.bilibili.com/video/BV1JfLg6qEtf/">Video Title</a>' +
        '<a class="owner" href="https://space.bilibili.com/12345">Uploader</a>' +
        '<button class="watch-later" type="button">Watch Later</button>' +
        "</div>" +
        "</div>" +
        "</div></div>";
    container = document.querySelector(".container");
    card = container.querySelector(".bili-video-card");
    coverImg = card.querySelector("img");
    coverBadge = card.querySelector(".duration");
    titleLink = card.querySelector(".title");
    preloader = new ThumbnailHoverPreloader(container, "mainPageRecommendation");
    preloader.attach(card);
});

afterEach(() => {
    preloader.disconnect();
    jest.useRealTimers();
});

test("preloads segments after hovering the cover for the dwell delay even when thumbnail labels are disabled", async () => {
    expect(HOVER_PRELOAD_DELAY_MS).toBe(300);
    dispatchPointer(coverImg, "pointerover");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS - 1);
    await flushMicrotasks();
    expect(mockedPreload).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(1);
    expect(mockedPreload).toHaveBeenCalledWith("BV1JfLg6qEtf+", false);
});

test("does not preload when hovering non-cover areas such as title", async () => {
    dispatchPointer(titleLink, "pointerover");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await flushMicrotasks();

    expect(mockedPreload).not.toHaveBeenCalled();
});

test("keeps timer when moving inside cover children and cancels when moving out to title", async () => {
    dispatchPointer(coverImg, "pointerover");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS - 50);

    // Moving from img to duration badge inside the same cover container should not cancel the timer.
    dispatchPointer(coverImg, "pointerout", { relatedTarget: coverBadge });
    dispatchPointer(coverBadge, "pointerover");
    jest.advanceTimersByTime(50);
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(1);

    // Moving out to title before dwell delay should cancel the timer.
    resetRecentPreloadsForTest();
    dispatchPointer(coverBadge, "pointerout", { relatedTarget: titleLink });
    dispatchPointer(coverImg, "pointerover");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS - 10);
    dispatchPointer(coverImg, "pointerout", { relatedTarget: titleLink });
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(1);
});

test("ignores touch pointerover events", async () => {
    dispatchPointer(coverImg, "pointerover", { pointerType: "touch" });
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await flushMicrotasks();

    expect(mockedPreload).not.toHaveBeenCalled();
});

test("skips hover preload when hover setting is off, keeps click preload enabled when cache is on, and skips both when cache is off", async () => {
    Config.config.preloadSegmentsOnHover = false;
    dispatchPointer(coverImg, "pointerover");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await flushMicrotasks();
    expect(mockedPreload).not.toHaveBeenCalled();

    // Click preload should remain active even when hover preload is disabled.
    titleLink.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(1);
    expect(mockedPreload).toHaveBeenCalledWith("BV1JfLg6qEtf+", true);

    resetRecentPreloadsForTest();
    mockedPreload.mockClear();
    Config.config.preloadSegmentsOnHover = true;
    Config.config.enableCache = false;
    dispatchPointer(coverImg, "pointerover");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    titleLink.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushMicrotasks();
    expect(mockedPreload).not.toHaveBeenCalled();
});

test("deduplicates repeated hovers for the same BV ID within cooldown window", async () => {
    dispatchPointer(coverImg, "pointerover");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(1);

    dispatchPointer(coverImg, "pointerout", { relatedTarget: titleLink });
    dispatchPointer(coverImg, "pointerover");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(PRELOAD_COOLDOWN_MS);
    dispatchPointer(coverImg, "pointerout", { relatedTarget: titleLink });
    dispatchPointer(coverImg, "pointerover");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(2);
});

test("preloads immediately on click anywhere on the card and shares cooldown with hover", async () => {
    dispatchPointer(coverImg, "pointerover");
    titleLink.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(1);
    expect(mockedPreload).toHaveBeenCalledWith("BV1JfLg6qEtf+", true);

    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(1);
});

test("promotes a pending hover preload on click, but shares cooldown once hover preload completes", async () => {
    let resolveHover!: (value: boolean) => void;
    mockedPreload.mockImplementationOnce(
        () =>
            new Promise<boolean>((resolve) => {
                resolveHover = resolve;
            })
    );

    dispatchPointer(coverImg, "pointerover");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(1);
    expect(mockedPreload).toHaveBeenLastCalledWith("BV1JfLg6qEtf+", false);

    // Click while hover preload is still pending should send an immediate preload to promote it.
    titleLink.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(2);
    expect(mockedPreload).toHaveBeenLastCalledWith("BV1JfLg6qEtf+", true);

    resolveHover(true);
    await flushMicrotasks();

    // Once completed, another click within cooldown should not re-trigger.
    titleLink.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(2);
});

test("invalidateCoverCache preserves an active hover timer across non-link DOM updates", async () => {
    dispatchPointer(coverImg, "pointerover");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS - 50);

    preloader.invalidateCoverCache(card);
    jest.advanceTimersByTime(50);
    await flushMicrotasks();

    expect(mockedPreload).toHaveBeenCalledTimes(1);
    expect(mockedPreload).toHaveBeenCalledWith("BV1JfLg6qEtf+", false);
});

test("falls back to whole card for text-only playlist items (playerListPod)", async () => {
    document.body.innerHTML =
        '<div class="video-pod"><div class="pod-item simple" data-key="BV1JfLg6qEtf"><div class="single-p"><div class="stats">01:23</div></div></div></div>';
    const podContainer = document.querySelector(".video-pod");
    const podCard = podContainer.querySelector<HTMLElement>(".pod-item");
    const podPreloader = new ThumbnailHoverPreloader(podContainer, "playerListPod");
    podPreloader.attach(podCard);

    dispatchPointer(podCard.querySelector(".single-p"), "pointerover");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await flushMicrotasks();

    expect(mockedPreload).toHaveBeenCalledTimes(1);
    expect(mockedPreload).toHaveBeenCalledWith("BV1JfLg6qEtf+", false);
    podPreloader.disconnect();
});

test("cancels pending preload when card is detached or preloader disconnects", async () => {
    dispatchPointer(coverImg, "pointerover");
    preloader.detach(card);
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await flushMicrotasks();
    expect(mockedPreload).not.toHaveBeenCalled();
});

test("ignores touch pointerdown and non-video card controls on click/pointerdown", async () => {
    const ownerLink = card.querySelector(".owner");
    const watchLaterBtn = card.querySelector(".watch-later");

    dispatchPointer(coverImg, "pointerdown", { pointerType: "touch", button: 0 });
    dispatchPointer(ownerLink, "pointerdown", { pointerType: "mouse", button: 0 });
    ownerLink.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    dispatchPointer(watchLaterBtn, "pointerdown", { pointerType: "mouse", button: 0 });
    watchLaterBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushMicrotasks();
    expect(mockedPreload).not.toHaveBeenCalled();

    // Middle-click on video title link should trigger immediate preload.
    dispatchPointer(titleLink, "pointerdown", { pointerType: "mouse", button: 1 });
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(1);
    expect(mockedPreload).toHaveBeenCalledWith("BV1JfLg6qEtf+", true);
});

test("ignores synthetic bubbling pointerleave from thumbnail label overlay", async () => {
    dispatchPointer(coverImg, "pointerover");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS - 50);

    // .sponsorThumbnailLabel dispatches a synthetic bubbling pointerleave to suppress hover autoplay.
    dispatchPointer(card, "pointerleave", { bubbles: true });
    jest.advanceTimersByTime(50);
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(1);
});

test("rolls back cooldown when preload returns false (failed or skipped)", async () => {
    mockedPreload.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    dispatchPointer(coverImg, "pointerover");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(1);

    // Since the first attempt was not cached/fetched, re-hovering immediately should retry.
    dispatchPointer(coverImg, "pointerout", { relatedTarget: titleLink });
    dispatchPointer(coverImg, "pointerover");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(2);
});

test("resetCard clears hover state when a card DOM node is reused for a new video", async () => {
    dispatchPointer(coverImg, "pointerover");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(1);

    // Simulate in-place card reuse with a different BV ID.
    card.querySelectorAll("a[href*='/video/']").forEach((a) => {
        a.setAttribute("href", "https://www.bilibili.com/video/BV1xx411c7mD/");
    });
    preloader.resetCard(card);

    dispatchPointer(coverImg, "pointerover");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(2);
    expect(mockedPreload).toHaveBeenLastCalledWith("BV1xx411c7mD+", false);
});
