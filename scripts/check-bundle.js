/* eslint-disable @typescript-eslint/no-var-requires */
/**
 * Post-build compliance guard:
 * 1. Fails if any JS/HTML/CSS file in dist/ references cdn.jsdelivr.net or unpkg.com
 *    (Chrome Web Store Blue Argon remotely-hosted-code policy).
 * 2. When --browser=firefox or --browser=safari, ensures ORT wasm & offscreen assets
 *    were NOT bundled.
 */
const fs = require("fs");
const path = require("path");

const distDir = path.resolve(__dirname, "../dist");
const browserArg = process.argv.find((a) => a.startsWith("--browser="));
const browser = browserArg ? browserArg.split("=")[1].toLowerCase() : "chrome";

const FORBIDDEN_URLS = ["cdn.jsdelivr.net", "unpkg.com"];
const TEXT_EXTS = new Set([".js", ".mjs", ".html", ".css", ".json"]);

function walk(dir, results = []) {
    if (!fs.existsSync(dir)) return results;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full, results);
        else results.push(full);
    }
    return results;
}

const files = walk(distDir);
if (files.length === 0) {
    console.error("check-bundle: dist/ is empty. Run build first.");
    process.exit(1);
}

const violations = [];
for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    if (!TEXT_EXTS.has(ext)) continue;
    const content = fs.readFileSync(file, "utf8");
    for (const forbidden of FORBIDDEN_URLS) {
        if (content.includes(forbidden)) {
            violations.push(`${path.relative(distDir, file)} contains forbidden CDN reference "${forbidden}"`);
        }
    }
}

const isChromium = ["chrome", "chromium", "edge"].includes(browser);
const hasOrtDir = fs.existsSync(path.join(distDir, "ort"));
const hasOffscreenHtml = fs.existsSync(path.join(distDir, "offscreen.html"));

if (isChromium) {
    if (!hasOrtDir || !hasOffscreenHtml) {
        violations.push("Chromium build is missing dist/ort/ or dist/offscreen.html");
    }
    const ortMjs = path.join(distDir, "ort/ort-wasm-simd-threaded.asyncify.mjs");
    const ortWasm = path.join(distDir, "ort/ort-wasm-simd-threaded.asyncify.wasm");
    if (!fs.existsSync(ortMjs) || !fs.existsSync(ortWasm)) {
        violations.push("Chromium build is missing bundled ORT asyncify WASM runtime files in dist/ort/");
    }
    const workerBundle = path.join(distDir, "js/aiInferenceWorker.js");
    if (!fs.existsSync(workerBundle)) {
        violations.push("Chromium build is missing dist/js/aiInferenceWorker.js");
    } else {
        const workerJs = fs.readFileSync(workerBundle, "utf8");
        if (!workerJs.includes("chrome-extension:")) {
            violations.push(
                "dist/js/aiInferenceWorker.js is missing the stripCdnLoader MV3 worker chrome-extension: guard (prevents blob: CSP violations)"
            );
        }
    }
} else {
    if (hasOrtDir || hasOffscreenHtml) {
        violations.push(`${browser} build must not include dist/ort/ or dist/offscreen.html`);
    }
}

if (violations.length > 0) {
    console.error("check-bundle FAILED:");
    for (const v of violations) console.error("  - " + v);
    process.exit(1);
}

console.log(`check-bundle OK (${browser}, ${files.length} files scanned, 0 CDN violations).`);
