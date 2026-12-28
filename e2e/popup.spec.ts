import { expect, test } from "./fixtures/extension";
import {
    defaultMockBvid,
    defaultMockChannelId,
    routeMockBilibiliVideoPage,
    setMockVideoTime,
} from "./support/bilibiliPage";
import { readSyncStorage, writeSyncStorage } from "./support/extensionStorage";
import { openEmbeddedPopup } from "./support/popup";
import { closeSubmissionNotice, waitForBilibiliContentScript } from "./support/submissionNotice";

test.beforeEach(async ({ extensionPage, extensionServiceWorker, sendContentMessage }) => {
    await writeSyncStorage(extensionServiceWorker, { autoHideInfoButton: false });
    await routeMockBilibiliVideoPage(extensionPage);
    await extensionPage.goto(`https://www.bilibili.com/video/${defaultMockBvid}/`);
    await waitForBilibiliContentScript(extensionPage, sendContentMessage);
});

test("opens and closes the embedded popup from the player info button", async ({ extensionPage }) => {
    const popup = await openEmbeddedPopup(extensionPage);

    await expect(popup.locator("#sponsorBlockPopupLogo")).toBeVisible();
    await expect(popup.locator("#mainControls")).toBeVisible();
    await expect(popup.locator("#toggleSwitch")).toBeVisible();

    await popup.locator(".sbCloseButton").click();
    await expect(extensionPage.locator("#sponsorBlockPopupContainer")).toHaveCount(0);
    await expect(extensionPage.locator("#infoButton")).toBeVisible();
});

test("floats above the page without changing the sidebar layout", async ({ extensionPage }) => {
    const sidebar = extensionPage.locator("#danmukuBox");
    await sidebar.evaluate((element) => {
        (element as HTMLElement).style.width = "320px";
    });
    const sidebarBefore = await sidebar.evaluate((element) => ({
        width: element.getBoundingClientRect().width,
        height: element.getBoundingClientRect().height,
    }));

    await openEmbeddedPopup(extensionPage);
    const popupContainer = extensionPage.locator("#sponsorBlockPopupContainer");
    const frame = popupContainer.locator("iframe");

    await expect(popupContainer).toHaveCSS("position", "fixed");
    await expect.poll(() => popupContainer.evaluate((element) => element.parentElement === document.documentElement)).toBe(true);
    await expect.poll(() => frame.evaluate((iframe) => iframe.offsetWidth)).toBeGreaterThan(320);
    const sidebarAfter = await sidebar.evaluate((element) => ({
        width: element.getBoundingClientRect().width,
        height: element.getBoundingClientRect().height,
    }));
    expect(sidebarAfter).toEqual(sidebarBefore);
});

test("toggles skipping from the popup and persists the setting", async ({
    extensionPage,
    extensionServiceWorker,
}) => {
    const popup = await openEmbeddedPopup(extensionPage);
    const toggle = popup.locator("#toggleSwitch");

    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect.poll(() => readSyncStorage<boolean>(extensionServiceWorker, "disableSkipping")).toBe(true);

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await expect.poll(() => readSyncStorage<boolean>(extensionServiceWorker, "disableSkipping")).toBe(false);
});

test("imports a segment through the popup", async ({ extensionPage, extensionServiceWorker }) => {
    const popup = await openEmbeddedPopup(extensionPage);
    const sponsorCategoryName = await extensionServiceWorker.evaluate(() => {
        const chromeApi = (globalThis as { chrome: typeof chrome }).chrome;
        return chromeApi.i18n.getMessage("category_sponsor_short") || chromeApi.i18n.getMessage("category_sponsor");
    });

    await popup.locator("#issueReporterImportExport > div button").first().click();
    await popup.locator("#importSegmentsText").fill(`0:10 - 0:20 ${sponsorCategoryName}`);
    await popup.locator("#importSegmentsMenu button").click();

    await expect(extensionPage.locator("#submissionNoticeContainer")).toHaveCount(1);
    await expect(extensionPage.locator("#sponsorTimeCategoriesSubmissionNotice0")).toHaveValue("sponsor");
    await closeSubmissionNotice(extensionPage);
});

