import {
    DEFAULT_POSTPROCESS_CONFIG,
    DetectedSponsorSpan,
    LOCAL_AI_WINDOW_OVERLAPS,
    LocalAiSensitivity,
    LocalAiWindowOverlap,
    PostprocessConfig,
    SubtitleCue,
} from "./types";

export interface SlidingWindow {
    readonly start: number;
    readonly validLen: number;
    readonly seqLen: number;
    readonly inputIds: number[];
    readonly attentionMask: number[];
}

export interface TokenizedCues {
    readonly tokenIds: number[];
    readonly cueSpans: Array<[number, number]>;
}

/**
 * Normalize a single subtitle cue line so it never injects stray newlines into
 * the `\n`-delimited sequence expected by mmBERT-small.
 */
export function sanitizeCueText(raw: string): string {
    return raw.replace(/\r?\n+/g, " ").trim();
}

export function normalizeWindowOverlap(
    value: unknown,
    fallback: LocalAiWindowOverlap = 128
): LocalAiWindowOverlap {
    const num = typeof value === "number" ? value : Number(value);
    if (LOCAL_AI_WINDOW_OVERLAPS.includes(num as LocalAiWindowOverlap)) {
        return num as LocalAiWindowOverlap;
    }
    return fallback;
}

export function sensitivityToThreshold(
    sensitivity: LocalAiSensitivity,
    config: PostprocessConfig = DEFAULT_POSTPROCESS_CONFIG
): number {
    switch (sensitivity) {
        case "conservative":
            return config.conservative_threshold;
        case "aggressive":
            return config.max_span_f1_threshold;
        case "balanced":
        default:
            return config.recommended_threshold;
    }
}

/**
 * Decode an IEEE-754 binary16 (uint16 bit pattern) into an IEEE-754 float64 number.
 * Required because ORT WebGPU returns `Uint16Array` for float16 output tensors.
 */
export function decodeFloat16(h: number): number {
    const sign = (h & 0x8000) >> 15;
    const exp = (h & 0x7c00) >> 10;
    const mant = h & 0x03ff;
    if (exp === 0) {
        return (sign ? -1 : 1) * Math.pow(2, -14) * (mant / 1024);
    }
    if (exp === 31) {
        return mant ? Number.NaN : sign ? -Infinity : Infinity;
    }
    return (sign ? -1 : 1) * Math.pow(2, exp - 15) * (1 + mant / 1024);
}

/**
 * Convert flattened 2-class logits `[validLen * 2]` (either float32 or uint16 fp16)
 * into sponsor class probabilities `P(class=1)`.
 */
export function logitsToSponsorProbs(
    logitsData: ArrayLike<number>,
    validLen: number,
    isFloat16: boolean
): Float32Array {
    const probs = new Float32Array(validLen);
    for (let i = 0; i < validLen; i++) {
        const z0 = isFloat16 ? decodeFloat16(logitsData[i * 2]) : Number(logitsData[i * 2]);
        const z1 = isFloat16 ? decodeFloat16(logitsData[i * 2 + 1]) : Number(logitsData[i * 2 + 1]);
        if (Number.isNaN(z0) || Number.isNaN(z1)) {
            probs[i] = 0;
            continue;
        }
        const mx = Math.max(z0, z1);
        const e0 = Math.exp(z0 - mx);
        const e1 = Math.exp(z1 - mx);
        probs[i] = e1 / (e0 + e1);
    }
    return probs;
}

/**
 * Tokenize cues one by one and join with the separator token id (`\n` -> 108),
 * recording each cue's `[startTok, endTok)` span.
 * Verified bit-exact across 50/50 held-out videos against Python transformers v5.
 */
