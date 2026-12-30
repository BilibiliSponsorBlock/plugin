import Config from "../../config";
import { isCategoryEnabled } from "../../config/categoryConfig";
import { getCategoryRecordKey } from "../../config/categoryGroups";
import { ActionType, NewVideoID, SponsorSourceType, SponsorTime, SponsorTimeHashedID } from "../../types";
import { getVideoIDHash } from "../../utils/hash";
import { parseBvidAndCidFromVideoId } from "../../utils/videoIdUtils";
import { callAPI } from "../background-request-proxy";
import { FetchResponse, SegmentResponse } from "../type/requestType";
import { segmentsCache } from "./backgroundCache";

const inFlightHashRequests = new Map<string, Promise<FetchResponse>>();
const hashGenerations = new Map<string, number>();
let globalGeneration = 0;
const MAX_CONCURRENT_PRELOADS = 2;
const MAX_QUEUED_PRELOADS = 3;

function getHashGeneration(hashPrefix: string): number {
    return hashGenerations.get(hashPrefix) ?? globalGeneration;
}

function bumpHashGeneration(hashPrefix: string): number {
    const next = Math.max(getHashGeneration(hashPrefix), globalGeneration) + 1;
    hashGenerations.set(hashPrefix, next);
    return next;
}

export function invalidateSegmentHash(hashPrefix: string): void {
    bumpHashGeneration(hashPrefix);
    inFlightHashRequests.delete(hashPrefix);
}

export function invalidateAllSegmentHashes(): void {
    let maxGen = globalGeneration;
    for (const gen of hashGenerations.values()) {
        if (gen > maxGen) maxGen = gen;
    }
    globalGeneration = maxGen + 1;
    hashGenerations.clear();
    inFlightHashRequests.clear();
}

interface QueuedPreloadTask {
    hashPrefix: string;
    resolve: (result: PreloadSegmentsResult) => void;
}

let activePreloadCount = 0;
const preloadQueue: QueuedPreloadTask[] = [];

function isSaveDataEnabled(): boolean {
    const nav = typeof navigator !== "undefined"
        ? (navigator as Navigator & { connection?: { saveData?: boolean } })
        : undefined;
    return Boolean(nav?.connection?.saveData);
}

function drainPreloadQueue(): void {
    while (activePreloadCount < MAX_CONCURRENT_PRELOADS && preloadQueue.length > 0) {
        // LIFO: prefer the most recently hovered video card over older ones.
        const task = preloadQueue.pop();
        if (!task) break;
        if (!Config.config?.enableCache || !Config.config?.preloadSegmentsOnHover || isSaveDataEnabled()) {
            task.resolve({ ok: true, skipped: true });
            continue;
        }
        activePreloadCount++;
        void fetchSegmentsByHash(task.hashPrefix, false, false)
            .then((response) => {
                task.resolve({
                    ok: response.ok || response.status === 404,
                    cached: false,
                });
            })
            .catch(() => {
                task.resolve({ ok: false, cached: false });
            })
            .finally(() => {
                activePreloadCount--;
                drainPreloadQueue();
            });
    }
}

function enqueuePreloadHash(hashPrefix: string): Promise<PreloadSegmentsResult> {
    if (inFlightHashRequests.has(hashPrefix)) {
        return inFlightHashRequests.get(hashPrefix)!.then(
            (response) => ({ ok: response.ok || response.status === 404, cached: false }),
            () => ({ ok: false, cached: false })
        );
    }

    const existingIndex = preloadQueue.findIndex((item) => item.hashPrefix === hashPrefix);
    if (existingIndex !== -1) {
        // Move already-queued hash to the top (most recently hovered).
        const [existing] = preloadQueue.splice(existingIndex, 1);
        preloadQueue.push(existing);
        return new Promise<PreloadSegmentsResult>((resolve) => {
            const prevResolve = existing.resolve;
            existing.resolve = (result) => {
                prevResolve(result);
                resolve(result);
            };
        });
    }

    return new Promise<PreloadSegmentsResult>((resolve) => {
        preloadQueue.push({ hashPrefix, resolve });
        while (preloadQueue.length > MAX_QUEUED_PRELOADS) {
            const dropped = preloadQueue.shift();
            dropped?.resolve({ ok: true, skipped: true });
        }
        drainPreloadQueue();
    });
}

function getEnabledActionTypes(forceFullVideo = false): ActionType[] {
    const actionTypes = [ActionType.Skip, ActionType.Poi];
    if (Config.config.muteSegments) {
        actionTypes.push(ActionType.Mute);
    }
    if (Config.config.fullVideoSegments || forceFullVideo) {
        actionTypes.push(ActionType.Full);
    }
    return actionTypes;
}

