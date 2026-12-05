import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const releaseRepository = "BilibiliSponsorBlock/plugin";
const stableVersionPattern = /^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){0,3}$/;

export function isStableVersion(version) {
    return typeof version === "string" && version === version.trim() && stableVersionPattern.test(version)
        && version.split(".").every(part => Number(part) <= 65535);
}

export function validateReleaseVersion(version, tag) {
    if (!isStableVersion(version)) throw new Error("manifest.json must contain a valid numeric extension version.");
    if (typeof tag !== "string" || !tag) throw new Error("RELEASE_TAG is required.");
    const tagVersion = tag.startsWith("v") ? tag.slice(1) : tag;
    if (!isStableVersion(tagVersion)) return false;
    if (tagVersion !== version) throw new Error("Release tag does not match manifest.json version; refusing to publish mislabeled packages.");
    return true;
}

export function getBuildVersion(currentVersion, tag) {
    if (typeof tag !== "string" || !tag) throw new Error("RELEASE_TAG is required.");
    const tagVersion = tag.startsWith("v") ? tag.slice(1) : tag;
    if (isStableVersion(tagVersion)) return tagVersion;
    // Non-numeric tags retain the development version and never publish stable updates.
    validateReleaseVersion(currentVersion, tag);
    return currentVersion;
}

export function createUpdatePayload(version, tag, release) {
    const stable = validateReleaseVersion(version, tag);
    if (!release || release.tagName !== tag || typeof release.isDraft !== "boolean"
        || typeof release.isPrerelease !== "boolean") {
        throw new Error("GitHub release metadata is missing or does not match RELEASE_TAG.");
    }
    if (!stable || release.isDraft || release.isPrerelease) return null;
    const releaseUrl = `https://github.com/${releaseRepository}/releases/tag/${encodeURIComponent(tag)}`;
    if (release.url !== releaseUrl) throw new Error("Unexpected GitHub release URL.");
    return { channel: "stable", version, releaseUrl };
}

export function getUpdateEndpoint(serverUrl) {
    if (typeof serverUrl !== "string" || /\s/.test(serverUrl)) {
        throw new Error("UPDATE_SERVER_URL must be an HTTPS server URL without whitespace.");
    }
    let url;
    try { url = new URL(serverUrl); } catch { throw new Error("UPDATE_SERVER_URL must be an HTTPS server URL."); }
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
        throw new Error("UPDATE_SERVER_URL must use HTTPS without credentials, query parameters or fragments.");
    }
    url.pathname = `${url.pathname.replace(/\/+$/, "")}/api/update`;
    return url.href;
}

/** Never log the secret, response body, or fetch exception (which may contain request details). */
export async function publishUpdate({ serverUrl, key, payload }, {
    fetchImpl = globalThis.fetch,
    sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
} = {}) {
    const endpoint = getUpdateEndpoint(serverUrl);
    if (typeof key !== "string" || key.length < 32 || /\s/.test(key)) {
        throw new Error("UPDATE_PUBLISH_KEY must be a dedicated secret of at least 32 characters without whitespace.");
    }
    for (let attempt = 0; attempt < 3; attempt++) {
        let response;
        try {
            response = await fetchImpl(endpoint, {
                method: "POST",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
                body: JSON.stringify(payload),
                // A redirect must never forward the publishing credential to another endpoint.
                redirect: "error",
                signal: AbortSignal.timeout(15_000),
            });
        } catch {
            if (attempt === 2) throw new Error("Update publication failed after three network attempts.");
            await sleep(1000 * (attempt + 1));
            continue;
        }
        if (response.ok) {
            let data;
            try { data = await response.json(); } catch { throw new Error("Update server returned invalid JSON."); }
            if (data?.channel !== payload.channel || data?.version !== payload.version
                || data?.releaseUrl !== payload.releaseUrl || typeof data?.publishedAt !== "string"
                || !Number.isFinite(Date.parse(data.publishedAt))) {
                throw new Error("Update server did not confirm the published version.");
            }
            return data;
        }
        await response.body?.cancel();
        if ((response.status === 429 || response.status >= 500) && attempt < 2) {
            await sleep(1000 * (attempt + 1));
            continue;
        }
        throw new Error(`Update publication rejected (HTTP ${response.status}).`);
    }
}

async function main() {
    const manifestFlag = process.argv.indexOf("--manifest");
    if (manifestFlag >= 0 && (!process.argv[manifestFlag + 1] || process.argv[manifestFlag + 1].startsWith("--"))) {
        throw new Error("--manifest requires a file path.");
    }
    const manifestPath = manifestFlag >= 0
        ? resolve(process.argv[manifestFlag + 1])
        : new URL("../manifest/manifest.json", import.meta.url);
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    const tag = process.env.RELEASE_TAG;
    if (process.argv.includes("--prepare-version")) {
        const version = getBuildVersion(manifest.version, tag);
        if (validateReleaseVersion(version, tag)) {
            manifest.version = version;
            await writeFile(manifestPath, `${JSON.stringify(manifest, null, 4)}\n`);
            console.log(`Prepared extension version ${version} from release tag.`);
        } else {
            console.log("Non-stable tag: keeping the development manifest version; stable update publication will be skipped.");
        }
        return;
    }
    if (process.argv.includes("--validate-version")) {
        const stable = validateReleaseVersion(manifest.version, tag);
        console.log(stable ? "Stable release tag matches the extension version." : "Non-stable tag: stable update publication will be skipped.");
        return;
    }
    const flag = process.argv.indexOf("--release-file");
    if (flag < 0 || !process.argv[flag + 1]) throw new Error("--release-file is required.");
    const release = JSON.parse(await readFile(process.argv[flag + 1], "utf8"));
    const payload = createUpdatePayload(manifest.version, tag, release);
    if (!payload) {
        console.log("Skipping stable update publication for a draft, prerelease or non-stable tag.");
        return;
    }
    await publishUpdate({ serverUrl: process.env.UPDATE_SERVER_URL, key: process.env.UPDATE_PUBLISH_KEY, payload });
    console.log(`Published stable extension version ${payload.version}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    main().catch(error => {
        console.error(error instanceof SyntaxError ? "Invalid release metadata JSON." : error.message);
        process.exitCode = 1;
    });
}
