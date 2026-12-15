import { normalizeServerAddress } from "./serverConfig";

export const SERVER_IMPORT_MAX_BYTES = 64 * 1024;
export const SERVER_IMPORT_TIMEOUT_MS = 10_000;
export const COMMUNITY_SERVER_CONFIG_URL = "https://nkbe.top/bilisponsorblock/servers.v4.json";

export type ServerNodeMode = "" | "read-write" | "upstream-first" | "read-only";
export type ServerCatalogRole = "primary" | "mirror";

export interface ServerReferenceLatency {
    approxLatencyMs: number;
    checkedAt: string;
    measuredFrom: string;
}

export interface ServerNodeMetadata {
    role?: ServerCatalogRole;
    region?: string;
    mode?: ServerNodeMode;
    upstreamUrl?: string;
    providerName?: string;
    providerUrl?: string;
    referenceLatency?: ServerReferenceLatency;
}

export interface ParsedServerImport {
    primary: string;
    mirrors: string[];
    metadata?: Record<string, ServerNodeMetadata>;
}

const VALID_SERVER_MODES = new Set<ServerNodeMode>(["", "read-write", "upstream-first", "read-only"]);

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

    return normalizeServerAddress(`${url.origin}${url.pathname === "/" ? "" : url.pathname}`);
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

function parseReferenceLatency(raw: unknown): ServerReferenceLatency | undefined {
    if (!raw || typeof raw !== "object") return undefined;
    const candidate = raw as {
        approxLatencyMs?: unknown;
        checkedAt?: unknown;
        measuredFrom?: unknown;
    };
    if (
        typeof candidate.approxLatencyMs !== "number" ||
        !Number.isFinite(candidate.approxLatencyMs) ||
        candidate.approxLatencyMs < 0
    ) {
        return undefined;
    }
    return {
        approxLatencyMs: Math.round(candidate.approxLatencyMs),
        checkedAt: typeof candidate.checkedAt === "string" ? candidate.checkedAt.trim().slice(0, 32) : "",
        measuredFrom: typeof candidate.measuredFrom === "string" ? candidate.measuredFrom.trim().slice(0, 64) : "",
    };
}

function parseCatalogServers(servers: unknown[]): ParsedServerImport | null {
    if (servers.length === 0) return null;

    const primaries: string[] = [];
    const mirrors: string[] = [];
    const metadata: Record<string, ServerNodeMetadata> = {};
    const seen = new Map<string, ServerCatalogRole>();

    for (const entry of servers) {
        if (!entry || typeof entry !== "object") return null;
        const item = entry as {
            url?: unknown;
            role?: unknown;
            region?: unknown;
            mode?: unknown;
            upstreamUrl?: unknown;
            provider?: unknown;
            referenceLatency?: unknown;
        };
        const address = typeof item.url === "string" ? normalizeImportServerUrl(item.url) : null;
        if (!address) return null;

        const role: ServerCatalogRole = item.role === "primary" ? "primary" : "mirror";
        const prevRole = seen.get(address);
        if (prevRole !== undefined && !(prevRole === "mirror" && role === "primary")) {
            continue;
        }

        const nodeMeta: ServerNodeMetadata = { role };
        if (typeof item.region === "string" && item.region.trim()) {
            nodeMeta.region = item.region.trim().slice(0, 32);
        }
        if (typeof item.mode === "string" && VALID_SERVER_MODES.has(item.mode as ServerNodeMode) && item.mode !== "") {
            nodeMeta.mode = item.mode as ServerNodeMode;
        }
        if (typeof item.upstreamUrl === "string" && item.upstreamUrl.trim()) {
            const normalizedUpstream = normalizeImportServerUrl(item.upstreamUrl);
            if (normalizedUpstream) nodeMeta.upstreamUrl = normalizedUpstream;
        }
        if (item.provider && typeof item.provider === "object") {
            const provider = item.provider as { name?: unknown; url?: unknown };
            if (typeof provider.name === "string" && provider.name.trim()) {
                nodeMeta.providerName = provider.name.trim().slice(0, 80);
            }
            if (typeof provider.url === "string" && provider.url.trim()) {
                nodeMeta.providerUrl = provider.url.trim().slice(0, 300);
            }
        }
        const referenceLatency = parseReferenceLatency(item.referenceLatency);
        if (referenceLatency) {
            nodeMeta.referenceLatency = referenceLatency;
        }

        if (prevRole === "mirror" && role === "primary") {
            const mirrorIdx = mirrors.indexOf(address);
            if (mirrorIdx !== -1) mirrors.splice(mirrorIdx, 1);
            primaries.push(address);
        } else if (role === "primary") {
            primaries.push(address);
        } else {
            mirrors.push(address);
        }
        seen.set(address, role);
        metadata[address] = nodeMeta;
    }

    const ordered = [...primaries, ...mirrors];
    if (ordered.length === 0) return null;

    return {
        primary: ordered[0],
        mirrors: ordered.slice(1),
        metadata,
    };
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
                servers?: unknown;
                nodes?: unknown;
                data?: { nodes?: unknown };
            };
            if (Array.isArray(obj.servers)) {
                return parseCatalogServers(obj.servers);
            }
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
