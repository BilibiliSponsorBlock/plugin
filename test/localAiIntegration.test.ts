/** @jest-environment jsdom */
import {
    buildWbiSignedQuery,
    cleanBilibiliSubtitleBody,
    fetchSubtitleCuesForVideo,
    md5Hex,
    pickSubtitleTrack,
} from "../src/ai/subtitleFetcher";
import { ActionType, Category, CategorySkipOption, CID, SegmentUUID, SponsorHideType, SponsorSourceType, SponsorTime } from "../src/types";
import { installChromeMock, installCoreModuleMocks, makeVideo } from "./helpers/contentHarness";

describe("localAi subtitleFetcher", () => {
    test("md5Hex matches RFC 1321 standard test vectors", () => {
        expect(md5Hex("")).toBe("d41d8cd98f00b204e9800998ecf8427e");
        expect(md5Hex("a")).toBe("0cc175b9c0f1b6a831c399e269772661");
        expect(md5Hex("abc")).toBe("900150983cd24fb0d6963f7d28e17f72");
        expect(md5Hex("message digest")).toBe("f96b697d7cb7938d525a2f31aaf161d0");
    });

    test("buildWbiSignedQuery produces deterministic sorted query with wts and w_rid", () => {
        const imgKey = "7cd084941338484aae1ad9425b84077c";
        const subKey = "4932caff0ff746eab6f01bf08b70ac45";
        const query = buildWbiSignedQuery({ bvid: "BV1xx411c7mD", cid: "123456" }, imgKey, subKey, 1700000000);
        expect(query).toMatch(/^bvid=BV1xx411c7mD&cid=123456&wts=1700000000&w_rid=[0-9a-f]{32}$/);
    });

    test("pickSubtitleTrack prefers human zh-CN/zh-Hans over ai-zh and ignores other languages", () => {
        const tracks = [
            { lan: "en-US", type: 0, subtitle_url: "//aisubtitle.hdslb.com/en.json" },
            { lan: "ai-zh", type: 1, subtitle_url: "//aisubtitle.hdslb.com/ai.json" },
            { lan: "zh-CN", type: 0, subtitle_url: "//i0.hdslb.com/zh.json" },
        ];
        expect(pickSubtitleTrack(tracks)).toMatchObject({
            source: "bili_cc",
            url: "https://i0.hdslb.com/zh.json",
        });

        expect(pickSubtitleTrack(tracks.slice(0, 2))).toMatchObject({
            source: "ai_zh",
            url: "https://aisubtitle.hdslb.com/ai.json",
        });

        expect(pickSubtitleTrack([tracks[0]])).toBeNull();
    });

    test("cleanBilibiliSubtitleBody trims, normalizes newlines, and fixes zero-duration cues", () => {
        const cleaned = cleanBilibiliSubtitleBody([
            { from: 1.2345, to: 1.2345, content: "第一句\n换行" },
            { from: 2.0, to: 4.0, content: "   " },
            { from: 5.0, to: 8.5, content: "  恰饭时间到  " },
        ]);
        expect(cleaned).toEqual([
            { from: 1.235, to: 1.335, text: "第一句 换行" },
            { from: 5, to: 8.5, text: "恰饭时间到" },
        ]);
    });

    test("fetchSubtitleCuesForVideo prefers Firefox content.fetch over window.fetch when available", async () => {
        const winFetch = jest.fn(async () => {
            throw new TypeError("NetworkError when attempting to fetch resource.");
        });
        const jsonResponse = (data: unknown) => ({
            ok: true,
            status: 200,
            json: async () => data,
        });
        const contentFetch = jest.fn(async (input: RequestInfo | URL) => {
            const url = String(input);
            if (url.includes("/x/web-interface/nav")) {
                return jsonResponse({
                    code: 0,
                    data: {
                        wbi_img: {
                            img_url: "https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png",
                            sub_url: "https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png",
                        },
                    },
                });
            }
            if (url.includes("/x/player/wbi/v2")) {
                return jsonResponse({
                    code: 0,
                    data: {
                        login_mid: 1,
                        subtitle: {
                            subtitles: [
                                { lan: "zh-CN", type: 0, subtitle_url: "//aisubtitle.hdslb.com/s.json" },
                            ],
                        },
                    },
                });
            }
            return jsonResponse({
                body: Array.from({ length: 6 }, (_, i) => ({
                    from: i * 4,
                    to: (i + 1) * 4,
                    content: `字幕 ${i}`,
                })),
            });
        });

        const origWinFetch = window.fetch;
        const origContent = (globalThis as { content?: unknown }).content;
        window.fetch = winFetch as unknown as typeof fetch;
        (globalThis as { content?: { fetch: typeof fetch } }).content = {
            fetch: contentFetch as unknown as typeof fetch,
        };

        try {
            const outcome = await fetchSubtitleCuesForVideo("BV1fftest", "9999");
            expect(outcome.status).toBe("ok");
            if (outcome.status === "ok") {
                expect(outcome.cues).toHaveLength(6);
            }
            expect(winFetch).not.toHaveBeenCalled();
            expect(contentFetch).toHaveBeenCalled();
        } finally {
            window.fetch = origWinFetch;
            if (origContent === undefined) {
                delete (globalThis as { content?: unknown }).content;
            } else {
                (globalThis as { content?: unknown }).content = origContent;
            }
        }
    });

    test("fetchSubtitleCuesForVideo ignores prototype Window.content named lookup (cross-origin iframe SecurityError)", async () => {
        const jsonResponse = (data: unknown) => ({
            ok: true,
            status: 200,
            json: async () => data,
        });
        const winFetch = jest.fn(async (input: RequestInfo | URL) => {
            const url = String(input);
            if (url.includes("/x/web-interface/nav")) {
                return jsonResponse({
                    code: 0,
                    data: {
                        wbi_img: {
                            img_url: "https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png",
                            sub_url: "https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png",
                        },
                    },
                });
            }
            if (url.includes("/x/player/wbi/v2")) {
                return jsonResponse({
                    code: 0,
                    data: {
                        login_mid: 1,
                        subtitle: {
                            subtitles: [{ lan: "zh-CN", type: 0, subtitle_url: "//aisubtitle.hdslb.com/s.json" }],
                        },
                    },
                });
            }
            return jsonResponse({
                body: Array.from({ length: 6 }, (_, i) => ({
                    from: i * 4,
                    to: (i + 1) * 4,
                    content: `字幕 ${i}`,
                })),
            });
        });

        const origWinFetch = window.fetch;
        const proto = Object.getPrototypeOf(globalThis);
        const origDesc = Object.getOwnPropertyDescriptor(proto, "content");
        window.fetch = winFetch as unknown as typeof fetch;
        // Simulate WindowProperties named property returning a cross-origin frame proxy that throws SecurityError.
        Object.defineProperty(proto, "content", {
            configurable: true,
            get() {
                throw new DOMException("Blocked a frame with origin from accessing a cross-origin frame.", "SecurityError");
            },
        });

        try {
            const outcome = await fetchSubtitleCuesForVideo("BV1iframe", "8888");
            expect(outcome.status).toBe("ok");
            expect(winFetch).toHaveBeenCalled();
        } finally {
            window.fetch = origWinFetch;
            if (origDesc) {
                Object.defineProperty(proto, "content", origDesc);
            } else {
                delete (proto as { content?: unknown }).content;
            }
        }
    });
});

