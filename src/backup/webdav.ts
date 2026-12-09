/**
 * Minimal WebDAV client for settings backup (Nextcloud, Jianguoyun, Alist, NAS, ...).
 * Runs on extension pages, which may cross origins once the host permission is granted.
 */

export const WEBDAV_SETTINGS_STORAGE_KEY = "cloudBackupWebDav";
export const WEBDAV_LATEST_FILE = "latest.json";
export const WEBDAV_HISTORY_LIMIT = 10;
export const WEBDAV_DEFAULT_DIRECTORY = "BiliFlashDrop";
const WEBDAV_HISTORY_PATTERN = /^biliflashdrop-\d{8}-\d{6}\.json$/;
const WEBDAV_TIMEOUT_MS = 20000;

export interface WebDavSettings {
    url: string;
    username: string;
    password: string;
    directory: string;
    includeUserID: boolean;
    lastBackupAt?: string;
}

export type WebDavErrorKind = "invalidUrl" | "auth" | "notFound" | "network" | "timeout" | "http";

export class WebDavError extends Error {
    constructor(readonly kind: WebDavErrorKind, readonly status?: number, message?: string) {
        super(message ?? (status ? `WebDAV ${kind} (${status})` : `WebDAV ${kind}`));
        this.name = "WebDavError";
    }
}

export interface WebDavEntry {
    name: string;
    lastModified: string | null;
}

/** Secrets must never leave the device through the local-data export. */
export function omitCloudBackupSecrets<T extends Record<string, unknown>>(data: T): T {
    if (!data || !(WEBDAV_SETTINGS_STORAGE_KEY in data)) return data;
    const copy = { ...data };
    delete copy[WEBDAV_SETTINGS_STORAGE_KEY];
    return copy;
}

export function normalizeWebDavSettings(value: unknown): WebDavSettings | null {
    if (typeof value !== "object" || value === null) return null;
    const raw = value as Partial<WebDavSettings>;
    if (typeof raw.url !== "string" || !raw.url) return null;
    return {
        url: raw.url,
        username: typeof raw.username === "string" ? raw.username : "",
        password: typeof raw.password === "string" ? raw.password : "",
        directory: typeof raw.directory === "string" ? raw.directory : WEBDAV_DEFAULT_DIRECTORY,
        includeUserID: raw.includeUserID === true,
        lastBackupAt: typeof raw.lastBackupAt === "string" ? raw.lastBackupAt : undefined,
    };
}