async function fetchSegmentsByHash(
    hashPrefix: string,
    ignoreCache: boolean,
    countAsHit = true
): Promise<FetchResponse> {
    let requestGeneration: number;
    if (ignoreCache) {
        requestGeneration = bumpHashGeneration(hashPrefix);
        inFlightHashRequests.delete(hashPrefix);
    } else {
        const inFlight = inFlightHashRequests.get(hashPrefix);
        if (inFlight) {
            return inFlight;
        }
        const cachedData = await segmentsCache.get(hashPrefix, countAsHit);
        if (cachedData) {
            return cachedData;
        }
        const inFlightAfterCache = inFlightHashRequests.get(hashPrefix);
        if (inFlightAfterCache) {
            return inFlightAfterCache;
        }
        requestGeneration = getHashGeneration(hashPrefix);
    }

    const requestPromise = (async () => {
        if (ignoreCache) {
            await segmentsCache.delete(hashPrefix);
        }
        const response = await callAPI("GET", `/api/skipSegments/${hashPrefix}`, {}, ignoreCache);
        if (
            (response.status == 200 || response.status == 404) &&
            getHashGeneration(hashPrefix) === requestGeneration
        ) {
            await segmentsCache.set(hashPrefix, response);
        }
        return response;
    })();

    inFlightHashRequests.set(hashPrefix, requestPromise);

    // Promote any queued preload waiting on the same hashPrefix so it shares this high-priority request.
    const queuedIndex = preloadQueue.findIndex((item) => item.hashPrefix === hashPrefix);
    if (queuedIndex !== -1) {
        const [queued] = preloadQueue.splice(queuedIndex, 1);
        void requestPromise.then(
            (response) => queued.resolve({ ok: response.ok || response.status === 404, cached: false }),
            () => queued.resolve({ ok: false, cached: false })
        );
    }

    try {
        return await requestPromise;
    } finally {
        if (inFlightHashRequests.get(hashPrefix) === requestPromise) {
            inFlightHashRequests.delete(hashPrefix);
        }
    }
}

export interface PreloadSegmentsResult {
    ok: boolean;
    cached?: boolean;
    skipped?: boolean;
}

export async function preloadSegmentsBackground(
    videoID: NewVideoID,
    immediate = false
): Promise<PreloadSegmentsResult> {
    await Config.ready;
    if (!Config.config?.enableCache) {
        return { ok: true, skipped: true };
    }
    if (!immediate && (!Config.config?.preloadSegmentsOnHover || isSaveDataEnabled())) {
        return { ok: true, skipped: true };
    }

    const { bvId } = parseBvidAndCidFromVideoId(videoID);
    if (!bvId) {
        return { ok: false, skipped: true };
    }

    const hashPrefix = (await getVideoIDHash(bvId)).slice(0, 4);
    const inFlight = inFlightHashRequests.get(hashPrefix);
    if (inFlight) {
        return inFlight.then(
            (response) => ({ ok: response.ok || response.status === 404, cached: false }),
            () => ({ ok: false, cached: false })
        );
    }

    const cachedData = await segmentsCache.get(hashPrefix, false);
    if (cachedData) {
        return { ok: true, cached: true };
    }

    if (immediate) {
        try {
            const response = await fetchSegmentsByHash(hashPrefix, false, false);
            return { ok: response.ok || response.status === 404, cached: false };
        } catch {
            return { ok: false, cached: false };
        }
    }

    return await enqueuePreloadHash(hashPrefix);
}

export async function getSegmentsBackground(
    videoID: NewVideoID,
    ignoreCache: boolean = false
): Promise<SegmentResponse> {
    await Config.ready;
    const { bvId } = parseBvidAndCidFromVideoId(videoID);
    if (!bvId) {
        return { segments: null, status: 404 };
    }

    const categories: string[] = Config.config.categorySelections.filter(isCategoryEnabled).map((category) => category.name);
    const hashPrefix = (await getVideoIDHash(bvId)).slice(0, 4);
    const response = await fetchSegmentsByHash(hashPrefix, ignoreCache);

    const responseSegments: SegmentResponse = { segments: null, status: response.status };
    if (!response?.ok) {
        return responseSegments;
    }

    const allSegments: SponsorTimeHashedID[] = JSON.parse(response?.responseText);

    for (const segmentResponse of allSegments) {
        const segment = segmentResponse.segments
            ?.filter(
                (segment: SponsorTime) =>
                    getEnabledActionTypes().includes(segment.actionType) &&
                    // 组内子项（如 aigc_voiceover）与组键共用启用状态
                    categories.includes(getCategoryRecordKey(segment.category))
            )
            ?.map((segment: SponsorTime) => ({
                ...segment,
                source: SponsorSourceType.Server,
            }))
            ?.sort((a: SponsorTime, b: SponsorTime) => a.segment[0] - b.segment[0]);

        if (bvId == segmentResponse.videoID) {
            responseSegments.segments = segment;
            responseSegments.rawSegments = segmentResponse.segments?.map(s => ({ ...s, source: SponsorSourceType.Server }));
        }
    }

    return responseSegments;
}
