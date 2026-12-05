import Config from "../../config";
import { availableExtensionRelease, ExtensionRelease } from "../../config/extensionUpdate";
import { isExtensionUpdatePlaybackUrl, localUpdateNoticeDay, readExtensionUpdateNotices, updateNoticeVersionKey } from "../../config/extensionUpdateNotice";
import { chromeP } from "../../utils/browserApi";

export const EXTENSION_UPDATE_NOTICES_KEY = "extensionUpdateNotices";
let queue: Promise<unknown> = Promise.resolve();

/** One queue for both actions, across every tab. Always re-read durable state inside it. */
function serialize<T>(action: () => Promise<T>): Promise<T> {
    const result = queue.then(action);
    queue = result.catch(() => undefined);
    return result;
}

async function currentRelease(version: unknown, sender: chrome.runtime.MessageSender): Promise<ExtensionRelease | null> {
    if (typeof version !== "string" || !updateNoticeVersionKey(version)
        || sender.frameId !== 0 || sender.tab?.id === undefined) return null;
    const tab = await chromeP.tabs.get(sender.tab.id);
    if (!tab.active || !isExtensionUpdatePlaybackUrl(tab.url ?? "")
        || !isExtensionUpdatePlaybackUrl(sender.url ?? "")) return null;
    await Config.ready;
    const release = availableExtensionRelease(Config.local.extensionUpdate, chrome.runtime.getManifest().version);
    return release?.version === version ? release : null;
}

/** Called only by a visible content page with a ready player. No remote requests. */
export function claimExtensionUpdateNotice(version: unknown, sender: chrome.runtime.MessageSender): Promise<ExtensionRelease | null> {
    return serialize(async () => {
        const stored = await chromeP.storage.local.get(EXTENSION_UPDATE_NOTICES_KEY);
        const release = await currentRelease(version, sender);
        if (!release) return null;
        const state = readExtensionUpdateNotices(stored[EXTENSION_UPDATE_NOTICES_KEY]);
        const key = updateNoticeVersionKey(release.version)!;
        const day = localUpdateNoticeDay();
        if (state[key]?.ignored || state[key]?.lastShownDay === day) return null;
        // Eligibility may have changed while another tab's storage write held the queue.
        const ready = await chromeP.tabs.sendMessage(sender.tab.id, {
            message: "confirmExtensionUpdateNotice", version: release.version,
        }, { frameId: 0 });
        if (ready !== true || !(await currentRelease(version, sender))) return null;
        state[key] = { ...state[key], lastShownDay: day };
        // Do not use Config's fire-and-forget proxy: another tab must observe this write.
        await chromeP.storage.local.set({ [EXTENSION_UPDATE_NOTICES_KEY]: state });
        return release;
    });
}

export function ignoreExtensionUpdateNotice(version: unknown, sender: chrome.runtime.MessageSender): Promise<boolean> {
    return serialize(async () => {
        const stored = await chromeP.storage.local.get(EXTENSION_UPDATE_NOTICES_KEY);
        const release = await currentRelease(version, sender);
        if (!release) return false;
        const state = readExtensionUpdateNotices(stored[EXTENSION_UPDATE_NOTICES_KEY]);
        const key = updateNoticeVersionKey(release.version)!;
        // Ignore is only meaningful for an actually granted notice, and only its exact cached version.
        if (!state[key]?.lastShownDay) return false;
        state[key] = { ...state[key], ignored: true };
        await chromeP.storage.local.set({ [EXTENSION_UPDATE_NOTICES_KEY]: state });
        return true;
    });
}
