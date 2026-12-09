import * as React from "react";
import { createRoot } from "react-dom/client";
import Config from "../config";
import DouyinPopup from "../douyin/Popup";
import { isDouyinPage } from "../douyin/protocol";
import { initI18n } from "../utils/i18n";
import { waitFor } from "../utils/index";
import App from "./app";

document.body.innerHTML = '<div id="app"></div>';

// To prevent clickjacking
let allowPopup = window === window.top;
window.addEventListener("message", async (e): Promise<void> => {
    if (e.source !== window.parent) return;
    if (e.origin.endsWith(".bilibili.com")) {
        allowPopup = true;

        if (e.data && e.data?.type === "style") {
            const style = document.createElement("style");
            style.textContent = e.data.css;
            document.head.appendChild(style);
        }
    }
});

waitFor(() => Config.config !== null && allowPopup, 5000, 5).then(async () => {
    await initI18n();
    const root = createRoot(document.getElementById("app"));
    const render = (tab?: chrome.tabs.Tab) => {
        root.render(tab?.id !== undefined && isDouyinPage(tab.url) ? <DouyinPopup tab={tab} /> : <App />);
        setTimeout(() => {
            document.getElementById("sponsorblockPopup")?.classList.remove("sb-preload");
        }, 10);
    };
    if (window === window.top && chrome.tabs) {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            void chrome.runtime.lastError;
            render(tabs?.[0]);
        });
    } else {
        render();
    }
});
