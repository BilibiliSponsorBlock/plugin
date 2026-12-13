import type { CapturedBiliSubtitleTrack, CapturedSubtitleSnapshot } from "../document/subtitleCapture";
import {
    getCapturedSubtitlesFromWindow,
    getWbiImgUrlsFromWindow,
} from "../utils/injectedScriptMessageUtils";
import { sanitizeCueText } from "./postprocess";
import { SubtitleCue } from "./types";

const MIXIN_KEY_ENC_TAB = [
    46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
    27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
    37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
    22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
];

const WBI_KEY_TTL_MS = 60 * 60 * 1000;
let cachedWbiKeys: { imgKey: string; subKey: string; fetchedAt: number } | null = null;

export interface SelectedSubtitleTrack {
    readonly track: CapturedBiliSubtitleTrack;
    readonly source: "bili_cc" | "ai_zh";
    readonly url: string;
}

export type SubtitleFetchOutcome =
    | { readonly status: "ok"; readonly source: "bili_cc" | "ai_zh"; readonly cues: SubtitleCue[] }
    | { readonly status: "no-subtitle" | "login-required" | "error"; readonly message?: string };

/**
 * Compact RFC 1321 MD5 implementation (UTF-8 input -> 32-char lowercase hex)
 * for Bilibili WBI parameter signing without adding external crypto packages.
 */