test("records a segment through the popup and opens its submission editor", async ({ extensionPage }) => {
    const popup = await openEmbeddedPopup(extensionPage);
    const recordButton = popup.locator("#mainControls .sbMediumButton").first();

    await recordButton.click();
    await setMockVideoTime(extensionPage, 24);
    await recordButton.click();

    const submitButton = popup.locator("#submitTimes");
    await expect(submitButton).toBeVisible();
    await submitButton.click();
    await expect(extensionPage.locator("#submissionNoticeContainer")).toHaveCount(1);
    await closeSubmissionNotice(extensionPage);
});

test("adds and removes the current channel from the whitelist", async ({
    extensionPage,
    extensionServiceWorker,
}) => {
    const popup = await openEmbeddedPopup(extensionPage);
    const whitelistControl = popup.locator(".sbControlsMenu > label.sbControlsMenu-item").first();
    const whitelistIcon = whitelistControl.locator(".SBWhitelistIcon");
    await expect(whitelistControl).toBeVisible();

    await whitelistControl.click();
    await expect(whitelistIcon).toHaveClass(/rotated/);
    await expect
        .poll(() => readSyncStorage<Array<{ id: string; name: string }>>(extensionServiceWorker, "whitelistedChannels"))
        .toEqual([{ id: defaultMockChannelId, name: "Mock UP" }]);

    await whitelistControl.click();
    await expect(whitelistIcon).not.toHaveClass(/rotated/);
    await expect
        .poll(() => readSyncStorage<Array<{ id: string; name: string }>>(extensionServiceWorker, "whitelistedChannels"))
        .toEqual([]);
});

test("stays globally floating and preserves the open form across player modes", async ({ extensionPage }) => {
    const popup = await openEmbeddedPopup(extensionPage);
    await popup.locator("#issueReporterImportExport > div button").first().click();
    await popup.locator("#importSegmentsText").fill("0:10 - 0:20 draft");
    const player = extensionPage.locator(".bpx-player-container");
    const container = extensionPage.locator("#sponsorBlockPopupContainer");

    await player.evaluate((element) => element.setAttribute("data-screen", "wide"));
    await expect(container).toHaveClass("sb-popup-floating");
    await expect.poll(() => container.evaluate((element) => element.parentElement === document.documentElement)).toBe(true);
    await expect(popup.locator("#importSegmentsText")).toHaveValue("0:10 - 0:20 draft");

    for (const mode of ["normal", "web", "full"]) {
        await player.evaluate((element, screen) => element.setAttribute("data-screen", screen), mode);
        await expect.poll(() => container.evaluate((element) => element.parentElement === document.documentElement)).toBe(true);
        await expect(container).toHaveClass("sb-popup-floating");
    }
    await expect(popup.locator("#importSegmentsText")).toHaveValue("0:10 - 0:20 draft");
});

test("stays open when player and sidebar elements are replaced", async ({ extensionPage }) => {
    const popup = await openEmbeddedPopup(extensionPage);
    const container = extensionPage.locator("#sponsorBlockPopupContainer");
    const player = extensionPage.locator(".bpx-player-container");

    for (const [index, selector] of [".bpx-player-video-area", "#danmukuBox"].entries()) {
        await extensionPage.locator(selector).evaluate((host) => {
            const replacement = host.cloneNode(true) as HTMLElement;
            const parent = host.parentElement;
            host.remove();
            setTimeout(() => parent.appendChild(replacement), 100);
        });
        await expect(extensionPage.locator(selector)).toHaveCount(1);
        await expect(container).toHaveCount(1);
        await expect.poll(() => container.evaluate((element) => element.parentElement === document.documentElement)).toBe(true);
        await expect(popup.locator("#mainControls")).toBeVisible();
        await popup.locator("#toggleSwitch").click();
        await expect(popup.locator("#toggleSwitch")).toHaveAttribute("aria-checked", index === 0 ? "false" : "true");
    }

    await popup.locator(".sbCloseButton").click();
    await player.evaluate((element) => element.setAttribute("data-screen", "wide"));
    await extensionPage.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(container).toHaveCount(0);
});

