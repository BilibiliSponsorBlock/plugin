import Config from "../config";
import {
    applyBackupSnapshot,
    BackupFormatError,
    BackupSnapshot,
    createBackupSnapshot,
    parseBackupSnapshot,
    summarizeBackupSnapshot,
} from "../backup/snapshot";
import {
    getWebDavPermissionOrigin,
    isInsecureWebDavUrl,
    normalizeWebDavSettings,
    WEBDAV_DEFAULT_DIRECTORY,
    WEBDAV_LATEST_FILE,
    WEBDAV_SETTINGS_STORAGE_KEY,
    WebDavClient,
    WebDavError,
    WebDavSettings,
} from "../backup/webdav";

const msg = (key: string, substitutions?: string | string[]) => chrome.i18n.getMessage(key, substitutions);

function loadSettings(): Promise<WebDavSettings | null> {
    return new Promise((resolve) => {
        chrome.storage.local.get(WEBDAV_SETTINGS_STORAGE_KEY, (items) => {
            resolve(normalizeWebDavSettings(items?.[WEBDAV_SETTINGS_STORAGE_KEY]));
        });
    });
}

function saveSettings(settings: WebDavSettings | null): Promise<void> {
    return new Promise((resolve, reject) => {
        const done = () => (chrome.runtime?.lastError ? reject(new Error(chrome.runtime.lastError.message)) : resolve());
        if (settings) chrome.storage.local.set({ [WEBDAV_SETTINGS_STORAGE_KEY]: settings }, done);
        else chrome.storage.local.remove(WEBDAV_SETTINGS_STORAGE_KEY, done);
    });
}

/** Must run first inside the click handler so Firefox still sees the user gesture. */
function requestOrigin(url: string): Promise<boolean> {
    const origin = getWebDavPermissionOrigin(url);
    if (!chrome.permissions?.request) return Promise.resolve(false);
    return new Promise((resolve) => {
        chrome.permissions.request({ origins: [origin] }, (granted) => {
            resolve(Boolean(granted) && !chrome.runtime?.lastError);
        });
    });
}

function describeError(error: unknown): string {
    if (error instanceof BackupFormatError) return msg("webdavErrorFormat");
    if (error instanceof WebDavError) {
        switch (error.kind) {
            case "invalidUrl":
                return msg("webdavErrorInvalidUrl");
            case "auth":
                return msg("webdavErrorAuth");
            case "notFound":
                return msg("webdavErrorNotFound");
            case "timeout":
                return msg("webdavErrorTimeout");
            case "network":
                return msg("webdavErrorNetwork");
            default:
                return msg("webdavErrorHttp", String(error.status ?? ""));
        }
    }
    return error instanceof Error ? error.message : String(error);
}

