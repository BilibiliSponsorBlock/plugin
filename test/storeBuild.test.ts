/** @jest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import ExtensionUpdate from "../src/components/ExtensionUpdate";

import { createManifest } from "../build/manifest";

jest.mock("../src/config", () => ({
    __esModule: true,
    default: {
        config: {
            extensionUpdateChannel: "stable",
            extensionUpdateFrequency: "daily",
        },
        local: {
            extensionUpdate: {
                lastCheck: 0,
                status: "success",
                release: {
                    channel: "stable",
                    version: "9.9.9",
                    releaseUrl: "https://github.com/BilibiliSponsorBlock/plugin/releases/tag/9.9.9",
                    publishedAt: "2026-12-05T00:00:00Z",
                },
            },
        },
        configLocalListeners: [],
        configSyncListeners: [],
    },
}));

function readGeneratedManifest(browser: string) {
    return createManifest(browser) as {
        permissions: string[];
        optional_permissions?: string[];
        host_permissions?: string[];
        action?: { default_title?: string };
        browser_action?: { default_title?: string };
        browser_specific_settings?: {
            gecko?: {
                id?: string;
                strict_min_version?: string;
                data_collection_permissions?: {
                    required?: string[];
                };
            };
            gecko_android?: {
                strict_min_version?: string;
            };
        };
    };
}

test("Chrome manifest declares its expected permissions", () => {
    const manifest = readGeneratedManifest("chrome");
    expect(manifest.permissions).toContain("alarms");
    expect(manifest.optional_permissions).toContain("webNavigation");
    expect(manifest.host_permissions).toEqual(["https://*.bilibili.com/*"]);
    expect(manifest.action?.default_title).toBe("__MSG_fullName__");
});

test("Firefox manifest declares its permissions and Gecko add-on ID", () => {
    const manifest = readGeneratedManifest("firefox");
    expect(manifest.permissions).toContain("alarms");
    expect(manifest.permissions).not.toContain("https://bsb.prts.cc/*");
    expect(manifest.permissions).not.toContain("https://bsb.mugendaimewtype.com/*");
    expect(manifest.browser_action?.default_title).toBe("__MSG_fullName__");
    expect(manifest.browser_specific_settings?.gecko?.id).toBe("biliflashdrop@nkbe.top");
    expect(manifest.browser_specific_settings?.gecko?.strict_min_version).toBe("140.0");
    expect(manifest.browser_specific_settings?.gecko?.data_collection_permissions?.required).toEqual(["none"]);
    expect(manifest.browser_specific_settings?.gecko_android?.strict_min_version).toBe("142.0");
});

test("ExtensionUpdate renders nothing when __STORE_BUILD__ is enabled", async () => {
    const globalScope = globalThis as unknown as {
        IS_REACT_ACT_ENVIRONMENT?: boolean;
        __STORE_BUILD__?: boolean;
        chrome?: unknown;
    };
    globalScope.IS_REACT_ACT_ENVIRONMENT = true;
    globalScope.__STORE_BUILD__ = true;
    globalScope.chrome = {
        i18n: { getMessage: (key: string) => key },
        runtime: { getManifest: () => ({ version: "0.19.0" }), sendMessage: jest.fn() },
    };

    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: Root;
    try {
        await act(async () => {
            root = createRoot(container);
            root.render(React.createElement(ExtensionUpdate, { compact: true }));
        });
        expect(container.innerHTML).toBe("");

        await act(async () => {
            root.render(React.createElement(ExtensionUpdate));
        });
        expect(container.innerHTML).toBe("");
    } finally {
        await act(async () => root?.unmount());
        container.remove();
        delete globalScope.IS_REACT_ACT_ENVIRONMENT;
        delete globalScope.__STORE_BUILD__;
        delete globalScope.chrome;
    }
});
