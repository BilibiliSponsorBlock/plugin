import type { LocalAiVideoState } from "../ai/types";
import SkipNotice from "../render/SkipNotice";
import {
    Category,
    PageType,
    PortVideo,
    SponsorTime,
    ToggleSkippable,
    VideoInfo,
} from "../types";
import { getContentApp } from "./app";
import { ContentAppState } from "./app/types";

let sponsorDataFound = false;
let sponsorTimes: SponsorTime[] = [];
let rawSegments: SponsorTime[] | undefined;
const skipNotices: SkipNotice[] = [];
let activeSkipKeybindElement: ToggleSkippable = null;
let shownSegmentFailedToFetchWarning = false;
let previewedSegment = false;

let portVideo: PortVideo = null;

let videoInfo: VideoInfo = null;
let lockedCategories: Category[] = [];

let channelWhitelisted = false;

let sponsorTimesSubmitting: SponsorTime[] = [];

let lastResponseStatus: number;

let pageLoaded = false;
let pageType = PageType.Unknown;
let pageUrl = "";
let localAiState: LocalAiVideoState = { status: "idle" };

function buildContentStateSnapshot(): ContentAppState {
    return {
        sponsorDataFound,
        sponsorTimes,
        rawSegments,
        skipNotices,
        activeSkipKeybindElement,
        shownSegmentFailedToFetchWarning,
        previewedSegment,
        portVideo,
        videoInfo,
        lockedCategories,
        channelWhitelisted,
        sponsorTimesSubmitting,
        lastResponseStatus: lastResponseStatus ?? 0,
        pageLoaded,
        pageType,
        pageUrl,
        localAiState,
    };
}

export function syncContentStateStore(source = "content/state"): void {
    try {
        getContentApp().store.replaceState(buildContentStateSnapshot(), source);
    } catch (error) {
        // The app is not ready during early module evaluation.
    }
}

/**
 * Shared mutable state for content script modules.
 *
 * Instead of scattering module-level variables across content.ts,
 * all state lives here so that extracted modules can import and
 * share it without circular dependency issues.
 */
export const contentState = {
    get rawSegments() { return rawSegments; },
    set rawSegments(value: SponsorTime[] | undefined) {
        rawSegments = value;
        syncContentStateStore("contentState.rawSegments");
    },
    get sponsorDataFound() { return sponsorDataFound; },
    set sponsorDataFound(v: boolean) {
        sponsorDataFound = v;
        syncContentStateStore("contentState.sponsorDataFound");
    },

    get sponsorTimes() { return sponsorTimes; },
    set sponsorTimes(v: SponsorTime[]) {
        sponsorTimes = v;
        syncContentStateStore("contentState.sponsorTimes");
    },

    get skipNotices() { return skipNotices; },


    get activeSkipKeybindElement() { return activeSkipKeybindElement; },
    set activeSkipKeybindElement(v: ToggleSkippable) {
        activeSkipKeybindElement = v;
        syncContentStateStore("contentState.activeSkipKeybindElement");
    },

    get shownSegmentFailedToFetchWarning() { return shownSegmentFailedToFetchWarning; },
    set shownSegmentFailedToFetchWarning(v: boolean) {
        shownSegmentFailedToFetchWarning = v;
        syncContentStateStore("contentState.shownSegmentFailedToFetchWarning");
    },

    get previewedSegment() { return previewedSegment; },
    set previewedSegment(v: boolean) {
        previewedSegment = v;
        syncContentStateStore("contentState.previewedSegment");
    },

    get portVideo() { return portVideo; },
    set portVideo(v: PortVideo) {
        portVideo = v;
        syncContentStateStore("contentState.portVideo");
    },

    get videoInfo() { return videoInfo; },
    set videoInfo(v: VideoInfo) {
        videoInfo = v;
        syncContentStateStore("contentState.videoInfo");
    },

    get lockedCategories() { return lockedCategories; },
    set lockedCategories(v: Category[]) {
        lockedCategories = v;
        syncContentStateStore("contentState.lockedCategories");
    },


    get channelWhitelisted() { return channelWhitelisted; },
    set channelWhitelisted(v: boolean) {
        channelWhitelisted = v;
        syncContentStateStore("contentState.channelWhitelisted");
    },

    get sponsorTimesSubmitting() { return sponsorTimesSubmitting; },
    set sponsorTimesSubmitting(v: SponsorTime[]) {
        sponsorTimesSubmitting = v;
        syncContentStateStore("contentState.sponsorTimesSubmitting");
    },

    get lastResponseStatus() { return lastResponseStatus; },
    set lastResponseStatus(v: number) {
        lastResponseStatus = v;
        syncContentStateStore("contentState.lastResponseStatus");
    },

    get pageLoaded() { return pageLoaded; },
    set pageLoaded(v: boolean) {
        pageLoaded = v;
        syncContentStateStore("contentState.pageLoaded");
    },

    get pageType() { return pageType; },
    set pageType(v: PageType) {
        pageType = v;
        syncContentStateStore("contentState.pageType");
    },

    get pageUrl() { return pageUrl; },
    set pageUrl(v: string) {
        pageUrl = v;
        syncContentStateStore("contentState.pageUrl");
    },

    get localAiState() { return localAiState; },
    set localAiState(v: LocalAiVideoState) {
        localAiState = v;
        syncContentStateStore("contentState.localAiState");
    },
};

export function getPageLoaded(): boolean {
    return contentState.pageLoaded;
}
