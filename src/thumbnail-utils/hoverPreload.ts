import Config from "../config";
import { preloadSegmentsByVideoID } from "../requests/segments";
import { BVID, NewVideoID } from "../types";
import { getLabelAnchorSelector, getLinkAttribute, getLinkSelectors } from "./thumbnail-selectors";
import { getThumbnailVideoId } from "./thumbnails";

export const HOVER_PRELOAD_DELAY_MS = 300;
export const PRELOAD_COOLDOWN_MS = 60_000;
const POINTER_MOVE_THROTTLE_MS = 50;
const MAX_RECENT_PRELOADS = 500;
const TEXT_ONLY_CONTAINER_TYPES = new Set(["playerListPod"]);
const VIDEO_HREF_PATTERN = /(?:\/video\/|b23\.tv\/|BV[0-9A-Za-z]{10}|av\d+)/i;

interface RecentPreloadEntry {
    timestamp: number;
    immediate: boolean;
    completed: boolean;
}

const recentPreloads = new Map<BVID, RecentPreloadEntry>();

interface CardHoverBinding {
    timer: ReturnType<typeof setTimeout> | null;
    hoveringCover: boolean;
    preloadedInCurrentHover: boolean;
    cachedCover: Element | null;
    lastMoveCheckAt: number;
    onPointerOver: (event: PointerEvent) => void;
    onPointerMove: (event: PointerEvent) => void;
    onPointerOut: (event: PointerEvent) => void;
    onPointerLeave: (event: PointerEvent) => void;
    onPointerDown: (event: PointerEvent) => void;
    onClick: (event: MouseEvent) => void;
    onAuxClick: (event: MouseEvent) => void;
}

function isSaveDataEnabled(): boolean {
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    return Boolean(connection?.saveData);
}

function shouldPreloadOnHover(): boolean {
    return Boolean(
        Config.config?.enableCache &&
        Config.config?.preloadSegmentsOnHover &&
        !isSaveDataEnabled()
    );
}

function shouldPreloadOnClick(): boolean {
    return Boolean(Config.config?.enableCache);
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

function getCachedCoverTarget(card: HTMLElement, containerType: string, binding: CardHoverBinding): Element | null {
    if (binding.cachedCover && binding.cachedCover.isConnected && card.contains(binding.cachedCover)) {
        return binding.cachedCover;
    }
    binding.cachedCover = resolveCoverTarget(card, containerType);
    return binding.cachedCover;
}

function isPointInRect(rect: DOMRect, event: MouseEvent): boolean {
    if (typeof event.clientX !== "number" || typeof event.clientY !== "number") return false;
    if (rect.width <= 0 || rect.height <= 0) return false;
    return (
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom
    );
}

function isPointInsideCover(
    card: HTMLElement,
    cover: Element,
    event: MouseEvent
): boolean {
    const rect = cover.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
        return isPointInRect(rect, event);
    }
    // If the cover wrapper itself is hidden (e.g. hover preview replaces it), check its immediate non-card container.
    const parent = cover.parentElement;
    if (parent && parent !== card && card.contains(parent) && parent.tagName !== "A") {
        return isPointInRect(parent.getBoundingClientRect(), event);
    }
    return false;
}

function isEventInsideCover(
    card: HTMLElement,
    containerType: string,
    binding: CardHoverBinding,
    event: MouseEvent
): boolean {
    const cover = getCachedCoverTarget(card, containerType, binding);
    if (!cover) return false;
    if (event.target instanceof Node && cover.contains(event.target)) {
        return true;
    }
    return isPointInsideCover(card, cover, event);
}

function isImmediatePreloadTarget(
    card: HTMLElement,
    containerType: string,
    binding: CardHoverBinding,
    event: MouseEvent
): boolean {
    if (TEXT_ONLY_CONTAINER_TYPES.has(containerType)) {
        return true;
    }
    if (isEventInsideCover(card, containerType, binding, event)) {
        return true;
    }
    if (!(event.target instanceof Element)) return false;

    const link = event.target.closest(getLinkSelectors(containerType));
    if (!link || !card.contains(link)) return false;

    const attr = getLinkAttribute(containerType);
    if (attr !== "href") return true;

    const href = link.getAttribute("href") ?? "";
    return VIDEO_HREF_PATTERN.test(href);
}

