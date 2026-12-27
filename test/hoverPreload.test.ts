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
    type: "pointerover" | "pointerout" | "pointerleave",
    options: { pointerType?: string; relatedTarget?: Element | null } = {}
): void {
    const bubbles = type !== "pointerleave";
    const event = new Event(type, { bubbles });
    Object.defineProperty(event, "pointerType", { value: options.pointerType ?? "mouse" });
    if ("relatedTarget" in options) {
        Object.defineProperty(event, "relatedTarget", { value: options.relatedTarget });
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
        '<div class="bili-video-card__info"><a class="title" href="https://www.bilibili.com/video/BV1JfLg6qEtf/">Video Title</a></div>' +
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
    dispatchPointer(coverImg, "pointerover");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS - 1);
    await flushMicrotasks();
    expect(mockedPreload).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(1);
    expect(mockedPreload).toHaveBeenCalledWith("BV1JfLg6qEtf+");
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

test("skips preload when cache or hover preload setting is disabled", async () => {
    Config.config.preloadSegmentsOnHover = false;
    dispatchPointer(coverImg, "pointerover");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await flushMicrotasks();
    expect(mockedPreload).not.toHaveBeenCalled();

    Config.config.preloadSegmentsOnHover = true;
    Config.config.enableCache = false;
    dispatchPointer(coverImg, "pointerover");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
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
    expect(mockedPreload).toHaveBeenCalledWith("BV1JfLg6qEtf+");

    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(1);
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
    expect(mockedPreload).toHaveBeenCalledWith("BV1JfLg6qEtf+");
    podPreloader.disconnect();
});

test("cancels pending preload when card is detached or preloader disconnects", async () => {
    dispatchPointer(coverImg, "pointerover");
    preloader.detach(card);
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await flushMicrotasks();
    expect(mockedPreload).not.toHaveBeenCalled();
});
