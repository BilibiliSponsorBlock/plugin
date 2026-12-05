/** Safely resolve contribution page i18n messages with exact fallback strings. */
export function ct(key: string, fallback: string, substitutions?: string | string[]): string {
    try {
        if (typeof chrome !== "undefined" && typeof chrome.i18n?.getMessage === "function") {
            return chrome.i18n.getMessage(key, substitutions) || fallback;
        }
    } catch {
        // Fallback when running outside a full extension environment.
    }
    return fallback;
}

export function uiLocaleTag(): string {
    try {
        if (typeof chrome !== "undefined" && typeof chrome.i18n?.getUILanguage === "function") {
            const raw = (chrome.i18n.getUILanguage() || "").replace("_", "-");
            if (raw.toLowerCase().startsWith("en")) return "en-US";
            if (raw.toLowerCase() === "zh-tw" || raw.toLowerCase() === "zh-hk" || raw.toLowerCase() === "zh-hant") {
                return "zh-TW";
            }
            if (raw) return raw;
        }
    } catch {
        // Ignore and use default locale tag.
    }
    return "zh-CN";
}

export function formatNumber(value: number): string {
    return value.toLocaleString(uiLocaleTag());
}

export function formatDecimal(value: number, options?: Intl.NumberFormatOptions): string {
    return value.toLocaleString(uiLocaleTag(), options);
}
