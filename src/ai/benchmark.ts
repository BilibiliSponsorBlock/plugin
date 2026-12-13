import { isWasmAllowed } from "./capability";
import { variantSupportsDevice } from "./device";
import {
    DeviceCaps,
    LocalAiDevice,
    MODEL_VARIANTS,
    ModelVariant,
    SubtitleCue,
} from "./types";

export type BenchmarkSkipReasonCode = "no-webgpu" | "q4f16-no-wasm" | "wasm-disabled" | "unsupported-device";

export interface BenchmarkCandidate {
    readonly key: string;
    readonly variant: ModelVariant;
    readonly device: LocalAiDevice;
    readonly threads: number;
    readonly runnable: boolean;
    readonly skipReasonCode?: BenchmarkSkipReasonCode;
    readonly skipReason?: string;
}

export interface LocalAiBenchmarkRowResult {
    readonly key: string;
    readonly ok: boolean;
    readonly variant: ModelVariant;
    readonly device: LocalAiDevice;
    readonly threads: number;
    readonly loadMs?: number;
    readonly warmupMs?: number;
    readonly shortMs?: number;
    readonly shortTokens?: number;
    readonly full1024Ms?: number;
    readonly full1024Tokens?: number;
    readonly estimatedMedianVideoMs?: number;
    readonly detectedSpans?: number;
    readonly topConfidence?: number;
    readonly sanityPassed?: boolean;
    readonly error?: string;
}

/**
 * Enumerate every `(variant, device)` combination for the currently installed weights,
 * annotating unsupported cells (e.g. `q4f16 x wasm` or `* x webgpu` without GPU) so the UI
 * can display transparent skip reasons.
 */
export function buildBenchmarkCandidates(
    installedVariants: readonly ModelVariant[],
    caps: DeviceCaps | null,
    wasmAllowed: boolean = isWasmAllowed()
): BenchmarkCandidate[] {
    const webgpuAvailable = Boolean(caps?.webgpu);
    const wasmThreads = caps?.recommendedWasmThreads ?? 1;
    const devices: LocalAiDevice[] = ["webgpu", "wasm"];
    const candidates: BenchmarkCandidate[] = [];

    for (const variant of installedVariants) {
        for (const device of devices) {
            const key = `${variant}:${device}`;
            const threads = device === "wasm" ? wasmThreads : 1;

            if (device === "webgpu" && !webgpuAvailable) {
                candidates.push({
                    key,
                    variant,
                    device,
                    threads,
                    runnable: false,
                    skipReasonCode: "no-webgpu",
                    skipReason: "WebGPU unavailable",
                });
                continue;
            }

            if (device === "wasm" && !wasmAllowed) {
                candidates.push({
                    key,
                    variant,
                    device,
                    threads: 1,
                    runnable: false,
                    skipReasonCode: "wasm-disabled",
                    skipReason: "WASM disabled in this browser (WebGPU required)",
                });
                continue;
            }

            if (!variantSupportsDevice(variant, device)) {
                candidates.push({
                    key,
                    variant,
                    device,
                    threads,
                    runnable: false,
                    skipReasonCode:
                        variant === "q4f16" && device === "wasm"
                            ? "q4f16-no-wasm"
                            : "unsupported-device",
                    skipReason:
                        variant === "q4f16" && device === "wasm"
                            ? "q4f16 requires WebGPU (GatherBlockQuantized unsupported on WASM)"
                            : `${variant} does not support ${device}`,
                });
                continue;
            }

            candidates.push({
                key,
                variant,
                device,
                threads,
                runnable: true,
            });
        }
    }

    return candidates;
}

/**
 * Pick the fastest valid benchmark result (lowest estimated 3-window median video time,
 * breaking ties in favor of smaller model artifact size).
 */
export function pickRecommendedBenchmark(
    results: readonly LocalAiBenchmarkRowResult[]
): LocalAiBenchmarkRowResult | null {
    const valid = results.filter(
        (r) =>
            r.ok &&
            r.sanityPassed !== false &&
            typeof r.estimatedMedianVideoMs === "number" &&
            Number.isFinite(r.estimatedMedianVideoMs)
    );
    if (valid.length === 0) return null;

    return [...valid].sort((a, b) => {
        const diff = (a.estimatedMedianVideoMs ?? Infinity) - (b.estimatedMedianVideoMs ?? Infinity);
        if (Math.abs(diff) > 15) return diff;
        return MODEL_VARIANTS[a.variant].approxBytes - MODEL_VARIANTS[b.variant].approxBytes;
    })[0];
}

/**
 * Build a deterministic ~1024-token Chinese subtitle transcript containing an embedded
 * sponsor pitch so the benchmark measures true full-window (`seq=1024`) throughput.
 */
export function buildFullWindowBenchmarkCues(): SubtitleCue[] {
    const fillerLines = [
        "今天我们来深入剖析一下浏览器端推理引擎的调度策略与内存布局设计",
        "首先我们需要了解不同硬件后端在矩阵乘法和量化算子上的性能特征差异",
        "在桌面端独立显卡上四比特词表搭配八比特骨干权重能够兼顾体积和极速推理",
        "而在苹果芯片统一内存架构下原生半精度矩阵运算往往比模拟量化着色器更快",
        "对于没有独立显卡或者未启用显卡加速的轻薄本设备多线程指令集同样非常实用",
        "只要合理开启跨源隔离并且对最后一个短窗口使用动态序列长度就能大幅减少耗时",
        "接下来我们把注意力放回到字幕时间轴对齐和滑动窗口边缘权重拼接的实现细节",
        "双向编码器在阅读铺垫句时能够同时观察后文出现的品牌词和优惠券引导话术",
        "因此将相邻窗口重叠区域内离边界更远的预测概率作为最终结果能明显压低误差",
        "实际测试中我们可以看到官方中文字幕桶的区间边界误差已经被压缩到两秒左右",
    ];
    const sponsorLines = [
        "在继续看下一段代码之前先感谢一下本期视频的合作伙伴品牌赞助支持",
        "很多观众私信问我平时长时间对着电脑写代码怎么保护眼睛和颈椎健康",
        "我这段时间一直在使用这款旗舰全光谱护眼台灯搭配自适应腰托人体工学椅",
        "显色指数高达九十八无频闪蓝光危害并且支持自动感应环境亮度无极调节",
        "现在点击视频下方简介或者评论区置顶专属链接就能直接领取粉丝立减优惠券",
        "限时优惠叠加平台满减直降三百元下单还额外赠送一年只换不修质保服务",
    ];

    const cues: SubtitleCue[] = [];
    let t = 0;
    // ~24 cues * ~26-30 chars + sponsor block -> ~1000+ tokens with mmBERT SentencePiece BPE
    for (let block = 0; block < 4; block++) {
        for (const line of fillerLines) {
            cues.push({ from: t, to: t + 4, text: line });
            t += 4;
        }
        if (block === 1) {
            for (const line of sponsorLines) {
                cues.push({ from: t, to: t + 5, text: line });
                t += 5;
            }
        }
    }
    return cues;
}
