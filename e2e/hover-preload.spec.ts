import { expect, test } from "./fixtures/extension";
import { initialHomeBvid, routeMockBilibiliHomePage } from "./support/bilibiliHomePage";
import { defaultMockCid, routeMockBilibiliVideoPage } from "./support/bilibiliPage";
import { writeSyncStorage } from "./support/extensionStorage";
import { sponsorBlockApiPattern } from "./support/serverConfig";
import { waitForBilibiliContentScript } from "./support/submissionNotice";

test("preloads segments on card hover into background cache and reuses cache on video navigation", async ({
    extensionContext,
    extensionPage,
    extensionServiceWorker,
    sendContentMessage,
}) => {
    await writeSyncStorage(extensionServiceWorker, {
        enableCache: true,
        preloadSegmentsOnHover: true,
        fullVideoSegments: false,
        fullVideoLabelsOnThumbnailsMode: 0,
    });

    const segmentRequests: string[] = [];
    await extensionContext.route(sponsorBlockApiPattern("/api/skipSegments/**"), async (route) => {
        segmentRequests.push(route.request().url());
        await route.fulfill({
            status: 200,
            contentType: "application/json; charset=utf-8",
            body: JSON.stringify([
                {
                    videoID: initialHomeBvid,
                    segments: [
                        {
                            segment: [5, 20],
                            UUID: "mock-hover-preload-segment",
                            category: "sponsor",
                            actionType: "skip",
                            cid: defaultMockCid,
                            videoDuration: 120,
                        },
                    ],
                },
            ]),
        });
    });

    await routeMockBilibiliHomePage(extensionPage, { hydrationDelayMs: 50 });
    await extensionPage.goto("https://www.bilibili.com/");
    await expect(extensionPage.locator("#app")).toHaveAttribute("data-e2e-hydrated", "true");

    // Wait briefly to ensure merely rendering the card does not fetch segments.
    await extensionPage.waitForTimeout(250);
    expect(segmentRequests).toHaveLength(0);

    // Hovering the video card should trigger a background preload request after the dwell delay.
    const card = extensionPage.locator('[data-e2e-generation="ssr"]');
    await card.hover();
    await expect.poll(() => segmentRequests.length).toBe(1);

    // Navigating to the video page should load the segment directly from background cache with no extra network request.
    await routeMockBilibiliVideoPage(extensionPage, { bvid: initialHomeBvid, currentTime: 0, paused: true });
    await extensionPage.goto(`https://www.bilibili.com/video/${initialHomeBvid}/`);
    await waitForBilibiliContentScript(extensionPage, sendContentMessage);

    await expect
        .poll(async () => {
            const response = await sendContentMessage<{ status?: number; sponsorTimes?: unknown[] }>({
                message: "isInfoFound",
                updating: false,
            }).catch(() => undefined);
            return response?.status === 200 ? response.sponsorTimes?.length : undefined;
        })
        .toBe(1);

    expect(segmentRequests).toHaveLength(1);
});

test("does not preload segments on hover when preloadSegmentsOnHover is disabled", async ({
    extensionContext,
    extensionPage,
    extensionServiceWorker,
}) => {
    await writeSyncStorage(extensionServiceWorker, {
        enableCache: true,
        preloadSegmentsOnHover: false,
        fullVideoSegments: false,
        fullVideoLabelsOnThumbnailsMode: 0,
    });

    const segmentRequests: string[] = [];
    await extensionContext.route(sponsorBlockApiPattern("/api/skipSegments/**"), async (route) => {
        segmentRequests.push(route.request().url());
        await route.fulfill({
            status: 200,
            contentType: "application/json; charset=utf-8",
            body: JSON.stringify([]),
        });
    });

    await routeMockBilibiliHomePage(extensionPage, { hydrationDelayMs: 50 });
    await extensionPage.goto("https://www.bilibili.com/");
    await expect(extensionPage.locator("#app")).toHaveAttribute("data-e2e-hydrated", "true");

    await extensionPage.locator('[data-e2e-generation="ssr"]').hover();
    await extensionPage.waitForTimeout(400);
    expect(segmentRequests).toHaveLength(0);
});
