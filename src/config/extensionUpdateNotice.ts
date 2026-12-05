import { compareVersions } from "./extensionUpdate";

export interface ExtensionUpdateNoticeEntry {
    lastShownDay?: string;
    ignored?: boolean;
}
export type ExtensionUpdateNotices = Record<string, ExtensionUpdateNoticeEntry>;

/** Numeric aliases (1.2 and 1.2.0) represent the same release. */
export function updateNoticeVersionKey(version: string): string | null {
    if (compareVersions(version, version) !== 0) return null;
    const parts = version.split(".");
    while (parts.length > 1 && parts[parts.length - 1] === "0") parts.pop();
    return parts.join(".");
}

export function localUpdateNoticeDay(now = new Date()): string {
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function readExtensionUpdateNotices(value: unknown): ExtensionUpdateNotices {
    const result: ExtensionUpdateNotices = {};
    if (!value || typeof value !== "object" || Array.isArray(value)) return result;
    for (const [version, entry] of Object.entries(value)) {
        const key = updateNoticeVersionKey(version);
        if (!key || !entry || typeof entry !== "object") continue;
        const { lastShownDay, ignored } = entry as ExtensionUpdateNoticeEntry;
        result[key] = {
            lastShownDay: typeof lastShownDay === "string" && /^\d{4}-\d{2}-\d{2}$/.test(lastShownDay) ? lastShownDay : undefined,
            ignored: ignored === true,
        };
    }
    return result;
}

/** Route alone is insufficient: the content side also requires a hydrated, ready player. */
export function isExtensionUpdatePlaybackUrl(value: string): boolean {
    try {
        const url = new URL(value);
        return url.protocol === "https:" && url.hostname === "www.bilibili.com"
            && (/^\/video\/(?:BV[0-9a-z]+|av\d+)(?:\/|$)/i.test(url.pathname)
                || /^\/bangumi\/play\/(?:ep|ss)\d+(?:\/|$)/.test(url.pathname)
                || /^\/(?:list|festival)\/[^/]+/.test(url.pathname));
    } catch { return false; }
}
