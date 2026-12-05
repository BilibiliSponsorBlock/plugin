import Config from "./config";
import { initI18n } from "./utils/i18n";
import { waitFor } from "./utils/";
import { localizeHtmlPage } from "./utils/setup";

if (document.readyState === "complete") {
    init();
} else {
    document.addEventListener("DOMContentLoaded", init);
}

async function init() {
    await Config.ready;
    await initI18n();
    localizeHtmlPage();

    await waitFor(() => Config.config !== null);

    if (!Config.config.darkMode) {
        document.documentElement.setAttribute("data-theme", "light");
    }
}
