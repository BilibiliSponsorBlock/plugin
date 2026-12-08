import Config from "../config";
import {
    builtinServers, isOfficialServers, normalizeOfficialServers, normalizeServerPreferences,
    resolveServers, OfficialServers,
} from "./officialServers";
import { normalizeServerAddress } from "./serverConfig";
import type { ServerNodeMetadata } from "./serverImport";

export function getOfficialServers(): OfficialServers {
    const remote = Config.local?.officialServers;
    if (!isOfficialServers(remote) || remote.version <= builtinServers.version) return builtinServers;
    const normalized = normalizeOfficialServers(remote);
    // Repair snapshots saved before address normalization was enforced, without waiting for a newer OTA version.
    if (normalized !== remote) Config.local.officialServers = normalized;
    return normalized;
}

export function getEffectiveServers() {
    return resolveServers(getOfficialServers(), Config.config.serverPreferences);
}

export function setPrimaryServer(address: string | null): void {
    if (address !== null) address = normalizeServerAddress(address);
    const preferences = Config.config.serverPreferences;
    const official = getOfficialServers();
    const isOfficial = address === null || official.nodes.map((node) => normalizeServerAddress(node.address))
        .includes(normalizeServerAddress(address));
    Config.config.serverPreferences = normalizeServerPreferences({
        ...preferences, primary: address,
        followOfficial: isOfficial,
    });
}

export function addServer(address: string): void {
    const preferences = Config.config.serverPreferences;
    Config.config.serverPreferences = normalizeServerPreferences({
        ...preferences, added: [...new Set([...preferences.added, normalizeServerAddress(address)])],
    });
}

export function removeServer(address: string): void {
    address = normalizeServerAddress(address);
    const preferences = Config.config.serverPreferences;
    const node = getOfficialServers().nodes.find((node) => normalizeServerAddress(node.address) === address);
    Config.config.serverPreferences = normalizeServerPreferences({
        ...preferences,
        added: preferences.added.filter((item) => normalizeServerAddress(item) !== address),
        excludedIds: node ? [...new Set([...preferences.excludedIds, node.id])] : preferences.excludedIds,
    });
}

export function getServerMetadata(address: string): ServerNodeMetadata | undefined {
    const normalized = normalizeServerAddress(address);
    if (!normalized) return undefined;
    return Config.local?.serverMetadata?.[normalized];
}

export function mergeServerMetadata(metadata?: Record<string, ServerNodeMetadata>): void {
    if (!metadata) return;
    const entries = Object.entries(metadata);
    if (entries.length === 0) return;
    const next: Record<string, ServerNodeMetadata> = { ...(Config.local?.serverMetadata ?? {}) };
    for (const [address, meta] of entries) {
        const normalized = normalizeServerAddress(address);
        if (normalized) next[normalized] = meta;
    }
    Config.local.serverMetadata = next;
}

export function applyImportedServers(
    primary: string,
    mirrors: string[],
    metadata?: Record<string, ServerNodeMetadata>
): void {
    const normalizedPrimary = normalizeServerAddress(primary);
    const uniqueMirrors = [...new Set(mirrors.map(normalizeServerAddress))].filter(
        (address) => address && address !== normalizedPrimary
    );
    mergeServerMetadata(metadata);
    Config.config.serverPreferences = normalizeServerPreferences({
        ...Config.config.serverPreferences,
        primary: normalizedPrimary,
        followOfficial: false,
        added: uniqueMirrors,
    });
}

export function promoteMirrorToPrimary(address: string): void {
    const normalizedTarget = normalizeServerAddress(address);
    if (!normalizedTarget) return;

    const effective = getEffectiveServers();
    const currentPrimary = normalizeServerAddress(effective.primary);
    if (currentPrimary === normalizedTarget) return;

    const remainingMirrors = [
        ...(currentPrimary ? [currentPrimary] : []),
        ...effective.mirrors.map(normalizeServerAddress),
    ].filter((item) => item && item !== normalizedTarget);

    const preferences = Config.config.serverPreferences;
    const official = getOfficialServers();
    const isOfficial = official.nodes.some(
        (node) => normalizeServerAddress(node.address) === normalizedTarget
    );

    Config.config.serverPreferences = normalizeServerPreferences({
        ...preferences,
        primary: normalizedTarget,
        followOfficial: isOfficial && preferences.followOfficial,
        added: [...new Set(remainingMirrors)],
    });
}

export function resetServerList(): void {
    Config.config.serverPreferences = {
        ...Config.config.serverPreferences, followOfficial: true, excludedIds: [], added: [],
    };
}

