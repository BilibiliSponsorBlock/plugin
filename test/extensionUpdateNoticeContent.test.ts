/**
 * @jest-environment jsdom
 * @jest-environment-options {"url":"https://www.bilibili.com/video/BV1JfLg6qEtf/"}
 */
import Config from "../src/config";
import { registerExtensionUpdateNotice } from "../src/content/extensionUpdateNotice";
import { addCleanupListener } from "../src/utils/cleanup";

const listeners = new Map<string, (payload?: { url: string }) => void>();
jest.mock("../src/config", () => ({ __esModule: true, default: { local: {}, configLocalListeners: [] } }));
jest.mock("../src/utils/cleanup", () => ({ addCleanupListener: jest.fn() }));
jest.mock("../src/content/app", () => ({ getContentApp: () => ({ bus: {
    on: (event: string, callback: () => void) => { listeners.set(event, callback); return () => listeners.delete(event); },
} }) }));
jest.mock("../src/content/state", () => ({ getPageLoaded: () => true }));
jest.mock("../src/utils/video", () => ({
    getVideo: () => document.querySelector("video"), getVideoID: () => "BV1JfLg6qEtf:123456",
}));
const release = { channel: "stable" as const, version: "0.19.0", releaseUrl: "https://github.com/BilibiliSponsorBlock/plugin/releases/tag/0.19.0", publishedAt: "2026-12-05T00:00:00Z" };
const send = jest.fn();
let visible: boolean;
let cleanups: (() => void)[];
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
const changeVisibility = async (value: boolean) => {
    visible = value;
    document.dispatchEvent(new Event("visibilitychange"));
    await flush();
};

beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    visible = true;
    cleanups = [];
    history.replaceState(null, "", "/video/BV1JfLg6qEtf/");
    document.body.innerHTML = "<video></video>";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visible ? "visible" : "hidden" });
    Object.defineProperty(document.querySelector("video"), "readyState", { configurable: true, value: 1 });
    Object.assign(globalThis, { chrome: {
        runtime: { getManifest: () => ({ version: "0.1.10" }), sendMessage: send,
            onMessage: { addListener: jest.fn(), removeListener: jest.fn() } },
        i18n: { getMessage: (key: string) => key },
    } });
    send.mockImplementation((request: { message: string }, callback: (value: unknown) => void) => {
        callback(request.message === "claimExtensionUpdateNotice" ? release : { ignored: true });
    });
    Config.local.extensionUpdate = { lastCheck: Date.now(), status: "success", release };
    Config.local.extensionUpdateNotices = {};
    Config.configLocalListeners = [];
    jest.mocked(addCleanupListener).mockImplementation(callback => { cleanups.push(callback); });
});
afterEach(() => {
    cleanups.forEach(cleanup => cleanup());
    jest.useRealTimers();
});

it("registers before the body element exists without crashing", async () => {
    const body = document.body;
    body.remove();
    expect(() => registerExtensionUpdateNotice()).not.toThrow();
    document.documentElement.append(body);
    await flush();
});

it("waits for a visible ready player and reuses an existing notice when visibility changes", async () => {
    visible = false;
    registerExtensionUpdateNotice();
    await flush();
    expect(send).not.toHaveBeenCalled();
    await changeVisibility(true);
    const notice = document.querySelector<HTMLElement>("#bsb-extension-update-notice")!;
    expect(notice).not.toBeNull();
    expect(notice.hidden).toBe(false);
    const link = notice.querySelector("a")!;
    expect(link.href).toBe(release.releaseUrl);
    expect(link.rel).toBe("noopener noreferrer");
    await changeVisibility(false);
    expect(notice.hidden).toBe(true);
    await changeVisibility(true);
    expect(notice.hidden).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
});

it("never claims on a non-playback SPA route, then claims after a ready video route", async () => {
    history.replaceState(null, "", "/");
    registerExtensionUpdateNotice();
    await flush();
    expect(send).not.toHaveBeenCalled();
    history.replaceState(null, "", "/video/BV1JfLg6qEtf/");
    listeners.get("page/contextChanged")!({ url: location.href });
    jest.advanceTimersByTime(0);
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
    history.replaceState(null, "", "/");
    listeners.get("page/contextChanged")!({ url: location.href });
    jest.advanceTimersByTime(0);
    expect(document.querySelector<HTMLElement>("#bsb-extension-update-notice")!.hidden).toBe(true);
});

it("receives a later cached release on an already open video and close never ignores it", async () => {
    Config.local.extensionUpdate.release = null;
    registerExtensionUpdateNotice();
    expect(send).not.toHaveBeenCalled();
    Config.local.extensionUpdate.release = release;
    Config.configLocalListeners[0]({ extensionUpdate: { newValue: Config.local.extensionUpdate } });
    await flush();
    document.querySelector<HTMLButtonElement>('[data-action="close"]')!.click();
    expect(document.querySelector("#bsb-extension-update-notice")).toBeNull();
    expect(send.mock.calls.map(call => call[0].message)).toEqual(["claimExtensionUpdateNotice"]);
});

it("sends ignore only on its button, with the displayed version", async () => {
    registerExtensionUpdateNotice();
    await flush();
    document.querySelector<HTMLButtonElement>('[data-action="ignore"]')!.click();
    await flush();
    expect(send).toHaveBeenLastCalledWith({ message: "ignoreExtensionUpdateNotice", version: release.version }, expect.any(Function));
    expect(document.querySelector("#bsb-extension-update-notice")).toBeNull();
});

it("defers until metadata and discards malformed background replies", async () => {
    Object.defineProperty(document.querySelector("video"), "readyState", { configurable: true, value: 0 });
    registerExtensionUpdateNotice();
    await flush();
    expect(send).not.toHaveBeenCalled();
    send.mockImplementation((_request: unknown, callback: (value: unknown) => void) => callback({ ...release, releaseUrl: "javascript:alert(1)" }));
    Object.defineProperty(document.querySelector("video"), "readyState", { configurable: true, value: 1 });
    listeners.get("player/videoReady")!();
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(document.querySelector("#bsb-extension-update-notice")).toBeNull();
});
