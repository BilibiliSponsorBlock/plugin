import { normalizeServerAddress } from "./serverConfig";

export const SERVER_IMPORT_MAX_BYTES = 256 * 1024;
export const SERVER_IMPORT_TIMEOUT_MS = 10_000;
export const SERVER_IMPORT_MAX_SERVERS = 512;

export type ServerNodeMode = "" | "read-write" | "upstream-first" | "read-only";
export type ServerCatalogRole = "primary" | "mirror";

export interface ServerReferenceLatency {
    approxLatencyMs: number;
    checkedAt: string;
    measuredFrom: string;
}

export interface ServerNodeMetadata {
    role?: ServerCatalogRole;
    owner?: string;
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

const VALID_SERVER_MODES = new Set<ServerNodeMode>(["read-write", "upstream-first", "read-only"]);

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

    if (url.protocol !== "https:" || !url.hostname) {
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
    if (!trimmed || trimmed.length > 2048 || /\s/.test(trimmed)) return null;

    let url: URL;
    try {
        url = new URL(trimmed);
    } catch {
        return null;
    }

    if (url.protocol !== "https:" || !url.hostname) {
        return null;
    }
    if (url.username || url.password || url.hash) {
        return null;
    }
    if (!url.pathname.toLowerCase().endsWith(".json")) {
        return null;
    }

    return url.toString();
}

function normalizeHttpsLink(raw: unknown, maxLength: number): string | undefined {
    if (typeof raw !== "string") return undefined;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > maxLength) return undefined;

    let url: URL;
    try {
        url = new URL(trimmed);
    } catch {
        return undefined;
    }

    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) {
        return undefined;
    }

    return url.toString();
}

function buildResult(addresses: unknown[]): ParsedServerImport | null {
    if (addresses.length === 0 || addresses.length > SERVER_IMPORT_MAX_SERVERS) return null;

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
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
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
    if (servers.length === 0 || servers.length > SERVER_IMPORT_MAX_SERVERS) return null;

    const primaries: string[] = [];
    const mirrors: string[] = [];
    const metadata: Record<string, ServerNodeMetadata> = {};
    const seen = new Set<string>();

    for (const entry of servers) {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
        const item = entry as {
            url?: unknown;
            role?: unknown;
            owner?: unknown;
            region?: unknown;
            mode?: unknown;
            upstreamUrl?: unknown;
            provider?: unknown;
            referenceLatency?: unknown;
        };
        const address = typeof item.url === "string" ? normalizeImportServerUrl(item.url) : null;
        if (!address) return null;
        if (seen.has(address)) continue;
        seen.add(address);

        const role: ServerCatalogRole = item.role === "primary" ? "primary" : "mirror";
        if (role === "primary") {
            primaries.push(address);
        } else {
            mirrors.push(address);
        }

        const nodeMeta: ServerNodeMetadata = { role };
        if (typeof item.owner === "string" && item.owner.trim()) {
            nodeMeta.owner = item.owner.trim().slice(0, 64);
        }
        if (typeof item.region === "string" && item.region.trim()) {
            nodeMeta.region = item.region.trim().slice(0, 32);
        }
        if (typeof item.mode === "string" && VALID_SERVER_MODES.has(item.mode as ServerNodeMode)) {
            nodeMeta.mode = item.mode as ServerNodeMode;
        }
        if (typeof item.upstreamUrl === "string" && item.upstreamUrl.trim()) {
            const normalizedUpstream = normalizeImportServerUrl(item.upstreamUrl);
            if (normalizedUpstream) nodeMeta.upstreamUrl = normalizedUpstream;
        }
        if (item.provider && typeof item.provider === "object" && !Array.isArray(item.provider)) {
            const provider = item.provider as { name?: unknown; url?: unknown };
            if (typeof provider.name === "string" && provider.name.trim()) {
                nodeMeta.providerName = provider.name.trim().slice(0, 80);
            }
            const providerUrl = normalizeHttpsLink(provider.url, 300);
            if (providerUrl) {
                nodeMeta.providerUrl = providerUrl;
            }
        }
        const referenceLatency = parseReferenceLatency(item.referenceLatency);
        if (referenceLatency) {
            nodeMeta.referenceLatency = referenceLatency;
        }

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
    if (new TextEncoder().encode(raw).length > SERVER_IMPORT_MAX_BYTES) return null;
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
