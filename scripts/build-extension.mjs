import { execFileSync } from "node:child_process";
import { rm } from "node:fs/promises";
import { parseArgs } from "node:util";
import { build } from "vite";
import { classicEntries, extensionConfig } from "../build/vite-config.mjs";

const { positionals: [browser], values } = parseArgs({
    allowPositionals: true,
    options: {
        store: { type: "boolean", default: false },
        development: { type: "boolean", default: false },
        watch: { type: "boolean", default: false },
    },
});
if (!["chrome", "edge", "firefox", "safari"].includes(browser)) {
    throw new Error("Specify a browser target: chrome, edge, firefox, or safari.");
}

execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "--noEmit"], { stdio: "inherit" });
if (!values.watch) await rm(new URL("../dist/", import.meta.url), { recursive: true, force: true });

// Manifest scripts are classic scripts. Extension pages can share ES modules.
const config = { browser, ...values };
await build(extensionConfig(config));
for (const entry of Object.keys(classicEntries)) {
    await build(extensionConfig({ ...config, entry }));
}
