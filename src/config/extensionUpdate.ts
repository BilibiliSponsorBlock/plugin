export type UpdateChannel = "stable";
export type UpdateFrequency = "daily" | "weekly" | "monthly";
export type UpdateStatus = "never" | "checking" | "success" | "unpublished" | "failed";

export const EXTENSION_RELEASE_REPOSITORY = "BilibiliSponsorBlock/plugin";
export const EXTENSION_RELEASE_TAG_PREFIX = `https://github.com/${EXTENSION_RELEASE_REPOSITORY}/releases/tag/`;
export const EXTENSION_UPDATE_ENDPOINTS = [
    "https://nkbe.top/api/bilisponsorblock/update",
    `https://api.github.com/repos/${EXTENSION_RELEASE_REPOSITORY}/releases/latest`,
] as const;

export interface ExtensionRelease {
    channel: UpdateChannel;
    version: string;
    releaseUrl: string;
    publishedAt: string;
}

export interface ExtensionUpdateState {
    lastCheck: number;
    status: UpdateStatus;
    release: ExtensionRelease | null;
}

export function normalizeUpdateFrequency(value: unknown): UpdateFrequency {
    return value === "weekly" || value === "monthly" ? value : "daily";
}

export function updateInterval(value: unknown): number {
    return ({ daily: 1, weekly: 7, monthly: 30 }[normalizeUpdateFrequency(value)]) * 24 * 60 * 60 * 1000;
}

function versionParts(value: unknown): number[] | null {
    if (typeof value !== "string" || value.trim() !== value
        || !/^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){0,3}$/.test(value)) return null;
    const parts = value.split(".").map(Number);
    return parts.every(part => part <= 65535) ? parts : null;
}

/** Numeric components, with missing components treated as zero. Invalid input is never newer. */
export function compareVersions(left: string, right: string): number | null {
    const a = versionParts(left);
    const b = versionParts(right);
    if (!a || !b) return null;
    for (let i = 0; i < 4; i++) {
        const difference = (a[i] ?? 0) - (b[i] ?? 0);
        if (difference) return Math.sign(difference);
    }
    return 0;
}

/** Also used when reading storage: imported or stale local values are not trusted. */
export function parseExtensionRelease(value: unknown): ExtensionRelease | null {
    if (!value || typeof value !== "object") return null;
    const release = value as ExtensionRelease;
    if (release.channel !== "stable" || !versionParts(release.version)) return null;
    if (
        release.releaseUrl !== EXTENSION_RELEASE_TAG_PREFIX + release.version &&
        release.releaseUrl !== EXTENSION_RELEASE_TAG_PREFIX + "v" + release.version
    ) {
        return null;
    }
    if (typeof release.publishedAt !== "string" || release.publishedAt.trim() !== release.publishedAt
        || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(release.publishedAt)
        || !Number.isFinite(Date.parse(release.publishedAt))) return null;
    return { channel: "stable", version: release.version, releaseUrl: release.releaseUrl, publishedAt: release.publishedAt };
}

export function parseGitHubLatestRelease(value: unknown): ExtensionRelease | null {
    if (!value || typeof value !== "object") return null;
    const release = value as {
        draft?: unknown;
        prerelease?: unknown;
        tag_name?: unknown;
        html_url?: unknown;
        published_at?: unknown;
    };
    if (release.draft === true || release.prerelease === true) return null;
    if (typeof release.tag_name !== "string") return null;
    const version = release.tag_name.startsWith("v") ? release.tag_name.slice(1) : release.tag_name;
    return parseExtensionRelease({
        channel: "stable",
        version,
        releaseUrl: release.html_url,
        publishedAt: release.published_at,
    });
}

export function readUpdateState(value: unknown): ExtensionUpdateState {
    const state = (value ?? {}) as ExtensionUpdateState;
    return {
        lastCheck: Number.isFinite(state.lastCheck) && state.lastCheck > 0 ? state.lastCheck : 0,
        status: ["checking", "success", "unpublished", "failed"].includes(state.status) ? state.status : "never",
        release: parseExtensionRelease(state.release),
    };
}

export function availableExtensionRelease(state: unknown, currentVersion: string): ExtensionRelease | null {
    const release = readUpdateState(state).release;
    return release && compareVersions(release.version, currentVersion) === 1 ? release : null;
}

export function updateStatusMessage(state: ExtensionUpdateState, currentVersion: string): string {
    if (state.status === "success") {
        if (!state.release || compareVersions(state.release.version, currentVersion) === null) return "extensionUpdateFailed";
        return availableExtensionRelease(state, currentVersion) ? "extensionUpdateAvailable" : "extensionUpdateCurrent";
    }
    return {
        never: "extensionUpdateNever", checking: "extensionUpdateChecking",
        unpublished: "extensionUpdateUnpublished", failed: "extensionUpdateFailed",
    }[state.status];
}
