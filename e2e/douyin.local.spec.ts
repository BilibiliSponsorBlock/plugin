import { chromium, expect, test, type BrowserContext } from "@playwright/test";
import { cp, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mockVideoBody } from "./support/bilibiliPage";
import { sponsorBlockApiPattern } from "./support/serverConfig";

const origin = process.env.BSB_E2E_DOUYIN_API;
const writerID = process.env.BSB_E2E_DOUYIN_WRITER_ID;
const readerID = "24c6cc80-895a-49fd-8202-bdde864c4c6c";

test("shares a submitted Douyin segment between independent profiles @local-server", async () => {
    test.skip(!origin || !writerID, "Requires a disposable Douyin node and an authorized contributor ID");
    const backend = new URL(origin);
    if (!["127.0.0.1", "localhost"].includes(backend.hostname)) throw new Error("Use a loopback Douyin test node");

    const videoID = `9${Date.now()}1234`;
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

        async function openProfile(profile: string, userID: string) {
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
                    </div>
                </div>
                <video id="preloaded" style="display:none" muted src="${mediaUrl}"></video>` }));

            const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
            await worker.evaluate(async (id) => {
                await chrome.storage.local.set({ bsb_douyin_user_v1: id, alreadyInstalled: true });
            }, userID);
            const page = await context.newPage();
            await page.goto(`chrome-extension://${new URL(worker.url()).hostname}/options/options.html#advanced`);
            await page.locator("#douyin-enable").check();
            await page.locator("#douyin-server").fill(backend.origin);
            await page.getByRole("button", { name: "保存抖音设置" }).click();
            await expect(page.locator("#douyin-settings [role=status]")).toContainText("已保存");
            await page.goto(url);
            await page.locator("[data-bsb-douyin]").getByText("抖音空降", { exact: true }).click();
            return { context, page };
        }

        const reader = await openProfile("reader", readerID);
        await expect(reader.page.locator("[data-bsb-douyin]").getByRole("status")).toContainText("暂无");

        const writer = await openProfile("writer", writerID);
        const writingVideo = writer.page.locator("#main");
        await writingVideo.evaluate((element: HTMLVideoElement) => { element.currentTime = 10; });
        await expect.poll(() => writingVideo.evaluate((element: HTMLVideoElement) => element.currentTime)).toBe(10);
        await writer.page.getByRole("button", { name: "标记起点" }).click();
        const draft = writer.page.locator('xg-progress [data-bsb-douyin-segment="draft"]');
        await expect(draft).toBeVisible();
        await expect(draft).toHaveCSS("width", "2px");
        await writingVideo.evaluate((element: HTMLVideoElement) => { element.currentTime = 18; });
        await expect.poll(() => writingVideo.evaluate((element: HTMLVideoElement) => element.currentTime)).toBe(18);
        await writer.page.getByRole("button", { name: "标记终点" }).click();
        await expect(draft).toHaveCSS("background-color", "rgb(255, 171, 69)");
        await expect.poll(() => draft.evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThan(2);
        await writer.page.getByRole("button", { name: "提交标记" }).click();
        await expect(writer.page.locator("[data-bsb-douyin]").getByRole("status")).toContainText("标记已提交");
        await expect(draft).toBeHidden();
        await expect(writer.page.locator('xg-progress [data-bsb-douyin-segment="shared"]')).toBeVisible();
        await writer.context.close();

        await reader.page.getByRole("button", { name: "刷新标记" }).click();
        await expect(reader.page.locator("[data-bsb-douyin]").getByRole("status")).toContainText("找到 1 段社区标记");
        await expect(reader.page.locator('xg-progress [data-bsb-douyin-segment="shared"]')).toHaveCount(1);
        const video = reader.page.locator("#main");
        await video.evaluate(async (element: HTMLVideoElement) => {
            element.currentTime = 11;
            await element.play();
        });
        await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThanOrEqual(18);
        await expect(reader.page.locator("[data-bsb-douyin]").getByRole("status")).toContainText("已跳过");
        expect(await reader.page.locator("#preloaded").evaluate((element: HTMLVideoElement) => element.currentTime)).toBe(0);
    } finally {
        await Promise.allSettled(contexts.map((context) => context.close()));
        const target = await realpath(directory);
        if (path.dirname(target) === temporaryRoot && path.basename(target).startsWith("bsb-e2e-douyin-")) {
            await rm(target, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
        }
    }
});
