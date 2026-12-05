/** @jest-environment node */
import { readFileSync } from "fs";
import { resolve } from "path";
import {
    applyLanguageSetting,
    formatLocaleMessage,
    normalizeLanguageSetting,
    resetI18nForTests,
} from "../src/utils/i18n";

describe("normalizeLanguageSetting", () => {
    test("accepts supported locales and falls back to auto", () => {
        expect(normalizeLanguageSetting("auto")).toBe("auto");
        expect(normalizeLanguageSetting("zh_CN")).toBe("zh_CN");
        expect(normalizeLanguageSetting("zh_TW")).toBe("zh_TW");
        expect(normalizeLanguageSetting("en")).toBe("en");
        expect(normalizeLanguageSetting("fr")).toBe("auto");
        expect(normalizeLanguageSetting(null)).toBe("auto");
    });
});

describe("formatLocaleMessage", () => {
    test("substitutes named placeholders, positional args, and escaped dollars", () => {
        expect(
            formatLocaleMessage(
                {
                    message: "$COUNT$ nodes, retry at $TIME$, cost $$5",
                    placeholders: {
                        count: { content: "$1" },
                        time: { content: "$2" },
                    },
                },
                ["3", "12:00"]
            )
        ).toBe("3 nodes, retry at 12:00, cost $5");

        expect(
            formatLocaleMessage(
                {
                    message: "Hello $1",
                },
                "World"
            )
        ).toBe("Hello World");

        expect(formatLocaleMessage({ message: "Missing $1 arg" })).toBe("Missing  arg");
    });
});

describe("applyLanguageSetting", () => {
    const catalogs: Record<string, unknown> = {
        zh_CN: JSON.parse(readFileSync(resolve("public/_locales/zh_CN/messages.json"), "utf8")),
        zh_TW: JSON.parse(readFileSync(resolve("public/_locales/zh_TW/messages.json"), "utf8")),
        en: JSON.parse(readFileSync(resolve("public/_locales/en/messages.json"), "utf8")),
    };

    const nativeGetMessage = jest.fn((key: string) => `native:${key}`);
    const nativeGetUILanguage = jest.fn(() => "zh-CN");
    const sendMessageMock = jest.fn(
        (request: { message: string; locale?: string }, callback: (res: unknown) => void) => {
            if (request.message === "getLocaleMessages" && request.locale) {
                callback({ catalog: catalogs[request.locale] ?? null });
                return;
            }
            callback(null);
        }
    );
    const originalFetch = global.fetch;

    beforeEach(() => {
        resetI18nForTests();
        nativeGetMessage.mockClear();
        nativeGetUILanguage.mockClear();
        sendMessageMock.mockClear();
        global.chrome = {
            runtime: {
                getURL: (path: string) => `chrome-extension://test-id/${path}`,
                sendMessage: sendMessageMock,
            },
            i18n: {
                getMessage: nativeGetMessage,
                getUILanguage: nativeGetUILanguage,
            },
        } as unknown as typeof chrome;
        global.fetch = jest.fn(async (input: RequestInfo | URL) => {
            const url = String(input);
            const match = url.match(/_locales\/(zh_CN|zh_TW|en)\/messages\.json$/);
            if (!match) {
                return { ok: false } as Response;
            }
            return {
                ok: true,
                json: async () => catalogs[match[1]],
            } as Response;
        }) as unknown as typeof fetch;
    });

    afterEach(() => {
        resetI18nForTests();
        global.fetch = originalFetch;
        delete (globalThis as { location?: unknown }).location;
    });

    test("switches between en, zh_TW, zh_CN and restores native auto behavior in extension context", async () => {
        await applyLanguageSetting("en");
        expect(chrome.i18n.getUILanguage()).toBe("en");
        expect(chrome.i18n.getMessage("optionsTabBehavior")).toBe("Behavior");

        await applyLanguageSetting("zh_TW");
        expect(chrome.i18n.getUILanguage()).toBe("zh-TW");
        expect(chrome.i18n.getMessage("optionsTabBehavior")).toBe("行為");

        await applyLanguageSetting("zh_CN");
        expect(chrome.i18n.getUILanguage()).toBe("zh-CN");
        expect(chrome.i18n.getMessage("optionsTabBehavior")).toBe("行为");

        await applyLanguageSetting("auto");
        expect(chrome.i18n.getUILanguage()).toBe("zh-CN");
        expect(chrome.i18n.getMessage("optionsTabBehavior")).toBe("native:optionsTabBehavior");
    });

    test("loads locale catalog via background sendMessage on content-script pages", async () => {
        (globalThis as { location?: { protocol: string } }).location = { protocol: "https:" };
        await applyLanguageSetting("en");
        expect(sendMessageMock).toHaveBeenCalledWith(
            { message: "getLocaleMessages", locale: "en" },
            expect.any(Function)
        );
        expect(chrome.i18n.getMessage("optionsTabInterface")).toBe("Interface");
    });
});
