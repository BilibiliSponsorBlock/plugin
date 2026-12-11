import { buildBrowserTarget, isStoreBuild } from "./buildFlags";
import { UpdateSource } from "./extensionUpdate";

/**
 * Firefox builds (desktop and Android) follow AMO; Chromium and Safari builds follow GitHub releases.
 * Decided at build time: Chromium also defines a `browser` global, so runtime sniffing is unreliable.
 */
export function currentUpdateSource(): UpdateSource {
    return buildBrowserTarget() === "firefox" ? "amo" : "github";
}

/**
 * Chromium store builds are updated by their stores, so they do not check at all.
 * Firefox always checks AMO, including copies uploaded from a non-store build.
 */
export function extensionUpdateCheckEnabled(): boolean {
    return !isStoreBuild() || currentUpdateSource() === "amo";
}
