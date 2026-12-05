import { expect, test } from "./fixtures/extension";
import { defaultMockBvid, defaultMockCid, routeMockBilibiliVideoPage, setMockVideoTime } from "./support/bilibiliPage";
import { routeMockBilibiliHomePage } from "./support/bilibiliHomePage";
import { readLocalStorage, writeLocalStorage, writeSyncStorage } from "./support/extensionStorage";
import { sponsorBlockApiPattern } from "./support/serverConfig";
import { routeMockSponsorSegments } from "./support/sponsorBlockApi";
import { waitForBilibiliContentScript } from "./support/submissionNotice";
import type { ExtensionUpdateNotices } from "../src/config/extensionUpdateNotice";

const videoUrl = `https://www.bilibili.com/video/${defaultMockBvid}/`;
const toast = "#bsb-extension-update-notice";
const release = {
    channel: "stable", version: "65535.0.0",
    releaseUrl: "https://github.com/BilibiliSponsorBlock/plugin/releases/tag/65535.0.0",
    publishedAt: "2026-12-05T00:00:00Z",
};
const cached = (value: typeof release | null = release) => ({ lastCheck: Date.now(), status: "success", release: value });

test.beforeEach(async ({ extensionContext, extensionServiceWorker }) => {
    // Explicitly isolate both metadata and reminder state; the shared fixture keeps update GET at 404.
    await extensionContext.route(sponsorBlockApiPattern("/api/update*"), route => route.fulfill({ status: 404, body: "{}" }));
    await writeLocalStorage(extensionServiceWorker, { extensionUpdate: cached(null), extensionUpdateNotices: {} });
});

test("an open video receives a new release, close lasts today, ignore survives reload and a newer version is independent", async ({
    extensionContext, extensionPage: page, extensionServiceWorker, sendContentMessage,
}) => {
    await routeMockBilibiliVideoPage(page, { currentTime: 0 });
    await page.goto(videoUrl);
    await waitForBilibiliContentScript(page, sendContentMessage);
    await expect(page.locator(toast)).toHaveCount(0);
    await writeLocalStorage(extensionServiceWorker, { extensionUpdate: cached() });
    await expect(page.locator(toast)).toBeVisible();
    await expect(page.locator(`${toast} a`)).toHaveAttribute("href", release.releaseUrl);
    await expect(page.locator(`${toast} a`)).toHaveAttribute("rel", "noopener noreferrer");
    await page.locator(`${toast} [data-action=close]`).click();
    await page.reload();
    await waitForBilibiliContentScript(page, sendContentMessage);
    await expect(page.locator(toast)).toHaveCount(0);
    const saved = await readLocalStorage<ExtensionUpdateNotices>(extensionServiceWorker, "extensionUpdateNotices");
    expect(saved["65535"].ignored).not.toBe(true);

    // Simulate a previous local calendar day without changing global timers/player timing.
    await writeLocalStorage(extensionServiceWorker, { extensionUpdateNotices: { "65535": { lastShownDay: "2000-01-01" } } });
    await expect(page.locator(toast)).toBeVisible();
    await page.locator(`${toast} [data-action=ignore]`).click();
    await expect(page.locator(toast)).toHaveCount(0);
    await expect.poll(() => readLocalStorage<ExtensionUpdateNotices>(extensionServiceWorker, "extensionUpdateNotices").then(state => state["65535"].ignored)).toBe(true);
    await page.reload();
    await waitForBilibiliContentScript(page, sendContentMessage);
    await expect(page.locator(toast)).toHaveCount(0);

    const next = { ...release, version: "65535.0.1", releaseUrl: release.releaseUrl.replace("65535.0.0", "65535.0.1") };
    await writeLocalStorage(extensionServiceWorker, { extensionUpdate: cached(next) });
    await expect(page.locator(toast)).toContainText(next.version);
    // Keep the release navigation local to the test and verify opener isolation.
    await extensionContext.route(next.releaseUrl, route => route.fulfill({ contentType: "text/html", body: "<title>Mock release</title>" }));
    const opened = page.waitForEvent("popup");
    await page.locator(`${toast} a`).click();
    const releasePage = await opened;
    await releasePage.waitForLoadState();
    expect(await releasePage.evaluate(() => window.opener === null)).toBe(true);
    await releasePage.close();
});

