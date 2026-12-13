/* eslint-disable @typescript-eslint/no-var-requires */
/**
 * Webpack loader for `@huggingface/transformers` browser bundles:
 * 1. Strips hardcoded remote CDN fallback URLs (`cdn.jsdelivr.net`) so Chrome Web
 *    Store Blue Argon static scans never flag remotely hosted code.
 * 2. Extends `IS_CHROME_AVAILABLE` to recognize DedicatedWorkers running on extension
 *    protocols (`chrome-extension:`, `moz-extension:`, `safari-web-extension:`) where
 *    `globalThis.chrome` may be absent, preventing `loadWasmFactory()` from wrapping local
 *    ORT glue JS in a `blob:` URL that extension CSP (`script-src 'self'`) blocks.
 *
 * Fails the build loudly if upstream snippets change and stop matching.
 */
const CDN_PATTERNS = [
    /const\s+wasmPathPrefix\s*=\s*`https:\/\/cdn\.jsdelivr\.net\/npm\/onnxruntime-web@\$\{[^}]+\}\/dist\/`;/g,
    /ONNX_ENV\.wasm\.wasmPaths\s*=\s*`https:\/\/cdn\.jsdelivr\.net\/npm\/@huggingface\/transformers@\$\{[^}]+\}\/dist\/`;/g,
];

const CHROME_EXT_GUARD_PATTERN =
    /typeof chrome !== "undefined" && typeof chrome\.runtime !== "undefined" && typeof chrome\.runtime\.id === "string"/g;

module.exports = function stripCdnLoader(source) {
    let next = source;
    let matchedCdn = false;
    for (const pattern of CDN_PATTERNS) {
        const replaced = next.replace(
            pattern,
            'const wasmPathPrefix = ""; /* stripped for MV3: local wasmPaths configured in inference.worker.ts */'
        );
        if (replaced !== next) {
            matchedCdn = true;
            next = replaced;
        }
    }
    if (!matchedCdn) {
        throw new Error(
            `stripCdnLoader: expected cdn.jsdelivr.net wasmPaths snippet not found in ${this.resourcePath}; update loader for the new @huggingface/transformers version.`
        );
    }
    if (next.includes("cdn.jsdelivr.net")) {
        throw new Error(
            `stripCdnLoader: cdn.jsdelivr.net still present in ${this.resourcePath} after stripping.`
        );
    }

    const patchedChrome = next.replace(
        CHROME_EXT_GUARD_PATTERN,
        '(typeof chrome !== "undefined" && typeof chrome.runtime !== "undefined" && typeof chrome.runtime.id === "string") || (typeof location !== "undefined" && ["chrome-extension:", "moz-extension:", "safari-web-extension:"].includes(location.protocol))'
    );
    if (patchedChrome === next) {
        throw new Error(
            `stripCdnLoader: expected IS_CHROME_AVAILABLE snippet not found in ${this.resourcePath}; update loader for the new @huggingface/transformers version.`
        );
    }
    return patchedChrome;
};
