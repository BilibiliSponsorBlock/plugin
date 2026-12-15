import { inlineWorkerHost } from "./inlineWorkerHost";
import { getOffscreenApi, offscreenHost } from "./offscreenHost";
import type { ComputeHost, HostKind } from "./types";

export type { ComputeHost, HostKind } from "./types";
export { HostTimeoutError } from "./types";

export function getLocalAiHostKind(): HostKind | null {
    const compiled = typeof __BSB_LOCAL_AI_SUPPORTED__ !== "undefined" ? __BSB_LOCAL_AI_SUPPORTED__ : false;
    if (!compiled) return null;
    if (typeof __BSB_LOCAL_AI_HOST__ !== "undefined") {
        return __BSB_LOCAL_AI_HOST__;
    }
    return "offscreen";
}

export function selectHost(): ComputeHost | null {
    const hostKind = getLocalAiHostKind();
    if (hostKind === "offscreen") {
        return getOffscreenApi() ? offscreenHost : null;
    }
    if (hostKind === "inline-worker") {
        return typeof Worker !== "undefined" ? inlineWorkerHost : null;
    }
    return null;
}

export function isLocalAiRuntimeSupported(): boolean {
    return selectHost() !== null;
}
