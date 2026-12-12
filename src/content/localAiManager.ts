import { filterNonOverlappingAiSpans } from "../ai/postprocess";
import { fetchSubtitleCuesForVideo } from "../ai/subtitleFetcher";
import {
    DEFAULT_LOCAL_AI_REPO,
    LocalAiDetectResult,
    LocalAiVideoState,
} from "../ai/types";
import Config from "../config";
import {
    ActionType,
    Category,
    CID,
    NewVideoID,
    SegmentUUID,
    SponsorHideType,
    SponsorSourceType,
    SponsorTime,
} from "../types";
import { logDebug } from "../utils/logger";
import { getVideo, getVideoID } from "../utils/video";
import { parseBvidAndCidFromVideoId } from "../utils/videoIdUtils";
import { getContentApp } from "./app";
import { CONTENT_EVENTS } from "./app/events";
import { contentState, syncContentStateStore } from "./state";

let runSeq = 0;

function isLocalAiCompiled(): boolean {
    return typeof __BSB_LOCAL_AI_SUPPORTED__ !== "undefined" ? __BSB_LOCAL_AI_SUPPORTED__ : true;
}

function publishInfoUpdated(): void {
    try {
        chrome.runtime.sendMessage({
            message: "infoUpdated",
            found: contentState.sponsorDataFound,
            status: contentState.lastResponseStatus,
            sponsorTimes: contentState.sponsorTimes,
            portVideo: contentState.portVideo,
            time: getVideo()?.currentTime ?? 0,
            localAiState: contentState.localAiState,
        });
    } catch {
        // Ignore if popup/background channel is unavailable.
    }
}

function clearStaleLocalAiSegments(videoID: NewVideoID): void {
    const current = contentState.sponsorTimes ?? [];
    const remaining = current.filter((s) => s.source !== SponsorSourceType.LocalAI);
    if (remaining.length === current.length) return;
    contentState.sponsorTimes = remaining;
    contentState.sponsorDataFound = remaining.some((s) => s.source !== SponsorSourceType.LocalAI);
    syncContentStateStore("localAiManager.clearStale");
    getContentApp().bus.emit(
        CONTENT_EVENTS.SEGMENTS_LOADED,
        {
            sponsorTimes: contentState.sponsorTimes,
            status: contentState.lastResponseStatus || 200,
            videoID,
        },
        { source: "localAiManager" }
    );
}

function setLocalAiState(next: LocalAiVideoState): void {
    contentState.localAiState = next;
    publishInfoUpdated();
}

export function resetLocalAiState(): void {
    runSeq += 1;
    contentState.localAiState = { status: "idle" };
}

export function registerLocalAiManager(): void {
    const app = getContentApp();
    app.commands.register("localAi/redetect", () => {
        const videoID = getVideoID();
        if (!videoID) return;
        const { cid } = parseBvidAndCidFromVideoId(videoID);
        void triggerLocalAiDetection({
            videoID,
            cid,
            hasServerSponsorSegments: false,
            serverFailed: false,
            ignoreCache: true,
            forceRedetect: true,
        });
    });
}

function sendDetectMessage(payload: Record<string, unknown>): Promise<LocalAiDetectResult> {
    return new Promise((resolve) => {
        try {
            chrome.runtime.sendMessage(payload, (response) => {
                const err = chrome.runtime.lastError;
                if (err || !response) {
                    resolve({
                        ok: false,
                        code: "worker-error",
                        message: err?.message || "No response from background AI worker.",
                    });
                    return;
                }
                resolve(response as LocalAiDetectResult);
            });
        } catch (error) {
            resolve({
                ok: false,
                code: "worker-error",
                message: error instanceof Error ? error.message : String(error),
            });
        }
    });
}

export interface TriggerLocalAiOptions {
    videoID: NewVideoID;
    cid: CID;
    hasServerSponsorSegments: boolean;
    serverFailed: boolean;
    ignoreCache?: boolean;
    /** Explicit manual re-detect from popup (`[AI 重测]`); bypasses `fallback` skip gate. */
    forceRedetect?: boolean;
}

