import { getLocalAiHostKind, HostKind } from "./host";
import { DeviceCaps, LocalAiErrorCode } from "./types";

export type CapabilityTier = "gpu" | "wasm-mt" | "wasm-1t" | "unavailable";

export interface LocalAiCapability {
    readonly tier: CapabilityTier;
    readonly hostKind: HostKind | null;
    readonly webgpu: boolean;
    readonly crossOriginIsolated: boolean;
    readonly wasmThreads: number;
    readonly wasmAllowed: boolean;
    readonly reason?: LocalAiErrorCode;
}

export function isWasmAllowed(): boolean {
    return typeof __BSB_LOCAL_AI_WASM_ALLOWED__ !== "undefined" ? __BSB_LOCAL_AI_WASM_ALLOWED__ : false;
}

export function resolveCapability(
    caps: DeviceCaps | null,
    options?: {
        hostKind?: HostKind | null;
        wasmAllowed?: boolean;
    }
): LocalAiCapability {
    const hostKind = options?.hostKind !== undefined ? options.hostKind : getLocalAiHostKind();
    const wasmAllowed = options?.wasmAllowed !== undefined ? options.wasmAllowed : isWasmAllowed();
    const webgpu = Boolean(caps?.webgpu);
    const crossOriginIsolated = Boolean(caps?.wasmMultiThread);
    const wasmThreads = wasmAllowed ? (caps?.recommendedWasmThreads ?? 1) : 0;

    if (hostKind === null) {
        return {
            tier: "unavailable",
            hostKind,
            webgpu,
            crossOriginIsolated,
            wasmThreads: 0,
            wasmAllowed,
            reason: "unsupported-browser",
        };
    }

    if (webgpu) {
        return {
            tier: "gpu",
            hostKind,
            webgpu: true,
            crossOriginIsolated,
            wasmThreads,
            wasmAllowed,
        };
    }

    if (!wasmAllowed) {
        return {
            tier: "unavailable",
            hostKind,
            webgpu: false,
            crossOriginIsolated,
            wasmThreads: 0,
            wasmAllowed: false,
            reason: "wasm-disabled",
        };
    }

    return {
        tier: crossOriginIsolated ? "wasm-mt" : "wasm-1t",
        hostKind,
        webgpu: false,
        crossOriginIsolated,
        wasmThreads,
        wasmAllowed: true,
    };
}
