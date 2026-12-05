/** @jest-environment node */
import Config from "../src/config";
import { ExtensionRelease } from "../src/config/extensionUpdate";
import { localUpdateNoticeDay, readExtensionUpdateNotices } from "../src/config/extensionUpdateNotice";
import { claimExtensionUpdateNotice, EXTENSION_UPDATE_NOTICES_KEY, ignoreExtensionUpdateNotice } from "../src/requests/background/extensionUpdateNotice";
import { chromeP } from "../src/utils/browserApi";

jest.mock("../src/config", () => ({ __esModule: true, default: { ready: Promise.resolve(), local: {} } }));
jest.mock("../src/utils/browserApi", () => ({ chromeP: {
    tabs: { get: jest.fn(), sendMessage: jest.fn() },
    storage: { local: { get: jest.fn(), set: jest.fn() } },
} }));
const release: ExtensionRelease = { channel: "stable", version: "0.19.0", releaseUrl: "https://github.com/BilibiliSponsorBlock/plugin/releases/tag/0.19.0", publishedAt: "2026-12-05T00:00:00Z" };
const sender = { frameId: 0, tab: { id: 1 }, url: "https://www.bilibili.com/video/BV1JfLg6qEtf/" } as chrome.runtime.MessageSender;
const storageGet = jest.mocked(chromeP.storage.local.get);
const storageSet = jest.mocked(chromeP.storage.local.set);
const tabGet = jest.mocked(chromeP.tabs.get);
const confirm = jest.mocked(chromeP.tabs.sendMessage);
let stored: Record<string, unknown>;
let installed: string;

beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(new Date(2026, 11, 5, 23, 59));
    installed = "0.1.10";
    Object.assign(globalThis, { chrome: { runtime: { getManifest: () => ({ version: installed }) } } });
    Config.local.extensionUpdate = { lastCheck: Date.now(), status: "success", release };
    stored = {};
    storageGet.mockImplementation(async () => JSON.parse(JSON.stringify(stored)));
    storageSet.mockImplementation(async values => { stored = { ...stored, ...JSON.parse(JSON.stringify(values)) }; });
    tabGet.mockImplementation(async id => ({ id, active: true, url: sender.url } as chrome.tabs.Tab));
    confirm.mockImplementation(async () => true);
});
afterEach(() => jest.useRealTimers());

it("allows one reminder per local calendar day, including across midnight less than 24 hours later", async () => {
    expect(await claimExtensionUpdateNotice(release.version, sender)).toEqual(release);
    expect(stored[EXTENSION_UPDATE_NOTICES_KEY]).toEqual({ "0.19": { lastShownDay: "2026-12-05" } });
    expect(await claimExtensionUpdateNotice(release.version, sender)).toBeNull();
    jest.setSystemTime(new Date(2026, 11, 6, 0, 0));
    expect(localUpdateNoticeDay()).toBe("2026-12-06");
    expect(await claimExtensionUpdateNotice(release.version, sender)).toEqual(release);
});

it("serializes cross-tab claims and waits for the durable write before granting or reading again", async () => {
    let finishWrite: () => void;
    storageSet.mockImplementationOnce(values => new Promise<void>(resolve => {
        finishWrite = () => { stored = { ...stored, ...values }; resolve(); };
    }));
    let resolved = false;
    const first = claimExtensionUpdateNotice(release.version, sender).then(value => { resolved = true; return value; });
    const second = claimExtensionUpdateNotice(release.version, { ...sender, tab: { id: 2 } as chrome.tabs.Tab });
    for (let i = 0; i < 15; i++) await Promise.resolve();
    expect(storageSet).toHaveBeenCalledTimes(1);
    expect(storageGet).toHaveBeenCalledTimes(1);
    expect(resolved).toBe(false);
    finishWrite!();
    expect(await first).toEqual(release);
    expect(await second).toBeNull();
    expect(storageSet).toHaveBeenCalledTimes(1);
});

