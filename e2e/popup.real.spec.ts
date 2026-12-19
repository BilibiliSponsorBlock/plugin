import { expect, test } from "./fixtures/extension";
import { writeSyncStorage } from "./support/extensionStorage";
import { openEmbeddedPopup } from "./support/popup";
import { openRealBilibiliPage } from "./support/realBilibili";
import { waitForBilibiliContentScript } from "./support/submissionNotice";

test("@real popup remains globally floating on the real Bilibili player", async ({
    extensionPage: page,
    extensionServiceWorker,
    sendContentMessage,
}, testInfo) => {
    testInfo.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 1080 });
    await writeSyncStorage(extensionServiceWorker, { autoHideInfoButton: false });
    await openRealBilibiliPage(page, testInfo,
        process.env.BSB_E2E_REAL_VIDEO_URL?.trim() || "https://www.bilibili.com/video/BV1JfLg6qEtf/");
    await waitForBilibiliContentScript(page, sendContentMessage);
    const player = page.locator(".bpx-player-container");
    const wideButton = page.locator(".bpx-player-ctrl-wide");
    if (await player.getAttribute("data-screen") === "wide") await wideButton.click({ force: true });
    await expect(player).toHaveAttribute("data-screen", "normal");
    const popup = await openEmbeddedPopup(page);
    const container = page.locator("#sponsorBlockPopupContainer");
    await expect(container).toHaveClass("sb-popup-floating");
    await expect.poll(() => container.evaluate((element) => element.parentElement === document.documentElement)).toBe(true);
    await expect(popup.locator(".sb-icon-spin")).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("normal.png") });

    await wideButton.click({ force: true });
    await expect(player).toHaveAttribute("data-screen", "wide");
    await expect(container).toHaveClass("sb-popup-floating");
    await expect(popup.locator("#mainControls")).toBeVisible();
    for (const width of [1440, 1920]) {
        await page.setViewportSize({ width, height: 1080 });
        await expect.poll(async () => {
            const panel = await container.boundingBox();
            const viewport = page.viewportSize();
            return panel && viewport && panel.x >= 0 && panel.x + panel.width <= viewport.width
                && panel.y >= 0 && panel.y + panel.height <= viewport.height;
        }).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`wide-${width}.png`) });
    }
    // The live site's redraw may discard extension-inserted children.
    await container.evaluate((element) => element.remove());
    await expect(container).toHaveClass("sb-popup-floating");
    await expect(popup.locator("#mainControls")).toBeVisible();
    await popup.locator("#toggleSwitch").click();
    await expect(popup.locator("#toggleSwitch")).toHaveAttribute("aria-checked", "false");
    await wideButton.click({ force: true });
    await expect.poll(() => container.evaluate((element) => element.parentElement === document.documentElement)).toBe(true);
    await expect(popup.locator("#mainControls")).toBeVisible();
    await popup.locator(".sbCloseButton").click();
    await expect(container).toHaveCount(0);
});
