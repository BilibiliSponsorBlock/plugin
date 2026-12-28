import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import manifestTools from "./manifest.js";
import cssTools from "./minifyCss.js";
import configTools from "./checkConfig.js";

const edgeLocales = new Set(["de", "en", "es", "fr", "it", "ko", "nl", "pl", "pt_BR", "ru", "sk", "sv", "tr", "uk", "zh_CN"]);
const pages = {
    contributions: "contributions/index.tsx",
    wrapped: "wrapped/index.tsx",
    popup: "popup/popupRender.tsx",
    options: "options.ts",
    help: "help.ts",
};
export const classicEntries = {
    background: "background.ts",
    content: "content.ts",
    document: "document/document.ts",
};

function extensionAssets(browser, development) {
    return {
        name: "extension-assets",
        async buildStart() {
            for (const file of ["config.json", "config.json.example"]) this.addWatchFile(resolve(file));
            await configTools.checkConfig();
        },
        async generateBundle() {
            for (const name of ["manifest", "chrome-manifest-extra", "firefox-manifest-extra", "safari-manifest-extra"]) {
                this.addWatchFile(resolve("manifest", name + ".json"));
            }
            const manifest = manifestTools.createManifest(browser);
            this.emitFile({
                type: "asset",
                fileName: "manifest.json",
                source: JSON.stringify(manifest, null, development ? undefined : 2),
            });

            const publicDirectory = resolve("public");
            this.addWatchFile(publicDirectory);
            for (const entry of await readdir(publicDirectory, { recursive: true, withFileTypes: true })) {
                const sourcePath = resolve(entry.parentPath, entry.name);
                if (entry.isDirectory()) {
                    this.addWatchFile(sourcePath);
                    continue;
                }
                const fileName = sourcePath.slice(publicDirectory.length + 1).replaceAll("\\", "/");
                if (!entry.isFile() || fileName.split("/").includes(".git")
                    || entry.name === "crowdin.yml" || fileName === "manifest.json") continue;
                if (browser !== "safari" && /^icons\/IconSponsorBlocker(512|1024)px\.png$/.test(fileName)) continue;

                this.addWatchFile(sourcePath);
                let source = await readFile(sourcePath);
                if (fileName.startsWith("_locales/")) {
                    const locale = fileName.split("/")[1];
                    if (browser === "edge" && !edgeLocales.has(locale)) continue;
                    const messages = JSON.parse(source.toString("utf8"));
                    if (!messages.fullName || !messages.Description) continue;
                    if (browser === "safari") {
                        shorten(messages.fullName, 50);
                        shorten(messages.Description, 80, /^.+(?=\. )/);
                    }
                    if (browser === "edge") shorten(messages.Description, 132, false);
                    for (const message of Object.values(messages)) {
                        if (message && typeof message === "object") {
                            delete message.description;
                            for (const placeholder of Object.values(message.placeholders ?? {})) {
                                if (placeholder && typeof placeholder === "object") delete placeholder.description;
                            }
                        }
                    }
                    source = JSON.stringify(messages);
                } else if (!development && fileName.endsWith(".css")) {
                    source = cssTools.minifyCss(source.toString("utf8"));
                }
                this.emitFile({ type: "asset", fileName, source });
            }
        },
    };
}

function shorten(entry, limit, suffix = /^.+(?= [-–])/) {
    if (entry.message.length <= limit) return;
    if (suffix) entry.message = entry.message.match(suffix)?.[0] ?? entry.message;
    if (entry.message.length > limit) entry.message = entry.message.slice(0, limit - 3) + "...";
}

export function extensionConfig({ browser, store, development, watch, entry }) {
    const entries = entry ? { [entry]: classicEntries[entry] } : pages;
    return defineConfig({
        configFile: false,
        publicDir: false,
        mode: development ? "development" : "production",
        define: {
            __STORE_BUILD__: JSON.stringify(store),
            __BROWSER_TARGET__: JSON.stringify(browser),
            "process.env.NODE_ENV": JSON.stringify(development ? "development" : "production"),
        },
        plugins: entry ? [] : [extensionAssets(browser, development)],
        build: {
            target: ["chrome102", "firefox140", "safari16.4"],
            emptyOutDir: false,
            minify: !development,
            sourcemap: development ? "inline" : false,
            modulePreload: false,
            watch: watch ? {} : null,
            rolldownOptions: {
                input: Object.fromEntries(Object.entries(entries).map(([name, path]) => [name, resolve("src", path)])),
                output: {
                    format: entry ? "iife" : "es",
                    codeSplitting: entry ? false : undefined,
                    entryFileNames: "js/[name].js",
                    chunkFileNames: "js/chunks/[name].js",
                },
            },
        },
    });
}
