import { expect, test } from "./fixtures/extension";
import {
    defaultMockBvid, defaultMockChannelId, defaultMockCid, getMockVideoTime,
    routeMockBilibiliVideoPage, setMockVideoTime,
} from "./support/bilibiliPage";
import { readLocalStorage, readSyncStorage, writeLocalStorage, writeSyncStorage } from "./support/extensionStorage";
import { waitForBilibiliContentScript } from "./support/submissionNotice";

const videoUrl = `https://www.bilibili.com/video/${defaultMockBvid}/`;
const rule = { uploaderID: defaultMockChannelId, seconds: 12.5, enabled: true };

test("local tab edits, validates, persists and deletes rules with desktop and narrow layouts", async ({
    extensionPage: page, extensionId, extensionServiceWorker,
}, testInfo) => {
    const errors: string[] = [];
    const text = await extensionServiceWorker.evaluate(() => Object.fromEntries([
        "uploaderSkipIntroAdd", "uploaderSkipIntroUploaderId", "uploaderSkipIntroSeconds", "uploaderSkipIntroRemove",
    ].map(key => [key, chrome.i18n.getMessage(key)])));
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`chrome-extension://${extensionId}/options/options.html`);
    await page.locator('[data-for="local"]').click();
    const editor = page.locator(".uploader-skip-editor");
    await expect(editor).toBeVisible();
    await editor.getByRole("button", { name: text.uploaderSkipIntroAdd, exact: true }).click();
    const first = editor.locator(".uploader-skip-rule").first();
    await first.getByLabel(text.uploaderSkipIntroUploaderId, { exact: true }).pressSequentially("12345678901234567890");
    await first.getByLabel(text.uploaderSkipIntroSeconds).fill("12.5");
    const saved = [{ uploaderID: "12345678901234567890", seconds: 12.5, enabled: true }];
    await expect.poll(() => readLocalStorage(extensionServiceWorker, "uploaderSkipRules")).toEqual(saved);
    expect(await readSyncStorage(extensionServiceWorker, "uploaderSkipRules")).toBeUndefined();
    await page.reload();
    await expect(first.getByLabel(text.uploaderSkipIntroUploaderId, { exact: true })).toHaveValue(saved[0].uploaderID);
    await first.locator(".uploader-skip-enabled").click();
    await expect.poll(() => readLocalStorage(extensionServiceWorker, "uploaderSkipRules")).toEqual([{ ...saved[0], enabled: false }]);
    await first.locator(".uploader-skip-enabled").click();
    await first.getByLabel(text.uploaderSkipIntroSeconds).fill("-3");
    await expect(first.getByLabel(text.uploaderSkipIntroSeconds)).toHaveAttribute("aria-invalid", "true");
    await expect.poll(() => readLocalStorage(extensionServiceWorker, "uploaderSkipRules")).toEqual([{ ...saved[0], seconds: 0 }]);
    await first.getByLabel(text.uploaderSkipIntroSeconds).fill("12.5");
    await editor.getByRole("button", { name: text.uploaderSkipIntroAdd, exact: true }).click();
    const second = editor.locator(".uploader-skip-rule").nth(1);
    await second.getByLabel(text.uploaderSkipIntroUploaderId, { exact: true }).fill(defaultMockChannelId);
    await second.getByLabel(text.uploaderSkipIntroSeconds).fill("8");
    await expect.poll(() => readLocalStorage(extensionServiceWorker, "uploaderSkipRules")).toEqual([...saved, { ...rule, seconds: 8 }]);
    for (const dark of [true, false]) {
        await writeSyncStorage(extensionServiceWorker, { darkMode: dark });
        await page.reload();
        await expect(editor).toBeVisible();
        for (const width of [1440, 320]) {
            await page.setViewportSize({ width, height: 900 });
            await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
            await expect(second.getByLabel(text.uploaderSkipIntroSeconds)).toBeVisible();
            await page.screenshot({ path: testInfo.outputPath(`local-${dark ? "dark" : "light"}-${width}.png`), fullPage: true });
        }
    }
    await first.getByRole("button", { name: text.uploaderSkipIntroRemove, exact: true }).click();
    await expect(editor.locator(".uploader-skip-rule")).toHaveCount(1);
    await expect(first.getByLabel(text.uploaderSkipIntroUploaderId, { exact: true })).toHaveValue(defaultMockChannelId);
    await expect.poll(() => readLocalStorage(extensionServiceWorker, "uploaderSkipRules")).toEqual([{ ...rule, seconds: 8 }]);
    // Simulate a reset/import from another extension page.
    await writeLocalStorage(extensionServiceWorker, { uploaderSkipRules: [] });
    await expect(editor.locator(".uploader-skip-rule")).toHaveCount(0);
    expect(errors).toEqual([]);
});

