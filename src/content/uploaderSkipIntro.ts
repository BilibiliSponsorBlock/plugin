import Config from "../config";
import { uploaderIntroSeconds } from "../config/uploaderSkipRules";
import type { StorageChangesObject } from "../config/config";
import { ChannelIDStatus, NewVideoID } from "../types";
import { addCleanupListener } from "../utils/cleanup";
import { getVideo, getVideoID } from "../utils/video";
import { getContentApp } from "./app";
import { CONTENT_EVENTS } from "./app/events";
import { seekForSkip } from "./skipSeek";
import { logDebug } from "../utils/logger";

/** Bilibili's MSE player can reset currentTime during startup after our seek. */
const SEEK_GUARD_WINDOW_MS = 8_000;
const SEEK_GUARD_RETRIES = 2;

/** Local intro rules are independent of server segments, both skip engines and community statistics. */
export function registerUploaderSkipIntro(): void {
    let resolvedVideoID: NewVideoID | null = null;
    let uploaderID: string | null = null;
    let handled = false;
    let appliedAt = 0;
    let retries = 0;
    let boundVideo: HTMLVideoElement | null = null;
    let metadataReady = false;
    let pendingCheck: ReturnType<typeof setTimeout> | undefined;
    let unbind = () => undefined;
    const app = getContentApp();

    const reset = () => {
        resolvedVideoID = null;
        uploaderID = null;
        handled = false;
        appliedAt = 0;
        retries = 0;
    };
    const trySkip = () => {
        if (!uploaderID || !resolvedVideoID || getVideoID() !== resolvedVideoID || Config.config.disableSkipping) return;
        const seconds = uploaderIntroSeconds(Config.local.uploaderSkipRules, uploaderID);
        if (!seconds) return;
        const video = getVideo();
        // Never consume the one-shot while the source is loading or a resume seek is pending.
        if (!metadataReady || !video || video !== boundVideo || !video.isConnected || video.readyState < HTMLMediaElement.HAVE_METADATA
            || video.seeking || !Number.isFinite(video.duration) || video.duration <= 0) return;

        const target = Math.min(seconds, video.duration);
        if (!Number.isFinite(video.currentTime) || video.currentTime < 0) return;
        // The guard window re-applies the skip when the player's own initialization
        // resets the clock back before the intro; manual rewinding much later stays respected.
        const guarded = appliedAt !== 0 && Date.now() - appliedAt < SEEK_GUARD_WINDOW_MS;
        if (video.currentTime >= target) {
            if (!guarded) handled = true;
            return;
        }
        if (handled && !guarded) return;
        if (handled && retries >= SEEK_GUARD_RETRIES) return;
        if (handled) {
            retries++;
            logDebug(`Uploader intro skip was reset by the player, retrying (${retries}/${SEEK_GUARD_RETRIES})`);
        }

        // Mark before seeking to avoid reentrancy; unsuccessful seeks can retry on the next media event.
        handled = true;
        try {
            seekForSkip(video, target);
            if (Math.abs(video.currentTime - target) < 0.01) {
                appliedAt = Date.now();
                logDebug(`Uploader intro skip applied: ${seconds}s for uploader ${uploaderID}`);
            } else {
                // The assignment did not take (element without usable data); allow a later attempt.
                handled = false;
            }
        } catch {
            handled = false;
        }
    };
    // Let the page's metadata/resume handlers finish before selecting a destination.
    // Chromium can report readyState=4 in durationchange, before dispatching loadedmetadata.
    const scheduleCheck = () => {
        if (pendingCheck !== undefined) return;
        pendingCheck = setTimeout(() => {
            pendingCheck = undefined;
            trySkip();
        }, 0);
    };
    const bind = (video: HTMLVideoElement | null) => {
        if (boundVideo === video) return;
        unbind();
        boundVideo = video;
        metadataReady = Boolean(video && video.readyState >= HTMLMediaElement.HAVE_METADATA);
        const loading = () => { metadataReady = false; };
        const ready = () => { metadataReady = true; scheduleCheck(); };
        const events = ["loadeddata", "durationchange", "playing", "timeupdate", "seeked"];
        if (video) {
            events.forEach(event => video.addEventListener(event, scheduleCheck));
            video.addEventListener("loadstart", loading);
            video.addEventListener("loadedmetadata", ready);
        }
        unbind = () => {
            if (!video) return;
            events.forEach(event => video.removeEventListener(event, scheduleCheck));
            video.removeEventListener("loadstart", loading);
            video.removeEventListener("loadedmetadata", ready);
        };
        // Replacing a player for the same video must not reset its one-shot state.
        scheduleCheck();
    };
    const off = [
        app.bus.on(CONTENT_EVENTS.VIDEO_RESET_REQUESTED, reset),
        app.bus.on(CONTENT_EVENTS.VIDEO_ID_CHANGED, ({ videoID }) => {
            if (resolvedVideoID !== videoID) reset();
        }),
        app.bus.on(CONTENT_EVENTS.VIDEO_CHANNEL_RESOLVED, ({ channelIDInfo, videoID }) => {
            if (!videoID || videoID !== getVideoID()) return;
            if (resolvedVideoID !== videoID) handled = false;
            resolvedVideoID = videoID;
            uploaderID = channelIDInfo.status === ChannelIDStatus.Found ? channelIDInfo.id : null;
            if (uploaderID) logDebug(`Uploader resolved: ${uploaderID}`);
            scheduleCheck();
        }),
        app.bus.on(CONTENT_EVENTS.VIDEO_ELEMENT_CHANGED, ({ video }) => bind(video)),
    ];
    const localChanged = (changes: StorageChangesObject) => { if (changes.uploaderSkipRules) scheduleCheck(); };
    const syncChanged = (changes: StorageChangesObject) => { if (changes.disableSkipping) scheduleCheck(); };
    Config.configLocalListeners.push(localChanged);
    Config.configSyncListeners.push(syncChanged);
    bind(getVideo());
    addCleanupListener(() => {
        off.forEach(remove => remove());
        clearTimeout(pendingCheck);
        unbind();
        Config.configLocalListeners = Config.configLocalListeners.filter(listener => listener !== localChanged);
        Config.configSyncListeners = Config.configSyncListeners.filter(listener => listener !== syncChanged);
    });
}
