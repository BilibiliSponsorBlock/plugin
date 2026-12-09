export const DOUYIN_API = "/api/douyin/v1/skipSegments";
const DOUYIN_ORIGIN = "https://www.douyin.com";
const VIDEO_ID = /^[1-9]\d{0,19}$/;

export interface DouyinVideoLocation {
    kind: "detail" | "modal";
    videoID: string;
}

export interface DouyinSegment {
    UUID: string;
    segment: [number, number];
    videoDuration: number;
}

export type DouyinRequest =
    | { message: "douyin/getSegments"; videoID: string }
    | { message: "douyin/submitSegment"; videoID: string; videoDuration: number; segment: [number, number] }
    | { message: "douyin/syncRegistration" };

export type DouyinResponse = { ok: true; segments?: DouyinSegment[] } | { ok: false; message: string };

export interface DouyinTabRequest {
    message: "douyin/playerStatus" | "douyin/openPlayerPanel";
    videoID: string;
}

export interface DouyinPlayerStatus {
    ready: boolean;
    text: string;
}

export async function sendDouyinMessage(request: DouyinRequest): Promise<DouyinResponse | undefined> {
    return typeof browser === "undefined" ? chrome.runtime.sendMessage(request) : browser.runtime.sendMessage(request);
}

export function isDouyinPage(address: string): boolean {
    try {
        return new URL(address).origin === DOUYIN_ORIGIN;
    } catch {
        return false;
    }
}

export function getDouyinVideoLocation(address: string): DouyinVideoLocation | null {
    try {
        const url = new URL(address);
        if (url.origin !== DOUYIN_ORIGIN) return null;

        const modalIDs = url.searchParams.getAll("modal_id");
        if (modalIDs.length) {
            return modalIDs.length === 1 && VIDEO_ID.test(modalIDs[0]) && /^\/user\/[^/]+\/?$/.test(url.pathname)
                ? { kind: "modal", videoID: modalIDs[0] } : null;
        }
        const videoID = /^\/video\/([1-9]\d{0,19})\/?$/.exec(url.pathname)?.[1];
        return videoID ? { kind: "detail", videoID } : null;
    } catch {
        return null;
    }
}

export function getDouyinVideoID(address: string): string | null {
    return getDouyinVideoLocation(address)?.videoID ?? null;
}

export function isValidDouyinRange(range: unknown, duration: number): range is [number, number] {
    return Number.isFinite(duration) && duration > 0 && Array.isArray(range) && range.length === 2 &&
        range.every(Number.isFinite) && range[0] >= 0 && range[0] < range[1] && range[1] <= duration;
}

export function readDouyinSegments(data: unknown, videoID: string): DouyinSegment[] {
    if (!Array.isArray(data)) throw new Error("抖音节点返回了无效的标记列表。");
    const bucket = data.find((row) => row?.videoID === videoID);
    if (!bucket) return [];
    if (!Array.isArray(bucket.segments)) throw new Error("抖音节点返回了无效的片段。");
    return bucket.segments.filter((row) => row?.category === "sponsor" && row.actionType === "skip" && row.cid === "" &&
        typeof row.UUID === "string" && isValidDouyinRange(row.segment, row.videoDuration))
        .map(({ UUID, segment, videoDuration }) => ({ UUID, segment, videoDuration }));
}
