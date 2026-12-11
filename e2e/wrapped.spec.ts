import path from "path";
import { expect, test } from "./fixtures/extension";
import { writeSyncStorage } from "./support/extensionStorage";
import { sponsorBlockApiPattern } from "./support/serverConfig";

const review = {
    apiVersion: 1, year: 2025, userName: "NkBe", submissions: 128, videos: 96, skips: 45210, savedMs: 3 * 86400000 + 5 * 3600000,
    categories: [{ category: "sponsor", segments: 80 }, { category: "intro", segments: 30 }, { category: "outro", segments: 18 }],
    months: [4, 8, 12, 6, 10, 22, 15, 9, 11, 13, 7, 11],
    busiestDay: { date: "2025-06-18", submissions: 9 }, firstSubmission: "2025-01-02",
    topVideos: [
        { videoID: "BV1xx411c7mD", title: "测试视频：一个很长很长的视频标题用来检查省略号", skips: 12034 },
        { videoID: "BV1GJ411x7h7", title: null, skips: 8120 },
    ],
    fastest: { videoID: "BV1xx411c7mD", title: "最速传说", afterPublishMs: 4 * 60000 },
};

test("year in review page shows the server summary for the private user ID", async ({
    extensionPage: page, extensionId, extensionServiceWorker: worker, extensionContext: context,
}) => {
    const userID = "00000000-0000-4000-8000-000000000001";
    await writeSyncStorage(worker, { darkMode: false, userID });
    const requests: URL[] = [];
    await context.route(sponsorBlockApiPattern("/api/wrapped**"), async (route) => {
        const url = new URL(route.request().url());
        requests.push(url);
        const year = Number(url.searchParams.get("year"));
        await route.fulfill({ json: year === 2025 ? review : { ...review, year, submissions: 0, categories: [], topVideos: [],
            busiestDay: null, firstSubmission: null, fastest: null, months: Array(12).fill(0) } });
    });

    await page.goto(`chrome-extension://${extensionId}/wrapped/index.html?year=2025`);
    await expect(page.getByRole("heading", { name: "你的 2025 空降回顾" })).toBeVisible();
    await expect(page.getByText("NkBe，谢谢你这一年为大家标记片段。")).toBeVisible();
    await expect(page.locator(".summary-card").first()).toContainText("128");
    await expect(page.getByRole("link", { name: "最速传说" })).toHaveAttribute("href", "https://www.bilibili.com/video/BV1xx411c7mD/");
    expect(requests[0].searchParams.get("userID")).toBe(userID);
    await page.screenshot({ path: path.resolve("ignored/wrapped/wrapped.png"), fullPage: true });

    await page.getByLabel("年份").selectOption("2024");
    await expect(page.getByRole("heading", { name: "这一年还没有提交片段" })).toBeVisible();
    await expect(page).toHaveURL(/year=2024/);
});

test("popup offers the year in review from 31 December until the Spring Festival holiday ends", async ({
    extensionPage: page, extensionId, extensionServiceWorker: worker, extensionContext: context,
}) => {
    await writeSyncStorage(worker, { darkMode: false, userID: "00000000-0000-4000-8000-000000000002" });

    await page.clock.setFixedTime(new Date("2026-12-30T23:59:00+08:00"));
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(page.locator("#sponsorBlockPopupLogo")).toBeVisible();
    await expect(page.locator(".sbWrappedBanner")).toHaveCount(0);

    await page.clock.setFixedTime(new Date("2026-12-31T00:00:00+08:00"));
    await page.reload();
    const banner = page.locator(".sbWrappedBanner");
    await expect(banner).toContainText("你的 2026 空降年度回顾来了");
    await page.screenshot({ path: path.resolve("ignored/wrapped/popup-banner.png") });
    const opened = context.waitForEvent("page");
    await banner.getByRole("button", { name: /年度回顾来了/ }).click();
    const wrappedPage = await opened;
    await wrappedPage.waitForURL(`chrome-extension://${extensionId}/wrapped/index.html?year=2026`);

    // Opening (or dismissing) hides it for the rest of that window, even after New Year.
    await page.clock.setFixedTime(new Date("2027-02-01T12:00:00+08:00"));
    await page.reload();
    await expect(page.locator("#sponsorBlockPopupLogo")).toBeVisible();
    await expect(page.locator(".sbWrappedBanner")).toHaveCount(0);
});
