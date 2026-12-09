import { DouyinSegment, DouyinVideoLocation, getDouyinVideoLocation, isValidDouyinRange } from "./protocol";

const MODAL_SELECTOR = '[data-e2e="modal-video-container"]';
const DIALOG_SELECTOR = '[role="dialog"]';
const ACTIVE_SLIDE_SELECTOR = '[data-e2e="feed-active-video"]';
const PLAYER_SELECTOR = ".basePlayerContainer, .douyin-player, .xgplayer";

export interface DouyinPlayback {
    kind: DouyinVideoLocation["kind"];
    videoID: string;
    video: HTMLVideoElement;
    player: HTMLElement;
    container: Element;
    source: string;
}

function isVisible(element: Element): boolean {
    const { width, height } = element.getBoundingClientRect();
    return width > 1 && height > 1 && element.ownerDocument.defaultView.getComputedStyle(element).visibility === "visible";
}

function modalPlayers(doc: Document): Element[] {
    const modals = Array.from(doc.querySelectorAll(MODAL_SELECTOR));
    const scopes = modals.length ? modals : Array.from(doc.querySelectorAll(DIALOG_SELECTOR));
    return scopes.flatMap((scope) => {
        const slides = Array.from(scope.querySelectorAll(ACTIVE_SLIDE_SELECTOR));
        if (slides.length) return slides;
        return modals.length ? [scope] : [];
    });
}

function containsPlayer(container: Element, player: Element, kind: DouyinPlayback["kind"]): boolean {
    if (kind === "detail") return container.contains(player);
    if (!container.matches(`${ACTIVE_SLIDE_SELECTOR}, ${MODAL_SELECTOR}`)) return false;
    const modal = container.closest(MODAL_SELECTOR) ?? container.closest(DIALOG_SELECTOR);
    return !!modal?.contains(player);
}

function matchesWork(player: Element, videoID: string, kind: DouyinPlayback["kind"]): boolean {
    const work = player.closest('[data-e2e="player-container"]');
    if (work?.classList.contains(`video_${videoID}`)) return true;
    return kind === "modal" && !Array.from(work?.classList ?? []).some((name) => /^video_\d+$/.test(name));
}

export function findDouyinPlayback(doc: Document = document): DouyinPlayback | null {
    const location = getDouyinVideoLocation(doc.URL);
    if (!location) return null;
    const { kind, videoID } = location;
    const scopes = kind === "modal" ? modalPlayers(doc) :
        Array.from(doc.querySelectorAll(`[data-e2e="player-container"].video_${videoID}`));
    const candidates = new Map<HTMLVideoElement, DouyinPlayback>();
    for (const container of scopes) {
        const videos = container instanceof HTMLVideoElement ? [container] : Array.from(container.querySelectorAll("video"));
        for (const video of videos) {
            const player = video.closest<HTMLElement>(PLAYER_SELECTOR);
            const source = video.currentSrc;
            if (!player || !containsPlayer(container, player, kind) || !source || !isVisible(video) ||
                video.readyState < HTMLMediaElement.HAVE_METADATA || !video.videoWidth || !video.videoHeight ||
                !Number.isFinite(video.duration) || video.duration <= 0) continue;

            if (!matchesWork(player, videoID, kind)) continue;
            candidates.set(video, { kind, videoID, video, player, container, source });
        }
    }
    return candidates.size === 1 ? candidates.values().next().value : null;
}

export function isDouyinPlaybackCurrent(playback: DouyinPlayback): boolean {
    const { video, videoID, kind, player, container, source } = playback;
    const current = getDouyinVideoLocation(video.ownerDocument.URL);
    return current?.videoID === videoID && current.kind === kind && video.isConnected &&
        video.currentSrc === source && container.contains(video) && containsPlayer(container, player, kind) &&
        player.contains(video) && matchesWork(player, videoID, kind) && (kind === "detail" || isVisible(video));
}

export function getPlayableSegments(segments: DouyinSegment[], duration: number): DouyinSegment[] {
    return segments.filter(({ segment, videoDuration }) => isValidDouyinRange(segment, duration) &&
        Math.abs(videoDuration - duration) < 2).sort((a, b) => a.segment[0] - b.segment[0]);
}

export function getDouyinSkipTarget(time: number, segments: DouyinSegment[], seekable: TimeRanges): number | null {
    let target = time;
    for (const { segment: [start, end] } of segments) {
        if (start > target) break;
        target = Math.max(target, end);
    }
    if (target === time) return null;
    for (let i = 0; i < seekable.length; i++) {
        if (seekable.start(i) <= target && target <= seekable.end(i)) return target;
    }
    return null;
}
