import Config from "../config";
import { asyncRequestToServer } from "../requests/requests";
import { SponsorTime } from "../types";
import { logDebug } from "../utils/logger";
import { contentState } from "./state";

const countedSponsorUuids = new Set<string>();

export function resetSponsorSkipped(): void {
    countedSponsorUuids.clear();
}

export function isSponsorCounted(uuid: string): boolean {
    return countedSponsorUuids.has(uuid);
}

export function markSponsorCounted(uuid: string): void {
    countedSponsorUuids.add(uuid);
}

export function unmarkSponsorCounted(uuid: string): void {
    countedSponsorUuids.delete(uuid);
}

function reportViewedSponsorTime(uuid: string): void {
    try {
        asyncRequestToServer("POST", "/api/viewedVideoSponsorTime?UUID=" + uuid).catch((error) =>
            logDebug("[SB Telemetry] viewedVideoSponsorTime error: " + String(error))
        );
    } catch (error) {
        logDebug("[SB Telemetry] error: " + String(error));
    }
}

export function recordSkippedSegments(
    segments: SponsorTime[],
    secondsSaved: number
): void {
    for (const segment of segments) {
        if (!contentState.previewedSegment && contentState.sponsorTimesSubmitting.some((s) => s.segment === segment.segment)) {
            contentState.previewedSegment = true;
        }
    }

    if (
        !Config.config.trackViewCount ||
        (!Config.config.trackViewCountInPrivate && chrome.extension.inIncognitoContext)
    )
        return;

    let counted = false;
    for (const segment of segments) {
        if (countedSponsorUuids.has(segment.UUID)) continue;
        countedSponsorUuids.add(segment.UUID);
        if (!counted) {
            Config.config.minutesSaved = Config.config.minutesSaved + secondsSaved / 60;
            Config.config.skipCount = Config.config.skipCount + 1;
            counted = true;
        }

        reportViewedSponsorTime(segment.UUID);
    }
}