it("ignores only a deliberately dismissed version and permits the next release", async () => {
    expect(await ignoreExtensionUpdateNotice(release.version, sender)).toBe(false);
    await claimExtensionUpdateNotice(release.version, sender);
    expect(await ignoreExtensionUpdateNotice(release.version, sender)).toBe(true);
    jest.setSystemTime(new Date(2026, 11, 6));
    expect(await claimExtensionUpdateNotice(release.version, sender)).toBeNull();
    const newer = { ...release, version: "0.20.0", releaseUrl: release.releaseUrl.replace("0.19.0", "0.20.0") };
    Config.local.extensionUpdate.release = newer;
    expect(await ignoreExtensionUpdateNotice(release.version, sender)).toBe(false);
    expect(await claimExtensionUpdateNotice(newer.version, sender)).toEqual(newer);
    expect(readExtensionUpdateNotices(stored[EXTENSION_UPDATE_NOTICES_KEY])["0.20"].ignored).toBe(false);
});

it("shares both daily and ignored records across equivalent numeric version spellings", async () => {
    await claimExtensionUpdateNotice(release.version, sender);
    Config.local.extensionUpdate.release = { ...release, version: "0.19", releaseUrl: release.releaseUrl.replace("0.19.0", "0.19") };
    expect(await claimExtensionUpdateNotice("0.19", sender)).toBeNull();
    expect(await ignoreExtensionUpdateNotice("0.19", sender)).toBe(true);
    jest.setSystemTime(new Date(2026, 11, 6));
    Config.local.extensionUpdate.release = { ...release, version: "0.19.0.0", releaseUrl: release.releaseUrl + ".0" };
    expect(await claimExtensionUpdateNotice("0.19.0.0", sender)).toBeNull();
});

it.each(["0.19", "0.19.0", "0.20.0"])("does not remind after installing %s", async version => {
    installed = version;
    expect(await claimExtensionUpdateNotice(release.version, sender)).toBeNull();
    expect(storageSet).not.toHaveBeenCalled();
});

it("rejects inactive, non-playback, subframe and no-longer-ready pages without consuming a day", async () => {
    tabGet.mockImplementationOnce(async () => ({ active: false, url: sender.url } as chrome.tabs.Tab));
    expect(await claimExtensionUpdateNotice(release.version, sender)).toBeNull();
    tabGet.mockImplementationOnce(async () => ({ active: true, url: "https://www.bilibili.com/" } as chrome.tabs.Tab));
    expect(await claimExtensionUpdateNotice(release.version, sender)).toBeNull();
    expect(await claimExtensionUpdateNotice(release.version, { ...sender, frameId: 1 })).toBeNull();
    confirm.mockImplementationOnce(async () => false);
    expect(await claimExtensionUpdateNotice(release.version, sender)).toBeNull();
    expect(storageSet).not.toHaveBeenCalled();
    expect(await claimExtensionUpdateNotice(release.version, sender)).toEqual(release);
});

it("rejects malformed/stale requests, revalidates URLs and survives failed storage writes", async () => {
    for (const version of [null, {}, "0.18", "javascript:alert(1)"]) {
        expect(await claimExtensionUpdateNotice(version, sender)).toBeNull();
        expect(await ignoreExtensionUpdateNotice(version, sender)).toBe(false);
    }
    Config.local.extensionUpdate.release = { ...release, releaseUrl: "https://evil.example/update" };
    expect(await claimExtensionUpdateNotice(release.version, sender)).toBeNull();
    Config.local.extensionUpdate.release = release;
    storageSet.mockImplementationOnce(async () => { throw new Error("storage unavailable"); });
    await expect(claimExtensionUpdateNotice(release.version, sender)).rejects.toThrow("storage unavailable");
    expect(await claimExtensionUpdateNotice(release.version, sender)).toEqual(release);
});
