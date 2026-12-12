export function tLocalAi(key: string, substitutions?: string | string[]): string {
    if (typeof chrome !== "undefined" && chrome.i18n && typeof chrome.i18n.getMessage === "function") {
        const msg = chrome.i18n.getMessage(`localAi_${key}`, substitutions);
        if (msg) return msg;
    }
    return `localAi_${key}`;
}