function parseServerUrl(url: string): URL {
    let parsed: URL;
    try {
        parsed = new URL(url.trim());
    } catch {
        throw new WebDavError("invalidUrl");
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new WebDavError("invalidUrl");
    if (parsed.username || parsed.password) throw new WebDavError("invalidUrl");
    parsed.search = "";
    parsed.hash = "";
    if (!parsed.pathname.endsWith("/")) parsed.pathname += "/";
    return parsed;
}

export function splitWebDavDirectory(directory: string): string[] {
    return directory
        .split(/[\\/]+/)
        .map((segment) => segment.trim())
        .filter((segment) => segment && segment !== "." && segment !== "..");
}

/** Host permission pattern requested before talking to the server. */
export function getWebDavPermissionOrigin(url: string): string {
    const parsed = parseServerUrl(url);
    return `${parsed.protocol}//${parsed.hostname}/*`;
}

export function isInsecureWebDavUrl(url: string): boolean {
    try {
        const parsed = new URL(url.trim());
        return parsed.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
    } catch {
        return false;
    }
}

export function formatWebDavHistoryName(date: Date): string {
    const pad = (value: number) => String(value).padStart(2, "0");
    return `biliflashdrop-${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}-${pad(
        date.getUTCHours()
    )}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}.json`;
}

function encodeBasicAuth(username: string, password: string): string {
    const bytes = new TextEncoder().encode(`${username}:${password}`);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return `Basic ${btoa(binary)}`;
}

export function parsePropfindEntries(xml: string, directoryUrl: string): WebDavEntry[] {
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    const base = new URL(directoryUrl);
    const entries: WebDavEntry[] = [];
    for (const response of Array.from(doc.getElementsByTagNameNS("DAV:", "response"))) {
        const href = response.getElementsByTagNameNS("DAV:", "href")[0]?.textContent?.trim();
        if (!href) continue;
        let path: string;
        try {
            path = new URL(href, base).pathname;
        } catch {
            continue;
        }
        if (path.endsWith("/")) continue;
        let name = path.slice(path.lastIndexOf("/") + 1);
        try {
            name = decodeURIComponent(name);
        } catch {
            // Keep the raw segment when the server sends a malformed escape.
        }
        const lastModified = response.getElementsByTagNameNS("DAV:", "getlastmodified")[0]?.textContent?.trim() ?? null;
        entries.push({ name, lastModified });
    }
    return entries;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class WebDavClient {
    private readonly serverUrl: URL;
    private readonly segments: string[];
    private readonly authorization: string | null;

    constructor(settings: Pick<WebDavSettings, "url" | "username" | "password" | "directory">, private readonly fetchImpl: FetchLike = (input, init) => fetch(input, init)) {
        this.serverUrl = parseServerUrl(settings.url);
        this.segments = splitWebDavDirectory(settings.directory);
        this.authorization = settings.username || settings.password ? encodeBasicAuth(settings.username, settings.password) : null;
    }

    get directoryUrl(): string {
        return this.urlFor(this.segments.length, true);
    }

    fileUrl(name: string): string {
        return `${this.directoryUrl}${encodeURIComponent(name)}`;
    }

    private urlFor(depth: number, trailingSlash: boolean): string {
        const path = this.segments.slice(0, depth).map(encodeURIComponent).join("/");
        const url = new URL(this.serverUrl.toString());
        url.pathname = `${this.serverUrl.pathname}${path}${path && trailingSlash ? "/" : ""}`;
        return url.toString();
    }

    private async request(method: string, url: string, init: { body?: string; headers?: Record<string, string> } = {}): Promise<Response> {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), WEBDAV_TIMEOUT_MS);
        const headers: Record<string, string> = { ...init.headers };
        if (this.authorization) headers.Authorization = this.authorization;
        try {
            return await this.fetchImpl(url, {
                method,
                headers,
                body: init.body,
                credentials: "omit",
                cache: "no-store",
                redirect: "follow",
                signal: controller.signal,
            });
        } catch (error) {
            if (controller.signal.aborted) throw new WebDavError("timeout");
            throw new WebDavError("network", undefined, error instanceof Error ? error.message : undefined);
        } finally {
            clearTimeout(timer);
        }
    }

    private static fail(response: Response): never {
        if (response.status === 401 || response.status === 403) throw new WebDavError("auth", response.status);
        if (response.status === 404) throw new WebDavError("notFound", response.status);
        throw new WebDavError("http", response.status);
    }

    private async propfind(url: string, depth: 0 | 1): Promise<Response> {
        return this.request("PROPFIND", url, {
            headers: { Depth: String(depth), "Content-Type": "application/xml; charset=utf-8" },
            body: '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:getlastmodified/><d:resourcetype/></d:prop></d:propfind>',
        });
    }

    /** Verifies credentials and creates the backup directory (one level at a time) when missing. */
    async ensureDirectory(): Promise<void> {
        const root = await this.propfind(this.urlFor(0, true), 0);
        if (!root.ok) WebDavClient.fail(root);

        for (let depth = 1; depth <= this.segments.length; depth++) {
            const url = this.urlFor(depth, true);
            const existing = await this.propfind(url, 0);
            if (existing.ok) continue;
            if (existing.status !== 404) WebDavClient.fail(existing);
            const created = await this.request("MKCOL", url);
            // 405 means another client created it between the two requests.
            if (!created.ok && created.status !== 405) WebDavClient.fail(created);
        }
    }

    async list(): Promise<WebDavEntry[]> {
        const response = await this.propfind(this.directoryUrl, 1);
        if (!response.ok) WebDavClient.fail(response);
        return parsePropfindEntries(await response.text(), this.directoryUrl);
    }

    async put(name: string, body: string): Promise<void> {
        const response = await this.request("PUT", this.fileUrl(name), {
            body,
            headers: { "Content-Type": "application/json; charset=utf-8" },
        });
        if (!response.ok) WebDavClient.fail(response);
    }

    async get(name: string): Promise<string> {
        const response = await this.request("GET", this.fileUrl(name));
        if (!response.ok) WebDavClient.fail(response);
        return response.text();
    }

    async remove(name: string): Promise<void> {
        const response = await this.request("DELETE", this.fileUrl(name));
        if (!response.ok && response.status !== 404) WebDavClient.fail(response);
    }

    /** Writes the latest snapshot plus a timestamped copy, then trims old copies. */
    async backup(body: string, now: Date = new Date()): Promise<string> {
        await this.ensureDirectory();
        const historyName = formatWebDavHistoryName(now);
        await this.put(historyName, body);
        await this.put(WEBDAV_LATEST_FILE, body);
        await this.pruneHistory();
        return historyName;
    }

    async pruneHistory(limit = WEBDAV_HISTORY_LIMIT): Promise<string[]> {
        const history = (await this.list())
            .map((entry) => entry.name)
            .filter((name) => WEBDAV_HISTORY_PATTERN.test(name))
            .sort()
            .reverse();
        const stale = history.slice(limit);
        for (const name of stale) await this.remove(name);
        return stale;
    }
}
