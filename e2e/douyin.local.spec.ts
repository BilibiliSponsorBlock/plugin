import { chromium, expect, test, type BrowserContext } from "@playwright/test";
import { createHash } from "node:crypto";
import { cp, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mockVideoBody } from "./support/bilibiliPage";
import { sponsorBlockApiPattern } from "./support/serverConfig";

const origin = process.env.BSB_E2E_DOUYIN_API;
const writerID = process.env.BSB_E2E_DOUYIN_WRITER_ID;
const readerID = "24c6cc80-895a-49fd-8202-bdde864c4c6c";

test("shares a Douyin segment and lets only its author withdraw it @local-server", async ({ request }) => {
    test.skip(!origin || !writerID, "Requires a disposable Douyin node and an authorized contributor ID");
    const backend = new URL(origin);
    if (!["127.0.0.1", "localhost"].includes(backend.hostname)) throw new Error("Use a loopback Douyin test node");

    const videoID = `9${Date.now()}1234`;
    const api = backend.origin + "/api/douyin/v1/skipSegments";
    const url = `https://www.douyin.com/video/${videoID}`;
    const mediaUrl = "https://www.douyin.com/e2e/mock-video.webm";
    const temporaryRoot = await realpath(os.tmpdir());
    const directory = await mkdtemp(path.join(temporaryRoot, "bsb-e2e-douyin-"));
    const build = path.join(directory, "extension");
    const contexts: BrowserContext[] = [];
    try {
        await cp(path.resolve(__dirname, "../dist"), build, { recursive: true });
        const manifestPath = path.join(build, "manifest.json");
        const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
        // Grant these in the test copy so Chrome's native optional-permission prompt does not block CI.
        manifest.host_permissions.push("https://www.douyin.com/*", `${backend.protocol}//${backend.hostname}/*`);
        await writeFile(manifestPath, JSON.stringify(manifest));

        const openProfile = async (profile: string, userID: string) => {
            const context = await chromium.launchPersistentContext(path.join(directory, profile), {
                channel: "chromium",
                headless: true,
                args: [`--disable-extensions-except=${build}`, `--load-extension=${build}`],
            });
            contexts.push(context);
            await context.route(sponsorBlockApiPattern(), (route) => route.fulfill({ status: 404, body: "[]" }));
            await context.route(mediaUrl, (route) => route.fulfill({
                contentType: "video/webm", headers: { "accept-ranges": "bytes" }, body: mockVideoBody,
            }));
            await context.route(url, (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html>
                <div data-e2e="player-container" class="video_${videoID}">
                    <div class="basePlayerContainer" style="position:relative;width:640px;height:380px">
                        <video id="main" width="640" height="360" muted preload="auto" src="${mediaUrl}"></video>
                        <xg-progress style="display:block;height:8px;margin-left:20px"></xg-progress>
                        <xg-controls style="display:flex"><xg-right-grid style="display:flex">
                            <button data-native-volume type="button">音量</button>
                        </xg-right-grid></xg-controls>
                    </div>
                </div>
                <video id="preloaded" style="display:none" muted src="${mediaUrl}"></video>` }));

            const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
            await worker.evaluate(async (id) => {
                await chrome.storage.local.set({ bsb_douyin_user_v1: id, alreadyInstalled: true });
            }, userID);
            const extensionOrigin = `chrome-extension://${new URL(worker.url()).hostname}`;
            const page = await context.newPage();
            await page.goto(`${extensionOrigin}/options/options.html#advanced`);
            await page.locator("#douyin-enable").check();
            await page.locator("#douyin-server").fill(backend.origin);
            await page.getByRole("button", { name: "保存抖音设置" }).click();
            await expect(page.locator("#douyin-settings [role=status]")).toContainText("已保存");
            await page.goto(url);
            await page.locator("[data-bsb-douyin]").getByText("抖音空降", { exact: true }).click();
            const openPopup = async () => {
                const popup = await context.newPage();
                // Keep the video as the popup's current tab when opening its document in a test tab.
                await popup.addInitScript((videoURL) => {
                    if (location.protocol !== "chrome-extension:" || location.pathname !== "/popup.html") return;
                    const query = chrome.tabs.query.bind(chrome.tabs);
                    chrome.tabs.query = (info, callback) => query(info.active ? { url: videoURL } : info, callback);
                }, url);
                await popup.goto(`${extensionOrigin}/popup.html`);
                return popup;
            };
            return { page, openPopup };
        };

        const reader = await openProfile("reader", readerID);
        await expect(reader.page.locator("[data-bsb-douyin]").getByRole("status")).toContainText("暂无");

        const writer = await openProfile("writer", writerID);
        await writer.page.locator("[data-bsb-douyin] summary").click();
        const bottomButtons = writer.page.locator("xg-right-grid [data-bsb-douyin-player-buttons]");
        await expect(bottomButtons).toBeVisible();
        const writingVideo = writer.page.locator("#main");
        await writingVideo.evaluate((element: HTMLVideoElement) => { element.currentTime = 10; });
        await expect.poll(() => writingVideo.evaluate((element: HTMLVideoElement) => element.currentTime)).toBe(10);
        await bottomButtons.locator("#douyinCaptureButton").click();
        await expect(bottomButtons.locator("#douyinCaptureImage")).toHaveAttribute("src", /PlayerStopIconSponsorBlocker/);
        const draft = writer.page.locator('xg-progress [data-bsb-douyin-segment="draft"]');
        await expect(draft).toBeVisible();
        await expect(draft).toHaveCSS("width", "2px");

        await writer.page.locator("xg-right-grid").evaluate((controls) => {
            const replacement = controls.cloneNode(false) as HTMLElement;
            replacement.append(controls.querySelector("[data-native-volume]"));
            controls.replaceWith(replacement);
        });
        await expect(bottomButtons.locator("#douyinCaptureImage")).toHaveAttribute("src", /PlayerStopIconSponsorBlocker/);
        await expect(writer.page.locator("xg-right-grid [data-native-volume]")).toBeVisible();
        await writingVideo.evaluate((element: HTMLVideoElement) => { element.currentTime = 18; });
        await expect.poll(() => writingVideo.evaluate((element: HTMLVideoElement) => element.currentTime)).toBe(18);
        await bottomButtons.locator("#douyinCaptureButton").click();
        await expect(draft).toHaveCSS("background-color", "rgb(255, 171, 69)");
        await expect.poll(() => draft.evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThan(2);
        await bottomButtons.locator("#douyinReviewButton").click();
        const panel = writer.page.locator("[data-bsb-douyin]");
        const review = writer.page.locator("[data-bsb-douyin-submission]");
        const category = review.locator("button.sponsorTimeCategories");
        const categories = review.locator("#douyinCategories");
        const intro = categories.locator('button[data-category="intro"]');
        const preview = review.locator(".sponsorTimeEditButton").last();
        const submit = review.locator(".sponsorSkipNoticeRightButton").last();
        await expect(review.getByRole("dialog")).toBeVisible();
        await expect(review.locator(".sponsorSkipNoticeParent")).toHaveCSS("position", "absolute");
        await expect(review.locator(".sponsorTimeDisplay")).toContainText("0:10.000 – 0:18.000");
        await expect(category).toBeEnabled();
        await expect(categories).toBeHidden();
        await category.click();
        await expect(category).toHaveAttribute("aria-expanded", "true");
        const sponsor = categories.locator("button").first();
        await expect(sponsor).toBeVisible();
        await expect(sponsor).toHaveAttribute("data-category", "sponsor");
        await expect(sponsor).toHaveAttribute("aria-pressed", "true");
        await expect(category).toContainText(await sponsor.innerText());
        await expect(categories.locator('button[data-category="selfpromo"]')).toBeVisible();
        await expect(categories.locator('button[data-category="interaction"]')).toBeVisible();
        await expect(categories.locator('button[data-category="exclusive_access"]')).toHaveCount(0);
        const introLabel = await intro.innerText();
        await category.press("Escape");
        await expect(categories).toBeHidden();
        await expect(review.getByRole("dialog")).toBeVisible();
        await expect(submit).toBeDisabled();
        await preview.click();
        await expect(review.getByRole("status")).toContainText("正在预览");
        await writingVideo.evaluate((element: HTMLVideoElement) => { element.currentTime = 22; });
        await expect(review.getByRole("status")).toContainText("预览已中断");
        await expect(submit).toBeDisabled();

        await preview.click();
        await expect.poll(() => writingVideo.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeLessThan(10);
        await expect(review.getByRole("status")).toContainText("预览完成", { timeout: 10_000 });
        await expect.poll(() => writingVideo.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThanOrEqual(20);
        await expect(submit).toBeEnabled();
        await category.click();
        await expect(intro).toBeVisible();
        await intro.click();
        await expect(categories).toBeHidden();
        await expect(category).toContainText(introLabel);
        await expect(submit).toBeEnabled();
        await review.locator(".sponsorSkipNoticeCloseButton").click();
        await expect(review).toHaveCount(0);
        await panel.locator("summary").click();
        await writer.page.getByRole("button", { name: "提交标记" }).click();
        await expect(review.getByRole("dialog")).toBeVisible();
        await expect(category).toContainText(introLabel);
        await expect(submit).toBeDisabled();
        await preview.click();
        await expect(submit).toBeEnabled({ timeout: 10_000 });
        await writingVideo.evaluate((element: HTMLVideoElement) => { element.pause(); element.currentTime = 19; });
        await panel.getByRole("button", { name: "标记终点" }).click();
        await expect(review.locator(".sponsorTimeDisplay")).toContainText("0:10.000 – 0:19.000");
        await expect(submit).toBeDisabled();
        await preview.click();
        await expect(submit).toBeEnabled({ timeout: 10_000 });
        await submit.click();
        await expect(review).toHaveCount(0);
        await expect(panel.getByRole("status")).toContainText("标记已提交");
        await expect(draft).toBeHidden();
        await expect(writer.page.locator('xg-progress [data-bsb-douyin-segment="shared"]')).toBeVisible();
        await reader.page.getByRole("button", { name: "刷新标记" }).click();
        await expect(reader.page.locator("[data-bsb-douyin]").getByRole("status")).toContainText("找到 1 段社区标记");
        const received = reader.page.locator('xg-progress [data-bsb-douyin-segment="shared"]');
        await expect(received).toHaveCount(1);
        await expect(received).toHaveAttribute("data-bsb-douyin-category", "intro");
        await expect(received).toHaveCSS("background-color", "rgb(0, 255, 255)");
        const video = reader.page.locator("#main");
        await video.evaluate(async (element: HTMLVideoElement) => {
            element.currentTime = 11;
            await element.play();
        });
        await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(11.7);
        expect(await video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeLessThan(19);
        await expect(reader.page.getByRole("button", { name: "跳过片段" })).toBeEnabled();

        await video.evaluate((element: HTMLVideoElement) => { element.currentTime = 9; });
        await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThanOrEqual(19);
        await expect(reader.page.locator("[data-bsb-douyin]").getByRole("status")).toContainText("已跳过");
        await video.evaluate((element: HTMLVideoElement) => { element.currentTime = 10; });
        await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(10.7);
        expect(await video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeLessThan(19);
        await reader.page.getByRole("button", { name: "跳过片段" }).click();
        await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThanOrEqual(19);
        expect(await reader.page.locator("#preloaded").evaluate((element: HTMLVideoElement) => element.currentTime)).toBe(0);

        const segmentRows = await (await request.post(api + "/owned", { data: { videoID, userID: writerID } })).json();
        const [{ UUID, videoDuration }] = segmentRows;
        expect(segmentRows).toHaveLength(1);
        expect(segmentRows[0].category).toBe("intro");
        const readerPopup = await reader.openPopup();
        await expect(readerPopup.getByText("你还没有可撤回的片段。")).toBeVisible();
        await expect(readerPopup.getByRole("button", { name: "撤回标记" })).toHaveCount(0);
        await readerPopup.close();

        const withdrawal = { videoID, UUID, userID: writerID };
        const foreign = await request.post(api + "/withdraw", { data: { ...withdrawal, userID: readerID } });
        expect(foreign.status()).toBe(404);
        let publicWriterID = writerID;
        for (let i = 0; i < 5000; i++) publicWriterID = createHash("sha256").update(publicWriterID).digest("hex");
        const publicIDAttempt = await request.post(api + "/withdraw", { data: { ...withdrawal, userID: publicWriterID } });
        expect(publicIDAttempt.status()).toBe(404);
        const otherWork = await request.post(api + "/withdraw", { data: { ...withdrawal, videoID: videoID + "0" } });
        expect(otherWork.status()).toBe(404);

        const writerPopup = await writer.openPopup();
        await expect(writerPopup.getByText("0:10.000 – 0:19.000")).toBeVisible();
        await expect(writerPopup.locator(".douyin-owned-row")).toContainText(introLabel);
        await writerPopup.getByRole("button", { name: "撤回标记" }).click();
        await expect(writerPopup.getByRole("button", { name: "确认撤回" })).toBeVisible();
        await writerPopup.getByRole("button", { name: "取消", exact: true }).click();
        await expect(writer.page.locator('xg-progress [data-bsb-douyin-segment="shared"]')).toHaveCount(1);
        await writerPopup.getByRole("button", { name: "撤回标记" }).click();
        await writerPopup.getByRole("button", { name: "确认撤回" }).click();
        await expect(writerPopup.getByText("标记已撤回。", { exact: true }).last()).toBeVisible();
        await expect(writerPopup.getByRole("button", { name: "撤回标记" })).toHaveCount(0);
        await expect(writer.page.locator('xg-progress [data-bsb-douyin-segment="shared"]')).toHaveCount(0);
        await writerPopup.close();

        await reader.page.getByRole("button", { name: "刷新标记" }).click();
        await expect(reader.page.locator("[data-bsb-douyin]").getByRole("status")).toContainText("暂无");
        await expect(reader.page.locator('xg-progress [data-bsb-douyin-segment="shared"]')).toHaveCount(0);
        await video.evaluate((element: HTMLVideoElement) => { element.currentTime = 11; });
        await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(11.25);
        expect(await video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeLessThan(19);

        const resubmission = await request.post(api, { data: {
            videoID, userID: writerID, videoDuration,
            segments: [{ segment: [10, 19], category: "intro", actionType: "skip" }],
        } });
        expect(resubmission.ok()).toBe(true);
        const [replacement] = await resubmission.json();
        expect(replacement.UUID).not.toBe(UUID);
        expect((await request.post(api + "/withdraw", { data: withdrawal })).ok()).toBe(true);
        const updatedRows = await (await request.post(api + "/owned", { data: { videoID, userID: writerID } })).json();
        expect(updatedRows.map((segment) => segment.UUID)).toEqual([replacement.UUID]);
        const unsupported = await request.post(api, { data: {
            videoID, userID: writerID, videoDuration,
            segments: [{ segment: [10, 19], category: "exclusive_access", actionType: "skip" }],
        } });
        expect(unsupported.status()).toBe(400);
    } finally {
        await Promise.allSettled(contexts.map((context) => context.close()));
        const target = await realpath(directory);
        if (path.dirname(target) === temporaryRoot && path.basename(target).startsWith("bsb-e2e-douyin-")) {
            await rm(target, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
        }
    }
});
