import Config from "../config";
import { preloadSegmentsByVideoID } from "../requests/segments";
import { BVID, NewVideoID } from "../types";
import { getThumbnailVideoId } from "./thumbnails";

export const HOVER_PRELOAD_DELAY_MS = 150;
export const PRELOAD_COOLDOWN_MS = 60_000;
const MAX_RECENT_PRELOADS = 500;

const recentPreloads = new Map<BVID, number>();

interface CardHoverBinding {
    timer: ReturnType<typeof setTimeout> | null;
    onPointerEnter: (event: PointerEvent) => void;
    onPointerLeave: () => void;
    onClick: () => void;
}

function shouldPreloadSegments(): boolean {
    return Boolean(Config.config?.enableCache && Config.config?.preloadSegmentsOnHover);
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
            onPointerEnter: (event: PointerEvent) => {
                if (event.pointerType === "touch") return;
                if (!shouldPreloadSegments()) return;

                this.clearTimer(binding);
                binding.timer = setTimeout(() => {
                    binding.timer = null;
                    if (!card.isConnected || !this.container.contains(card) || !shouldPreloadSegments()) return;
                    void this.triggerPreload(card);
                }, this.hoverDelayMs);
            },
            onPointerLeave: () => {
                this.clearTimer(binding);
            },
            onClick: () => {
                this.clearTimer(binding);
                if (!shouldPreloadSegments()) return;
                void this.triggerPreload(card);
            },
        };

        this.bindings.set(card, binding);
        card.addEventListener("pointerenter", binding.onPointerEnter);
        card.addEventListener("pointerleave", binding.onPointerLeave);
        card.addEventListener("click", binding.onClick);
    }

    detach(card: HTMLElement): void {
        const binding = this.bindings.get(card);
        if (!binding) return;

        this.clearTimer(binding);
        card.removeEventListener("pointerenter", binding.onPointerEnter);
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
