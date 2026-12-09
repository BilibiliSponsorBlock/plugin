import { chromeP } from "../utils/browserApi";
import { findDouyinPlayback, DouyinPlayback, getDouyinSkipTarget, getPlayableSegments, isDouyinPlaybackCurrent } from "./player";
import { DouyinTabRequest, DouyinPlayerStatus, DouyinRequest, DouyinResponse, DouyinSegment, getDouyinVideoID,
    isValidDouyinRange, sendDouyinMessage } from "./protocol";
import { DOUYIN_SETTINGS_KEY, DouyinSettings, getDouyinSettings } from "./settings";
import { createDouyinTimeline } from "./timeline";

const mediaEvents = ["playing", "timeupdate", "seeked", "progress", "durationchange"];
const submittedMessage = "标记已提交，其他用户可以获取。";
const previousMedia = new WeakMap<HTMLVideoElement, { videoID: string; source: string }>();
let settings: DouyinSettings = { enabled: false, serverOrigin: "", autoSkip: true };
let settingsRequest = 0;
let active: ReturnType<typeof attach> | null = null;
let refreshQueued = false;
let lastURL = location.href;

function queueRefresh(): void {
    if (refreshQueued) return;
    refreshQueued = true;
    requestAnimationFrame(() => {
        refreshQueued = false;
        reconcilePlayback();
    });
}

function reconcilePlayback(): void {
    const playback = settings.enabled ? findDouyinPlayback() : null;
    if (playback && active?.playback.video === playback.video && active.playback.videoID === playback.videoID &&
        active.playback.player === playback.player && active.playback.container === playback.container &&
        active.playback.kind === playback.kind && active.playback.source === playback.source) {
        active.mount();
        return;
    }
    active?.dispose();
    active = null;
    if (!playback) return;

    const previous = previousMedia.get(playback.video);
    if (previous && previous.videoID !== playback.videoID && previous.source === playback.source) return;
    previousMedia.set(playback.video, { videoID: playback.videoID, source: playback.source });
    active = attach(playback);
    active.mount();
    void active.refresh();
}

async function refreshSettings(): Promise<void> {
    const generation = ++settingsRequest;
    const next = await getDouyinSettings();
    if (generation !== settingsRequest) return;
    if (settings.serverOrigin !== next.serverOrigin || !next.enabled) {
        active?.dispose();
        active = null;
    }
    settings = next;
    queueRefresh();
}

