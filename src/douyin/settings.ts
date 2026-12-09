import { chromeP } from "../utils/browserApi";

export const DOUYIN_SITE_PERMISSION = "https://www.douyin.com/*";
export const DOUYIN_SETTINGS_KEY = "bsb_douyin_settings_v1";
export const DOUYIN_USER_KEY = "bsb_douyin_user_v1";

export interface DouyinSettings {
    enabled: boolean;
    serverOrigin: string;
    autoSkip: boolean;
}

export function supportsDouyinRegistration(): boolean {
    return !!chromeP.scripting?.registerContentScripts && (chromeP.runtime.getManifest().manifest_version === 3 ||
        (typeof browser !== "undefined" && typeof browser.runtime.getBrowserInfo === "function"));
}

export function parseDouyinServerOrigin(input: string): string | null {
    try {
        const url = new URL(input.trim());
        const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1";
        if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) return null;
        if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
        return url.origin;
    } catch {
        return null;
    }
}

export function douyinServerPermission(origin: string): string {
    const url = new URL(origin);
    return `${url.protocol}//${url.hostname}/*`;
}

export async function getDouyinSettings(): Promise<DouyinSettings> {
    const result = await chromeP.storage.local.get(DOUYIN_SETTINGS_KEY);
    const settings = result[DOUYIN_SETTINGS_KEY] as Partial<DouyinSettings> | undefined;
    const serverOrigin = typeof settings?.serverOrigin === "string" ? parseDouyinServerOrigin(settings.serverOrigin) : null;
    return {
        enabled: settings?.enabled === true && !!serverOrigin,
        serverOrigin: serverOrigin ?? "",
        autoSkip: settings?.autoSkip !== false,
    };
}
