import Config from "../config";
import { preloadSegmentsByVideoID } from "../requests/segments";
import { BVID, NewVideoID } from "../types";
import { getLabelAnchorSelector } from "./thumbnail-selectors";
import { getThumbnailVideoId } from "./thumbnails";

export const HOVER_PRELOAD_DELAY_MS = 150;
export const PRELOAD_COOLDOWN_MS = 60_000;
const MAX_RECENT_PRELOADS = 500;
const TEXT_ONLY_CONTAINER_TYPES = new Set(["playerListPod"]);

const recentPreloads = new Map<BVID, number>();

interface CardHoverBinding {
    timer: ReturnType<typeof setTimeout> | null;
    hoveringCover: boolean;
    onPointerOver: (event: PointerEvent) => void;
    onPointerOut: (event: PointerEvent) => void;
    onPointerLeave: () => void;
    onClick: () => void;
}

function shouldPreloadSegments(): boolean {
    return Boolean(Config.config?.enableCache && Config.config?.preloadSegmentsOnHover);
}

/**
 * Resolve the cover region within a card by reusing the thumbnail label anchor selector,
 * so hover preload does not require maintaining a second list of cover selectors.
 */
export function resolveCoverTarget(card: HTMLElement, containerType: string): Element | null {
    if (TEXT_ONLY_CONTAINER_TYPES.has(containerType)) {
        return card;
    }

    const anchor = card.querySelector(getLabelAnchorSelector(containerType));
    if (!anchor) return null;

    let target: Element = anchor;
    if (target.tagName === "IMG" && target.parentElement?.tagName === "PICTURE" && card.contains(target.parentElement)) {
        target = target.parentElement;
    }

    if (target.tagName === "IMG" || target.tagName === "PICTURE") {
        const parent = target.parentElement;
        if (
            parent &&
            parent !== card &&
            card.contains(parent) &&
            (parent.tagName !== "A" || parent.classList.contains("preview"))
        ) {
            return parent;
        }
    }

    return target;
}

function pruneRecentPreloads(now: number): void {
    if (recentPreloads.size < MAX_RECENT_PRELOADS) return;
    for (const [bvId, timestamp] of recentPreloads) {
        if (now - timestamp >= PRELOAD_COOLDOWN_MS) {
            recentPreloads.delete(bvId);
        }
    }
    while (recentPreloads.size >= MAX_RECENT_PRELOADS) {
        const oldestKey = recentPreloads.keys().next().value;
        if (oldestKey === undefined) break;
        recentPreloads.delete(oldestKey);
    }
}

export function resetRecentPreloadsForTest(): void {
    recentPreloads.clear();
}

export class ThumbnailHoverPreloader {
    private readonly bindings = new Map<HTMLElement, CardHoverBinding>();

    constructor(
        private readonly container: Element,
        private readonly containerType: string,
        private readonly hoverDelayMs = HOVER_PRELOAD_DELAY_MS
    ) {}

    attach(card: HTMLElement): void {
        if (this.bindings.has(card)) return;

        const binding: CardHoverBinding = {
            timer: null,
            hoveringCover: false,
            onPointerOver: (event: PointerEvent) => {
                if (event.pointerType === "touch") return;
                if (!shouldPreloadSegments()) return;

                const cover = resolveCoverTarget(card, this.containerType);
                if (!cover || !(event.target instanceof Node) || !cover.contains(event.target)) return;
                if (binding.hoveringCover) return;

                binding.hoveringCover = true;
                this.clearTimer(binding);
                binding.timer = setTimeout(() => {
                    binding.timer = null;
                    if (
                        !binding.hoveringCover ||
                        !card.isConnected ||
                        !this.container.contains(card) ||
                        !shouldPreloadSegments()
                    ) {
                        return;
                    }
                    void this.triggerPreload(card);
                }, this.hoverDelayMs);
            },
            onPointerOut: (event: PointerEvent) => {
                if (!binding.hoveringCover) return;
                const cover = resolveCoverTarget(card, this.containerType);
                if (event.relatedTarget instanceof Node && cover?.contains(event.relatedTarget)) {
                    return;
                }
                binding.hoveringCover = false;
                this.clearTimer(binding);
            },
            onPointerLeave: () => {
                binding.hoveringCover = false;
                this.clearTimer(binding);
            },
            onClick: () => {
                this.clearTimer(binding);
                if (!shouldPreloadSegments()) return;
                void this.triggerPreload(card);
            },
        };

        this.bindings.set(card, binding);
        card.addEventListener("pointerover", binding.onPointerOver);
        card.addEventListener("pointerout", binding.onPointerOut);
        card.addEventListener("pointerleave", binding.onPointerLeave);
        card.addEventListener("click", binding.onClick);
    }

    detach(card: HTMLElement): void {
        const binding = this.bindings.get(card);
        if (!binding) return;

        binding.hoveringCover = false;
        this.clearTimer(binding);
        card.removeEventListener("pointerover", binding.onPointerOver);
        card.removeEventListener("pointerout", binding.onPointerOut);
        card.removeEventListener("pointerleave", binding.onPointerLeave);
        card.removeEventListener("click", binding.onClick);
        this.bindings.delete(card);
    }

    disconnect(): void {
        for (const card of [...this.bindings.keys()]) {
            this.detach(card);
        }
    }

    private clearTimer(binding: CardHoverBinding): void {
        if (binding.timer !== null) {
            clearTimeout(binding.timer);
            binding.timer = null;
        }
    }

    private async triggerPreload(card: HTMLElement): Promise<void> {
        const bvId = await getThumbnailVideoId(card, this.containerType).catch(() => null);
        if (!bvId || !card.isConnected || !this.container.contains(card)) return;

        const now = Date.now();
        const lastPreload = recentPreloads.get(bvId);
        if (lastPreload !== undefined && now - lastPreload < PRELOAD_COOLDOWN_MS) {
            return;
        }

        pruneRecentPreloads(now);
        recentPreloads.set(bvId, now);

        const ok = await preloadSegmentsByVideoID((bvId + "+") as NewVideoID);
        if (!ok && recentPreloads.get(bvId) === now) {
            recentPreloads.delete(bvId);
        }
    }
}