function formatTime(iso: string | undefined): string {
    if (!iso) return "";
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

function setButtonDisabled(button: HTMLElement, disabled: boolean): void {
    button.classList.toggle("disabled", disabled);
    if (button instanceof HTMLButtonElement) button.disabled = disabled;
}

export function setupWebDavBackup(element: HTMLElement, reloadPage: () => void = () => window.location.reload()): void {
    const urlInput = element.querySelector<HTMLInputElement>(".webdav-url");
    const usernameInput = element.querySelector<HTMLInputElement>(".webdav-username");
    const passwordInput = element.querySelector<HTMLInputElement>(".webdav-password");
    const directoryInput = element.querySelector<HTMLInputElement>(".webdav-directory");
    const includeUserIDInput = element.querySelector<HTMLInputElement>(".webdav-include-userid");
    const insecureWarning = element.querySelector<HTMLElement>(".webdav-insecure-warning");
    const saveButton = element.querySelector<HTMLElement>(".webdav-save");
    const backupButton = element.querySelector<HTMLElement>(".webdav-backup");
    const restoreButton = element.querySelector<HTMLElement>(".webdav-restore");
    const clearButton = element.querySelector<HTMLElement>(".webdav-clear");
    const status = element.querySelector<HTMLElement>(".webdav-status");
    const preview = element.querySelector<HTMLElement>(".webdav-restore-preview");
    const previewText = element.querySelector<HTMLElement>(".webdav-restore-summary");
    const previewUserID = element.querySelector<HTMLElement>(".webdav-restore-userid");
    const confirmButton = element.querySelector<HTMLElement>(".webdav-restore-confirm");
    const cancelButton = element.querySelector<HTMLElement>(".webdav-restore-cancel");

    let saved: WebDavSettings | null = null;
    let pendingRestore: BackupSnapshot | null = null;
    let busy = false;

    const setStatus = (text: string, kind: "info" | "success" | "error" = "info") => {
        status.textContent = text;
        status.dataset.state = kind;
    };

    const readForm = (): WebDavSettings => ({
        url: urlInput.value.trim(),
        username: usernameInput.value,
        password: passwordInput.value,
        directory: directoryInput.value.trim() || WEBDAV_DEFAULT_DIRECTORY,
        includeUserID: includeUserIDInput.checked,
        lastBackupAt: saved?.url === urlInput.value.trim() ? saved?.lastBackupAt : undefined,
    });

    const hasUnsavedConnectionChanges = (): boolean => {
        if (!saved) return false;
        const current = readForm();
        return (
            current.url !== saved.url ||
            current.username !== saved.username ||
            current.password !== saved.password ||
            current.directory !== saved.directory
        );
    };

    const showIdleStatus = () => {
        if (!saved) setStatus(msg("webdavStatusNotConfigured"));
        else if (hasUnsavedConnectionChanges()) setStatus(msg("webdavStatusUnsaved"));
        else if (saved.lastBackupAt) setStatus(msg("webdavStatusLastBackup", formatTime(saved.lastBackupAt)));
        else setStatus(msg("webdavStatusConfigured"));
    };

    const syncButtons = () => {
        const dirty = hasUnsavedConnectionChanges();
        setButtonDisabled(backupButton, !saved || busy || dirty);
        setButtonDisabled(restoreButton, !saved || busy || dirty);
        setButtonDisabled(clearButton, !saved || busy);
        setButtonDisabled(saveButton, busy);
    };

    const updateInsecureWarning = () => insecureWarning.classList.toggle("hidden", !isInsecureWebDavUrl(urlInput.value));

    const fillForm = (settings: WebDavSettings | null) => {
        urlInput.value = settings?.url ?? "";
        usernameInput.value = settings?.username ?? "";
        passwordInput.value = settings?.password ?? "";
        directoryInput.value = settings?.directory ?? WEBDAV_DEFAULT_DIRECTORY;
        includeUserIDInput.checked = settings?.includeUserID ?? false;
        updateInsecureWarning();
    };

    const hidePreview = () => {
        pendingRestore = null;
        preview.classList.add("hidden");
    };

    /** Runs an action with the permission prompt first, then reports errors in the status line. */
    const run = async (settings: WebDavSettings, pendingText: string, action: (client: WebDavClient) => Promise<void>) => {
        if (busy) return;
        let granted: boolean;
        try {
            granted = await requestOrigin(settings.url);
        } catch (error) {
            setStatus(describeError(error), "error");
            return;
        }
        if (!granted) {
            setStatus(msg("webdavErrorPermission"), "error");
            return;
        }

        busy = true;
        syncButtons();
        setStatus(pendingText);
        try {
            await action(new WebDavClient(settings));
        } catch (error) {
            setStatus(describeError(error), "error");
        } finally {
            busy = false;
            syncButtons();
        }
    };

    saveButton.addEventListener("click", () => {
        const settings = readForm();
        hidePreview();
        void run(settings, msg("webdavStatusTesting"), async (client) => {
            await client.ensureDirectory();
            await saveSettings(settings);
            saved = settings;
            setStatus(msg("webdavStatusConnected"), "success");
        });
    });

    backupButton.addEventListener("click", () => {
        if (!saved || hasUnsavedConnectionChanges()) return;
        const settings: WebDavSettings = { ...saved, includeUserID: includeUserIDInput.checked };
        hidePreview();
        void run(settings, msg("webdavStatusBackingUp"), async (client) => {
            const snapshot = createBackupSnapshot(
                Config.cachedSyncConfig as unknown as Record<string, unknown>,
                Config.cachedLocalStorage as unknown as Record<string, unknown>,
                {
                    includeUserID: settings.includeUserID,
                    extensionVersion: chrome.runtime.getManifest().version,
                }
            );
            await client.backup(JSON.stringify(snapshot));
            saved = { ...settings, lastBackupAt: snapshot.createdAt };
            await saveSettings(saved);
            setStatus(msg("webdavStatusBackedUp", formatTime(snapshot.createdAt)), "success");
        });
    });

    restoreButton.addEventListener("click", () => {
        if (!saved || hasUnsavedConnectionChanges()) return;
        hidePreview();
        void run(saved, msg("webdavStatusRestoring"), async (client) => {
            const snapshot = parseBackupSnapshot(await client.get(WEBDAV_LATEST_FILE));
            const summary = summarizeBackupSnapshot(snapshot);
            pendingRestore = snapshot;
            previewText.textContent = msg("webdavRestoreSummary", [
                formatTime(summary.createdAt) || "?",
                summary.extensionVersion || "?",
                String(summary.syncKeyCount),
                String(summary.localKeys.length),
            ]);
            previewUserID.classList.toggle("hidden", !summary.includesUserID);
            preview.classList.remove("hidden");
            showIdleStatus();
        });
    });

    confirmButton.addEventListener("click", () => {
        if (!pendingRestore) return;
        applyBackupSnapshot(
            pendingRestore,
            { config: Config.config as unknown as Record<string, unknown>, local: Config.local as unknown as Record<string, unknown> },
            Object.keys(Config.syncDefaults)
        );
        hidePreview();
        setStatus(msg("webdavRestored"), "success");
        // Same as the JSON import: reload once the debounced storage writes have been issued.
        setTimeout(reloadPage, 500);
    });

    cancelButton.addEventListener("click", hidePreview);

    clearButton.addEventListener("click", () => {
        if (busy || !saved || !confirm(msg("webdavClearConfirm"))) return;
        void saveSettings(null).then(() => {
            saved = null;
            fillForm(null);
            hidePreview();
            syncButtons();
            showIdleStatus();
        });
    });

    const onConnectionFieldInput = () => {
        updateInsecureWarning();
        hidePreview();
        syncButtons();
        if (saved && !busy) showIdleStatus();
    };

    urlInput.addEventListener("input", onConnectionFieldInput);
    usernameInput.addEventListener("input", onConnectionFieldInput);
    passwordInput.addEventListener("input", onConnectionFieldInput);
    directoryInput.addEventListener("input", onConnectionFieldInput);
    includeUserIDInput.addEventListener("change", () => {
        if (!saved) return;
        saved = { ...saved, includeUserID: includeUserIDInput.checked };
        void saveSettings(saved);
    });

    void loadSettings().then((settings) => {
        saved = settings;
        fillForm(settings);
        syncButtons();
        showIdleStatus();
    });
}