function pruneRecentPreloads(now: number): void {
    if (recentPreloads.size < MAX_RECENT_PRELOADS) return;
    for (const [bvId, entry] of recentPreloads) {
        if (now - entry.timestamp >= PRELOAD_COOLDOWN_MS) {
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
                    binding.preloadedInCurrentHover = false;
                    this.clearTimer(binding);
                }
                return;
            }

            if (binding.hoveringCover) return;
            binding.hoveringCover = true;
            binding.preloadedInCurrentHover = false;
            this.clearTimer(binding);
            binding.timer = setTimeout(() => {
                binding.timer = null;
                if (
                    !binding.hoveringCover ||
                    !card.isConnected ||
                    !this.container.contains(card) ||
                    !shouldPreloadOnHover()
                ) {
                    return;
                }
                binding.preloadedInCurrentHover = true;
                void this.triggerPreload(card, false);
            }, this.hoverDelayMs);
        };

        const triggerImmediatePreload = () => {
            this.clearTimer(binding);
            if (!shouldPreloadOnClick()) return;
            binding.preloadedInCurrentHover = true;
            void this.triggerPreload(card, true);
        };

        const binding: CardHoverBinding = {
            timer: null,
            hoveringCover: false,
            preloadedInCurrentHover: false,
            cachedCover: null,
            lastMoveCheckAt: 0,
            onPointerOver: (event: PointerEvent) => {
                if (event.pointerType === "touch") return;
                if (!shouldPreloadOnHover()) {
                    updateHoverState(false);
                    return;
                }
                updateHoverState(isEventInsideCover(card, this.containerType, binding, event));
            },
            onPointerMove: (event: PointerEvent) => {
                if (event.pointerType === "touch") return;
                // Already triggered preload for this hover session; skip per-pixel layout checks until leave/out.
                if (binding.hoveringCover && binding.preloadedInCurrentHover) return;
                if (!shouldPreloadOnHover()) {
                    updateHoverState(false);
                    return;
                }
                const now = Date.now();
                if (now - binding.lastMoveCheckAt < POINTER_MOVE_THROTTLE_MS) return;
                binding.lastMoveCheckAt = now;

                updateHoverState(isEventInsideCover(card, this.containerType, binding, event));
            },
            onPointerOut: (event: PointerEvent) => {
                if (!binding.hoveringCover) return;
                if (!(event.relatedTarget instanceof Node) || !card.contains(event.relatedTarget)) {
                    updateHoverState(false);
                    return;
                }
                const cover = getCachedCoverTarget(card, this.containerType, binding);
                if (cover && (cover.contains(event.relatedTarget) || isPointInsideCover(card, cover, event))) {
                    return;
                }
                updateHoverState(false);
            },
            onPointerLeave: (event: PointerEvent) => {
                // Ignore synthetic bubbling pointerleave events dispatched by .sponsorThumbnailLabel to suppress hover autoplay.
                if (event.bubbles) return;
                updateHoverState(false);
            },
            onPointerDown: (event: PointerEvent) => {
                if (event.pointerType === "touch") return;
                // Trigger immediately on primary (0) or middle-click (1) press for fastest navigation handoff.
                if (
                    (event.button === 0 || event.button === 1) &&
                    isImmediatePreloadTarget(card, this.containerType, binding, event)
                ) {
                    triggerImmediatePreload();
                }
            },
            onClick: (event: MouseEvent) => {
                if (isImmediatePreloadTarget(card, this.containerType, binding, event)) {
                    triggerImmediatePreload();
                }
            },
            onAuxClick: (event: MouseEvent) => {
                if (event.button === 1 && isImmediatePreloadTarget(card, this.containerType, binding, event)) {
                    triggerImmediatePreload();
                }
            },
        };

        this.bindings.set(card, binding);
        card.addEventListener("pointerover", binding.onPointerOver);
        card.addEventListener("pointermove", binding.onPointerMove);
        card.addEventListener("pointerout", binding.onPointerOut);
        card.addEventListener("pointerleave", binding.onPointerLeave);
        card.addEventListener("pointerdown", binding.onPointerDown);
        card.addEventListener("click", binding.onClick);
        card.addEventListener("auxclick", binding.onAuxClick);
    }

    invalidateCoverCache(card: HTMLElement): void {
        const binding = this.bindings.get(card);
        if (!binding) return;
        binding.cachedCover = null;
    }

    resetCard(card: HTMLElement): void {
        const binding = this.bindings.get(card);
        if (!binding) return;

        binding.hoveringCover = false;
        binding.preloadedInCurrentHover = false;
        binding.cachedCover = null;
        binding.lastMoveCheckAt = 0;
        this.clearTimer(binding);
    }

    detach(card: HTMLElement): void {
        const binding = this.bindings.get(card);
        if (!binding) return;

        binding.hoveringCover = false;
        binding.preloadedInCurrentHover = false;
        binding.cachedCover = null;
        this.clearTimer(binding);
        card.removeEventListener("pointerover", binding.onPointerOver);
        card.removeEventListener("pointermove", binding.onPointerMove);
        card.removeEventListener("pointerout", binding.onPointerOut);
        card.removeEventListener("pointerleave", binding.onPointerLeave);
        card.removeEventListener("pointerdown", binding.onPointerDown);
        card.removeEventListener("click", binding.onClick);
        card.removeEventListener("auxclick", binding.onAuxClick);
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

    private async triggerPreload(card: HTMLElement, immediate: boolean): Promise<void> {
        const bvId = await getThumbnailVideoId(card, this.containerType).catch(() => null);
        if (!bvId || !card.isConnected || !this.container.contains(card)) return;

        const now = Date.now();
        const lastPreload = recentPreloads.get(bvId);
        if (lastPreload !== undefined && now - lastPreload.timestamp < PRELOAD_COOLDOWN_MS) {
            // Allow an immediate click preload to promote a hover preload that has not completed yet.
            if (!immediate || lastPreload.completed || lastPreload.immediate) {
                return;
            }
        }

        pruneRecentPreloads(now);
        const entry: RecentPreloadEntry = { timestamp: now, immediate, completed: false };
        recentPreloads.set(bvId, entry);

        const ok = await preloadSegmentsByVideoID((bvId + "+") as NewVideoID, immediate);
        if (recentPreloads.get(bvId) === entry) {
            if (ok) {
                entry.completed = true;
            } else {
                recentPreloads.delete(bvId);
            }
        }
    }
}