test("home and background video tabs do not consume the day; visible tabs share one grant and SPA reuses the notice", async ({
    extensionContext, extensionPage: home, extensionServiceWorker,
}) => {
    await writeLocalStorage(extensionServiceWorker, { extensionUpdate: cached() });
    await routeMockBilibiliHomePage(home);
    await home.goto("https://www.bilibili.com/");
    await expect(home.locator('#app[data-e2e-hydrated="true"]')).toHaveCount(1);
    const video = await extensionContext.newPage();
    await routeMockBilibiliVideoPage(video, { currentTime: 0 });
    await home.bringToFront();
    await video.goto(videoUrl);
    await expect.poll(() => video.locator("video").evaluate((element: HTMLVideoElement) => element.readyState >= 1)).toBe(true);
    // Headless Chromium can report "visible" for inactive tabs; verify actual browser tab state.
    await expect.poll(() => extensionServiceWorker.evaluate(async url => {
        const [tab] = await chrome.tabs.query({ url });
        return tab?.active;
    }, videoUrl)).toBe(false);
    await expect(video.locator(toast)).toHaveCount(0);
    expect(await readLocalStorage(extensionServiceWorker, "extensionUpdateNotices")).toEqual({});
    await video.bringToFront();
    // Emit the foreground event that a normal browser supplies on activation.
    await video.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(video.locator(toast)).toBeVisible();
    const granted = await readLocalStorage(extensionServiceWorker, "extensionUpdateNotices");
    await video.evaluate(() => history.pushState({}, "", "/"));
    await expect(video.locator(toast)).toBeHidden();
    await video.evaluate(url => history.pushState({}, "", url), videoUrl);
    await expect(video.locator(toast)).toBeVisible();
    expect(await readLocalStorage(extensionServiceWorker, "extensionUpdateNotices")).toEqual(granted);
    await routeMockBilibiliVideoPage(home, { currentTime: 0 });
    await home.bringToFront();
    await home.goto(videoUrl);
    await expect.poll(() => home.locator("video").evaluate((element: HTMLVideoElement) => element.readyState >= 1)).toBe(true);
    await expect(home.locator(toast)).toHaveCount(0);
    expect(await readLocalStorage(extensionServiceWorker, "extensionUpdateNotices")).toEqual(granted);
    await video.close();
});

test("a cache no newer than the installed extension never produces a reminder", async ({ extensionPage: page, extensionServiceWorker, sendContentMessage }) => {
    const installed = await extensionServiceWorker.evaluate(() => chrome.runtime.getManifest().version);
    await writeLocalStorage(extensionServiceWorker, { extensionUpdate: cached({
        ...release, version: installed, releaseUrl: release.releaseUrl.replace("65535.0.0", installed),
    }) });
    await routeMockBilibiliVideoPage(page);
    await page.goto(videoUrl);
    await waitForBilibiliContentScript(page, sendContentMessage);
    await expect(page.locator(toast)).toHaveCount(0);
    expect(await readLocalStorage(extensionServiceWorker, "extensionUpdateNotices")).toEqual({});
});

test("the page reminder fits a narrow dark viewport and avoids an active skip notice and controls", async ({
    extensionContext, extensionPage: page, extensionServiceWorker, sendContentMessage,
}) => {
    await page.setViewportSize({ width: 520, height: 760 });
    await page.emulateMedia({ colorScheme: "dark" });
    await writeLocalStorage(extensionServiceWorker, { extensionUpdate: cached() });
    await writeSyncStorage(extensionServiceWorker, { skipOnSeekToSegment: true, noticeVisibilityMode: 2, skipNoticeDuration: 30, advanceSkipNotice: false });
    await routeMockSponsorSegments(extensionContext, defaultMockBvid, [
        { segment: [5, 20], UUID: "update-overlap", category: "sponsor", actionType: "skip", cid: defaultMockCid, videoDuration: 120 },
    ]);
    await routeMockBilibiliVideoPage(page, { currentTime: 0, paused: false,
        extraCss: "#bilibili-player, video { width: 100% !important; height: 700px !important; }" });
    await page.goto(videoUrl);
    await waitForBilibiliContentScript(page, sendContentMessage);
    await expect(page.locator(toast)).toBeVisible();
    await expect.poll(async () => (await sendContentMessage<{ sponsorTimes?: unknown[] }>({ message: "isInfoFound", updating: false })).sponsorTimes?.length).toBe(1);
    await setMockVideoTime(page, 6, true);
    await expect(page.locator(".sponsorSkipStackCard")).toHaveCount(1);
    await expect.poll(() => page.locator(toast).evaluate(element => {
        const box = element.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight
            && [...document.querySelectorAll(".sponsorSkipStackCard, .bpx-player-control-bottom-right")].every(other => {
                const rect = other.getBoundingClientRect();
                return box.right <= rect.left || box.left >= rect.right || box.bottom <= rect.top || box.top >= rect.bottom;
            });
    })).toBe(true);
});
