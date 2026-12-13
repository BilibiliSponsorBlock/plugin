import { buildBenchmarkCandidates } from "../src/ai/benchmark";
import { resolveCapability } from "../src/ai/capability";
import { ExecutionPlanError, probeDeviceCaps, resolveExecutionPlan } from "../src/ai/device";
import { DeviceCaps } from "../src/ai/types";

const GPU_CAPS: DeviceCaps = {
    webgpu: true,
    adapterName: "Apple M5",
    isAppleGpu: true,
    wasmMultiThread: false,
    hardwareConcurrency: 10,
    recommendedWasmThreads: 1,
};

const NO_GPU_1T_CAPS: DeviceCaps = {
    webgpu: false,
    isAppleGpu: false,
    wasmMultiThread: false,
    hardwareConcurrency: 10,
    recommendedWasmThreads: 1,
};

const NO_GPU_MT_CAPS: DeviceCaps = {
    webgpu: false,
    isAppleGpu: false,
    wasmMultiThread: true,
    hardwareConcurrency: 10,
    recommendedWasmThreads: 4,
};

describe("localAi capability & Apple GPU fallback", () => {
    test("resolveCapability maps every tier across offscreen and inline-worker hosts", () => {
        expect(resolveCapability(GPU_CAPS, { hostKind: "inline-worker", wasmAllowed: false })).toMatchObject({
            tier: "gpu",
            hostKind: "inline-worker",
            webgpu: true,
            wasmAllowed: false,
            wasmThreads: 0,
        });

        expect(resolveCapability(NO_GPU_MT_CAPS, { hostKind: "offscreen", wasmAllowed: true })).toMatchObject({
            tier: "wasm-mt",
            wasmThreads: 4,
            wasmAllowed: true,
        });

        expect(resolveCapability(NO_GPU_1T_CAPS, { hostKind: "offscreen", wasmAllowed: true })).toMatchObject({
            tier: "wasm-1t",
            wasmThreads: 1,
            wasmAllowed: true,
        });

        expect(resolveCapability(NO_GPU_1T_CAPS, { hostKind: "inline-worker", wasmAllowed: false })).toMatchObject({
            tier: "unavailable",
            reason: "wasm-disabled",
        });

        expect(resolveCapability(GPU_CAPS, { hostKind: null, wasmAllowed: false })).toMatchObject({
            tier: "unavailable",
            reason: "unsupported-browser",
        });
    });

    test("probeDeviceCaps detects Apple GPU on empty adapter.info only when platform is Mac", async () => {
        const emptyInfoGpu = {
            requestAdapter: async () => ({
                info: { vendor: "", architecture: "", description: "" },
            }),
        };
        const macCaps = await probeDeviceCaps({
            gpu: emptyInfoGpu,
            crossOriginIsolated: false,
            hasSharedArrayBuffer: false,
            hardwareConcurrency: 10,
            platform: "MacIntel",
        });
        expect(macCaps.webgpu).toBe(true);
        expect(macCaps.isAppleGpu).toBe(true);

        const linuxCaps = await probeDeviceCaps({
            gpu: emptyInfoGpu,
            crossOriginIsolated: false,
            hasSharedArrayBuffer: false,
            hardwareConcurrency: 10,
            platform: "Linux x86_64",
        });
        expect(linuxCaps.isAppleGpu).toBe(false);

        const discreteOnMac = await probeDeviceCaps({
            gpu: {
                requestAdapter: async () => ({
                    info: { vendor: "amd", architecture: "rdna2", description: "AMD Radeon" },
                }),
            },
            crossOriginIsolated: false,
            hasSharedArrayBuffer: false,
            hardwareConcurrency: 10,
            platform: "MacIntel",
        });
        expect(discreteOnMac.isAppleGpu).toBe(false);
    });

    test("resolveExecutionPlan rejects WASM and prefers WebGPU fp16 when wasmAllowed=false", () => {
        expect(() =>
            resolveExecutionPlan({
                devicePreference: "wasm",
                installedVariants: ["fp16", "int8"],
                caps: GPU_CAPS,
                wasmAllowed: false,
            })
        ).toThrow(ExecutionPlanError);

        try {
            resolveExecutionPlan({
                devicePreference: "auto",
                installedVariants: ["int8"],
                caps: NO_GPU_1T_CAPS,
                wasmAllowed: false,
            });
            throw new Error("Expected ExecutionPlanError");
        } catch (err) {
            expect(err).toBeInstanceOf(ExecutionPlanError);
            expect((err as ExecutionPlanError).code).toBe("wasm-disabled");
        }

        // Skips int8 WASM shortcut and picks WebGPU fp16 on Apple Silicon.
        const plan = resolveExecutionPlan({
            devicePreference: "auto",
            installedVariants: ["int8", "fp16"],
            caps: GPU_CAPS,
            wasmAllowed: false,
        });
        expect(plan).toEqual({ device: "webgpu", variant: "fp16", wasmThreads: 1 });
    });

    test("buildBenchmarkCandidates marks WASM rows disabled when wasmAllowed=false", () => {
        const candidates = buildBenchmarkCandidates(["fp16", "int8"], GPU_CAPS, false);
        const wasmRows = candidates.filter((c) => c.device === "wasm");
        expect(wasmRows).toHaveLength(2);
        for (const row of wasmRows) {
            expect(row.runnable).toBe(false);
            expect(row.skipReasonCode).toBe("wasm-disabled");
        }
        const gpuRows = candidates.filter((c) => c.device === "webgpu");
        expect(gpuRows.every((r) => r.runnable)).toBe(true);
    });
});
