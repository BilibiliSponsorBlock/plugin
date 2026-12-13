export const LOCAL_AI_KEEPALIVE_PORT = "bsb-local-ai-keepalive";
const KEEPALIVE_PING_INTERVAL_MS = 10_000;

export function isEphemeralLocalAiHost(): boolean {
    return typeof __BSB_LOCAL_AI_HOST__ !== "undefined" && __BSB_LOCAL_AI_HOST__ === "inline-worker";
}

export interface LocalAiKeepaliveSession {
    stop: () => void;
    wasDisconnected: () => boolean;
}

/**
 * Keep ephemeral MV2/background-page hosts (Firefox & Safari) alive while an active
 * inference or benchmark request is running, then immediately disconnect so the
 * browser can reclaim memory once idle. Also reports whether the background page
 * unexpectedly disconnected mid-request (e.g. browser eviction / hard kill).
 */
export function startLocalAiKeepaliveSession(): LocalAiKeepaliveSession {
    if (!isEphemeralLocalAiHost()) {
        return {
            stop: () => undefined,
            wasDisconnected: () => false,
        };
    }
    if (typeof chrome === "undefined" || typeof chrome.runtime?.connect !== "function") {
        return {
            stop: () => undefined,
            wasDisconnected: () => false,
        };
    }

    let port: chrome.runtime.Port | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let stopped = false;
    let intentionallyStopped = false;
    let disconnectedBeforeStop = false;
    let connected = false;

    const cleanup = () => {
        if (stopped) return;
        stopped = true;
        if (timer !== null) {
            clearInterval(timer);
            timer = null;
        }
        if (port) {
            try {
                port.disconnect();
            } catch {
                // Ignore if already disconnected.
            }
            port = null;
        }
    };

    try {
        port = chrome.runtime.connect({ name: LOCAL_AI_KEEPALIVE_PORT });
        connected = true;
        port.onDisconnect.addListener(() => {
            if (!intentionallyStopped) {
                disconnectedBeforeStop = true;
            }
            port = null;
            cleanup();
        });
        const sendPing = () => {
            if (!port || stopped) return;
            try {
                port.postMessage({ t: "ping" });
            } catch {
                if (connected && !intentionallyStopped) {
                    disconnectedBeforeStop = true;
                }
                cleanup();
            }
        };
        sendPing();
        timer = setInterval(sendPing, KEEPALIVE_PING_INTERVAL_MS);
    } catch {
        cleanup();
    }

    return {
        stop: () => {
            intentionallyStopped = true;
            cleanup();
        },
        wasDisconnected: () => disconnectedBeforeStop,
    };
}

export function startLocalAiKeepalive(): () => void {
    return startLocalAiKeepaliveSession().stop;
}
