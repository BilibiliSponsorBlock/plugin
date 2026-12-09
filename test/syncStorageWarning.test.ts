/** @jest-environment jsdom */
import { readFileSync } from "fs";
import { resolve } from "path";
import { SYNC_STORAGE_ERROR_KEY, StorageChangesObject } from "../src/config/config";
import { setupSyncStorageWarning } from "../src/options/syncStorageWarning";

const messages = JSON.parse(readFileSync(resolve(__dirname, "../public/_locales/en/messages.json"), "utf8"));

function setup(stored: Record<string, unknown>) {
    let listener: (changes: StorageChangesObject, area: string) => void;
    global.chrome = {
        i18n: {
            getMessage: (key: string, substitutions: string[]) => messages[key].message
                .replace("$TIME$", substitutions[0]).replace("$ERROR$", substitutions[1]),
        },
        storage: {
            local: { get: (_key, done) => done(stored) },
            onChanged: { addListener: (callback) => { listener = callback; }, removeListener: jest.fn() },
        },
    } as unknown as typeof chrome;
    const element = document.createElement("div");
    element.className = "sync-storage-warning hidden";
    const dispose = setupSyncStorageWarning(element);
    return { element, dispose, change: (changes: StorageChangesObject, area = "local") => listener(changes, area) };
}

test("a recorded sync quota failure is shown and suggests WebDAV backup", () => {
    const { element } = setup({ [SYNC_STORAGE_ERROR_KEY]: { time: 0, keys: ["whitelistedChannels"], message: "QUOTA_BYTES quota exceeded" } });
    expect(element.classList.contains("hidden")).toBe(false);
    expect(element.textContent).toContain("QUOTA_BYTES quota exceeded");
    expect(element.textContent).toContain("WebDAV");
});

test("the warning follows later failures and hides once sync succeeds again", () => {
    const { element, change, dispose } = setup({});
    expect(element.classList.contains("hidden")).toBe(true);
    change({ [SYNC_STORAGE_ERROR_KEY]: { newValue: { time: 1, keys: ["x"], message: "QUOTA_BYTES_PER_ITEM quota exceeded" } } });
    expect(element.textContent).toContain("QUOTA_BYTES_PER_ITEM");
    change({ [SYNC_STORAGE_ERROR_KEY]: { newValue: { time: 2, keys: ["x"], message: "ignored" } } }, "sync");
    expect(element.textContent).toContain("QUOTA_BYTES_PER_ITEM");
    change({ [SYNC_STORAGE_ERROR_KEY]: { oldValue: {} } });
    expect(element.classList.contains("hidden")).toBe(true);
    dispose();
    expect(chrome.storage.onChanged.removeListener).toHaveBeenCalled();
});
