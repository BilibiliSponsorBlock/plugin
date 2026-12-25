import assert from "node:assert/strict";
import { test } from "node:test";
import { Script } from "node:vm";
import { resolve } from "node:path/posix";
import { build } from "vite";
import { classicEntries, extensionConfig } from "../build/vite-config.mjs";

async function buildOutput(options) {
    const config = extensionConfig(options);
    const { output } = await build({
        ...config,
        logLevel: "silent",
        build: { ...config.build, write: false },
    });
    return output;
}

test("manifest scripts are standalone classic bundles", async () => {
    for (const entry of Object.keys(classicEntries)) {
        const output = await buildOutput({ browser: "chrome", store: false, entry });
        assert.equal(output.length, 1);
        const [chunk] = output;
        assert.equal(chunk.fileName, `js/${entry}.js`);
        assert.deepEqual(chunk.imports, []);
        assert.deepEqual(chunk.dynamicImports, []);
        new Script(chunk.code, { filename: chunk.fileName });
    }
});

test("extension pages reference emitted modules and browser assets", async () => {
    for (const browser of ["chrome", "edge", "firefox", "safari"]) {
        const output = await buildOutput({ browser, store: false });
        const files = new Map(output.map(file => [file.fileName, file]));
        const manifest = JSON.parse(files.get("manifest.json").source);
        assert.equal(manifest.manifest_version, ["chrome", "edge"].includes(browser) ? 3 : 2);
        assert.equal(files.has("icons/IconSponsorBlocker512px.png"), browser === "safari");
        assert.ok(files.has(`_locales/${manifest.default_locale}/messages.json`));
        for (const page of ["popup.html", manifest.options_ui.page, "help/index.html", "contributions/index.html", "wrapped/index.html"]) {
            const html = Buffer.from(files.get(page).source).toString("utf8");
            const script = html.match(/<script type="module" src="([^"]+)"/);
            assert.ok(script, page);
            const scriptPath = resolve("/", page, "..", script[1]).slice(1);
            assert.equal(files.get(scriptPath)?.type, "chunk", scriptPath);
        }
    }
});
