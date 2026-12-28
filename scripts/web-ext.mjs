import { registerHooks } from "node:module";

// cheerio-select still reads isTag from domutils. The patched domutils
// release moved that export to domhandler, where the implementation lives.
const hook = registerHooks({
    load(url, context, nextLoad) {
        const result = nextLoad(url, context);
        if (url.endsWith("/node_modules/domutils/dist/index.js")) {
            const source = Buffer.from(result.source).toString("utf8");
            return { ...result, source: source + '\nexport { isTag } from "domhandler";\n' };
        }
        return result;
    },
});

try {
    await import("../node_modules/web-ext/bin/web-ext.js");
} finally {
    hook.deregister();
}