function attach(playback: DouyinPlayback) {
    const { video, videoID, player } = playback;
    const controls = document.createElement("div");
    controls.setAttribute("data-bsb-douyin", "");
    const panel = controls.attachShadow({ mode: "open" });
    panel.innerHTML = `
        <style>
            :host { position: absolute; z-index: 10; top: 12px; right: 12px; color: #f4f5f7; }
            details { font: 13px/1.5 system-ui, sans-serif; background: #17191e; border: 1px solid #4c515d;
                border-radius: 8px; padding: 5px 9px; max-width: min(295px, 70vw); }
            summary { cursor: pointer; font-weight: 600; }
            .actions { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0; }
            button { font: inherit; color: inherit; background: #343a45; border: 1px solid #606978; border-radius: 4px;
                padding: 3px 7px; cursor: pointer; }
            button:disabled { opacity: .45; cursor: default; }
            [data-submit]:not(:disabled) { background: #18664e; border-color: #47b69a; }
            [data-preview-track] { position: relative; height: 5px; margin: 7px 0; background: #515765; }
            p { margin: 4px 0; overflow-wrap: anywhere; }
        </style>
        <details>
            <summary>抖音空降</summary>
            <p role="status">正在查询社区标记…</p>
            <div data-preview-track hidden></div>
            <p data-range hidden></p>
            <div class="actions">
                <button type="button" data-start>标记起点</button>
                <button type="button" data-end disabled>标记终点</button>
                <button type="button" data-submit disabled>提交标记</button>
                <button type="button" data-clear disabled>取消标记</button>
                <button type="button" data-skip disabled>跳过片段</button>
                <button type="button" data-reload>刷新标记</button>
            </div>
        </details>`;
    const status = panel.querySelector<HTMLElement>("[role=status]");
    const range = panel.querySelector<HTMLElement>("[data-range]");
    const startButton = panel.querySelector<HTMLButtonElement>("[data-start]");
    const endButton = panel.querySelector<HTMLButtonElement>("[data-end]");
    const submitButton = panel.querySelector<HTMLButtonElement>("[data-submit]");
    const clearButton = panel.querySelector<HTMLButtonElement>("[data-clear]");
    const skipButton = panel.querySelector<HTMLButtonElement>("[data-skip]");
    const reloadButton = panel.querySelector<HTMLButtonElement>("[data-reload]");

    const timeline = createDouyinTimeline(player, panel.querySelector("[data-preview-track]"));

    let disposed = false;
    let fetching = 0;
    let submitting = false;
    let start: number | null = null;
    let end: number | null = null;
    let segments: DouyinSegment[] = [];
    let playable: DouyinSegment[] = [];
    let actionNotice: string | null = null;

    const isCurrent = (): boolean => !disposed && settings.enabled && isDouyinPlaybackCurrent(playback);

    const showNotice = (message: string) => {
        actionNotice = message;
        status.textContent = message;
    };

    const showPlaybackStatus = (message: string) => {
        if (!actionNotice) status.textContent = message;
    };

    const updateDraft = () => {
        range.hidden = start === null;
        range.textContent = start === null ? "" : `${start.toFixed(2)} 秒${end === null ? "起" : `–${end.toFixed(2)} 秒`}`;
        startButton.disabled = submitting;
        endButton.disabled = submitting || start === null;
        clearButton.disabled = submitting || start === null;
        submitButton.disabled = submitting || start === null || end === null || !isValidDouyinRange([start, end], video.duration);
        submitButton.textContent = submitting ? "提交中…" : "提交标记";
        timeline.preview(start, end, video.currentTime);
    };

    const updateMarkers = () => {
        playable = getPlayableSegments(segments, video.duration);
        timeline.render(playable, video.duration);
        timeline.preview(start, end, video.currentTime);
    };

    const mount = () => {
        if (!controls.isConnected) player.append(controls);
        timeline.mount();
    };

    const checkPlayback = (manual = false) => {
        if (!isCurrent()) return;
        const target = getDouyinSkipTarget(video.currentTime, playable, video.seekable);
        skipButton.disabled = target === null;
        if (target === null || video.seeking || !(manual || (settings.autoSkip && !video.paused && start === null))) return;
        video.currentTime = target;
        showPlaybackStatus("已跳过社区标记的广告。");
    };

    async function refresh(afterSubmit = false): Promise<void> {
        const generation = ++fetching;
        if (!afterSubmit) showPlaybackStatus("正在查询社区标记…");
        const response = await send({ message: "douyin/getSegments", videoID });
        if (!isCurrent() || fetching !== generation) return;
        if (response.ok === false) {
            if (afterSubmit && actionNotice === submittedMessage) showNotice(`标记已提交，暂时无法刷新列表。${response.message}`);
            if (!afterSubmit) showPlaybackStatus(response.message);
            return;
        }
        segments = response.segments ?? [];
        updateMarkers();
        showPlaybackStatus(playable.length ? `找到 ${playable.length} 段社区标记。` : "这个作品暂无可用的广告标记。");
        checkPlayback();
    }

    startButton.onclick = () => {
        if (!isCurrent()) return;
        start = video.currentTime;
        end = null;
        showNotice("已标记起点。播放或拖到广告结束处，再标记终点。");
        updateDraft();
    };
    endButton.onclick = () => {
        if (!isCurrent() || start === null) return;
        if (!isValidDouyinRange([start, video.currentTime], video.duration)) {
            showNotice("请播放到起点之后，再标记终点。");
            return;
        }
        end = video.currentTime;
        showNotice("区间已标记，确认后点击提交标记。");
        updateDraft();
    };
    clearButton.onclick = () => {
        start = end = null;
        showNotice("已取消本次标记。");
        updateDraft();
    };
    skipButton.onclick = () => checkPlayback(true);
    reloadButton.onclick = () => {
        if (!isCurrent() || submitting) return;
        if (start === null) actionNotice = null;
        void refresh();
    };
    submitButton.onclick = (event) => {
        if (!event.isTrusted || submitting) return;
        if (!isCurrent()) { showNotice("当前播放器已切换，请在新作品上重新标记。"); return; }
        if (start === null || end === null || !isValidDouyinRange([start, end], video.duration)) {
            showNotice("请先标记有效的起点和终点。");
            return;
        }
        submitting = true;
        ++fetching;
        updateDraft();
        showNotice("正在提交标记…");
        void send({ message: "douyin/submitSegment", videoID, segment: [start, end], videoDuration: video.duration }).then((response) => {
            if (!isCurrent()) return;
            submitting = false;
            if (response.ok !== false) {
                start = end = null;
                const saved = response.segments ?? [];
                segments = [...segments.filter(({ UUID }) => saved.every((segment) => segment.UUID !== UUID)), ...saved];
                updateMarkers();
                showNotice(submittedMessage);
                void refresh(true);
            } else {
                showNotice(`未提交：${response.message}`);
            }
            updateDraft();
        });
    };

    const mediaChanged = (event: Event) => {
        if (event.type === "durationchange") {
            updateMarkers();
            updateDraft();
        }
        if (start !== null && end === null) timeline.preview(start, end, video.currentTime);
        checkPlayback();
    };
    for (const event of mediaEvents) video.addEventListener(event, mediaChanged);
    updateMarkers();
    return {
        playback, mount, refresh,
        getStatus(openPanel: boolean): DouyinPlayerStatus {
            if (!isCurrent()) return { ready: false, text: "正在等待当前抖音播放器。" };
            if (openPanel) panel.querySelector<HTMLDetailsElement>("details").open = true;
            return { ready: true, text: status.textContent };
        },
        dispose() {
            disposed = true;
            for (const event of mediaEvents) video.removeEventListener(event, mediaChanged);
            controls.remove();
            timeline.dispose();
        },
    };
}

