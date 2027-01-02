import Config from "../../config";
import { isCategoryEnabled } from "../../config/categoryConfig";
import { getCategoryRecordKey, pickPreferredFullVideoCategory } from "../../config/categoryGroups";
import { VIDEO_LABEL_BATCH_ENDPOINT_PATH } from "../../config/serverConfig";
import { BVID, Category, NewVideoID } from "../../types";
import { parseBvidAndCidFromVideoId } from "../../utils/videoIdUtils";
import { callAPI } from "../background-request-proxy";
import { LabelBlock, VideoLabelBatchResponse } from "../type/requestType";
import { videoLabelCache } from "./backgroundCache";

const VIDEO_LABEL_BATCH_LIMIT = 100;
const VIDEO_LABEL_BATCH_COALESCE_MS = 16;
const VALID_BVID_PATTERN = /^BV[0-9A-Za-z]{10}$/;

interface PendingBatchWaiter {
    ids: BVID[];
    resolve: (labels: LabelBlock) => void;
}

let pendingBatch: PendingBatchWaiter[] = [];
let pendingBatchTimer: ReturnType<typeof setTimeout> | null = null;

function isValidBvId(bvId: unknown): bvId is BVID {
    return typeof bvId === "string" && VALID_BVID_PATTERN.test(bvId);
}

function isEnabledLabel(category: Category | null): boolean {
    if (!category) return false;
    const selection = Config?.config?.categorySelections?.find(
        (entry) => entry.name === getCategoryRecordKey(category)
    );
    return isCategoryEnabled(selection);
}

/**
 * 通过 POST /api/videoLabels/batch 拉取一批视频的整片标签。
 * 返回 null 表示请求失败，避免用空结果污染缓存。
 */
async function fetchVideoLabelsBatch(bvIds: BVID[], skipServerCache: boolean): Promise<LabelBlock | null> {
    const response = await callAPI(
        "POST",
        VIDEO_LABEL_BATCH_ENDPOINT_PATH,
        { videoIDs: bvIds },
        skipServerCache
    );
    if (!response.ok || response.status !== 200) return null;

    let data: VideoLabelBatchResponse;
    try {
        data = JSON.parse(response.responseText) as VideoLabelBatchResponse;
    } catch {
        return null;
    }
    if (!Array.isArray(data)) return null;

    const categoriesByVideo = new Map<BVID, string[]>();
    for (const video of data) {
        if (!video?.videoID) continue;
        const categories = categoriesByVideo.get(video.videoID) ?? [];
        for (const segment of video.segments ?? []) {
            if (typeof segment?.category === "string" && segment.category) categories.push(segment.category);
        }
        categoriesByVideo.set(video.videoID, categories);
    }

    const block: LabelBlock = {};
    for (const [videoID, categories] of categoriesByVideo) {
        const preferred = pickPreferredFullVideoCategory(categories);
        block[videoID] = preferred ? (preferred as Category) : null;
    }
    return block;
}

function collectValidUniqueBvIds(bvIds: BVID[]): BVID[] {
    if (!Array.isArray(bvIds)) return [];
    const uniqueBvIds: BVID[] = [];
    const seen = new Set<string>();
    for (const bvId of bvIds) {
        if (isValidBvId(bvId) && !seen.has(bvId)) {
            seen.add(bvId);
            uniqueBvIds.push(bvId);
        }
    }
    return uniqueBvIds;
}

async function resolveVideoLabelsBatch(uniqueBvIds: BVID[], refreshCache: boolean): Promise<LabelBlock> {
    await Config.ready;
    if (uniqueBvIds.length === 0) return {} as LabelBlock;

    const result: LabelBlock = {};
    const toFetch: BVID[] = [];
    for (const bvId of uniqueBvIds) {
        const cached = refreshCache ? undefined : await videoLabelCache.get(bvId, true);
        if (cached !== undefined) {
            result[bvId] = isEnabledLabel(cached) ? cached : null;
            continue;
        }
        toFetch.push(bvId);
    }

    for (let start = 0; start < toFetch.length; start += VIDEO_LABEL_BATCH_LIMIT) {
        const chunk = toFetch.slice(start, start + VIDEO_LABEL_BATCH_LIMIT);
        const fetched = await fetchVideoLabelsBatch(chunk, refreshCache);
        for (const bvId of chunk) {
            const category = fetched?.[bvId] ?? null;
            result[bvId] = isEnabledLabel(category) ? category : null;
            if (fetched) await videoLabelCache.set(bvId, category);
        }
    }

    return result;
}

async function flushPendingBatch(): Promise<void> {
    const waiters = pendingBatch;
    pendingBatch = [];
    pendingBatchTimer = null;
    if (waiters.length === 0) return;

    const mergedIds = collectValidUniqueBvIds(waiters.flatMap((waiter) => waiter.ids));
    let resolved: LabelBlock = {};
    try {
        resolved = await resolveVideoLabelsBatch(mergedIds, false);
    } catch {
        resolved = {};
    }

    for (const waiter of waiters) {
        const subset: LabelBlock = {};
        for (const id of waiter.ids) {
            subset[id] = resolved[id] ?? null;
        }
        waiter.resolve(subset);
    }
}

/**
 * 批量查询整片标签：对非强制刷新的并发请求做短暂合批，
 * 过滤非法 BV 号后命中本地缓存的视频不再请求，未命中的按 100 个一组走 batch 接口。
 */
export async function getVideoLabelsBackground(bvIds: BVID[], refreshCache: boolean): Promise<LabelBlock> {
    const uniqueBvIds = collectValidUniqueBvIds(bvIds);
    if (uniqueBvIds.length === 0) return {} as LabelBlock;

    if (refreshCache) {
        return resolveVideoLabelsBatch(uniqueBvIds, true);
    }

    return new Promise<LabelBlock>((resolve) => {
        pendingBatch.push({ ids: uniqueBvIds, resolve });
        if (pendingBatchTimer === null) {
            pendingBatchTimer = setTimeout(() => {
                void flushPendingBatch();
            }, VIDEO_LABEL_BATCH_COALESCE_MS);
        }
    });
}

/** 单视频查询入口，复用批量实现。 */
export async function getVideoLabelBackground(videoID: NewVideoID, refreshCache: boolean): Promise<Category | null> {
    const { bvId } = parseBvidAndCidFromVideoId(videoID);
    if (!bvId) return null;

    const block = await getVideoLabelsBackground([bvId], refreshCache);
    return block[bvId] ?? null;
}