export async function triggerLocalAiDetection(options: TriggerLocalAiOptions): Promise<void> {
    const mySeq = ++runSeq;
    const isStale = () => mySeq !== runSeq || getVideoID() !== options.videoID;

    if (!isLocalAiCompiled() || !Config.config.localAiEnabled) {
        clearStaleLocalAiSegments(options.videoID);
        setLocalAiState({ status: "disabled" });
        return;
    }

    const triggerMode = Config.config.localAiTriggerMode;
    if (
        !options.forceRedetect &&
        triggerMode === "fallback" &&
        options.hasServerSponsorSegments &&
        !options.serverFailed
    ) {
        clearStaleLocalAiSegments(options.videoID);
        setLocalAiState({ status: "skipped-has-server" });
        return;
    }

    const { bvId, cid } = parseBvidAndCidFromVideoId(options.videoID);
    const effectiveCid = (options.cid || cid) as CID;
    if (!bvId || !effectiveCid) {
        clearStaleLocalAiSegments(options.videoID);
        setLocalAiState({ status: "no-subtitle" });
        return;
    }

    setLocalAiState({ status: "fetching-subtitle" });
    const subOutcome = await fetchSubtitleCuesForVideo(bvId, String(effectiveCid));
    if (isStale()) return;

    if (subOutcome.status !== "ok") {
        clearStaleLocalAiSegments(options.videoID);
        setLocalAiState({
            status: subOutcome.status === "login-required"
                ? "login-required"
                : subOutcome.status === "error"
                    ? "error"
                    : "no-subtitle",
            errorMessage: subOutcome.message,
        });
        return;
    }

    setLocalAiState({
        status: "inferring",
        subtitleSource: subOutcome.source,
    });

    const result = await sendDetectMessage({
        message: "localAiDetect",
        videoID: options.videoID,
        cid: String(effectiveCid),
        cues: subOutcome.cues,
        sensitivity: Config.config.localAiSensitivity,
        windowOverlap: Config.config.localAiWindowOverlap,
        devicePreference: Config.config.localAiDevicePreference,
        preferredVariant: Config.config.localAiPreferredVariant,
        repo: Config.config.localAiModelRepo || DEFAULT_LOCAL_AI_REPO,
        ignoreCache: Boolean(options.ignoreCache),
    });

    if (isStale()) return;

    if (result.ok === false) {
        clearStaleLocalAiSegments(options.videoID);
        setLocalAiState({
            status:
                result.code === "model-missing"
                    ? "model-missing"
                    : result.code === "incompatible-variant"
                        ? "incompatible-variant"
                        : "error",
            subtitleSource: subOutcome.source,
            errorMessage: result.message,
        });
        logDebug(`[LocalAI] detection failed (${result.code}): ${result.message}`);
        return;
    }

    // In `always` mode, suppress AI spans that overlap >=50% with verified server sponsor segments.
    const serverSponsorRanges: Array<[number, number]> = (contentState.sponsorTimes ?? [])
        .filter(
            (s) =>
                s.source === SponsorSourceType.Server &&
                s.category === ("sponsor" as Category) &&
                s.hidden === SponsorHideType.Visible &&
                s.segment.length === 2
        )
        .map((s) => [s.segment[0], s.segment[1]]);

    const keptSpans =
        triggerMode === "always"
            ? filterNonOverlappingAiSpans(result.spans, serverSponsorRanges, 0.5)
            : result.spans;

    // Fresh detection / explicit user re-detect intentionally creates clean segments without
    // carrying over prior per-segment manual dismissals.
    const aiSegments: SponsorTime[] = keptSpans.map((span, idx) => ({
        cid: effectiveCid,
        segment: [span.start, span.end],
        UUID: `local-ai-${bvId}-${effectiveCid}-${idx}` as SegmentUUID,
        category: "sponsor" as Category,
        actionType: ActionType.Skip,
        source: SponsorSourceType.LocalAI,
        confidence: span.confidence,
    }));

    // Replace previous LocalAI segments for this video while keeping server/local/danmaku segments intact.
    const existingNonAi = (contentState.sponsorTimes ?? []).filter((s) => s.source !== SponsorSourceType.LocalAI);
    const merged = existingNonAi.concat(aiSegments);

    contentState.sponsorTimes = merged;
    contentState.sponsorDataFound = merged.some((s) => s.source !== SponsorSourceType.LocalAI);
    if (!contentState.lastResponseStatus) {
        contentState.lastResponseStatus = 200;
    }
    contentState.localAiState = {
        status: "done",
        subtitleSource: subOutcome.source,
        spanCount: aiSegments.length,
        latencyMs: result.latencyMs,
        device: result.device,
        variant: result.variant,
        cached: Boolean(result.cached),
    };

    syncContentStateStore("localAiManager.detected");
    getContentApp().bus.emit(
        CONTENT_EVENTS.SEGMENTS_LOADED,
        {
            sponsorTimes: contentState.sponsorTimes,
            status: contentState.lastResponseStatus,
            videoID: options.videoID,
        },
        { source: "localAiManager" }
    );
    publishInfoUpdated();
}