async function send(request: DouyinRequest): Promise<DouyinResponse> {
    try {
        const response = await sendDouyinMessage(request);
        if (response) return response;
    } catch {
        // The service worker can be disconnected after an extension reload.
    }
    return { ok: false, message: "无法连接扩展后台，请刷新页面后重试。" };
}

const observer = new MutationObserver(queueRefresh);
observer.observe(document, {
    subtree: true, childList: true, attributes: true, attributeFilter: ["class", "data-e2e", "src", "hidden", "aria-hidden"],
});
for (const event of ["loadedmetadata", "loadeddata", "playing", "emptied"]) document.addEventListener(event, queueRefresh, true);
window.addEventListener("popstate", queueRefresh);
window.addEventListener("pageshow", queueRefresh);
setInterval(() => {
    if (lastURL === location.href) return;
    lastURL = location.href;
    queueRefresh();
}, 500);
chromeP.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && DOUYIN_SETTINGS_KEY in changes) void refreshSettings();
});
chromeP.runtime.onMessage.addListener((request: DouyinTabRequest, _sender, respond) => {
    if (request?.message !== "douyin/playerStatus" && request?.message !== "douyin/openPlayerPanel") return false;
    if (request.videoID !== getDouyinVideoID(location.href)) {
        respond({ ready: false, text: "当前作品已切换，请重新打开扩展弹窗。" });
    } else {
        const status = active?.getStatus(request.message === "douyin/openPlayerPanel");
        respond(status ?? { ready: false, text: "正在等待弹层中的视频。请确认作品已打开并开始加载。" });
    }
    return false;
});
void refreshSettings();
