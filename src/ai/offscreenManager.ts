import type { LocalAiBenchmarkRowResult } from "./benchmark";
import {
    OFFSCREEN_DOCUMENT_PATH,
    OFFSCREEN_TARGET,
    OffscreenCommand,
    OffscreenProbeReply,
    OffscreenReply,
} from "./offscreen/protocol";
import {
    DEFAULT_LOCAL_AI_REPO,
    LocalAiDetectResult,
    LocalAiDevice,
    LocalAiDevicePreference,
    LocalAiSensitivity,
    ModelVariant,
    SubtitleCue,
} from "./types";

const IDLE_CLOSE_MS = 5 * 60 * 1000;
const SEND_RETRY_ATTEMPTS = 4;
const SEND_RETRY_DELAY_MS = 60;
const INFERENCE_TIMEOUT_MS = 120 * 1000;
const CONTROL_TIMEOUT_MS = 10 * 1000;
const EXISTING_DOC_PING_TIMEOUT_MS = 1500;

class OffscreenTimeoutError extends Error {
    constructor(command: string, timeoutMs: number) {
        super(`Offscreen command "${command}" timed out after ${Math.round(timeoutMs / 1000)}s.`);
        this.name = "OffscreenTimeoutError";
    }
}

function isTransientMessagePortError(err: unknown): boolean {
    const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
    return (
        msg.includes("receiving end does not exist") ||
        msg.includes("could not establish connection") ||
        msg.includes("message port closed")
    );
}

interface ChromeOffscreenApi {
    createDocument(options: { url: string; reasons: string[]; justification: string }): Promise<void>;
    closeDocument(): Promise<void>;
    hasDocument?: () => Promise<boolean>;
}

function getOffscreenApi(): ChromeOffscreenApi | null {
    const api = (chrome as unknown as { offscreen?: ChromeOffscreenApi }).offscreen;
    return api && typeof api.createDocument === "function" ? api : null;
}

export function isLocalAiRuntimeSupported(): boolean {
    const compiled = typeof __BSB_LOCAL_AI_SUPPORTED__ !== "undefined" ? __BSB_LOCAL_AI_SUPPORTED__ : true;
    return compiled && getOffscreenApi() !== null;
}

export class LocalAiOffscreenManager {
    private creating: Promise<void> | null = null;
    private idleTimer: ReturnType<typeof setTimeout> | null = null;
    private reqCounter = 0;

    private nextRequestId(): string {
        this.reqCounter += 1;
        return `bsb-ai-${Date.now()}-${this.reqCounter}`;
    }

    private async hasOffscreenDocument(): Promise<boolean> {
        const offscreen = getOffscreenApi();
        if (!offscreen) return false;
        if (typeof offscreen.hasDocument === "function") {
            return offscreen.hasDocument();
        }
        const runtime = chrome.runtime as unknown as {
            getContexts?: (filter: { contextTypes: string[]; documentUrls?: string[] }) => Promise<unknown[]>;
        };
        if (typeof runtime.getContexts === "function") {
            const contexts = await runtime.getContexts({
                contextTypes: ["OFFSCREEN_DOCUMENT"],
                documentUrls: [chrome.runtime.getURL(OFFSCREEN_DOCUMENT_PATH)],
            });
            return contexts.length > 0;
        }
        return false;
    }