export function md5Hex(input: string): string {
    const bytes = new TextEncoder().encode(input);
    const bitLen = bytes.length * 8;
    const paddedLen = (((bytes.length + 8) >> 6) + 1) << 6;
    const buf = new Uint8Array(paddedLen);
    buf.set(bytes);
    buf[bytes.length] = 0x80;
    const view = new DataView(buf.buffer);
    view.setUint32(paddedLen - 8, bitLen >>> 0, true);
    view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

    let a0 = 0x67452301;
    let b0 = 0xefcdab89;
    let c0 = 0x98badcfe;
    let d0 = 0x10325476;

    const s = [
        7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
        5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
        4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
        6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
    ];
    const k = new Uint32Array(64);
    for (let i = 0; i < 64; i++) {
        k[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
    }

    const M = new Uint32Array(16);
    for (let offset = 0; offset < paddedLen; offset += 64) {
        for (let j = 0; j < 16; j++) {
            M[j] = view.getUint32(offset + j * 4, true);
        }
        let A = a0;
        let B = b0;
        let C = c0;
        let D = d0;
        for (let i = 0; i < 64; i++) {
            let F: number;
            let g: number;
            if (i < 16) {
                F = (B & C) | (~B & D);
                g = i;
            } else if (i < 32) {
                F = (D & B) | (~D & C);
                g = (5 * i + 1) & 15;
            } else if (i < 48) {
                F = B ^ C ^ D;
                g = (3 * i + 5) & 15;
            } else {
                F = C ^ (B | ~D);
                g = (7 * i) & 15;
            }
            const tmp = D;
            D = C;
            C = B;
            const sum = (A + F + k[i] + M[g]) >>> 0;
            const rot = ((sum << s[i]) | (sum >>> (32 - s[i]))) >>> 0;
            B = (B + rot) >>> 0;
            A = tmp;
        }
        a0 = (a0 + A) >>> 0;
        b0 = (b0 + B) >>> 0;
        c0 = (c0 + C) >>> 0;
        d0 = (d0 + D) >>> 0;
    }

    const out = new DataView(new ArrayBuffer(16));
    out.setUint32(0, a0, true);
    out.setUint32(4, b0, true);
    out.setUint32(8, c0, true);
    out.setUint32(12, d0, true);
    let hex = "";
    for (let i = 0; i < 16; i++) {
        hex += out.getUint8(i).toString(16).padStart(2, "0");
    }
    return hex;
}

export function extractWbiKeyFromUrl(url: string): string {
    const tail = url.split("/").pop() || "";
    return tail.split(".")[0] || "";
}

export function buildWbiSignedQuery(
    params: Record<string, string | number>,
    imgKey: string,
    subKey: string,
    nowSec: number = Math.round(Date.now() / 1000)
): string {
    const rawKey = imgKey + subKey;
    const mixinKey = MIXIN_KEY_ENC_TAB.map((i) => rawKey[i] ?? "").join("").slice(0, 32);
    const signed: Record<string, string> = {};
    for (const [key, val] of Object.entries({ ...params, wts: nowSec })) {
        signed[key] = String(val).replace(/[!'()*]/g, "");
    }
    const query = Object.keys(signed)
        .sort()
        .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(signed[key])}`)
        .join("&");
    const wRid = md5Hex(query + mixinKey);
    return `${query}&w_rid=${wRid}`;
}

/**
 * Exact match to `pick_subtitle_track` in `fetch_pipeline.py`:
 * 1. Human-uploaded Chinese subtitle (`zh-CN` / `zh-Hans`, `type === 0`)
 * 2. Official Bilibili AI Chinese subtitle (`ai-zh`)
 */
export function pickSubtitleTrack(subtitles: readonly CapturedBiliSubtitleTrack[]): SelectedSubtitleTrack | null {
    for (const track of subtitles) {
        if ((track.lan === "zh-CN" || track.lan === "zh-Hans") && track.type === 0 && track.subtitle_url) {
            return {
                track,
                source: "bili_cc",
                url: normalizeSubtitleUrl(track.subtitle_url),
            };
        }
    }
    for (const track of subtitles) {
        if (track.lan === "ai-zh" && track.subtitle_url) {
            return {
                track,
                source: "ai_zh",
                url: normalizeSubtitleUrl(track.subtitle_url),
            };
        }
    }
    return null;
}

export function normalizeSubtitleUrl(rawUrl: string): string {
    const trimmed = rawUrl.trim();
    if (trimmed.startsWith("//")) return `https:${trimmed}`;
    if (trimmed.startsWith("http://")) return `https://${trimmed.slice("http://".length)}`;
    return trimmed;
}

export interface RawBiliSubtitleItem {
    from?: number;
    to?: number;
    content?: string;
}

/**
 * Exact match to `clean_cues_bili` in `fetch_pipeline.py`.
 */
export function cleanBilibiliSubtitleBody(body: readonly RawBiliSubtitleItem[]): SubtitleCue[] {
    const cues: SubtitleCue[] = [];
    for (const item of body) {
        const text = sanitizeCueText(String(item?.content ?? ""));
        if (!text) continue;
        const from = Math.round(Number(item?.from ?? 0) * 1000) / 1000;
        let to = Math.round(Number(item?.to ?? from) * 1000) / 1000;
        if (!Number.isFinite(from)) continue;
        if (!Number.isFinite(to) || to <= from) {
            to = Math.round((from + 0.1) * 1000) / 1000;
        }
        cues.push({ from, to, text });
    }
    return cues;
}

async function resolveWbiKeys(fetchImpl: typeof fetch): Promise<{ imgKey: string; subKey: string } | null> {
    if (cachedWbiKeys && Date.now() - cachedWbiKeys.fetchedAt < WBI_KEY_TTL_MS) {
        return { imgKey: cachedWbiKeys.imgKey, subKey: cachedWbiKeys.subKey };
    }

    // 1. Try localStorage.wbi_img_urls from MAIN world (0 extra network calls).
    try {
        const stored = await getWbiImgUrlsFromWindow();
        if (stored && stored.includes("-")) {
            const [imgUrl, subUrl] = stored.split("-");
            const imgKey = extractWbiKeyFromUrl(imgUrl);
            const subKey = extractWbiKeyFromUrl(subUrl);
            if (imgKey && subKey) {
                cachedWbiKeys = { imgKey, subKey, fetchedAt: Date.now() };
                return { imgKey, subKey };
            }
        }
    } catch {
        // Fall through to nav endpoint.
    }

    // 2. Active fallback via /x/web-interface/nav.
    try {
        const resp = await fetchImpl("https://api.bilibili.com/x/web-interface/nav", {
            credentials: "include",
        });
        if (!resp.ok) return null;
        const json = (await resp.json()) as {
            data?: { wbi_img?: { img_url?: string; sub_url?: string } };
        };
        const imgUrl = json?.data?.wbi_img?.img_url;
        const subUrl = json?.data?.wbi_img?.sub_url;
        if (!imgUrl || !subUrl) return null;
        const imgKey = extractWbiKeyFromUrl(imgUrl);
        const subKey = extractWbiKeyFromUrl(subUrl);
        if (!imgKey || !subKey) return null;
        cachedWbiKeys = { imgKey, subKey, fetchedAt: Date.now() };
        return { imgKey, subKey };
    } catch {
        return null;
    }
}

async function waitForCapturedSubtitles(bvid: string, cid: string, maxWaitMs = 1200): Promise<CapturedSubtitleSnapshot | null> {
    const deadline = Date.now() + maxWaitMs;
    while (Date.now() < deadline) {
        const remaining = deadline - Date.now();
        const snap = await getCapturedSubtitlesFromWindow(bvid, cid, Math.min(400, remaining));
        if (snap) return snap;
        const leftAfterPoll = deadline - Date.now();
        if (leftAfterPoll <= 0) break;
        await new Promise((r) => setTimeout(r, Math.min(200, leftAfterPoll)));
    }
    return null;
}

async function fetchPlayerV2Fallback(
    bvid: string,
    cid: string,
    fetchImpl: typeof fetch
): Promise<{ subtitles: CapturedBiliSubtitleTrack[]; isLogin: boolean | null } | null> {
    const keys = await resolveWbiKeys(fetchImpl);
    if (!keys) return null;
    const query = buildWbiSignedQuery({ bvid, cid }, keys.imgKey, keys.subKey);
    const resp = await fetchImpl(`https://api.bilibili.com/x/player/wbi/v2?${query}`, {
        credentials: "include",
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as {
        code?: number;
        data?: {
            login_mid?: number | string;
            subtitle?: { subtitles?: CapturedBiliSubtitleTrack[] };
        };
    };
    if (json?.code !== 0 || !json.data) return null;
    const loginMid = Number(json.data.login_mid);
    return {
        subtitles: Array.isArray(json.data.subtitle?.subtitles) ? json.data.subtitle!.subtitles! : [],
        isLogin: Number.isFinite(loginMid) ? loginMid > 0 : null,
    };
}

function getDefaultSubtitleFetch(): typeof fetch {
    // In Firefox WebExtension content scripts, `window.fetch` runs under the extension's
    // expanded principal and rejects cross-origin hosts omitted from manifest permissions
    // (e.g. `aisubtitle.hdslb.com`) with `NetworkError`. `content.fetch` executes with the
    // page's own origin & CORS context, matching Chromium's `window.fetch`.
    // Guard with own-property check + try/catch so HTML named-window lookups on cross-origin
    // `<iframe name="content">` elements never throw a synchronous SecurityError.
    try {
        if (Object.prototype.hasOwnProperty.call(globalThis, "content")) {
            const fxContent = (globalThis as unknown as { content?: { fetch?: typeof fetch } }).content;
            if (fxContent && typeof fxContent.fetch === "function") {
                return (input, init) => (init !== undefined ? fxContent.fetch!(input, init) : fxContent.fetch!(input));
            }
        }
    } catch {
        // Fall through to window.fetch.
    }
    return (input, init) => window.fetch(input, init);
}

export async function fetchSubtitleCuesForVideo(
    bvid: string,
    cid: string,
    fetchImpl?: typeof fetch
): Promise<SubtitleFetchOutcome> {
    if (!bvid || !cid) {
        return { status: "no-subtitle" };
    }

    try {
        const effectiveFetch = fetchImpl ?? getDefaultSubtitleFetch();
        let meta: { subtitles: CapturedBiliSubtitleTrack[]; isLogin: boolean | null } | null =
            await waitForCapturedSubtitles(bvid, cid);

        if (!meta) {
            meta = await fetchPlayerV2Fallback(bvid, cid, effectiveFetch);
        }

        if (!meta) {
            return { status: "no-subtitle" };
        }

        const picked = pickSubtitleTrack(meta.subtitles);
        if (!picked) {
            return { status: meta.isLogin === false ? "login-required" : "no-subtitle" };
        }

        let parsedSubtitleUrl: URL;
        try {
            parsedSubtitleUrl = new URL(picked.url);
        } catch {
            return { status: "error", message: "Invalid subtitle URL" };
        }
        if (parsedSubtitleUrl.protocol !== "https:") {
            return { status: "error", message: `Unsupported subtitle protocol: ${parsedSubtitleUrl.protocol}` };
        }

        const subResp = await effectiveFetch(picked.url);
        if (!subResp.ok) {
            return { status: "error", message: `Subtitle HTTP ${subResp.status}` };
        }
        const subJson = (await subResp.json()) as { body?: RawBiliSubtitleItem[] };
        const cues = cleanBilibiliSubtitleBody(Array.isArray(subJson?.body) ? subJson.body : []);
        if (cues.length < 5) {
            return { status: "no-subtitle" };
        }
        return {
            status: "ok",
            source: picked.source,
            cues,
        };
    } catch (error) {
        return {
            status: "error",
            message: error instanceof Error ? error.message : String(error),
        };
    }
}
