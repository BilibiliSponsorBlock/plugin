import { isWasmAllowed } from "./capability";
import {
    DeviceCaps,
    LocalAiDevice,
    LocalAiDevicePreference,
    MODEL_VARIANTS,
    ModelVariant,
} from "./types";

export interface GpuAdapterInfoLike {
    readonly vendor?: string;
    readonly architecture?: string;
    readonly description?: string;
}

export interface GpuAdapterLike {
    readonly info?: GpuAdapterInfoLike;
}

export interface GpuLike {
    requestAdapter(): Promise<GpuAdapterLike | null>;
}

export interface ExecutionPlan {
    readonly device: LocalAiDevice;
    readonly variant: ModelVariant;
    readonly wasmThreads: number;
}

export class ExecutionPlanError extends Error {
    constructor(
        public readonly code: "model-missing" | "device-unavailable" | "incompatible-variant" | "wasm-disabled",
        message: string
    ) {
        super(message);
        this.name = "ExecutionPlanError";
    }
}

function describeAdapter(info: GpuAdapterInfoLike | undefined): string | undefined {
    if (!info) return undefined;
    const desc = info.description?.trim();
    if (desc) return desc;
    const parts = [info.vendor, info.architecture]
        .map((p) => p?.trim())
        .filter((p): p is string => Boolean(p));
    return parts.length > 0 ? parts.join(" ") : undefined;
}

function detectAppleGpu(info: GpuAdapterInfoLike | undefined, platform?: string): boolean {
    const combined = info
        ? `${info.vendor ?? ""} ${info.architecture ?? ""} ${info.description ?? ""}`.trim().toLowerCase()
        : "";
    if (combined.length > 0) {
        return combined.includes("apple") || combined.includes("metal");
    }
    // Firefox 162 on Apple Silicon exposes empty strings in `adapter.info`; fall back to OS platform
    // only when adapter metadata is absent so discrete GPUs on Windows/Linux are not misclassified.
    const plat =
        platform !== undefined
            ? platform
            : typeof navigator !== "undefined"
                ? `${navigator.platform ?? ""} ${navigator.userAgent ?? ""}`
                : "";
    return plat.toLowerCase().includes("mac");
}

