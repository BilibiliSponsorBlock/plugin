/** @jest-environment jsdom */
import Config from "../src/config";
import { registerUploaderSkipIntro } from "../src/content/uploaderSkipIntro";
import { CONTENT_EVENTS } from "../src/content/app/events";
import type { ContentEventMap } from "../src/content/app/types";
import { ChannelIDStatus, NewVideoID } from "../src/types";
import { addCleanupListener } from "../src/utils/cleanup";
import { isSkipSeek } from "../src/content/skipSeek";

jest.mock("../src/config", () => ({ __esModule: true, default: { config: {}, local: {}, configLocalListeners: [], configSyncListeners: [] } }));
jest.mock("../src/utils/cleanup", () => ({ addCleanupListener: jest.fn() }));
jest.mock("../src/utils/video", () => ({ getVideo: () => video, getVideoID: () => videoID }));
const listeners = new Map<string, (payload: unknown) => void>();
jest.mock("../src/content/app", () => ({ getContentApp: () => ({ bus: {
    on: (event: string, listener: (payload: unknown) => void) => {
        listeners.set(event, listener);
        return () => listeners.delete(event);
    },
} }) }));
let video: HTMLVideoElement;
let videoID: NewVideoID;
function emit<K extends keyof ContentEventMap>(event: K, payload: ContentEventMap[K]) { listeners.get(event)?.(payload); jest.runOnlyPendingTimers(); }
function resolveChannel(id = "123", idForEvent = videoID) {
    emit(CONTENT_EVENTS.VIDEO_CHANNEL_RESOLVED, { videoID: idForEvent, channelIDInfo: { id, status: ChannelIDStatus.Found } });
}
function media(name: string) { video.dispatchEvent(new Event(name)); jest.runOnlyPendingTimers(); }
function setMedia(properties: Record<string, unknown>) {
    Object.entries(properties).forEach(([key, value]) => Object.defineProperty(video, key, { configurable: true, value }));
}
function localChanged() {
    Config.configLocalListeners.forEach(listener => listener({ uploaderSkipRules: { newValue: Config.local.uploaderSkipRules } }));
    jest.runOnlyPendingTimers();
}

beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    listeners.clear();
    document.body.innerHTML = "<video></video>";
    video = document.querySelector("video")!;
    videoID = "BV1test+1" as NewVideoID;
    setMedia({ duration: 120, readyState: 1 });
    Config.local.uploaderSkipRules = [{ uploaderID: "123", seconds: 15, enabled: true }];
    Config.config.disableSkipping = false;
    Config.configLocalListeners = [];
    Config.configSyncListeners = [];
    registerUploaderSkipIntro();
});
afterEach(() => {
    jest.mocked(addCleanupListener).mock.calls.forEach(([cleanup]) => cleanup());
    jest.useRealTimers();
});

it("skips once without forcing playback, and permits manual replay of the intro", () => {
    resolveChannel();
    expect(video.currentTime).toBe(15);
    expect(video.paused).toBe(true);
    expect(isSkipSeek(video)).toBe(true);
    jest.advanceTimersByTime(8001);
    video.currentTime = 0;
    media("seeked");
    media("playing");
    media("timeupdate");
    resolveChannel();
    expect(video.currentTime).toBe(0);
});

it("re-applies when Bilibili's player resets the clock during startup, bounded by retries", () => {
    resolveChannel();
    expect(video.currentTime).toBe(15);
    video.currentTime = 0;
    media("timeupdate");
    expect(video.currentTime).toBe(15);
    video.currentTime = 0;
    media("seeked");
    expect(video.currentTime).toBe(15);
    video.currentTime = 0;
    media("timeupdate");
    expect(video.currentTime).toBe(0);
    // Once the guard window expires, a late player reset no longer re-skips.
    resolveChannel();
    video.currentTime = 0;
    media("timeupdate");
    expect(video.currentTime).toBe(0);
});

it("stops guarding after the window expires and keeps respecting a manual rewind then", () => {
    resolveChannel();
    expect(video.currentTime).toBe(15);
    jest.advanceTimersByTime(8001);
    video.currentTime = 0;
    media("timeupdate");
    expect(video.currentTime).toBe(0);
});


it("does not rewind a resumed video or skip it later when the user goes back", () => {
    video.currentTime = 50;
    resolveChannel();
    expect(video.currentTime).toBe(50);
    video.currentTime = 0;
    media("playing");
    expect(video.currentTime).toBe(0);
});

