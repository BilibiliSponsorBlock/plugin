import { sponsorBlockApiPattern } from "./serverConfig";
import type { BrowserContext } from "@playwright/test";

export type MockVideoLabel = {
    videoID: string;
    category: string;
};

export type MockSponsorSegment = {
    segment: [number, number];
    UUID: string;
    category: string;
    actionType: "skip" | "mute" | "full" | "poi";
    cid: string;
    videoDuration: number;
};

export async function routeMockSponsorSegments(
    context: BrowserContext,
    bvid: string,
    segments: MockSponsorSegment[]
): Promise<void> {
    await context.route(sponsorBlockApiPattern("/api/skipSegments/**"), async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json; charset=utf-8",
            body: JSON.stringify([{ videoID: bvid, segments }]),
        });
    });
}

export async function routeMockVideoLabels(
    context: BrowserContext,
    labels: MockVideoLabel[],
    onRequest?: (url: string, body?: unknown) => void
): Promise<void> {
    await context.route(sponsorBlockApiPattern("/api/videoLabels/**"), async (route) => {
        const request = route.request();
        let body: unknown;
        const postData = request.postData();
        if (postData) {
            try {
                body = JSON.parse(postData);
            } catch {
                body = postData;
            }
        }
        onRequest?.(request.url(), body);
        await route.fulfill({
            status: 200,
            contentType: "application/json; charset=utf-8",
            body: JSON.stringify(
                labels.map(({ videoID, category }) => ({
                    videoID,
                    segments: [{ category }],
                }))
            ),
        });
    });
}
