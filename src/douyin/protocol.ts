import { getCategoryList, getCategorySupport } from "../config/categoryGroups";
import { ActionType, Category } from "../types";

export const DOUYIN_API = "/api/douyin/v1/skipSegments";
const DOUYIN_ORIGIN = "https://www.douyin.com";
const VIDEO_ID = /^[1-9]\d{0,19}$/;

export interface DouyinVideoLocation {
    kind: "detail" | "modal";
    videoID: string;
}

export interface DouyinSegment {
    UUID: string;
    category: Category;
    segment: [number, number];
    videoDuration: number;
}

export type DouyinOwnershipRequest =
    | { message: "douyin/getOwnedSegments"; videoID: string }
    | { message: "douyin/withdrawSegment"; videoID: string; UUID: string };

export type DouyinRequest =
    | { message: "douyin/getSegments"; videoID: string }
    | { message: "douyin/submitSegment"; videoID: string; videoDuration: number; segment: [number, number]; category: Category }
    | { message: "douyin/syncRegistration" }
    | DouyinOwnershipRequest;

export type DouyinResponse = { ok: true; segments?: DouyinSegment[]; skipCategories?: Category[] }
    | { ok: false; message: string };

export type DouyinTabRequest = { message: "douyin/playerStatus" | "douyin/openPlayerPanel"; videoID: string }
    | DouyinOwnershipRequest;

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

export function getDouyinSkipCategories(advertised: unknown): Category[] {
    const available = Array.isArray(advertised) ? advertised : ["sponsor"];
    return getCategoryList().filter((category) =>
        available.includes(category) && getCategorySupport(category).includes(ActionType.Skip));
}

export function readDouyinSegments(data: unknown, videoID: string, categories: Category[]): DouyinSegment[] {
    if (!Array.isArray(data)) throw new Error("抖音节点返回了无效的标记列表。");
    const bucket = data.find((row) => row?.videoID === videoID);
    if (!bucket) return [];
    if (!Array.isArray(bucket.segments)) throw new Error("抖音节点返回了无效的片段。");
    return readDouyinSegmentRows(bucket.segments.filter((row) => row?.actionType === ActionType.Skip && row.cid === "" &&
        categories.includes(row.category)));
}

export function readDouyinSegmentRows(data: unknown): DouyinSegment[] {
    if (!Array.isArray(data)) throw new Error("抖音节点返回了无效的片段。");
    return data.filter((row) => typeof row?.UUID === "string" && isValidDouyinRange(row.segment, row.videoDuration) &&
        (row.category === undefined || (typeof row.category === "string" && /^[a-z][a-z_-]*$/.test(row.category))))
        .map(({ UUID, category = "sponsor", segment, videoDuration }) => ({ UUID, category, segment, videoDuration }));
}