test("floats over a short wide player and closes when opening the submission editor", async ({ extensionPage }) => {
    await extensionPage.locator("#bilibili-player").evaluate((element) => {
        element.style.width = "600px";
        element.style.height = "300px";
    });
    await extensionPage.locator(".bpx-player-container").evaluate((element) => element.setAttribute("data-screen", "wide"));
    const popup = await openEmbeddedPopup(extensionPage);
    const container = extensionPage.locator("#sponsorBlockPopupContainer");
    await expect(container).toHaveClass("sb-popup-floating");
    const bounds = await container.boundingBox();
    const viewport = extensionPage.viewportSize();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height);
    await popup.locator("#issueReporterImportExport > div button").first().click();
    await popup.locator("#importSegmentsText").fill("0:10 - 0:20 sponsor");
    await popup.locator("#importSegmentsMenu button").click();
    await expect(extensionPage.locator("#submissionNoticeContainer")).toHaveCount(1);
    await expect(container).toHaveCount(0);
});

test("omits inner iframe border, syncs light theme, and clamps within narrow short viewports", async ({
    extensionPage,
    extensionServiceWorker,
}) => {
    await writeSyncStorage(extensionServiceWorker, { darkMode: true });
    const popup = await openEmbeddedPopup(extensionPage);
    const container = extensionPage.locator("#sponsorBlockPopupContainer");
    const frame = container.locator("iframe");

    await expect(container).toHaveAttribute("data-theme", "dark");
    await expect.poll(() =>
        frame.evaluate((iframe) => ({
            borderTopWidth: getComputedStyle(iframe).borderTopWidth,
            borderRadius: getComputedStyle(iframe).borderRadius,
        }))
    ).toEqual({ borderTopWidth: "0px", borderRadius: "0px" });

    await writeSyncStorage(extensionServiceWorker, { darkMode: false });
    await expect(container).toHaveAttribute("data-theme", "light");
    await expect(container).toHaveCSS("background-color", "rgb(245, 246, 248)");

    await extensionPage.setViewportSize({ width: 360, height: 320 });
    await expect.poll(async () => {
        const bounds = await container.boundingBox();
        return bounds && bounds.x >= 0 && bounds.x + bounds.width <= 360 && bounds.y >= 0 && bounds.y + bounds.height <= 320;
    }).toBe(true);
    await expect.poll(() => frame.evaluate((iframe) => iframe.offsetHeight)).toBeLessThanOrEqual(320 - 26);
    await expect.poll(() => popup.locator("html").evaluate((html) => html.scrollWidth <= html.clientWidth)).toBe(true);
});

test("marks exiting popup inert, closes immediately under reduced motion, and handles rapid reopen", async ({
    extensionPage,
}) => {
    const popup = await openEmbeddedPopup(extensionPage);
    const container = extensionPage.locator("#sponsorBlockPopupContainer");
    const firstFrame = await container.locator("iframe").elementHandle();

    await popup.locator(".sbCloseButton").click();
    await extensionPage.locator("#infoButton").click();
    await expect.poll(() => firstFrame.evaluate(frame => frame.isConnected)).toBe(false);
    await expect(container).toHaveCount(1);
    await expect(container).toHaveJSProperty("inert", false);
    await expect(popup.locator("#mainControls")).toBeVisible();

    await extensionPage.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(() => extensionPage.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)).toBe(true);
    await popup.locator(".sbCloseButton").click();
    await expect(container).toHaveCount(0);
    await expect(extensionPage.locator("#infoButton")).toBeVisible();
});