for (const engine of ["legacy", "rules"]) {
    test(`local intro skip works with ${engine}, re-applies bounded rewinds and preserves later resume progress`, async ({
        extensionPage: page, extensionServiceWorker, sendContentMessage,
    }) => {
        await writeSyncStorage(extensionServiceWorker, { skipEngineMode: engine });
        await writeLocalStorage(extensionServiceWorker, { uploaderSkipRules: [rule] });
        await routeMockBilibiliVideoPage(page, { currentTime: 0 });
        await page.goto(videoUrl);
        await waitForBilibiliContentScript(page, sendContentMessage);
        await expect.poll(() => getMockVideoTime(page)).toBe(12.5);
        // Immediate rewinds inside the guard window are re-applied, bounded to two retries.
        for (let rewind = 0; rewind < 2; rewind++) {
            await setMockVideoTime(page, 1, true);
            await page.locator("video").evaluate(v => v.dispatchEvent(new Event("playing")));
            await expect.poll(() => getMockVideoTime(page)).toBe(12.5);
        }
        // Once the bounded retries are spent, manual replay of the intro is respected.
        await setMockVideoTime(page, 1, true);
        await page.locator("video").evaluate(v => v.dispatchEvent(new Event("playing")));
        await page.locator("video").evaluate(v => v.dispatchEvent(new Event("timeupdate")));
        expect(await getMockVideoTime(page)).toBe(1);
        await routeMockBilibiliVideoPage(page, { currentTime: 40 });
        await page.reload();
        await waitForBilibiliContentScript(page, sendContentMessage);
        await expect.poll(() => getMockVideoTime(page)).toBe(40);
        await setMockVideoTime(page, 1, true);
        await expect.poll(() => page.locator("video").evaluate((v: HTMLVideoElement) => v.seeking)).toBe(false);
        expect(await getMockVideoTime(page)).toBe(1);
    });
}

test("disabled rules can be enabled on an open video and reset for the next part", async ({
    extensionPage: page, extensionServiceWorker, sendContentMessage,
}) => {
    await writeLocalStorage(extensionServiceWorker, { uploaderSkipRules: [{ ...rule, enabled: false }] });
    await routeMockBilibiliVideoPage(page, { currentTime: 0 });
    await page.goto(videoUrl);
    await waitForBilibiliContentScript(page, sendContentMessage);
    expect(await getMockVideoTime(page)).toBe(0);
    await writeLocalStorage(extensionServiceWorker, { uploaderSkipRules: [rule] });
    await expect.poll(() => getMockVideoTime(page)).toBe(12.5);

    await page.evaluate(({ bvid, cid, channel }) => {
        const w = window as unknown as {
            __INITIAL_STATE__: { bvid: string; cid: string; upData: { mid: string } };
            player: { getManifest: () => object };
        };
        w.__INITIAL_STATE__ = { bvid, cid, upData: { mid: channel } };
        w.player.getManifest = () => ({ aid: 1, bvid, cid, p: 2 });
        const video = document.querySelector("video")!;
        video.currentTime = 0;
        history.pushState({}, "", `${location.pathname}?p=2`);
        video.dispatchEvent(new Event("loadedmetadata"));
    }, { bvid: defaultMockBvid, cid: `${defaultMockCid}2`, channel: defaultMockChannelId });
    await expect.poll(() => getMockVideoTime(page)).toBe(12.5);
});

test("re-applies when the player resets the clock during startup, with a numeric uploader mid", async ({
    extensionPage: page, extensionServiceWorker, sendContentMessage,
}) => {
    await writeLocalStorage(extensionServiceWorker, { uploaderSkipRules: [rule] });
    await routeMockBilibiliVideoPage(page, { currentTime: 0, numericUploaderMid: true });
    await page.goto(videoUrl);
    await waitForBilibiliContentScript(page, sendContentMessage);
    await expect.poll(() => getMockVideoTime(page)).toBe(12.5);
    for (let reset = 0; reset < 2; reset++) {
        await page.locator("video").evaluate(v => {
            v.currentTime = 0;
            v.dispatchEvent(new Event("timeupdate"));
        });
        await expect.poll(() => getMockVideoTime(page)).toBe(12.5);
    }
    await page.locator("video").evaluate(v => {
        v.currentTime = 0;
        v.dispatchEvent(new Event("timeupdate"));
    });
    await page.locator("video").evaluate(v => v.dispatchEvent(new Event("timeupdate")));
    expect(await getMockVideoTime(page)).toBe(0);
});

test("rules for a different uploader never skip the current video", async ({
    extensionPage: page, extensionServiceWorker, sendContentMessage,
}) => {
    await writeLocalStorage(extensionServiceWorker, { uploaderSkipRules: [{ ...rule, uploaderID: "55555" }] });
    await routeMockBilibiliVideoPage(page, { currentTime: 0 });
    await page.goto(videoUrl);
    await waitForBilibiliContentScript(page, sendContentMessage);
    await expect.poll(() => page.locator("video").evaluate((v: HTMLVideoElement) => v.readyState >= 1)).toBe(true);
    await page.locator("video").evaluate(v => v.dispatchEvent(new Event("playing")));
    expect(await getMockVideoTime(page)).toBe(0);
});
