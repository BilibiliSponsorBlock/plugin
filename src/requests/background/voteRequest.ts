import Config from "../../config";
import { NewVideoID } from "../../types";
import { getVideoIDHash } from "../../utils/hash";
import { generateUserID } from "../../utils/setup";
import { parseBvidAndCidFromVideoId } from "../../utils/videoIdUtils";
import { callAPI } from "../background-request-proxy";
import { segmentsCache, videoLabelCache } from "./backgroundCache";
import { invalidateSegmentHash } from "./segmentRequest";

export async function submitVote(type?: number | null, UUID?: string, category?: string, videoID?: NewVideoID) {
    try {
        await Config.ready;
        let userID = Config.config.userID;

        if (userID == undefined || userID === "undefined") {
            //generate one
            userID = generateUserID();
            Config.config.userID = userID;
        }

        const params = new URLSearchParams({
            UUID: UUID ?? "",
            userID,
        });
        if (type !== undefined && type !== null) {
            params.set("type", String(type));
        } else if (category) {
            params.set("category", category);
        }

        const response = await callAPI("POST", `/api/voteOnSponsorTime?${params.toString()}`);

        if (response.ok) {
            if (videoID) {
                const { bvId } = parseBvidAndCidFromVideoId(videoID);
                if (bvId) {
                    const hashPrefix = (await getVideoIDHash(bvId)).slice(0, 4);
                    invalidateSegmentHash(hashPrefix);
                    await Promise.all([
                        segmentsCache.delete(hashPrefix),
                        videoLabelCache.delete(bvId),
                    ]).catch(() => undefined);
                }
            }

            return {
                successType: 1,
                responseText: response.responseText,
            };
        } else if (response.status == 405) {
            //duplicate vote
            return {
                successType: 0,
                statusCode: response.status,
                responseText: response.responseText,
            };
        } else {
            //error while connect
            return {
                successType: -1,
                statusCode: response.status,
                responseText: response.responseText,
            };
        }
    } catch (e) {
        console.error(e);
        return {
            successType: -1,
            statusCode: -1,
            responseText: "",
        };
    }
}