it("waits for metadata and resume seeking before consuming the one-shot", () => {
    setMedia({ readyState: 0, duration: NaN });
    resolveChannel();
    expect(video.currentTime).toBe(0);
    setMedia({ readyState: 1, duration: 120, seeking: true });
    media("loadedmetadata");
    expect(video.currentTime).toBe(0);
    setMedia({ seeking: false });
    media("seeked");
    expect(video.currentTime).toBe(15);
});

it("waits for loadedmetadata handlers even when durationchange already reports readyState 4", () => {
    media("loadstart");
    setMedia({ readyState: 4 });
    resolveChannel();
    media("durationchange");
    expect(video.currentTime).toBe(0);
    // Bilibili restores progress in a later listener for this same metadata event.
    video.addEventListener("loadedmetadata", () => { video.currentTime = 40; }, { once: true });
    media("loadedmetadata");
    expect(video.currentTime).toBe(40);
    video.currentTime = 0;
    media("playing");
    expect(video.currentTime).toBe(0);
});

it("clears a pending previous rule on navigation and ignores its delayed channel event", () => {
    const oldID = videoID;
    setMedia({ readyState: 0 });
    resolveChannel();
    emit(CONTENT_EVENTS.VIDEO_RESET_REQUESTED, { reason: "videoIDChange" });
    videoID = "BV2test+2" as NewVideoID;
    emit(CONTENT_EVENTS.VIDEO_ID_CHANGED, { videoID });
    setMedia({ readyState: 1 });
    media("loadedmetadata");
    resolveChannel("123", oldID);
    expect(video.currentTime).toBe(0);
    resolveChannel("456");
    media("playing");
    expect(video.currentTime).toBe(0);
});

it("re-seeks after an early player replacement, not a late one, and applies again on a new part", () => {
    resolveChannel();
    const swapPlayer = () => {
        const previous = video;
        video = document.createElement("video");
        previous.replaceWith(video);
        setMedia({ readyState: 1, duration: 120 });
        emit(CONTENT_EVENTS.VIDEO_ELEMENT_CHANGED, { video });
        media("loadedmetadata");
    };
    swapPlayer();
    expect(video.currentTime).toBe(15);
    jest.advanceTimersByTime(8001);
    swapPlayer();
    expect(video.currentTime).toBe(0);
    emit(CONTENT_EVENTS.VIDEO_RESET_REQUESTED, { reason: "videoIDChange" });
    videoID = "BV1test+2" as NewVideoID;
    emit(CONTENT_EVENTS.VIDEO_ID_CHANGED, { videoID });
    resolveChannel();
    expect(video.currentTime).toBe(15);
});

it("honors disabled/deleted rules immediately, including edits before metadata arrives", () => {
    setMedia({ readyState: 0 });
    resolveChannel();
    Config.local.uploaderSkipRules[0].enabled = false;
    localChanged();
    setMedia({ readyState: 1 });
    media("loadedmetadata");
    expect(video.currentTime).toBe(0);
    Config.local.uploaderSkipRules = [];
    localChanged();
    media("playing");
    expect(video.currentTime).toBe(0);
    Config.local.uploaderSkipRules = [{ uploaderID: "123", seconds: 3.5, enabled: true }];
    localChanged();
    expect(video.currentTime).toBe(3.5);
});

it("honors the global disable switch without depending on either skip engine", () => {
    Config.config.disableSkipping = true;
    resolveChannel();
    expect(video.currentTime).toBe(0);
    Config.config.disableSkipping = false;
    Config.configSyncListeners.forEach(listener => listener({ disableSkipping: { newValue: false } }));
    jest.runOnlyPendingTimers();
    expect(video.currentTime).toBe(15);
});

it("clamps a long skip to the video end without moving backwards", () => {
    setMedia({ duration: 5 });
    video.currentTime = 4.98;
    resolveChannel();
    expect(video.currentTime).toBe(5);
});

it("retries failed seeks and supports subsecond intro lengths", () => {
    let time = 0;
    let accept = false;
    Object.defineProperty(video, "currentTime", { configurable: true, get: () => time, set: value => { if (accept) time = value; } });
    Config.local.uploaderSkipRules[0].seconds = 0.2;
    resolveChannel();
    expect(video.currentTime).toBe(0);
    accept = true;
    media("playing");
    expect(video.currentTime).toBe(0.2);
});

it("cleans up player, bus and storage listeners on content reinjection", () => {
    jest.mocked(addCleanupListener).mock.calls.forEach(([cleanup]) => cleanup());
    expect(listeners.size).toBe(0);
    expect(Config.configLocalListeners).toHaveLength(0);
    expect(Config.configSyncListeners).toHaveLength(0);
    resolveChannel();
    media("playing");
    expect(video.currentTime).toBe(0);
});
