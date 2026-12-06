import { expect, test } from "./fixtures/extension";
import { defaultMockBvid, defaultMockCid, routeMockBilibiliVideoPage } from "./support/bilibiliPage";
import { readSyncStorage, writeSyncStorage } from "./support/extensionStorage";
import {
    assertSubmissionNoticeActionTypeSwitching,
    closeSubmissionNotice,
    openSubmissionNoticeWithImportedSegment,
    waitForBilibiliContentScript,
} from "./support/submissionNotice";

test.beforeEach(async ({ extensionPage }) => {
    await routeMockBilibiliVideoPage(extensionPage);
    await extensionPage.goto(`https://www.bilibili.com/video/${defaultMockBvid}/`);
    await expect(extensionPage.locator("#bilibili-player video")).toBeVisible();
});

test("opens submission notice and switches action types", async ({
    extensionPage,
    extensionServiceWorker,
    sendContentMessage,
}) => {
    const response = await waitForBilibiliContentScript(extensionPage, sendContentMessage);
    expect(response.videoID).toBe(`${defaultMockBvid}+${defaultMockCid}`);
    await openSubmissionNoticeWithImportedSegment(extensionPage, extensionServiceWorker, sendContentMessage);
    await assertSubmissionNoticeActionTypeSwitching(extensionPage);
    await closeSubmissionNotice(extensionPage);
});

test('submission category visibility follows account canSubmit permissions and the display toggle', async ({ extensionPage: page, extensionServiceWorker, sendContentMessage }) => {
    await waitForBilibiliContentScript(page, sendContentMessage);
    await writeSyncStorage(extensionServiceWorker, { showCategoryWithoutPermission: false,
        permissions: { sponsor: { canSubmit: true }, selfpromo: { canSubmit: false }, intro: false } });
    await openSubmissionNoticeWithImportedSegment(page, extensionServiceWorker, sendContentMessage);
    await expect(page.locator('#sponsorTimeCategoriesSubmissionNotice0 option[value="selfpromo"]')).toHaveCount(0);
    await expect(page.locator('#sponsorTimeCategoriesSubmissionNotice0 option[value="intro"]')).toHaveCount(0);
    await expect(page.locator('#sponsorTimeCategoriesSubmissionNotice0 option[value="sponsor"]')).toHaveCount(1);
    await expect(page.locator('#sponsorTimeCategoriesSubmissionNotice0 option[value="padding"]')).toHaveCount(1);
    await writeSyncStorage(extensionServiceWorker, { showCategoryWithoutPermission: true });
    await expect(page.locator('#sponsorTimeCategoriesSubmissionNotice0 option[value="selfpromo"]')).toHaveCount(1);
    await expect(page.locator('#sponsorTimeCategoriesSubmissionNotice0 option[value="intro"]')).toHaveCount(1);
    await writeSyncStorage(extensionServiceWorker, { showCategoryWithoutPermission: false });
    await expect(page.locator('#sponsorTimeCategoriesSubmissionNotice0 option[value="selfpromo"]')).toHaveCount(0);
});