export function tokenizeCuesWithSpans(
    cues: readonly SubtitleCue[],
    encodeText: (text: string) => number[],
    separatorTokenIds: readonly number[]
): TokenizedCues {
    const tokenIds: number[] = [];
    const cueSpans: Array<[number, number]> = [];
    for (let i = 0; i < cues.length; i++) {
        if (i > 0) {
            for (let s = 0; s < separatorTokenIds.length; s++) {
                tokenIds.push(separatorTokenIds[s]);
            }
        }
        const start = tokenIds.length;
        const text = sanitizeCueText(cues[i].text);
        if (text.length > 0) {
            const ids = encodeText(text);
            for (let j = 0; j < ids.length; j++) {
                tokenIds.push(ids[j]);
            }
        }
        const end = tokenIds.length;
        cueSpans.push(end > start ? [start, end] : [0, 0]);
    }
    return { tokenIds, cueSpans };
}

/**
 * Slice a full token sequence into overlapping windows matching `prepare_windows.py`.
 * When `padToWindowSize` is false (default), the tail window keeps its exact `validLen`
 * so WASM and WebGPU skip redundant padding computation.
 */
export function buildSlidingWindows(
    tokenIds: readonly number[],
    options: {
        windowSize?: number;
        overlap?: number;
        padTokenId?: number;
        padToWindowSize?: boolean;
    } = {}
): SlidingWindow[] {
    const windowSize = options.windowSize ?? DEFAULT_POSTPROCESS_CONFIG.window_size;
    const overlap = options.overlap ?? DEFAULT_POSTPROCESS_CONFIG.window_overlap;
    const padTokenId = options.padTokenId ?? 0;
    const padToWindowSize = options.padToWindowSize ?? false;

    const total = tokenIds.length;
    if (total === 0) return [];

    const stride = Math.max(1, windowSize - overlap);
    const starts: number[] = [];
    if (total <= windowSize) {
        starts.push(0);
    } else {
        for (let st = 0; st < total; st += stride) {
            starts.push(st);
        }
        if (
            starts.length > 1 &&
            starts[starts.length - 1] + windowSize > total &&
            starts[starts.length - 2] + windowSize >= total
        ) {
            starts.pop();
        }
    }

    return starts.map((start) => {
        const chunk = tokenIds.slice(start, start + windowSize);
        const validLen = chunk.length;
        const seqLen = padToWindowSize ? windowSize : validLen;
        const padCount = seqLen - validLen;
        const inputIds = padCount > 0 ? chunk.concat(new Array<number>(padCount).fill(padTokenId)) : chunk;
        const attentionMask =
            padCount > 0
                ? new Array<number>(validLen).fill(1).concat(new Array<number>(padCount).fill(0))
                : new Array<number>(validLen).fill(1);

        return {
            start,
            validLen,
            seqLen,
            inputIds,
            attentionMask,
        };
    });
}

/**
 * Stitch overlapping window token probabilities by picking, for each token index,
 * the window where that token sits farthest from either window boundary.
 * Exact port of `stitch_bidirectional_token_probs` in `postprocess.py`.
 */
export function stitchBidirectionalTokenProbs(
    windowProbs: readonly ArrayLike<number>[],
    windowStarts: readonly number[],
    windowValidLens: readonly number[],
    totalTokens: number
): Float32Array {
    const out = new Float32Array(totalTokens);
    const bestMargin = new Int32Array(totalTokens).fill(-1);

    for (let w = 0; w < windowProbs.length; w++) {
        const probs = windowProbs[w];
        const start = windowStarts[w] | 0;
        const vl = windowValidLens[w] | 0;
        if (vl <= 0 || start >= totalTokens) continue;
        const limit = Math.min(vl, totalTokens - start);
        for (let i = 0; i < limit; i++) {
            const rightMargin = vl - 1 - i;
            const margin = i < rightMargin ? i : rightMargin;
            const pos = start + i;
            if (margin > bestMargin[pos]) {
                bestMargin[pos] = margin;
                out[pos] = Number(probs[i]);
            }
        }
    }
    return out;
}

/**
 * Aggregate per-token probabilities to per-cue mean probabilities.
 * Exact port of `aggregate_cue_probs` in `postprocess.py`.
 */
