/** @jest-environment jsdom */
import { LOCAL_AI_PROTOCOL, validateProtocolVersion } from "../src/ai/offscreen/protocol";
import { installChromeMock, installCoreModuleMocks, makeVideo } from "./helpers/contentHarness";

describe("localAi protocol & manager status mapping", () => {
    test("exports LOCAL_AI_PROTOCOL = 2 and rejects mismatched protocol versions", () => {
        expect(LOCAL_AI_PROTOCOL).toBe(2);
        expect(validateProtocolVersion(LOCAL_AI_PROTOCOL)).toBeNull();
        expect(validateProtocolVersion(undefined)).toBeNull();
        expect(validateProtocolVersion(1)).toEqual({
            ok: false,
            code: "invalid-input",
            message: "Protocol version mismatch: 1",
        });
    });

    test("localAiManager maps wasm-disabled / backend-mismatch to unavailable and auto-resumes host-evicted", async () => {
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
                cues: [{ from: 15, to: 45, text: "赞助商广告" }],
            })),
        }));

        jest.doMock("../src/utils/video", () => ({
            checkIfNewVideoID: jest.fn(async () => false),
            checkVideoIDChange: jest.fn(),
            getChannelIDInfo: jest.fn(() => ({ status: 1 })),
            getVideo: jest.fn(() => video),
            getVideoID: jest.fn(() => "BV1proto+1001"),
        }));

        // 1. wasm-disabled -> unavailable
        chrome.runtime.sendMessage = jest.fn((msg, cb) => {
            if (msg?.message === "localAiDetect" && typeof cb === "function") {
                cb({ ok: false, code: "wasm-disabled", message: "WebGPU required" });
            }
        }) as unknown as typeof chrome.runtime.sendMessage;

        const { createContentApp } = await import("../src/content/app");
        createContentApp();
        const { triggerLocalAiDetection, updateLocalAiProgress } = await import("../src/content/localAiManager");
        const { contentState } = await import("../src/content/state");

        await triggerLocalAiDetection({
            videoID: "BV1proto+1001" as never,
            cid: "1001" as never,
            hasServerSponsorSegments: false,
            serverFailed: false,
        });
        expect(contentState.localAiState.status).toBe("unavailable");

        // 2. host-evicted -> resuming -> done (with actualDevice & progress update)
        let detectCalls = 0;
        const seenStatuses: string[] = [];
        chrome.runtime.sendMessage = jest.fn((msg, cb) => {
            if (msg?.message === "infoUpdated") {
                seenStatuses.push(msg.localAiState?.status);
                return;
            }
            if (msg?.message === "localAiDetect" && typeof cb === "function") {
                detectCalls += 1;
                if (detectCalls === 1) {
                    updateLocalAiProgress({ videoID: "BV1proto+1001", done: 3, total: 10 });
                    cb({ ok: false, code: "host-evicted", message: "evicted" });
                    return;
                }
                cb({
                    ok: true,
                    spans: [{ start: 15, end: 45, confidence: 0.96, cueCount: 1 }],
                    device: "webgpu",
                    actualDevice: "webgpu",
                    variant: "fp16",
                    threads: 1,
                    latencyMs: 250,
                    loadMs: 50,
                    windowCount: 10,
                    resumed: true,
                });
            }
        }) as unknown as typeof chrome.runtime.sendMessage;

        await triggerLocalAiDetection({
            videoID: "BV1proto+1001" as never,
            cid: "1001" as never,
            hasServerSponsorSegments: false,
            serverFailed: false,
        });
        expect(detectCalls).toBe(2);
        expect(seenStatuses).toContain("resuming");
        expect(contentState.localAiState.status).toBe("done");
        expect(contentState.localAiState.actualDevice).toBe("webgpu");
    });

    test("ephemeral host maps IPC disconnect (lastError + port.onDisconnect) to host-evicted and auto-resumes", async () => {
        jest.resetModules();
        installChromeMock();
        const prevHostGlobal = (globalThis as Record<string, unknown>).__BSB_LOCAL_AI_HOST__;
        (globalThis as Record<string, unknown>).__BSB_LOCAL_AI_HOST__ = "inline-worker";
        try {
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
                    cues: [{ from: 10, to: 30, text: "赞助内容" }],
                })),
            }));
            jest.doMock("../src/utils/video", () => ({
                checkIfNewVideoID: jest.fn(async () => false),
                checkVideoIDChange: jest.fn(),
                getChannelIDInfo: jest.fn(() => ({ status: 1 })),
                getVideo: jest.fn(() => video),
                getVideoID: jest.fn(() => "BV1evict+2002"),
            }));

            const disconnectListeners: Array<() => void> = [];
            (chrome.runtime as unknown as { connect: unknown }).connect = jest.fn(() => ({
                postMessage: jest.fn(),
                disconnect: jest.fn(),
                onDisconnect: {
                    addListener: (fn: () => void) => disconnectListeners.push(fn),
                },
            }));

            let detectCalls = 0;
            const seenStatuses: string[] = [];
            const seenAutoResumeFlags: boolean[] = [];
            chrome.runtime.sendMessage = jest.fn((msg, cb) => {
                if (msg?.message === "infoUpdated") {
                    seenStatuses.push(msg.localAiState?.status);
                    return;
                }
                if (msg?.message === "localAiDetect" && typeof cb === "function") {
                    detectCalls += 1;
                    seenAutoResumeFlags.push(Boolean(msg.isAutoResume));
                    if (detectCalls === 1) {
                        for (const fn of disconnectListeners) fn();
                        (chrome.runtime as unknown as { lastError: unknown }).lastError = {
                            message: "The message port closed before a response was received.",
                        };
                        cb(undefined);
                        (chrome.runtime as unknown as { lastError: unknown }).lastError = undefined;
                        return;
                    }
                    cb({
                        ok: true,
                        spans: [{ start: 10, end: 30, confidence: 0.94, cueCount: 1 }],
                        device: "webgpu",
                        actualDevice: "webgpu",
                        variant: "fp16",
                        threads: 1,
                        latencyMs: 220,
                        loadMs: 30,
                        windowCount: 6,
                        resumed: true,
                    });
                }
            }) as unknown as typeof chrome.runtime.sendMessage;

            const { createContentApp } = await import("../src/content/app");
            createContentApp();
            const { triggerLocalAiDetection } = await import("../src/content/localAiManager");
            const { contentState } = await import("../src/content/state");

            await triggerLocalAiDetection({
                videoID: "BV1evict+2002" as never,
                cid: "2002" as never,
                hasServerSponsorSegments: false,
                serverFailed: false,
            });

            expect(detectCalls).toBe(2);
            expect(seenAutoResumeFlags).toEqual([false, true]);
            expect(seenStatuses).toContain("resuming");
            expect(contentState.localAiState.status).toBe("done");
        } finally {
            (globalThis as Record<string, unknown>).__BSB_LOCAL_AI_HOST__ = prevHostGlobal;
        }
    });
});
