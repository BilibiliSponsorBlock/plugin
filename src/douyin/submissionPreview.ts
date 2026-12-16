import { defaultPreviewTime } from "../utils/constants";

export type PreviewState = "required" | "playing" | "interrupted" | "complete";

const seekTolerance = 0.05;

export function createDouyinSubmissionPreview(video: HTMLVideoElement, onChange: (state: PreviewState) => void) {
    const doc = video.ownerDocument;
    const view = doc.defaultView;
    let stop: (() => void) | null = null;
    let completedDuration: number | null = null;

    function reset(): void {
        stop?.();
        completedDuration = null;
        onChange("required");
    }

    function play([start, end]: [number, number]): void {
        stop?.();
        completedDuration = null;
        const duration = video.duration;
        const context = defaultPreviewTime * video.playbackRate;
        const previewStart = Math.max(0, start - context);
        const previewEnd = Math.min(duration, end + context);
        const originalLoop = video.loop;
        const listeners = new AbortController();
        const options = { signal: listeners.signal };
        let frame: number;
        let jumped = false;
        let expectedSeek: number | null = null;

        function finish(state: "interrupted" | "complete"): void {
            if (listeners.signal.aborted) return;
            stop();
            if (state === "complete") completedDuration = duration;
            onChange(state);
        }

        function interrupt(): void {
            finish("interrupted");
        }

        function seek(time: number): void {
            if (!video.seeking && video.currentTime === time) return;
            expectedSeek = time;
            try {
                video.currentTime = time;
            } catch {
                interrupt();
            }
        }

        function advance(): void {
            if (video.seeking || expectedSeek !== null || (video.paused && !video.ended)) return;
            if (jumped) {
                if (video.currentTime >= previewEnd) finish("complete");
            } else if (video.currentTime >= start) {
                jumped = true;
                seek(end);
            }
        }

        function tick(): void {
            advance();
            if (!listeners.signal.aborted) frame = view.requestAnimationFrame(tick);
        }

        stop = () => {
            listeners.abort();
            view.cancelAnimationFrame(frame);
            if (originalLoop) video.loop = true;
            stop = null;
        };
        if (doc.hidden || context <= 0) {
            interrupt();
            return;
        }

        // Keep the end of a looping video available as a preview boundary.
        if (originalLoop) video.loop = false;
        video.addEventListener("seeking", () => {
            if (expectedSeek === null || Math.abs(video.currentTime - expectedSeek) > seekTolerance) interrupt();
        }, options);
        video.addEventListener("seeked", () => {
            if (video.seeking) return;
            if (expectedSeek === null || Math.abs(video.currentTime - expectedSeek) > seekTolerance) {
                interrupt();
                return;
            }
            expectedSeek = null;
            // A segment that ends at the end of the video has no trailing context.
            if (jumped && end === duration) finish("complete");
        }, options);
        video.addEventListener("pause", () => {
            if (!video.ended && !(jumped && expectedSeek === duration)) interrupt();
        }, options);
        video.addEventListener("ended", advance, options);
        for (const event of ["ratechange", "emptied", "error"]) video.addEventListener(event, interrupt, options);
        doc.addEventListener("visibilitychange", () => {
            if (doc.hidden) interrupt();
        }, options);

        onChange("playing");
        seek(previewStart);
        if (listeners.signal.aborted) return;
        void video.play().catch(interrupt);
        frame = view.requestAnimationFrame(tick);
    }

    return { play, reset, isComplete: () => completedDuration === video.duration };
}
