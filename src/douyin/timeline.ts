import Config from "../config";
import type { DouyinSegment } from "./protocol";

const progressSelectors = [
    ".douyin-player-progress-outer, .xgplayer-progress-outer",
    'xg-progress, .douyin-player-progress, .xgplayer-progress, [data-e2e="video-player-progress"]',
    ".mini-progress-outer",
];

export function createDouyinTimeline(player: HTMLElement, fallback: HTMLElement) {
    const doc = player.ownerDocument;
    const view = doc.defaultView;
    const layer = doc.createElement("div");
    layer.setAttribute("aria-hidden", "true");
    layer.style.cssText = "position:absolute;pointer-events:none;z-index:2;min-height:3px";
    const draft = marker("draft");
    draft.hidden = true;
    layer.append(draft);
    let host: HTMLElement | null = null;
    let duration = 0;
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(mount);
    const playerScope = '[data-e2e="player-container"], [data-e2e="feed-active-video"]';

    function marker(kind: "draft" | "shared"): HTMLSpanElement {
        const element = doc.createElement("span");
        element.dataset.bsbDouyinSegment = kind;
        element.style.cssText = `position:absolute;top:0;bottom:0;background:${kind === "draft" ? "#ffab45" : "#2dc6a1"};opacity:.9`;
        return element;
    }

    function position(element: HTMLElement, [start, end]: [number, number]): void {
        const startFraction = Math.min(start / duration, 1);
        element.style.left = startFraction === 1 ? "calc(100% - 2px)" : `${100 * startFraction}%`;
        element.style.width = end > start ? `${100 * (Math.min(end / duration, 1) - startFraction)}%` : "2px";
    }

    function mount(): void {
        const scope = player.closest(playerScope);
        const roots = scope ? [player, scope] : [player];
        const nativeTracks = roots.flatMap((root) => progressSelectors.flatMap((selector) =>
            Array.from(root.querySelectorAll<HTMLElement>(selector))));
        const track = nativeTracks.find((element) => {
            if (!player.contains(element) && element.closest(playerScope) !== scope) return false;
            const rect = element.getBoundingClientRect();
            return rect.width > 1 && rect.height > 0 && view.getComputedStyle(element).visibility === "visible";
        });
        const next = track ?? fallback;
        fallback.hidden = !!track || (layer.childElementCount === 1 && draft.hidden);
        if (next !== host || layer.parentElement !== next) {
            resize?.disconnect();
            next.append(layer);
            host = next;
            resize?.observe(next);
        }

        const offset = layer.offsetParent;
        if (!(offset instanceof HTMLElement) || offset === host) {
            Object.assign(layer.style, { left: "0", top: "0", width: "100%", height: "100%" });
            return;
        }

        // A static native track can share its offset parent with the player controls.
        const rect = host.getBoundingClientRect();
        const origin = offset.getBoundingClientRect();
        const scaleX = origin.width / offset.offsetWidth || 1;
        const scaleY = origin.height / offset.offsetHeight || 1;
        Object.assign(layer.style, {
            left: `${(rect.left - origin.left) / scaleX + offset.scrollLeft - offset.clientLeft}px`,
            top: `${(rect.top - origin.top) / scaleY + offset.scrollTop - offset.clientTop}px`,
            width: `${rect.width / scaleX}px`,
            height: `${rect.height / scaleY}px`,
        });
    }

    view.addEventListener("resize", mount);
    doc.addEventListener("fullscreenchange", mount);

    return {
        mount,
        render(segments: DouyinSegment[], videoDuration: number): void {
            duration = videoDuration;
            const shared = segments.map(({ segment, category }) => {
                const element = marker("shared");
                element.dataset.bsbDouyinCategory = category;
                const color = Config.config?.barTypes[category];
                if (color) {
                    element.style.backgroundColor = color.color;
                    element.style.opacity = color.opacity;
                }
                position(element, segment);
                return element;
            });
            layer.replaceChildren(...shared, draft);
            mount();
        },
        preview(start: number | null, end: number | null, currentTime: number): void {
            const wasHidden = draft.hidden;
            draft.hidden = start === null || !Number.isFinite(duration) || duration <= 0 || start > duration;
            if (!draft.hidden) position(draft, [start, end ?? Math.max(start, currentTime)]);
            if (draft.hidden !== wasHidden) mount();
        },
        dispose(): void {
            resize?.disconnect();
            view.removeEventListener("resize", mount);
            doc.removeEventListener("fullscreenchange", mount);
            layer.remove();
        },
    };
}