    private sendMessageOnce<T extends OffscreenReply>(
        command: OffscreenCommand,
        timeoutMs: number
    ): Promise<T | undefined> {
        return new Promise<T | undefined>((resolve, reject) => {
            let settled = false;
            const timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                reject(new OffscreenTimeoutError(command.command, timeoutMs));
            }, timeoutMs);

            chrome.runtime.sendMessage(command, (response) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                const err = chrome.runtime.lastError;
                if (err) {
                    reject(new Error(err.message));
                    return;
                }
                resolve(response as T | undefined);
            });
        });
    }

    private async isOffscreenResponsive(): Promise<boolean> {
        try {
            const reply = await this.sendMessageOnce<OffscreenProbeReply>(
                {
                    target: OFFSCREEN_TARGET,
                    command: "probe",
                    requestId: this.nextRequestId(),
                    repo: DEFAULT_LOCAL_AI_REPO,
                },
                EXISTING_DOC_PING_TIMEOUT_MS
            );
            return Boolean(reply && "ok" in reply);
        } catch {
            return false;
        }
    }

    private async forceCloseDocument(): Promise<void> {
        if (this.idleTimer !== null) {
            clearTimeout(this.idleTimer);
            this.idleTimer = null;
        }
        const offscreen = getOffscreenApi();
        if (!offscreen) return;
        try {
            await offscreen.closeDocument();
        } catch {
            // Document may already be closed by the browser.
        }
    }

    private async ensureDocument(): Promise<void> {
        const offscreen = getOffscreenApi();
        if (!offscreen) {
            throw new Error("chrome.offscreen API is unavailable in this browser.");
        }
        if (this.creating) {
            await this.creating;
            return;
        }
        this.creating = (async () => {
            if (await this.hasOffscreenDocument()) return;
            try {
                await offscreen.createDocument({
                    url: OFFSCREEN_DOCUMENT_PATH,
                    reasons: ["WORKERS"],
                    justification: "Run on-device mmBERT-base subtitle sponsor detection in a dedicated WebGPU/WASM worker.",
                });
            } catch (err) {
                // On Chrome 113-115 (lacking hasDocument/getContexts), an existing offscreen
                // document may have survived a service worker restart. Confirm liveness via a
                // short probe rather than relying solely on Chrome's English error wording.
                const msg = err instanceof Error ? err.message : String(err);
                if (msg.toLowerCase().includes("single offscreen document")) {
                    return;
                }
                if (await this.isOffscreenResponsive()) {
                    return;
                }
                throw err;
            }
        })().finally(() => {
            this.creating = null;
        });
        await this.creating;
    }

    private touchIdleTimer(): void {
        if (this.idleTimer !== null) {
            clearTimeout(this.idleTimer);
        }
        this.idleTimer = setTimeout(() => {
            this.idleTimer = null;
            void this.disposeAndClose();
        }, IDLE_CLOSE_MS);
    }

    private async sendToOffscreen<T extends OffscreenReply>(
        command: OffscreenCommand,
        timeoutMs: number = CONTROL_TIMEOUT_MS
    ): Promise<T> {
        await this.ensureDocument();
        let lastError: unknown = null;
        for (let attempt = 0; attempt < SEND_RETRY_ATTEMPTS; attempt++) {
            try {
                const reply = await this.sendMessageOnce<T>(command, timeoutMs);
                if (reply !== undefined) {
                    this.touchIdleTimer();
                    return reply;
                }
            } catch (err) {
                if (err instanceof OffscreenTimeoutError) {
                    // Terminate the stalled worker & close the offscreen document so subsequent calls recover.
                    try {
                        await this.sendMessageOnce(
                            {
                                target: OFFSCREEN_TARGET,
                                command: "dispose",
                                requestId: this.nextRequestId(),
                            },
                            1500
                        );
                    } catch {
                        // Ignore; closeDocument below forcibly tears down the offscreen context.
                    }
                    await this.forceCloseDocument();
                    throw err;
                }
                lastError = err;
                if (!isTransientMessagePortError(err)) {
                    throw err;
                }
            }
            await new Promise((r) => setTimeout(r, SEND_RETRY_DELAY_MS * (attempt + 1)));
        }
        throw lastError instanceof Error ? lastError : new Error("Offscreen document did not respond.");
    }

    async detect(params: {
        cues: SubtitleCue[];
        sensitivity: LocalAiSensitivity;
        windowOverlap?: number;
        devicePreference: LocalAiDevicePreference;
        preferredVariant: ModelVariant | "auto";
        repo?: string;
    }): Promise<LocalAiDetectResult> {
        if (!isLocalAiRuntimeSupported()) {
            return {
                ok: false,
                code: "unsupported-browser",
                message: "Local AI inference requires Chromium MV3 (Chrome/Edge 113+).",
            };
        }
        try {
            return await this.sendToOffscreen<LocalAiDetectResult>(
                {
                    target: OFFSCREEN_TARGET,
                    command: "detect",
                    requestId: this.nextRequestId(),
                    repo: params.repo || DEFAULT_LOCAL_AI_REPO,
                    cues: params.cues,
                    sensitivity: params.sensitivity,
                    windowOverlap: params.windowOverlap,
                    devicePreference: params.devicePreference,
                    preferredVariant: params.preferredVariant,
                    ortMjsUrl: chrome.runtime.getURL("ort/ort-wasm-simd-threaded.asyncify.mjs"),
                    ortWasmUrl: chrome.runtime.getURL("ort/ort-wasm-simd-threaded.asyncify.wasm"),
                },
                INFERENCE_TIMEOUT_MS
            );
        } catch (err) {
            return {
                ok: false,
                code: "worker-error",
                message: err instanceof Error ? err.message : String(err),
            };
        }
    }

    async probe(repo: string = DEFAULT_LOCAL_AI_REPO): Promise<OffscreenProbeReply | { ok: false; message: string }> {
        if (!isLocalAiRuntimeSupported()) {
            return { ok: false, message: "Local AI inference requires Chromium MV3 (Chrome/Edge 113+)." };
        }
        try {
            return await this.sendToOffscreen<OffscreenProbeReply>({
                target: OFFSCREEN_TARGET,
                command: "probe",
                requestId: this.nextRequestId(),
                repo,
            });
        } catch (err) {
            return {
                ok: false,
                message: err instanceof Error ? err.message : String(err),
            };
        }
    }

    async benchmark(params: {
        variant: ModelVariant;
        device: LocalAiDevice;
        sensitivity: LocalAiSensitivity;
        repo?: string;
    }): Promise<LocalAiBenchmarkRowResult> {
        const key = `${params.variant}:${params.device}`;
        if (!isLocalAiRuntimeSupported()) {
            return {
                key,
                ok: false,
                variant: params.variant,
                device: params.device,
                threads: 1,
                error: "Local AI inference requires Chromium MV3 (Chrome/Edge 113+).",
            };
        }
        try {
            return await this.sendToOffscreen<LocalAiBenchmarkRowResult>(
                {
                    target: OFFSCREEN_TARGET,
                    command: "benchmark",
                    requestId: this.nextRequestId(),
                    repo: params.repo || DEFAULT_LOCAL_AI_REPO,
                    variant: params.variant,
                    device: params.device,
                    sensitivity: params.sensitivity,
                    ortMjsUrl: chrome.runtime.getURL("ort/ort-wasm-simd-threaded.asyncify.mjs"),
                    ortWasmUrl: chrome.runtime.getURL("ort/ort-wasm-simd-threaded.asyncify.wasm"),
                },
                INFERENCE_TIMEOUT_MS
            );
        } catch (err) {
            return {
                key,
                ok: false,
                variant: params.variant,
                device: params.device,
                threads: 1,
                error: err instanceof Error ? err.message : String(err),
            };
        }
    }

    async disposeAndClose(): Promise<void> {
        if (this.idleTimer !== null) {
            clearTimeout(this.idleTimer);
            this.idleTimer = null;
        }
        const offscreen = getOffscreenApi();
        if (!offscreen) return;
        if (!(await this.hasOffscreenDocument())) return;

        try {
            await this.sendToOffscreen(
                {
                    target: OFFSCREEN_TARGET,
                    command: "dispose",
                    requestId: this.nextRequestId(),
                },
                CONTROL_TIMEOUT_MS
            );
        } catch {
            // Best-effort cleanup before closing offscreen document.
        }
        await this.forceCloseDocument();
    }
}

export const localAiOffscreenManager = new LocalAiOffscreenManager();
