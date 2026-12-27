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
let preloader: ThumbnailHoverPreloader;

function dispatchPointer(target: Element, type: "pointerenter" | "pointerleave", pointerType = "mouse"): void {
    const event = new Event(type, { bubbles: false });
    Object.defineProperty(event, "pointerType", { value: pointerType });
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
        '<div class="bili-video-card"><a href="https://www.bilibili.com/video/BV1JfLg6qEtf/">Video</a></div>' +
        "</div></div>";
    container = document.querySelector(".container");
    card = container.querySelector(".bili-video-card");
    preloader = new ThumbnailHoverPreloader(container, "mainPageRecommendation");
    preloader.attach(card);
});

afterEach(() => {
    preloader.disconnect();
    jest.useRealTimers();
});

test("preloads segments after hovering for the dwell delay even when thumbnail labels are disabled", async () => {
    dispatchPointer(card, "pointerenter");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS - 1);
    await flushMicrotasks();
    expect(mockedPreload).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(1);
    expect(mockedPreload).toHaveBeenCalledWith("BV1JfLg6qEtf+");
});

test("cancels preload if pointer leaves before the dwell delay", async () => {
    dispatchPointer(card, "pointerenter");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS - 10);
    dispatchPointer(card, "pointerleave");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await Promise.resolve();

    expect(mockedPreload).not.toHaveBeenCalled();
});

test("ignores touch pointerenter events", async () => {
    dispatchPointer(card, "pointerenter", "touch");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await Promise.resolve();

    expect(mockedPreload).not.toHaveBeenCalled();
});

test("skips preload when cache or hover preload setting is disabled", async () => {
    Config.config.preloadSegmentsOnHover = false;
    dispatchPointer(card, "pointerenter");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await Promise.resolve();
    expect(mockedPreload).not.toHaveBeenCalled();

    Config.config.preloadSegmentsOnHover = true;
    Config.config.enableCache = false;
    dispatchPointer(card, "pointerenter");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await Promise.resolve();
    expect(mockedPreload).not.toHaveBeenCalled();
});

test("deduplicates repeated hovers for the same BV ID within cooldown window", async () => {
    dispatchPointer(card, "pointerenter");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(1);

    dispatchPointer(card, "pointerleave");
    dispatchPointer(card, "pointerenter");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(PRELOAD_COOLDOWN_MS);
    dispatchPointer(card, "pointerleave");
    dispatchPointer(card, "pointerenter");
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(2);
});

test("preloads immediately on click and shares cooldown with hover", async () => {
    dispatchPointer(card, "pointerenter");
    card.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(1);
    expect(mockedPreload).toHaveBeenCalledWith("BV1JfLg6qEtf+");

    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await flushMicrotasks();
    expect(mockedPreload).toHaveBeenCalledTimes(1);
});

test("cancels pending preload when card is detached or preloader disconnects", async () => {
    dispatchPointer(card, "pointerenter");
    preloader.detach(card);
    jest.advanceTimersByTime(HOVER_PRELOAD_DELAY_MS);
    await Promise.resolve();
    expect(mockedPreload).not.toHaveBeenCalled();
});