describe("localAi skip engine independence", () => {
    const aiSeg: SponsorTime = {
        cid: "123" as CID,
        segment: [30, 60],
        UUID: "local-ai-BV1-123-0" as SegmentUUID,
        category: "sponsor" as Category,
        actionType: ActionType.Skip,
        source: SponsorSourceType.LocalAI,
        confidence: 0.94,
    };

    test("legacy skipScheduler & speedUpManager honor localAiSkipOption independently of community sponsor config", async () => {
        jest.resetModules();
        installChromeMock();
        const video = makeVideo();
        installCoreModuleMocks(video, {
            configOverrides: {
                disableSkipping: false,
                enableSpeedUp: true,
                localAiEnabled: false,
                localAiSkipOption: CategorySkipOption.AutoSkip,
            },
        });
        const { default: Config } = await import("../src/config");
        const { shouldAutoSkip, shouldSkip } = await import("../src/content/skipScheduler");
        const { shouldUseSpeedUp } = await import("../src/content/speedUpManager");

        expect(shouldSkip(aiSeg)).toBe(false);
        expect(shouldAutoSkip(aiSeg)).toBe(false);
        expect(shouldUseSpeedUp(aiSeg)).toBe(false);

        Config.config.localAiEnabled = true;
        Config.config.localAiSkipOption = CategorySkipOption.ShowOverlay;
        expect(shouldSkip(aiSeg)).toBe(false);
        expect(shouldAutoSkip(aiSeg)).toBe(false);
        expect(shouldUseSpeedUp(aiSeg)).toBe(false);

        Config.config.localAiSkipOption = CategorySkipOption.ManualSkip;
        expect(shouldSkip(aiSeg)).toBe(true);
        expect(shouldAutoSkip(aiSeg)).toBe(false);
        expect(shouldUseSpeedUp(aiSeg)).toBe(false);

        Config.config.localAiSkipOption = CategorySkipOption.AutoSkip;
        expect(shouldSkip(aiSeg)).toBe(true);
        expect(shouldAutoSkip(aiSeg)).toBe(true);
        expect(shouldUseSpeedUp(aiSeg)).toBe(true);
    });

    test("SkipRulesRuntime maps LocalAI segments via localAiSkipOption independently of sponsor policy", async () => {
        jest.resetModules();
        jest.useFakeTimers();
        installChromeMock();
        const video = makeVideo();
        video.currentTime = 29;
        installCoreModuleMocks(video, {
            configOverrides: {
                skipEngineMode: "rules",
                enableSpeedUp: false,
                localAiEnabled: true,
                localAiSkipOption: CategorySkipOption.ManualSkip,
            },
        });
        const { default: Config } = await import("../src/config");
        Object.assign(Config, { isReady: () => true });
        const { createContentApp } = await import("../src/content/app");
        createContentApp();
        const { contentState } = await import("../src/content/state");
        contentState.sponsorTimes = [aiSeg];
        const { SkipRulesRuntime } = await import("../src/content/skipRules/runtime");
        const runtime = new SkipRulesRuntime({
            stopLegacy: jest.fn(),
            startLegacy: jest.fn(),
            record: jest.fn(),
        });

        // Under ManualSkip, entering [30, 60] during playback must NOT auto-seek past 60.
        runtime.attach();
        video.currentTime = 30.5;
        video.dispatchEvent(new Event("timeupdate"));
        expect(video.currentTime).toBe(30.5);

        // Reset, switch localAiSkipOption to AutoSkip, and re-enter [30, 60] -> immediately skips to 60.
        runtime.reset();
        video.currentTime = 29;
        Config.config.localAiSkipOption = CategorySkipOption.AutoSkip;
        runtime.attach();
        video.currentTime = 30.5;
        video.dispatchEvent(new Event("timeupdate"));
        expect(video.currentTime).toBe(60);
        runtime.reset();
        jest.useRealTimers();
    });
});