export function aggregateCueProbs(
    tokenProbs: ArrayLike<number>,
    cueSpans: readonly [number, number][]
): Float32Array {
    const nTok = tokenProbs.length;
    const out = new Float32Array(cueSpans.length);
    for (let idx = 0; idx < cueSpans.length; idx++) {
        const s = Math.max(0, Math.min(cueSpans[idx][0] | 0, nTok));
        const e = Math.max(s, Math.min(cueSpans[idx][1] | 0, nTok));
        if (e > s) {
            let sum = 0;
            for (let t = s; t < e; t++) {
                sum += Number(tokenProbs[t]);
            }
            out[idx] = sum / (e - s);
        }
    }
    return out;
}

/**
 * Threshold cue probabilities, merge spans separated by <= `mergeGapSeconds`,
 * and drop spans shorter than `minDurationSeconds`.
 * Matches `merge_and_filter_cues` in `postprocess.py` and additionally reports
 * mean cue confidence and cue count per merged span.
 */
export function mergeAndFilterCues(
    cues: readonly SubtitleCue[],
    cueProbs: ArrayLike<number>,
    options: {
        threshold: number;
        mergeGapSeconds?: number;
        minDurationSeconds?: number;
    }
): DetectedSponsorSpan[] {
    const threshold = options.threshold;
    const mergeGap = options.mergeGapSeconds ?? DEFAULT_POSTPROCESS_CONFIG.merge_gap_seconds;
    const minDur = options.minDurationSeconds ?? DEFAULT_POSTPROCESS_CONFIG.min_duration_seconds;

    interface RawSeg {
        start: number;
        end: number;
        probSum: number;
        cueCount: number;
    }

    const rawSegs: RawSeg[] = [];
    const n = Math.min(cues.length, cueProbs.length);
    for (let i = 0; i < n; i++) {
        const prob = Number(cueProbs[i]);
        if (prob >= threshold) {
            const t0 = Number(cues[i].from);
            const t1 = Number(cues[i].to);
            if (Number.isFinite(t0) && Number.isFinite(t1) && t1 > t0) {
                rawSegs.push({ start: t0, end: t1, probSum: prob, cueCount: 1 });
            }
        }
    }

    if (rawSegs.length === 0) return [];

    rawSegs.sort((a, b) => (a.start !== b.start ? a.start - b.start : a.end - b.end));
    const merged: RawSeg[] = [{ ...rawSegs[0] }];
    for (let i = 1; i < rawSegs.length; i++) {
        const cur = rawSegs[i];
        const last = merged[merged.length - 1];
        if (cur.start - last.end <= mergeGap) {
            if (cur.end > last.end) last.end = cur.end;
            last.probSum += cur.probSum;
            last.cueCount += cur.cueCount;
        } else {
            merged.push({ ...cur });
        }
    }

    return merged
        .filter((seg) => seg.end - seg.start >= minDur)
        .map((seg) => ({
            start: seg.start,
            end: seg.end,
            confidence: Math.round((seg.probSum / seg.cueCount) * 10000) / 10000,
            cueCount: seg.cueCount,
        }));
}

export function computeIntervalIoU(a: readonly [number, number], b: readonly [number, number]): number {
    const inter = Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0]));
    const union = Math.max(a[1], b[1]) - Math.min(a[0], b[0]);
    return union > 0 ? inter / union : 0;
}

/**
 * Compute overlap fraction of `aiSpan` covered by any verified interval.
 * Used in `always` trigger mode to avoid duplicating segments already covered by the community server.
 */
export function filterNonOverlappingAiSpans(
    aiSpans: readonly DetectedSponsorSpan[],
    existingRanges: readonly [number, number][],
    maxOverlapRatio = 0.5
): DetectedSponsorSpan[] {
    if (existingRanges.length === 0) return [...aiSpans];
    return aiSpans.filter((span) => {
        const dur = span.end - span.start;
        if (dur <= 0) return false;
        for (let i = 0; i < existingRanges.length; i++) {
            const [s0, s1] = existingRanges[i];
            const inter = Math.max(0, Math.min(span.end, s1) - Math.max(span.start, s0));
            if (inter / dur >= maxOverlapRatio) return false;
        }
        return true;
    });
}