test("picks whole-video AIGC sub-labels from the reused radio group", async ({
    extensionPage: page,
    extensionServiceWorker,
    sendContentMessage,
}) => {
    await waitForBilibiliContentScript(page, sendContentMessage);

    // 默认关闭，先启用「AIGC内容」这一个类别，避免触发“请先在设置里启用”的中断
    const selections =
        (await readSyncStorage<Array<{ name: string; option: number }>>(extensionServiceWorker, "categorySelections")) ?? [];
    await writeSyncStorage(extensionServiceWorker, {
        categorySelections: [
            ...selections.filter((selection) => selection.name !== "aigc"),
            { name: "aigc", option: 0 }, // CategorySkipOption.ShowOverlay
        ],
    });

    await openSubmissionNoticeWithImportedSegment(page, extensionServiceWorker, sendContentMessage);

    const labels = await extensionServiceWorker.evaluate(() => {
        const chromeApi = (globalThis as { chrome: typeof chrome }).chrome;
        return {
            group: chromeApi.i18n.getMessage("category_aigc"),
            voiceover: chromeApi.i18n.getMessage("category_aigc_voiceover"),
            overall: chromeApi.i18n.getMessage("category_aigc_overall"),
        };
    });

    const select = page.locator("#sponsorTimeCategoriesSubmissionNotice0");
    const editRow = page.locator("#sponsorTimeEditContainerSubmissionNotice0");
    // 下拉里只有一个「AIGC内容」入口，子项不再是下拉选项
    await expect(select.locator('option[value="aigc"]')).toHaveText(labels.group);
    await expect(select.locator("optgroup")).toHaveCount(0);
    await expect(select.locator('option[value="aigc_overall"]')).toHaveCount(0);

    await select.selectOption("aigc");
    await expect(select).toHaveValue("aigc");

    // 整片标签不是片段：标题和指南都只讲整个视频
    const copy = await extensionServiceWorker.evaluate(() => {
        const chromeApi = (globalThis as { chrome: typeof chrome }).chrome;
        return {
            fullVideoTitle: chromeApi.i18n.getMessage("confirmNoticeTitleFullVideo"),
            acceptedGuideline: chromeApi.i18n.getMessage("category_aigc_guideline2"),
            segmentGuideline: chromeApi.i18n.getMessage("generic_guideline1"),
        };
    });
    await expect(page.locator("#sponsorSkipMessageSubmissionNotice")).toHaveText(copy.fullVideoTitle);
    await expect(page.getByText(copy.acceptedGuideline)).toBeVisible();
    await expect(page.getByText(copy.segmentGuideline, { exact: true })).toHaveCount(0);

    // 复用的动作类型 radio group 变成子项选择：配音/文案/视频/整体
    const subButtons = editRow.locator(".ant-radio-group .ant-radio-button-wrapper");
    await expect(subButtons).toHaveCount(4);
    await expect(editRow.locator('input[type="radio"][value="aigc_voiceover"]')).toBeChecked();

    await subButtons.filter({ hasText: labels.overall }).click();
    await expect(editRow.locator('input[type="radio"][value="aigc_overall"]')).toBeChecked();
    // 仍是整片标记：下拉仍显示组名，时间输入隐藏
    await expect(select).toHaveValue("aigc");
    await expect(page.locator("#sponsorTimesContainerSubmissionNotice0")).toBeHidden();

    // 提交后实际发出的数据：子项 ID + full + [0,0]。等 saveEditTimes 的 200ms 限频过去
    await page.waitForTimeout(300);
    await extensionServiceWorker.evaluate(() => {
        const scoped = globalThis as typeof globalThis & { __capturedSubmissions?: unknown[] };
        scoped.__capturedSubmissions = [];
        const originalFetch = globalThis.fetch;
        globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
            const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
            if (url.includes("/api/skipSegments") && (init?.method ?? "").toUpperCase() === "POST") {
                scoped.__capturedSubmissions.push(JSON.parse(String(init?.body)));
                return Promise.resolve(
                    new Response(JSON.stringify([{ UUID: "e2e-aigc-overall" }]), {
                        status: 200,
                        headers: { "Content-Type": "application/json" },
                    })
                );
            }
            return originalFetch(input, init);
        }) as typeof fetch;
    });

    const submitLabel = await extensionServiceWorker.evaluate(() => {
        const chromeApi = (globalThis as { chrome: typeof chrome }).chrome;
        return chromeApi.i18n.getMessage("submit");
    });
    await page.locator("#submissionNoticeContainer").getByRole("button", { name: submitLabel }).click();

    await expect
        .poll(() =>
            extensionServiceWorker.evaluate(
                () => ((globalThis as { __capturedSubmissions?: unknown[] }).__capturedSubmissions ?? []).length
            )
        )
        .toBeGreaterThan(0);

    const submitted = await extensionServiceWorker.evaluate(
        () =>
            (
                globalThis as {
                    __capturedSubmissions?: Array<{
                        segments: Array<{ category: string; actionType: string; segment: number[] }>;
                    }>;
                }
            ).__capturedSubmissions?.[0]
    );
    expect(submitted?.segments).toHaveLength(1);
    expect(submitted?.segments[0]).toMatchObject({
        category: "aigc_overall",
        actionType: "full",
        segment: [0, 0],
    });
});
