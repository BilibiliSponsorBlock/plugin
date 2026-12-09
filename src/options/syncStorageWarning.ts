import { SYNC_STORAGE_ERROR_KEY, SyncStorageError } from "../config/config";

function isSyncStorageError(value: unknown): value is SyncStorageError {
    const error = value as Partial<SyncStorageError> | undefined;
    return Boolean(error) && typeof error.time === "number" && typeof error.message === "string" && Array.isArray(error.keys);
}

/**
 * Show the last failed chrome.storage.sync write (e.g. quota exceeded) so the
 * user knows some settings only live on this device, and point to WebDAV.
 */
export function setupSyncStorageWarning(element: HTMLElement): () => void {
    const render = (value: unknown) => {
        if (!isSyncStorageError(value)) {
            element.classList.add("hidden");
            element.textContent = "";
            return;
        }
        element.textContent = chrome.i18n.getMessage("syncStorageWriteFailed", [
            new Date(value.time).toLocaleString(),
            value.message,
        ]);
        element.classList.remove("hidden");
    };

    chrome.storage.local.get(SYNC_STORAGE_ERROR_KEY, (items) => render(items?.[SYNC_STORAGE_ERROR_KEY]));
    const listener = (changes: { [key: string]: chrome.storage.StorageChange }, area: string) => {
        if (area === "local" && SYNC_STORAGE_ERROR_KEY in changes) render(changes[SYNC_STORAGE_ERROR_KEY].newValue);
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
}
