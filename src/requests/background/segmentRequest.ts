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
    if (ignoreCache) {
        await segmentsCache.delete(hashPrefix);
    } else {
        const cachedData = await segmentsCache.get(hashPrefix, countAsHit);
        if (cachedData) {
            return cachedData;
        }
        const inFlight = inFlightHashRequests.get(hashPrefix);
        if (inFlight) {
            return inFlight;
        }
    }

    const requestPromise = (async () => {
        const response = await callAPI("GET", `/api/skipSegments/${hashPrefix}`, {}, ignoreCache);
        if (response.status == 200 || response.status == 404) {
            await segmentsCache.set(hashPrefix, response);
        }
        return response;
    })();

    inFlightHashRequests.set(hashPrefix, requestPromise);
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

export async function preloadSegmentsBackground(videoID: NewVideoID): Promise<PreloadSegmentsResult> {
    await Config.ready;
    if (!Config.config?.enableCache || !Config.config?.preloadSegmentsOnHover) {
        return { ok: true, skipped: true };
    }

    const { bvId } = parseBvidAndCidFromVideoId(videoID);
    if (!bvId) {
        return { ok: false, skipped: true };
    }

    const hashPrefix = (await getVideoIDHash(bvId)).slice(0, 4);
    const cachedData = await segmentsCache.get(hashPrefix, false);
    if (cachedData) {
        return { ok: true, cached: true };
    }

    const response = await fetchSegmentsByHash(hashPrefix, false, false);
    return {
        ok: response.ok || response.status === 404,
        cached: false,
    };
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
