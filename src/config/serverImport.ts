import { normalizeServerAddress } from "./serverConfig";

export const SERVER_IMPORT_MAX_BYTES = 64 * 1024;
export const SERVER_IMPORT_TIMEOUT_MS = 10_000;
export const COMMUNITY_SERVER_CONFIG_URL = "https://nkbe.top/bilisponsorblock/servers.json";

export interface ParsedServerImport {
    primary: string;
    mirrors: string[];
}

export function normalizeImportServerUrl(raw: string): string | null {
    if (typeof raw !== "string") return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 2048) return null;

    let url: URL;
    try {
        url = new URL(trimmed);
    } catch {
        return null;
    }

    if ((url.protocol !== "https:" && url.protocol !== "http:") || !url.hostname) {
        return null;
    }
    if (url.username || url.password || url.search || url.hash) {
        return null;
    }

    return normalizeServerAddress(trimmed);
}

export function isServerConfigUrl(raw: string): string | null {
    if (typeof raw !== "string") return null;
    const trimmed = raw.trim();
    if (!trimmed || /\s/.test(trimmed)) return null;

    let url: URL;
    try {
        url = new URL(trimmed);
    } catch {
        return null;
    }

    if ((url.protocol !== "https:" && url.protocol !== "http:") || !url.hostname) {
        return null;
    }
    if (url.username || url.password) {
        return null;
    }
    if (!url.pathname.toLowerCase().endsWith(".json")) {
        return null;
    }

    return url.toString();
}

function buildResult(addresses: unknown[]): ParsedServerImport | null {
    if (addresses.length === 0) return null;

    const normalized: string[] = [];
    for (const item of addresses) {
        if (typeof item !== "string") return null;
        const address = normalizeImportServerUrl(item);
        if (!address) return null;
        normalized.push(address);
    }

    const primary = normalized[0];
    const mirrors = [...new Set(normalized.slice(1))].filter((address) => address !== primary);
    return { primary, mirrors };
}

export function parseServerImportText(raw: string): ParsedServerImport | null {
    if (typeof raw !== "string") return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;

    try {
        const parsed: unknown = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
            return buildResult(parsed);
        }
        if (parsed && typeof parsed === "object") {
            const obj = parsed as {
                primary?: unknown;
                mirrors?: unknown;
                nodes?: unknown;
                data?: { nodes?: unknown };
            };
            if (typeof obj.primary === "string") {
                const mirrors =
                    obj.mirrors === undefined ? [] : Array.isArray(obj.mirrors) ? obj.mirrors : null;
                if (!mirrors) return null;
                return buildResult([obj.primary, ...mirrors]);
            }
            const nodes = Array.isArray(obj.nodes)
                ? obj.nodes
                : obj.data && typeof obj.data === "object" && Array.isArray(obj.data.nodes)
                  ? obj.data.nodes
                  : null;
            if (nodes) {
                return buildResult(
                    nodes.map((node) =>
                        node && typeof node === "object" ? (node as { address?: unknown }).address : null
                    )
                );
            }
            return null;
        }
        return null;
    } catch {
        const tokens = trimmed.split(/[\s,]+/).filter(Boolean);
        return buildResult(tokens);
    }
}
