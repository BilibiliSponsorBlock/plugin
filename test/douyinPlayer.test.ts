/** @jest-environment jsdom */

import { findDouyinPlayback, isDouyinPlaybackCurrent } from "../src/douyin/player";
import { getDouyinVideoID } from "../src/douyin/protocol";

const videoID = "7701693690615467273";
const modalURL = `https://www.douyin.com/user/self?from_tab_name=main&modal_id=${videoID}&showTab=record`;

function createVideo(root: Element, source: string, visible = true): HTMLVideoElement {
    const player = document.createElement("div");
    player.className = "douyin-player";
    const video = document.createElement("video");
    video.style.visibility = "visible";
    Object.defineProperties(video, {
        currentSrc: { value: source }, readyState: { value: HTMLMediaElement.HAVE_METADATA },
        duration: { value: 90 }, videoWidth: { value: 640 }, videoHeight: { value: 360 },
        getBoundingClientRect: { value: () => ({ width: visible ? 640 : 0, height: visible ? 360 : 0 }) },
    });
    player.append(video);
    root.append(player);
    return video;
}

afterEach(() => {
    jest.restoreAllMocks();
    document.body.replaceChildren();
});

test("reads a single modal_id on a Douyin profile without losing digits", () => {
    expect(getDouyinVideoID(modalURL)).toBe(videoID);
    expect(getDouyinVideoID(`${modalURL}&modal_id=123`)).toBeNull();
    expect(getDouyinVideoID(modalURL.replace("/user/self", "/live/1"))).toBeNull();
    expect(getDouyinVideoID(modalURL.replace("www.douyin.com", "douyin.example"))).toBeNull();
});

test("binds the active modal player instead of visible profile previews and hidden preloads", () => {
    const address = jest.spyOn(document, "URL", "get").mockReturnValue(modalURL);
    document.body.innerHTML = `<div id="profile"></div><div data-e2e="modal-video-container">
        <div data-e2e="feed-active-video"></div><div id="preload"></div></div>`;
    createVideo(document.querySelector("#profile"), "blob:profile");
    createVideo(document.querySelector("#preload"), "blob:preload", false);
    const active = document.querySelector('[data-e2e="feed-active-video"]');
    const video = createVideo(active, "blob:current");

    const playback = findDouyinPlayback();
    expect(playback?.video).toBe(video);
    expect(playback?.videoID).toBe(videoID);
    expect(isDouyinPlaybackCurrent(playback)).toBe(true);

    active.setAttribute("data-e2e", "feed-video");
    expect(isDouyinPlaybackCurrent(playback)).toBe(false);
    address.mockReturnValue("https://www.douyin.com/user/self?showTab=record");
    expect(findDouyinPlayback()).toBeNull();
});

test("waits when the player still reports its previous work ID", () => {
    jest.spyOn(document, "URL", "get").mockReturnValue(modalURL);
    document.body.innerHTML = `<div data-e2e="modal-video-container">
        <div data-e2e="player-container" class="video_123"></div></div>`;
    const host = document.querySelector('[data-e2e="player-container"]');
    const video = createVideo(host, "blob:current");
    expect(findDouyinPlayback()).toBeNull();
    host.className = `video_${videoID}`;
    expect(findDouyinPlayback()?.video).toBe(video);
});
