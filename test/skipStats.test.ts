/** @jest-environment jsdom */
import { installChromeMock, installCoreModuleMocks, makeSegment, makeVideo } from './helpers/contentHarness';

async function setup() {
    jest.resetModules();
    installChromeMock();
    const report = jest.fn().mockResolvedValue(undefined);
    installCoreModuleMocks(makeVideo(), { asyncRequestToServerMock: report });
    const { default: Config } = await import('../src/config');
    const { createContentApp } = await import('../src/content/app');
    createContentApp();
    const { contentState } = await import('../src/content/state');
    const stats = await import('../src/content/skipStats');
    return { report, stats, contentState, config: Config.config };
}

test('a merged skip saves time once and reports each UUID once per video', async () => {
    const { stats, report, config } = await setup();
    const segments = [makeSegment('a', 0, 20), makeSegment('b', 20, 30)];
    stats.recordSkippedSegments(segments, 30);
    stats.recordSkippedSegments(segments, 30);
    expect(config.minutesSaved).toBe(0.5);
    expect(config.skipCount).toBe(1);
    expect(report).toHaveBeenCalledTimes(2);
    stats.resetSponsorSkipped();
    stats.recordSkippedSegments(segments, 15);
    expect(config.minutesSaved).toBe(0.75);
    expect(config.skipCount).toBe(2);
    expect(report).toHaveBeenCalledTimes(4);
});

test('private playback still marks a preview without tracking the skip', async () => {
    const { stats, report, config, contentState } = await setup();
    Object.assign(chrome.extension, { inIncognitoContext: true });
    const draft = makeSegment('draft', 10, 20);
    contentState.sponsorTimesSubmitting = [draft];
    stats.recordSkippedSegments([draft], 10);
    expect(contentState.previewedSegment).toBe(true);
    expect(config.skipCount).toBe(0);
    expect(stats.isSponsorCounted(draft.UUID)).toBe(false);
    expect(report).not.toHaveBeenCalled();
});