describe("localAiManager lifecycle & offscreen resilience", () => {
    test("clears stale LocalAI segments on detection failure and preserves server segments", async () => {
        jest.resetModules();
        installChromeMock();
        const video = makeVideo();
        installCoreModuleMocks(video, {
            configOverrides: {
                localAiEnabled: true,
                localAiTriggerMode: "offlineOnly",
            },
        });
        jest.doMock("../src/ai/subtitleFetcher", () => ({
            fetchSubtitleCuesForVideo: jest.fn(async () => ({
                status: "ok",
                source: "bili_cc",
                cues: [{ from: 10, to: 25, text: "恰饭广告" }],
            })),
        }));
        chrome.runtime.sendMessage = jest.fn((msg, cb) => {
            if (msg?.message === "localAiDetect" && typeof cb === "function") {
                cb({ ok: false, code: "incompatible-variant", message: "q4f16 requires WebGPU" });
            }
        }) as unknown as typeof chrome.runtime.sendMessage;

        const { createContentApp } = await import("../src/content/app");
        createContentApp();
        const { contentState } = await import("../src/content/state");
        const { triggerLocalAiDetection } = await import("../src/content/localAiManager");

        const serverSeg: SponsorTime = {
            cid: "1001" as CID,
            segment: [5, 10],
            UUID: "server-1" as SegmentUUID,
            category: "intro" as Category,
            actionType: ActionType.Skip,
            source: SponsorSourceType.Server,
        };
        const staleAiSeg: SponsorTime = {
            cid: "1001" as CID,
            segment: [30, 60],
            UUID: "local-ai-old" as SegmentUUID,
            category: "sponsor" as Category,
            actionType: ActionType.Skip,
            source: SponsorSourceType.LocalAI,
        };
        contentState.sponsorTimes = [serverSeg, staleAiSeg];
        contentState.sponsorDataFound = true;

        await triggerLocalAiDetection({
            videoID: "BV1test" as unknown as import("../src/types").NewVideoID,
            cid: "1001" as CID,
            hasServerSponsorSegments: false,
            serverFailed: false,
        });

        expect(contentState.localAiState.status).toBe("incompatible-variant");
        expect(contentState.sponsorTimes).toEqual([serverSeg]);
    });

    test("drops stale in-flight AI result when resetLocalAiState fires mid-inference (SPA navigation)", async () => {
        jest.resetModules();
        installChromeMock();
        const video = makeVideo();
        installCoreModuleMocks(video, {
            configOverrides: {
                localAiEnabled: true,
                localAiTriggerMode: "always",
            },
        });
        jest.doMock("../src/ai/subtitleFetcher", () => ({
            fetchSubtitleCuesForVideo: jest.fn(async () => ({
                status: "ok",
                source: "bili_cc",
                cues: [{ from: 10, to: 25, text: "恰饭" }],
            })),
        }));

        let resolveDetect: ((res: unknown) => void) | null = null;
        chrome.runtime.sendMessage = jest.fn((msg, cb) => {
            if (msg?.message === "localAiDetect" && typeof cb === "function") {
                resolveDetect = cb;
            }
        }) as unknown as typeof chrome.runtime.sendMessage;

        const { createContentApp } = await import("../src/content/app");
        createContentApp();
        const { contentState } = await import("../src/content/state");
        const { resetLocalAiState, triggerLocalAiDetection } = await import("../src/content/localAiManager");
        contentState.sponsorTimes = [];

        const inflight = triggerLocalAiDetection({
            videoID: "BV1test" as unknown as import("../src/types").NewVideoID,
            cid: "2001" as CID,
            hasServerSponsorSegments: false,
            serverFailed: false,
        });

        // Wait until the detect message is in flight.
        await Promise.resolve();
        await Promise.resolve();
        expect(resolveDetect).not.toBeNull();

        // Simulate SPA navigation resetting state before the worker finishes.
        resetLocalAiState();
        resolveDetect!({
            ok: true,
            spans: [{ start: 10, end: 25, confidence: 0.99, cueCount: 3 }],
            device: "wasm",
            variant: "int8",
            threads: 4,
            latencyMs: 300,
            loadMs: 500,
            windowCount: 1,
        });
        await inflight;

        expect(contentState.localAiState.status).toBe("idle");
        expect(contentState.sponsorTimes).toEqual([]);
    });

    test("always mode still deduplicates against verified server sponsor segments when ignoreCache=true", async () => {
        jest.resetModules();
        installChromeMock();
        const video = makeVideo();
        installCoreModuleMocks(video, {
            configOverrides: {
                localAiEnabled: true,
                localAiTriggerMode: "always",
            },
        });
        jest.doMock("../src/ai/subtitleFetcher", () => ({
            fetchSubtitleCuesForVideo: jest.fn(async () => ({
                status: "ok",
                source: "bili_cc",
                cues: [{ from: 10, to: 40, text: "恰饭" }],
            })),
        }));
        chrome.runtime.sendMessage = jest.fn((msg, cb) => {
            if (msg?.message === "localAiDetect" && typeof cb === "function") {
                cb({
                    ok: true,
                    spans: [
                        { start: 10, end: 40, confidence: 0.98, cueCount: 5 },
                        { start: 100, end: 130, confidence: 0.95, cueCount: 4 },
                    ],
                    device: "wasm",
                    variant: "int8",
                    threads: 4,
                    latencyMs: 250,
                    loadMs: 0,
                    windowCount: 1,
                });
            }
        }) as unknown as typeof chrome.runtime.sendMessage;

        const { createContentApp } = await import("../src/content/app");
        createContentApp();
        const { contentState } = await import("../src/content/state");
        const { triggerLocalAiDetection } = await import("../src/content/localAiManager");
        contentState.sponsorTimes = [
            {
                cid: "3001" as CID,
                segment: [10, 40],
                UUID: "server-sponsor-1" as SegmentUUID,
                category: "sponsor" as Category,
                actionType: ActionType.Skip,
                hidden: SponsorHideType.Visible,
                source: SponsorSourceType.Server,
            },
        ];

        await triggerLocalAiDetection({
            videoID: "BV1test" as unknown as import("../src/types").NewVideoID,
            cid: "3001" as CID,
            hasServerSponsorSegments: true,
            serverFailed: false,
            ignoreCache: true,
        });

        const aiSegs = contentState.sponsorTimes.filter((s) => s.source === SponsorSourceType.LocalAI);
        expect(aiSegs).toHaveLength(1);
        expect(aiSegs[0].segment).toEqual([100, 130]);
    });

    test("LocalAiEngine times out hung detect calls and force-closes document without retrying", async () => {
        jest.resetModules();
        jest.useFakeTimers();
        installChromeMock();
        const closeDocument = jest.fn(async () => undefined);
        const createDocument = jest.fn(async () => undefined);
        (chrome as unknown as { offscreen: unknown }).offscreen = {
            hasDocument: jest.fn(async () => false),
            createDocument,
            closeDocument,
        };
        let detectCalls = 0;
        chrome.runtime.sendMessage = jest.fn((msg, cb) => {
            if (msg?.command === "detect") {
                detectCalls += 1;
                // Deliberately never invoke cb to simulate a hung WebGPU/WASM worker.
                return;
            }
            if (msg?.command === "dispose" && typeof cb === "function") {
                cb({ ok: true });
            }
        }) as unknown as typeof chrome.runtime.sendMessage;

        const { LocalAiEngine } = await import("../src/ai/engine");
        const mgr = new LocalAiEngine();
        const promise = mgr.detect({
            cues: [{ from: 0, to: 5, text: "test" }],
            sensitivity: "balanced",
            devicePreference: "auto",
            preferredVariant: "auto",
        });

        await jest.advanceTimersByTimeAsync(125_000);
        const res = await promise;
        expect(res.ok).toBe(false);
        if (res.ok === false) {
            expect(res.code).toBe("worker-error");
            expect(res.message).toMatch(/timed out/i);
        }
        expect(detectCalls).toBe(1);
        expect(closeDocument).toHaveBeenCalledTimes(1);
        jest.useRealTimers();
    });

    test("LocalAiEngine recovers on Chrome 113-115 when createDocument throws non-standard existing-doc error", async () => {
        jest.resetModules();
        installChromeMock();
        const createDocument = jest.fn(async () => {
            throw new Error("Offscreen document already active (localized)");
        });
        (chrome as unknown as { offscreen: unknown }).offscreen = {
            // Neither hasDocument nor chrome.runtime.getContexts is present on Chrome 113-115.
            createDocument,
            closeDocument: jest.fn(async () => undefined),
        };
        chrome.runtime.sendMessage = jest.fn((msg, cb) => {
            if (msg?.command === "probe" && typeof cb === "function") {
                cb({
                    ok: true,
                    caps: {
                        webgpu: false,
                        isAppleGpu: false,
                        wasmMultiThread: true,
                        hardwareConcurrency: 4,
                        recommendedWasmThreads: 4,
                    },
                });
            }
        }) as unknown as typeof chrome.runtime.sendMessage;

        const { LocalAiEngine } = await import("../src/ai/engine");
        const mgr = new LocalAiEngine();
        const reply = await mgr.probe();
        expect(reply.ok).toBe(true);
        await mgr.disposeAndClose();
    });

    test("fallback mode skips AI, clears stale LocalAI segments, and cancels in-flight AI when ignoreCache=true (refresh)", async () => {
        jest.resetModules();
        installChromeMock();
        const video = makeVideo();
        installCoreModuleMocks(video, {
            configOverrides: {
                localAiEnabled: true,
                localAiTriggerMode: "fallback",
            },
        });
        let resolveFirstSubtitle: ((v: unknown) => void) | null = null;
        const fetchMock = jest.fn(
            () =>
                new Promise((resolve) => {
                    resolveFirstSubtitle = resolve;
                })
        );
        jest.doMock("../src/ai/subtitleFetcher", () => ({
            fetchSubtitleCuesForVideo: fetchMock,
        }));
        const sendMock = jest.fn((msg, cb) => {
            if (msg?.message === "localAiDetect" && typeof cb === "function") {
                cb({
                    ok: true,
                    spans: [{ start: 20, end: 50, confidence: 0.96, cueCount: 3 }],
                    device: "webgpu",
                    variant: "fp16",
                    threads: 1,
                    latencyMs: 120,
                    loadMs: 0,
                    windowCount: 1,
                });
            }
        });
        chrome.runtime.sendMessage = sendMock as unknown as typeof chrome.runtime.sendMessage;

        jest.doMock("../src/utils/video", () => ({
            checkIfNewVideoID: jest.fn(async () => false),
            checkVideoIDChange: jest.fn(),
            getChannelIDInfo: jest.fn(() => ({ status: 1 })),
            getVideo: jest.fn(() => video),
            getVideoID: jest.fn(() => "BV1test+4001"),
            getCid: jest.fn(() => "4001"),
        }));
        const { createContentApp, getContentApp } = await import("../src/content/app");
        createContentApp();
        const { contentState } = await import("../src/content/state");
        const { registerLocalAiManager, triggerLocalAiDetection } = await import("../src/content/localAiManager");
        registerLocalAiManager();

        const staleAiSeg: SponsorTime = {
            cid: "4001" as CID,
            segment: [20, 50],
            UUID: "local-ai-stale" as SegmentUUID,
            category: "sponsor" as Category,
            actionType: ActionType.Skip,
            source: SponsorSourceType.LocalAI,
        };
        const serverSponsorSeg: SponsorTime = {
            cid: "4001" as CID,
            segment: [15, 45],
            UUID: "server-sponsor-fresh" as SegmentUUID,
            category: "sponsor" as Category,
            actionType: ActionType.Skip,
            hidden: SponsorHideType.Visible,
            source: SponsorSourceType.Server,
        };

        // Start an earlier detection while server was absent, then simulate refresh returning server segments.
        contentState.sponsorTimes = [staleAiSeg];
        const inflight = triggerLocalAiDetection({
            videoID: "BV1test+4001" as unknown as import("../src/types").NewVideoID,
            cid: "4001" as CID,
            hasServerSponsorSegments: false,
            serverFailed: false,
        });

        contentState.sponsorTimes = [serverSponsorSeg, staleAiSeg];
        await triggerLocalAiDetection({
            videoID: "BV1test+4001" as unknown as import("../src/types").NewVideoID,
            cid: "4001" as CID,
            hasServerSponsorSegments: true,
            serverFailed: false,
            ignoreCache: true,
            forceRedetect: false,
        });

        expect(contentState.localAiState.status).toBe("skipped-has-server");
        expect(contentState.sponsorTimes).toEqual([serverSponsorSeg]);
        expect(contentState.sponsorDataFound).toBe(true);
        expect(sendMock.mock.calls.some((c) => c[0]?.message === "localAiDetect")).toBe(false);

        // Even after the earlier subtitle fetch resolves, its stale result must not overwrite skipped-has-server.
        resolveFirstSubtitle!({
            status: "ok",
            source: "bili_cc",
            cues: [{ from: 20, to: 50, text: "恰饭广告" }],
        });
        await inflight;
        expect(contentState.localAiState.status).toBe("skipped-has-server");
        expect(contentState.sponsorTimes).toEqual([serverSponsorSeg]);

        // Manual [AI 重测] (localAi/redetect) uses forceRedetect=true and still executes when requested.
        getContentApp().commands.execute("localAi/redetect", undefined);
        await Promise.resolve();
        await Promise.resolve();
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    test("sponsorDataFound stays false when only LocalAI segments exist (no server segments)", async () => {
        jest.resetModules();
        installChromeMock();
        const video = makeVideo();
        installCoreModuleMocks(video, {
            configOverrides: {
                localAiEnabled: true,
                localAiTriggerMode: "fallback",
                localAiWindowOverlap: 384,
            },
        });
        jest.doMock("../src/ai/subtitleFetcher", () => ({
            fetchSubtitleCuesForVideo: jest.fn(async () => ({
                status: "ok",
                source: "bili_cc",
                cues: [{ from: 30, to: 60, text: "本期视频由某某赞助" }],
            })),
        }));
        const sendMock = jest.fn((msg, cb) => {
            if (msg?.message === "localAiDetect" && typeof cb === "function") {
                cb({
                    ok: true,
                    spans: [{ start: 30, end: 60, confidence: 0.99, cueCount: 4 }],
                    device: "webgpu",
                    variant: "fp16",
                    threads: 1,
                    latencyMs: 200,
                    loadMs: 0,
                    windowCount: 1,
                });
            }
        });
        chrome.runtime.sendMessage = sendMock as unknown as typeof chrome.runtime.sendMessage;

        const { createContentApp } = await import("../src/content/app");
        createContentApp();
        const { contentState } = await import("../src/content/state");
        const { triggerLocalAiDetection } = await import("../src/content/localAiManager");
        contentState.lastResponseStatus = 404;
        contentState.sponsorTimes = [];
        contentState.sponsorDataFound = false;

        await triggerLocalAiDetection({
            videoID: "BV1test" as unknown as import("../src/types").NewVideoID,
            cid: "5001" as CID,
            hasServerSponsorSegments: false,
            serverFailed: false,
        });

        expect(sendMock).toHaveBeenCalledWith(
            expect.objectContaining({
                message: "localAiDetect",
                windowOverlap: 384,
            }),
            expect.any(Function)
        );
        expect(contentState.localAiState.status).toBe("done");
        expect(contentState.sponsorTimes).toHaveLength(1);
        expect(contentState.sponsorTimes[0].source).toBe(SponsorSourceType.LocalAI);
        expect(contentState.sponsorDataFound).toBe(false);
        expect(contentState.lastResponseStatus).toBe(404);
    });

    test("sponsorsLookup refresh (keepOldSubmissions=false, ignoreServerCache=true) prefers online data per triggerMode and clears stale segments on 404", async () => {
        jest.resetModules();
        installChromeMock();
        (chrome as unknown as { i18n: unknown }).i18n = {
            getMessage: jest.fn(() => "sponsor"),
        };
        const video = makeVideo();
        installCoreModuleMocks(video, {
            configOverrides: {
                minDuration: 0,
                localAiEnabled: true,
                localAiTriggerMode: "fallback",
            },
        });
        jest.doMock("../src/config", () => ({
            __esModule: true,
            default: {
                config: {
                    minDuration: 0,
                    localAiEnabled: true,
                    localAiTriggerMode: "fallback",
                },
                local: {
                    downvotedSegments: {},
                    unsubmittedSegments: {},
                },
            },
        }));
        jest.doMock("../src/utils/video", () => ({
            checkIfNewVideoID: jest.fn(async () => false),
            checkVideoIDChange: jest.fn(),
            getChannelIDInfo: jest.fn(() => ({ status: 1 })),
            getVideo: jest.fn(() => video),
            getVideoID: jest.fn(() => "BV1test+6001"),
            getCid: jest.fn(() => "6001"),
            waitForVideo: jest.fn(async () => video),
        }));
        jest.doMock("../src/utils/videoIdUtils", () => ({
            parseBvidAndCidFromVideoId: jest.fn(() => ({ bvId: "BV1test", cid: "6001" })),
        }));
        jest.doMock("../src/utils/hash", () => ({
            getHash: jest.fn(async (v: string) => `hash-${v}`),
            getVideoIDHash: jest.fn(async () => "abcd1234"),
        }));
        const getSegmentsMock = jest.fn();
        jest.doMock("../src/requests/segments", () => ({
            getSegmentsByVideoID: getSegmentsMock,
        }));
        const fetchSubMock = jest.fn(async () => ({
            status: "ok",
            source: "bili_cc",
            cues: [{ from: 40, to: 80, text: "赞助广告" }],
        }));
        jest.doMock("../src/ai/subtitleFetcher", () => ({
            fetchSubtitleCuesForVideo: fetchSubMock,
        }));
        jest.doMock("../src/requests/background/cidReplacement", () => ({
            checkCidReplacement: jest.fn(async () => undefined),
        }));
        jest.doMock("../src/render/CategoryPill", () => ({
            CategoryPill: class {
                attachToPage = jest.fn(async () => {});
                setSegment = jest.fn(async () => {});
                resetSegment = jest.fn();
            },
        }));
        jest.doMock("../src/render/DescriptionPortPill", () => ({
            DescriptionPortPill: class {},
        }));
        jest.doMock("../src/render/PlayerButton", () => ({
            PlayerButton: class {
                createButtons = jest.fn(async () => ({}));
                updateSegmentSubmitting = jest.fn();
            },
        }));
        jest.doMock("../src/render/SubmissionNotice", () => ({
            __esModule: true,
            default: class {},
        }));
        jest.doMock("../src/render/SkipNotice", () => ({
            __esModule: true,
            default: class {},
        }));
        jest.doMock("../src/components/SkipNoticeComponent", () => ({
            __esModule: true,
            default: class {},
        }));

        const { createContentApp } = await import("../src/content/app");
        createContentApp();
        const { contentState } = await import("../src/content/state");
        const { sponsorsLookup } = await import("../src/content/segmentSubmission");

        const staleAiSeg: SponsorTime = {
            cid: "6001" as CID,
            segment: [40, 80],
            UUID: "local-ai-old" as SegmentUUID,
            category: "sponsor" as Category,
            actionType: ActionType.Skip,
            source: SponsorSourceType.LocalAI,
        };
        const serverSponsorSeg: SponsorTime = {
            cid: "6001" as CID,
            segment: [42, 78],
            UUID: "server-1" as SegmentUUID,
            category: "sponsor" as Category,
            actionType: ActionType.Skip,
            hidden: SponsorHideType.Visible,
            source: SponsorSourceType.Server,
        };

        // 1. Refresh gets 200 with server sponsor segment -> fallback mode skips AI and drops stale AI segment.
        contentState.sponsorTimes = [staleAiSeg];
        getSegmentsMock.mockResolvedValueOnce({
            status: 200,
            segments: [serverSponsorSeg],
            rawSegments: [serverSponsorSeg],
        });
        await sponsorsLookup(false, true);
        await Promise.resolve();
        expect(contentState.sponsorTimes).toEqual([serverSponsorSeg]);
        expect(contentState.sponsorDataFound).toBe(true);
        expect(contentState.localAiState.status).toBe("skipped-has-server");
        expect(fetchSubMock).not.toHaveBeenCalled();

        // 2. Refresh gets 404 -> stale server segment is cleared before fallback triggers AI.
        chrome.runtime.sendMessage = jest.fn((msg, cb) => {
            if (msg?.message === "localAiDetect" && typeof cb === "function") {
                cb({
                    ok: true,
                    spans: [{ start: 40, end: 80, confidence: 0.95, cueCount: 3 }],
                    device: "wasm",
                    variant: "int8",
                    threads: 4,
                    latencyMs: 300,
                    loadMs: 0,
                    windowCount: 1,
                });
            }
        }) as unknown as typeof chrome.runtime.sendMessage;
        getSegmentsMock.mockResolvedValueOnce({
            status: 404,
            segments: null,
        });
        await sponsorsLookup(false, true);
        await new Promise((r) => setTimeout(r, 0));
        expect(contentState.lastResponseStatus).toBe(404);
        expect(contentState.sponsorDataFound).toBe(false);
        expect(contentState.sponsorTimes).toHaveLength(1);
        expect(contentState.sponsorTimes[0].source).toBe(SponsorSourceType.LocalAI);
        expect(fetchSubMock).toHaveBeenCalledTimes(1);
    });

    test("recordSkippedSegments never reports viewedVideoSponsorTime for LocalAI segments", async () => {
        jest.resetModules();
        installChromeMock();
        const video = makeVideo();
        const asyncReqMock = jest.fn(async () => ({ ok: true, status: 200 }));
        installCoreModuleMocks(video, { asyncRequestToServerMock: asyncReqMock });

        const { createContentApp } = await import("../src/content/app");
        createContentApp();
        const { recordSkippedSegments } = await import("../src/content/skipScheduler");

        const aiSeg: SponsorTime = {
            cid: "7001" as CID,
            segment: [10, 30],
            UUID: "local-ai-BV1test-7001-0" as SegmentUUID,
            category: "sponsor" as Category,
            actionType: ActionType.Skip,
            source: SponsorSourceType.LocalAI,
        };
        const serverSeg: SponsorTime = {
            cid: "7001" as CID,
            segment: [40, 55],
            UUID: "server-real-uuid" as SegmentUUID,
            category: "sponsor" as Category,
            actionType: ActionType.Skip,
            source: SponsorSourceType.Server,
        };

        recordSkippedSegments([aiSeg], () => 20, true);
        expect(asyncReqMock).not.toHaveBeenCalled();

        recordSkippedSegments([serverSeg], () => 15, true);
        expect(asyncReqMock).toHaveBeenCalledTimes(1);
        expect(asyncReqMock).toHaveBeenCalledWith("POST", "/api/viewedVideoSponsorTime?UUID=server-real-uuid");
    });

    test("hideSegment on LocalAI does not persist to downvotedSegments, and localAiProgress ignores mismatched cid", async () => {
        jest.resetModules();
        jest.unmock("../src/utils/videoIdUtils");
        installChromeMock();
        (chrome as unknown as { i18n: unknown }).i18n = { getMessage: jest.fn(() => "") };
        const video = makeVideo();
        installCoreModuleMocks(video);

        const addHiddenSegmentMock = jest.fn();
        jest.doMock("../src/utils", () => ({
            __esModule: true,
            default: jest.fn().mockImplementation(() => ({
                getSponsorTimeFromUUID: jest.fn((segments: SponsorTime[], uuid: string) =>
                    segments.find((s) => s.UUID === uuid)
                ),
                addHiddenSegment: addHiddenSegmentMock,
            })),
        }));
        jest.doMock("../src/utils/video", () => ({
            checkIfNewVideoID: jest.fn(async () => false),
            checkVideoIDChange: jest.fn(),
            getChannelIDInfo: jest.fn(() => ({ status: 1 })),
            getVideo: jest.fn(() => video),
            getVideoID: jest.fn(() => "BV1multi+2001"),
            getCid: jest.fn(() => "2001"),
        }));
        jest.doMock("../src/thumbnail-utils/thumbnailManagement", () => ({
            checkPageForNewThumbnails: jest.fn(),
        }));
        jest.doMock("../src/content/skipRules/bridge", () => ({
            isRuleEngineEnabled: jest.fn(() => false),
            getRuleRuntime: jest.fn(),
        }));

        const { createContentApp } = await import("../src/content/app");
        createContentApp();
        const { contentState } = await import("../src/content/state");
        const { handleContentMessage } = await import("../src/content/messageHandler");

        const aiSeg: SponsorTime = {
            cid: "2001" as CID,
            segment: [5, 25],
            UUID: "local-ai-BV1multi-2001-0" as SegmentUUID,
            category: "sponsor" as Category,
            actionType: ActionType.Skip,
            source: SponsorSourceType.LocalAI,
        };
        const serverSeg: SponsorTime = {
            cid: "2001" as CID,
            segment: [30, 50],
            UUID: "server-uuid-1" as SegmentUUID,
            category: "sponsor" as Category,
            actionType: ActionType.Skip,
            source: SponsorSourceType.Server,
        };
        contentState.sponsorTimes = [aiSeg, serverSeg];

        handleContentMessage(
            { message: "hideSegment", UUID: aiSeg.UUID, type: SponsorHideType.Hidden },
            null,
            jest.fn()
        );
        expect(aiSeg.hidden).toBe(SponsorHideType.Hidden);
        expect(addHiddenSegmentMock).not.toHaveBeenCalled();

        handleContentMessage(
            { message: "hideSegment", UUID: serverSeg.UUID, type: SponsorHideType.Hidden },
            null,
            jest.fn()
        );
        expect(addHiddenSegmentMock).toHaveBeenCalledWith("BV1multi+2001", serverSeg.UUID, SponsorHideType.Hidden);

        contentState.localAiState = { status: "inferring" };
        handleContentMessage(
            { message: "localAiProgress", videoID: "BV1multi+2001", cid: "1999", done: 1, total: 5 } as never,
            null,
            jest.fn()
        );
        expect(contentState.localAiState.progress).toBeUndefined();

        handleContentMessage(
            { message: "localAiProgress", videoID: "BV1multi+2001", cid: "2001", done: 3, total: 5 } as never,
            null,
            jest.fn()
        );
        expect(contentState.localAiState.progress).toEqual({ done: 3, total: 5 });
    });

    test("localAi config changes re-evaluate AI without triggering server segments/lookup or thumbnail scan", async () => {
        jest.resetModules();
        jest.unmock("../src/utils/videoIdUtils");
        installChromeMock();
        (chrome as unknown as { i18n: unknown }).i18n = { getMessage: jest.fn(() => "") };
        const video = makeVideo();
        const configListeners: Array<(changes: Record<string, chrome.storage.StorageChange>) => void> = [];
        const configObj: Record<string, unknown> = {
            minDuration: 0,
            localAiEnabled: true,
            localAiTriggerMode: "fallback",
            localAiSensitivity: "balanced",
            localAiWindowOverlap: 128,
            localAiDevicePreference: "auto",
            localAiPreferredVariant: "auto",
        };

        jest.doMock("../src/config", () => ({
            __esModule: true,
            default: {
                config: configObj,
                configSyncListeners: configListeners,
            },
        }));
        jest.doMock("../src/utils", () => ({
            __esModule: true,
            default: jest.fn().mockImplementation(() => ({
                getCategorySelection: jest.fn(() => ({ option: CategorySkipOption.AutoSkip })),
            })),
        }));
        jest.doMock("../src/utils/video", () => ({
            checkIfNewVideoID: jest.fn(async () => false),
            checkVideoIDChange: jest.fn(),
            getChannelIDInfo: jest.fn(() => ({ status: 1 })),
            getVideo: jest.fn(() => video),
            getVideoID: jest.fn(() => "BV1cfg+3001"),
            getCid: jest.fn(() => "3001"),
        }));
        const checkThumbnailsMock = jest.fn();
        jest.doMock("../src/thumbnail-utils/thumbnailManagement", () => ({
            checkPageForNewThumbnails: checkThumbnailsMock,
        }));
        jest.doMock("../src/ai/subtitleFetcher", () => ({
            fetchSubtitleCuesForVideo: jest.fn(async () => ({
                status: "ok",
                source: "bili_cc",
                cues: [{ from: 15, to: 35, text: "赞助广告" }],
            })),
        }));
        (chrome.runtime as unknown as { onMessage: unknown }).onMessage = { addListener: jest.fn() };
        chrome.runtime.sendMessage = jest.fn((msg, cb) => {
            if (msg?.message === "localAiDetect" && typeof cb === "function") {
                cb({
                    ok: true,
                    spans: [{ start: 15, end: 35, confidence: 0.94, cueCount: 2 }],
                    device: "webgpu",
                    variant: "fp16",
                    threads: 1,
                    latencyMs: 50,
                    loadMs: 0,
                    windowCount: 1,
                });
            }
        }) as unknown as typeof chrome.runtime.sendMessage;

        const { createContentApp } = await import("../src/content/app");
        const app = createContentApp();
        const lookupSpy = jest.fn();
        app.commands.register("segments/lookup", lookupSpy);

        const { setupMessageListener } = await import("../src/content/messageHandler");
        const { registerLocalAiManager } = await import("../src/content/localAiManager");
        const { contentState } = await import("../src/content/state");

        setupMessageListener();
        registerLocalAiManager();
        contentState.lastResponseStatus = 404;
        contentState.sponsorTimes = [];

        configObj.localAiSensitivity = "aggressive";
        configListeners[0]({
            localAiSensitivity: { oldValue: "balanced", newValue: "aggressive" },
        });
        await new Promise((r) => setTimeout(r, 0));

        expect(lookupSpy).not.toHaveBeenCalled();
        expect(checkThumbnailsMock).not.toHaveBeenCalled();
        expect(contentState.localAiState.status).toBe("done");
        expect(contentState.sponsorTimes).toHaveLength(1);
    });
});
