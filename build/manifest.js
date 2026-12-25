const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");

function mergeObjects(object1, object2) {
    for (const key in object2) {
        if (key in object1) {
            if (Array.isArray(object1[key])) {
                object1[key] = object1[key].concat(object2[key]);
            } else if (typeof object1[key] == "object") {
                mergeObjects(object1[key], object2[key]);
            } else {
                object1[key] = object2[key];
            }
        } else {
            object1[key] = object2[key];
        }
    }
}


function createManifest(browser) {
    const readManifest = name => JSON.parse(readFileSync(resolve(__dirname, "../manifest", name + ".json"), "utf8"));
    const manifest = readManifest("manifest");
    mergeObjects(manifest, readManifest((browser === "edge" ? "chrome" : browser) + "-manifest-extra"));
    return manifest;
}

module.exports = { createManifest };