export async function probeDeviceCaps(options?: {
    gpu?: GpuLike | null;
    crossOriginIsolated?: boolean;
    hasSharedArrayBuffer?: boolean;
    hardwareConcurrency?: number;
    platform?: string;
}): Promise<DeviceCaps> {
    const gpu = options?.gpu !== undefined
        ? options.gpu
        : (typeof navigator !== "undefined" ? ((navigator as unknown as { gpu?: GpuLike }).gpu ?? null) : null);

    const crossOriginIsolated = options?.crossOriginIsolated !== undefined
        ? options.crossOriginIsolated
        : Boolean((globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated);

    const hasSharedArrayBuffer = options?.hasSharedArrayBuffer !== undefined
        ? options.hasSharedArrayBuffer
        : typeof SharedArrayBuffer !== "undefined";

    const hardwareConcurrency = options?.hardwareConcurrency !== undefined
        ? options.hardwareConcurrency
        : (typeof navigator !== "undefined" && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4);

    const wasmMultiThread = crossOriginIsolated && hasSharedArrayBuffer;
    // Measured on M5 (10 cores): 4 threads saturates memory bandwidth (3.5x faster than 1T; 8T adds no gain).
    const recommendedWasmThreads = wasmMultiThread
        ? Math.min(4, Math.max(2, hardwareConcurrency))
        : 1;

    if (!gpu) {
        return {
            webgpu: false,
            isAppleGpu: false,
            wasmMultiThread,
            hardwareConcurrency,
            recommendedWasmThreads,
        };
    }

    let adapter: GpuAdapterLike | null = null;
    try {
        adapter = await gpu.requestAdapter();
    } catch {
        adapter = null;
    }

    if (!adapter) {
        return {
            webgpu: false,
            isAppleGpu: false,
            wasmMultiThread,
            hardwareConcurrency,
            recommendedWasmThreads,
        };
    }

    return {
        webgpu: true,
        adapterName: describeAdapter(adapter.info),
        isAppleGpu: detectAppleGpu(adapter.info, options?.platform),
        wasmMultiThread,
        hardwareConcurrency,
        recommendedWasmThreads,
    };
}

export function variantSupportsDevice(variant: ModelVariant, device: LocalAiDevice): boolean {
    return MODEL_VARIANTS[variant].supportedDevices.includes(device);
}

/**
 * Choose the optimal `(device, variant, wasmThreads)` pair from what is installed
 * in Cache Storage and what the current machine supports.
 */
export function resolveExecutionPlan(params: {
    devicePreference: LocalAiDevicePreference;
    installedVariants: readonly ModelVariant[];
    preferredVariant?: ModelVariant | "auto";
    caps: DeviceCaps;
    wasmAllowed?: boolean;
}): ExecutionPlan {
    const { devicePreference, installedVariants, caps } = params;
    const preferredVariant = params.preferredVariant ?? "auto";
    const wasmAllowed = params.wasmAllowed !== undefined ? params.wasmAllowed : isWasmAllowed();

    if (installedVariants.length === 0) {
        throw new ExecutionPlanError("model-missing", "No local AI model weights are installed.");
    }

    const pickForDevice = (device: LocalAiDevice): ModelVariant | null => {
        if (preferredVariant !== "auto") {
            if (installedVariants.includes(preferredVariant) && variantSupportsDevice(preferredVariant, device)) {
                return preferredVariant;
            }
        }
        // Measured on M5 Metal-3 (mmBERT-base): fp16 is 8x faster than q4f16 (182 ms vs 1463 ms) because
        // ORT WebGPU's MatMulNBits shader is tuned for M=1 decode rather than M=1024 encoding.
        // On discrete GPUs (RTX), q4f16 matches fp16 speed at ~36% the size.
        const order: ModelVariant[] =
            device === "webgpu"
                ? caps.isAppleGpu
                    ? ["fp16", "q4f16", "int8", "fp32"]
                    : ["q4f16", "fp16", "int8", "fp32"]
                : ["int8", "fp16", "fp32"];

        return order.find((v) => installedVariants.includes(v) && variantSupportsDevice(v, device)) ?? null;
    };

    if (devicePreference === "webgpu") {
        if (!caps.webgpu) {
            throw new ExecutionPlanError("device-unavailable", "WebGPU is not available on this device.");
        }
        const variant = pickForDevice("webgpu");
        if (!variant) {
            throw new ExecutionPlanError("incompatible-variant", "Installed model variant is incompatible with WebGPU.");
        }
        return { device: "webgpu", variant, wasmThreads: 1 };
    }

    if (devicePreference === "wasm") {
        if (!wasmAllowed) {
            throw new ExecutionPlanError(
                "wasm-disabled",
                "WASM CPU inference is disabled in this browser because single-threaded WASM is too slow. WebGPU is required."
            );
        }
        const variant = pickForDevice("wasm");
        if (!variant) {
            throw new ExecutionPlanError(
                "incompatible-variant",
                "Installed weights (e.g. q4f16) require WebGPU; install fp16 or int8 weights to run on WASM CPU."
            );
        }
        return { device: "wasm", variant, wasmThreads: caps.recommendedWasmThreads };
    }

    // devicePreference === "auto"
    // `int8` uses CPU `DynamicQuantizeLinear` + `MatMulInteger` kernels: running it on WASM SIMD
    // avoids GPU<->CPU tensor bounce (measured 2.6x faster than WebGPU on Apple M5: 1.50s vs 3.91s).
    if (
        wasmAllowed &&
        installedVariants.includes("int8") &&
        (preferredVariant === "int8" ||
            (preferredVariant === "auto" && installedVariants.length === 1))
    ) {
        return { device: "wasm", variant: "int8", wasmThreads: caps.recommendedWasmThreads };
    }

    if (caps.webgpu) {
        const gpuVariant = pickForDevice("webgpu");
        if (gpuVariant) {
            return { device: "webgpu", variant: gpuVariant, wasmThreads: 1 };
        }
    }

    if (!wasmAllowed) {
        throw new ExecutionPlanError(
            "wasm-disabled",
            "WebGPU is unavailable and WASM CPU inference is disabled in this browser."
        );
    }

    const wasmVariant = pickForDevice("wasm");
    if (wasmVariant) {
        return { device: "wasm", variant: wasmVariant, wasmThreads: caps.recommendedWasmThreads };
    }

    throw new ExecutionPlanError(
        "incompatible-variant",
        caps.webgpu
            ? "No compatible model variant found."
            : "WebGPU is unavailable and installed q4f16 weights cannot run on WASM CPU. Please import or download int8 or fp16 weights."
    );
}
