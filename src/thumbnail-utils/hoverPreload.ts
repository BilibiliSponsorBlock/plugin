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
    onPointerMove: (event: PointerEvent) => void;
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

function isPointInElementRect(element: Element, event: PointerEvent): boolean {
    if (typeof event.clientX !== "number" || typeof event.clientY !== "number") return false;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    return (
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom
    );
}

function isEventInsideCover(card: HTMLElement, containerType: string, event: PointerEvent): boolean {
    const cover = resolveCoverTarget(card, containerType);
    if (!cover) return false;
    if (event.target instanceof Node && cover.contains(event.target)) {
        return true;
    }
    if (isPointInElementRect(cover, event)) {
        return true;
    }
    // If the cover wrapper itself is hidden (e.g. hover preview replaces it), check its immediate non-card container.
    const rect = cover.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
        const parent = cover.parentElement;
        if (parent && parent !== card && card.contains(parent) && parent.tagName !== "A") {
            return isPointInElementRect(parent, event);
        }
    }
    return false;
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

        const updateHoverState = (insideCover: boolean) => {
            if (!insideCover) {
                if (binding.hoveringCover) {
                    binding.hoveringCover = false;
                    this.clearTimer(binding);
                }
                return;
            }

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
        };

        const handlePointerPosition = (event: PointerEvent) => {
            if (event.pointerType === "touch") return;
            if (!shouldPreloadSegments()) {
                updateHoverState(false);
                return;
            }
            updateHoverState(isEventInsideCover(card, this.containerType, event));
        };

        const binding: CardHoverBinding = {
            timer: null,
            hoveringCover: false,
            onPointerOver: handlePointerPosition,
            onPointerMove: handlePointerPosition,
            onPointerOut: (event: PointerEvent) => {
                if (!binding.hoveringCover) return;
                if (!(event.relatedTarget instanceof Node) || !card.contains(event.relatedTarget)) {
                    updateHoverState(false);
                    return;
                }
                const cover = resolveCoverTarget(card, this.containerType);
                if (cover && (cover.contains(event.relatedTarget) || isPointInElementRect(cover, event))) {
                    return;
                }
                updateHoverState(false);
            },
            onPointerLeave: () => {
                updateHoverState(false);
            },
            onClick: () => {
                this.clearTimer(binding);
                if (!shouldPreloadSegments()) return;
                void this.triggerPreload(card);
            },
        };

        this.bindings.set(card, binding);
        card.addEventListener("pointerover", binding.onPointerOver);
        card.addEventListener("pointermove", binding.onPointerMove);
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
        card.removeEventListener("pointermove", binding.onPointerMove);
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
