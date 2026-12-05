import Config from "./config";
import { initI18n } from "./utils/i18n";
import { localizeHtmlPage } from "./utils/setup";

// This is needed, if Config is not imported before Utils, things break.
// Probably due to cyclic dependencies
Config.config;

if (document.readyState === "complete") {
    init();
} else {
    document.addEventListener("DOMContentLoaded", init);
}

async function init() {
    await Config.ready;
    await initI18n();
    localizeHtmlPage();
}
