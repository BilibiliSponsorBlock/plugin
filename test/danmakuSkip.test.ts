/** @jest-environment jsdom */
import { installChromeMock, installCoreModuleMocks, makeVideo, setupFullContent } from "./helpers/contentHarness";

async function setup(configOverrides: Record<string, unknown> = {}) {
    jest.resetModules();
    jest.useFakeTimers();
    installChromeMock();
    const video = makeVideo({ duration: 120 });
    video.currentTime = 10;
    installCoreModuleMocks(video, {
        configOverrides: {
            enableDanmakuSkip: true,
            enableAutoSkipDanmakuSkip: true,
            enableMenuDanmakuSkip: false,
            checkTimeDanmakuSkip: true,
            enableSpeedUp: false,
            advanceSkipNotice: false,
            ...configOverrides,
        },
    });
    const harness = await setupFullContent();
    const { checkDanmaku } = await import("../src/content/danmakuSkip");
    return { video, checkDanmaku, ...harness };
}

afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
});

test("danmaku auto-skip registers the segment and skips through the rules engine", async () => {
    const { video, checkDanmaku, app, contentState, CONTENT_EVENTS } = await setup({
        enableAutoSkipDanmakuSkip: true,
    });
    const notices: Array<{ phase: string; id: string }> = [];
    app.bus.on(CONTENT_EVENTS.SKIP_NOTICE_REQUESTED, (payload) => {
        notices.push({ phase: payload.ruleCard.phase, id: payload.skippingSegments[0].UUID });
    });

    checkDanmaku("空降 0:30", 1, 30);
    video.currentTime = 11;
    jest.advanceTimersByTime(900);

    expect(contentState.sponsorTimes).toHaveLength(1);
    expect(video.currentTime).toBe(30);
    expect(notices.some((entry) => entry.phase === "completed")).toBe(true);
    app.bus.emit(CONTENT_EVENTS.VIDEO_RESET_REQUESTED, undefined, { source: "test" });
});

test("danmaku manual-skip registers the segment and shows a pending skip notice without seeking", async () => {
    const { video, checkDanmaku, app, contentState, CONTENT_EVENTS } = await setup({
        enableAutoSkipDanmakuSkip: false,
    });
    const notices: Array<{ phase: string; id: string }> = [];
    app.bus.on(CONTENT_EVENTS.SKIP_NOTICE_REQUESTED, (payload) => {
        notices.push({ phase: payload.ruleCard.phase, id: payload.skippingSegments[0].UUID });
    });

    checkDanmaku("空降 0:30", 1, 30);
    video.currentTime = 11;
    jest.advanceTimersByTime(900);

    expect(contentState.sponsorTimes).toHaveLength(1);
    expect(video.currentTime).toBe(11);
    expect(notices.some((entry) => entry.phase === "pending")).toBe(true);

    await app.commands.execute("skip/reskip", { segment: contentState.sponsorTimes[0], forceSeek: true });
    expect(video.currentTime).toBe(30);
    app.bus.emit(CONTENT_EVENTS.VIDEO_RESET_REQUESTED, undefined, { source: "test" });
});

test("danmaku skip ignores pending timers after switching video cid", async () => {
    const { video, checkDanmaku, contentState } = await setup();
    const { getCid } = await import("../src/utils/video");

    checkDanmaku("空降 0:30", 1, 30);
    (getCid as jest.Mock).mockReturnValue("222222");
    video.currentTime = 11;
    jest.advanceTimersByTime(900);

    expect(contentState.sponsorTimes).toHaveLength(0);
    expect(video.currentTime).toBe(11);
});
