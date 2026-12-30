import Config from "../src/config";
import { callAPI } from "../src/requests/background-request-proxy";
import { segmentsCache } from "../src/requests/background/backgroundCache";
import {
    getSegmentsBackground,
    invalidateAllSegmentHashes,
    invalidateSegmentHash,
    preloadSegmentsBackground,
} from "../src/requests/background/segmentRequest";
import { FetchResponse } from "../src/requests/type/requestType";
import { ActionType, Category, CategorySkipOption, NewVideoID } from "../src/types";
import { getVideoIDHash } from "../src/utils/hash";

jest.mock("../src/config", () => ({
    __esModule: true,
    default: {
        ready: Promise.resolve(),
        config: {
            enableCache: true,
            preloadSegmentsOnHover: true,
            muteSegments: true,
            fullVideoSegments: true,
            categorySelections: [{ name: "sponsor", option: 2 }],
        },
    },
}));

jest.mock("../src/requests/background-request-proxy", () => ({
    callAPI: jest.fn(),
}));

jest.mock("../src/utils/hash", () => ({
    getVideoIDHash: jest.fn(async () => "abcd1234567890"),
}));

jest.mock("../src/requests/background/backgroundCache", () => {
    const store = new Map<string, FetchResponse>();
    return {
        segmentsCache: {
            get: jest.fn(async (key: string) => store.get(key)),
            set: jest.fn(async (key: string, value: FetchResponse) => {
                store.set(key, value);
            }),
            delete: jest.fn(async (key: string) => {
                store.delete(key);
            }),
            clear: jest.fn(async () => {
                store.clear();
            }),
        },
    };
});

const mockedCallAPI = callAPI as jest.MockedFunction<typeof callAPI>;
const mockedGetVideoIDHash = getVideoIDHash as jest.MockedFunction<typeof getVideoIDHash>;
const mockedCache = segmentsCache as unknown as {
    get: jest.Mock;
    set: jest.Mock;
    delete: jest.Mock;
    clear: jest.Mock;
};

const samplePayload = JSON.stringify([
    {
        videoID: "BV1JfLg6qEtf",
        hash: "abcd1234567890",
        segments: [
            {
                UUID: "seg-1",
                segment: [10, 30],
                category: "sponsor" as Category,
                actionType: ActionType.Skip,
                videoDuration: 120,
            },
        ],
    },
]);

beforeEach(async () => {
    jest.clearAllMocks();
    await mockedCache.clear();
    mockedGetVideoIDHash.mockImplementation(async () => "abcd1234567890");
    Config.config.enableCache = true;
    Config.config.preloadSegmentsOnHover = true;
    Config.config.categorySelections = [{ name: "sponsor" as Category, option: CategorySkipOption.AutoSkip }];
});

test("preloadSegmentsBackground fetches into cache without counting as a cache hit", async () => {
    mockedCallAPI.mockResolvedValue({
        ok: true,
        status: 200,
        responseText: samplePayload,
    });

    const result = await preloadSegmentsBackground("BV1JfLg6qEtf+" as NewVideoID);
    expect(result).toEqual({ ok: true, cached: false });
    expect(mockedCallAPI).toHaveBeenCalledTimes(1);
    expect(mockedCallAPI).toHaveBeenCalledWith("GET", "/api/skipSegments/abcd", {}, false);
    expect(mockedCache.get).toHaveBeenCalledWith("abcd", false);
    expect(mockedCache.set).toHaveBeenCalledTimes(1);

    // Subsequent normal lookup should hit the cache and count as a hit.
    const segmentResponse = await getSegmentsBackground("BV1JfLg6qEtf+123" as NewVideoID);
    expect(mockedCallAPI).toHaveBeenCalledTimes(1);
    expect(mockedCache.get).toHaveBeenLastCalledWith("abcd", true);
    expect(segmentResponse.status).toBe(200);
    expect(segmentResponse.segments).toHaveLength(1);
    expect(segmentResponse.segments[0].UUID).toBe("seg-1");
});

test("preloadSegmentsBackground skips network request when already cached", async () => {
    await mockedCache.set("abcd", {
        ok: true,
        status: 200,
        responseText: samplePayload,
    });
    mockedCache.set.mockClear();

    const result = await preloadSegmentsBackground("BV1JfLg6qEtf+" as NewVideoID);
    expect(result).toEqual({ ok: true, cached: true });
    expect(mockedCallAPI).not.toHaveBeenCalled();
    expect(mockedCache.set).not.toHaveBeenCalled();
});

test("preloadSegmentsBackground skips when cache or hover preload is disabled", async () => {
    Config.config.enableCache = false;
    expect(await preloadSegmentsBackground("BV1JfLg6qEtf+" as NewVideoID)).toEqual({ ok: true, skipped: true });
    expect(mockedCallAPI).not.toHaveBeenCalled();

    Config.config.enableCache = true;
    Config.config.preloadSegmentsOnHover = false;
    expect(await preloadSegmentsBackground("BV1JfLg6qEtf+" as NewVideoID)).toEqual({ ok: true, skipped: true });
    expect(mockedCallAPI).not.toHaveBeenCalled();
});

test("deduplicates concurrent preload and normal segment lookup for the same hash prefix", async () => {
    let resolveFetch!: (value: FetchResponse) => void;
    mockedCallAPI.mockImplementation(
        () =>
            new Promise<FetchResponse>((resolve) => {
                resolveFetch = resolve;
            })
    );

    const preloadPromise = preloadSegmentsBackground("BV1JfLg6qEtf+" as NewVideoID);
    const lookupPromise = getSegmentsBackground("BV1JfLg6qEtf+456" as NewVideoID);

    // Wait a tick for hash calculation and cache check.
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    resolveFetch({
        ok: true,
        status: 200,
        responseText: samplePayload,
    });

    const [preloadResult, lookupResult] = await Promise.all([preloadPromise, lookupPromise]);
    expect(mockedCallAPI).toHaveBeenCalledTimes(1);
    expect(preloadResult).toEqual({ ok: true, cached: false });
    expect(lookupResult.status).toBe(200);
    expect(lookupResult.segments).toHaveLength(1);
});

const flushQueue = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

test("limits concurrent preloads to 2, dequeues LIFO, and drops oldest beyond queue cap", async () => {
    const hashMap: Record<string, string> = {
        BV1000000001: "1111aaaa",
        BV1000000002: "2222bbbb",
        BV1000000003: "3333cccc",
        BV1000000004: "4444dddd",
        BV1000000005: "5555eeee",
        BV1000000006: "6666ffff",
    };
    mockedGetVideoIDHash.mockImplementation(async (id: string) => hashMap[id] ?? "abcd1234");

    const pending = new Map<string, (res: FetchResponse) => void>();
    const requestOrder: string[] = [];
    mockedCallAPI.mockImplementation(
        (_method: string, url: string) =>
            new Promise<FetchResponse>((resolve) => {
                requestOrder.push(url);
                pending.set(url, resolve);
            })
    );

    // Start 6 distinct preloads: 2 active (1111, 2222), 4 queued -> oldest queued (3333) dropped.
    const p1 = preloadSegmentsBackground("BV1000000001+" as NewVideoID);
    const p2 = preloadSegmentsBackground("BV1000000002+" as NewVideoID);
    const p3 = preloadSegmentsBackground("BV1000000003+" as NewVideoID);
    const p4 = preloadSegmentsBackground("BV1000000004+" as NewVideoID);
    const p5 = preloadSegmentsBackground("BV1000000005+" as NewVideoID);
    const p6 = preloadSegmentsBackground("BV1000000006+" as NewVideoID);

    await flushQueue();

    expect(requestOrder).toEqual(["/api/skipSegments/1111", "/api/skipSegments/2222"]);
    await expect(p3).resolves.toEqual({ ok: true, skipped: true });

    // Completing 1111 should start 6666 first (LIFO: most recently hovered).
    pending.get("/api/skipSegments/1111")!({ ok: true, status: 404, responseText: "" });
    await flushQueue();
    expect(requestOrder).toEqual([
        "/api/skipSegments/1111",
        "/api/skipSegments/2222",
        "/api/skipSegments/6666",
    ]);

    // Clean up remaining in-flight & queued tasks.
    for (const url of ["/api/skipSegments/2222", "/api/skipSegments/6666", "/api/skipSegments/5555", "/api/skipSegments/4444"]) {
        await flushQueue();
        pending.get(url)?.({ ok: true, status: 404, responseText: "" });
    }

    await expect(Promise.all([p1, p2, p4, p5, p6])).resolves.toEqual([
        { ok: true, cached: false },
        { ok: true, cached: false },
        { ok: true, cached: false },
        { ok: true, cached: false },
        { ok: true, cached: false },
    ]);
    expect(requestOrder).toEqual([
        "/api/skipSegments/1111",
        "/api/skipSegments/2222",
        "/api/skipSegments/6666",
        "/api/skipSegments/5555",
        "/api/skipSegments/4444",
    ]);
});

test("promotes a queued preload when getSegmentsBackground requests the same hash prefix", async () => {
    const hashMap: Record<string, string> = {
        BV1000000001: "aaaa1111",
        BV1000000002: "bbbb2222",
        BV1JfLg6qEtf: "abcd1234",
    };
    mockedGetVideoIDHash.mockImplementation(async (id: string) => hashMap[id] ?? "abcd1234");

    const pending = new Map<string, (res: FetchResponse) => void>();
    mockedCallAPI.mockImplementation(
        (_method: string, url: string) =>
            new Promise<FetchResponse>((resolve) => {
                pending.set(url, resolve);
            })
    );

    const p1 = preloadSegmentsBackground("BV1000000001+" as NewVideoID);
    const p2 = preloadSegmentsBackground("BV1000000002+" as NewVideoID);
    const pQueued = preloadSegmentsBackground("BV1JfLg6qEtf+" as NewVideoID);

    await flushQueue();
    expect(pending.has("/api/skipSegments/abcd")).toBe(false);

    // Direct navigation lookup should immediately promote abcd ahead of queued slots.
    const lookupPromise = getSegmentsBackground("BV1JfLg6qEtf+123" as NewVideoID);
    await flushQueue();
    expect(pending.has("/api/skipSegments/abcd")).toBe(true);

    pending.get("/api/skipSegments/abcd")!({ ok: true, status: 200, responseText: samplePayload });
    const [queuedResult, lookupResult] = await Promise.all([pQueued, lookupPromise]);
    expect(queuedResult).toEqual({ ok: true, cached: false });
    expect(lookupResult.segments).toHaveLength(1);

    pending.get("/api/skipSegments/aaaa")!({ ok: true, status: 404, responseText: "" });
    pending.get("/api/skipSegments/bbbb")!({ ok: true, status: 404, responseText: "" });
    await Promise.all([p1, p2]);
});

test("skips queued preloads without network requests if enableCache is disabled before dequeue", async () => {
    const hashMap: Record<string, string> = {
        BV1000000001: "cccc1111",
        BV1000000002: "dddd2222",
        BV1000000003: "eeee3333",
    };
    mockedGetVideoIDHash.mockImplementation(async (id: string) => hashMap[id] ?? "abcd1234");

    const pending = new Map<string, (res: FetchResponse) => void>();
    mockedCallAPI.mockImplementation(
        (_method: string, url: string) =>
            new Promise<FetchResponse>((resolve) => {
                pending.set(url, resolve);
            })
    );

    const p1 = preloadSegmentsBackground("BV1000000001+" as NewVideoID);
    const p2 = preloadSegmentsBackground("BV1000000002+" as NewVideoID);
    const pQueued = preloadSegmentsBackground("BV1000000003+" as NewVideoID);

    await flushQueue();
    expect(pending.has("/api/skipSegments/eeee")).toBe(false);

    // Disable cache before the queued task is dequeued.
    Config.config.enableCache = false;
    pending.get("/api/skipSegments/cccc")!({ ok: true, status: 404, responseText: "" });
    pending.get("/api/skipSegments/dddd")!({ ok: true, status: 404, responseText: "" });

    await expect(pQueued).resolves.toEqual({ ok: true, skipped: true });
    expect(pending.has("/api/skipSegments/eeee")).toBe(false);
    await Promise.all([p1, p2]);
});

test("immediate click preload works when preloadSegmentsOnHover is false and bypasses hover queue cap", async () => {
    const hashMap: Record<string, string> = {
        BV1000000001: "1111aaaa",
        BV1000000002: "2222bbbb",
        BV1JfLg6qEtf: "abcd1234",
    };
    mockedGetVideoIDHash.mockImplementation(async (id: string) => hashMap[id] ?? "abcd1234");

    const pending = new Map<string, (res: FetchResponse) => void>();
    mockedCallAPI.mockImplementation(
        (_method: string, url: string) =>
            new Promise<FetchResponse>((resolve) => {
                pending.set(url, resolve);
            })
    );

    const p1 = preloadSegmentsBackground("BV1000000001+" as NewVideoID);
    const p2 = preloadSegmentsBackground("BV1000000002+" as NewVideoID);
    await flushQueue();

    Config.config.preloadSegmentsOnHover = false;
    // Hover preload is skipped when hover setting is disabled.
    await expect(preloadSegmentsBackground("BV1JfLg6qEtf+" as NewVideoID, false)).resolves.toEqual({
        ok: true,
        skipped: true,
    });
    expect(pending.has("/api/skipSegments/abcd")).toBe(false);

    // Immediate click preload runs immediately even with hover disabled and 2 hover slots busy.
    const clickPreload = preloadSegmentsBackground("BV1JfLg6qEtf+" as NewVideoID, true);
    await flushQueue();
    expect(pending.has("/api/skipSegments/abcd")).toBe(true);

    pending.get("/api/skipSegments/abcd")!({ ok: true, status: 200, responseText: samplePayload });
    await expect(clickPreload).resolves.toEqual({ ok: true, cached: false });

    // Still skipped if cache itself is disabled.
    Config.config.enableCache = false;
    await expect(preloadSegmentsBackground("BV1JfLg6qEtf+" as NewVideoID, true)).resolves.toEqual({
        ok: true,
        skipped: true,
    });

    pending.get("/api/skipSegments/1111")!({ ok: true, status: 404, responseText: "" });
    pending.get("/api/skipSegments/2222")!({ ok: true, status: 404, responseText: "" });
    await Promise.all([p1, p2]);
});

test("stale in-flight preload does not overwrite cache after ignoreCache refresh", async () => {
    const freshPayload = JSON.stringify([
        {
            videoID: "BV1JfLg6qEtf",
            hash: "abcd1234567890",
            segments: [
                {
                    UUID: "seg-fresh",
                    segment: [40, 60],
                    category: "sponsor" as Category,
                    actionType: ActionType.Skip,
                    videoDuration: 120,
                },
            ],
        },
    ]);

    const resolvers: Array<(value: FetchResponse) => void> = [];
    mockedCallAPI.mockImplementation(
        () =>
            new Promise<FetchResponse>((resolve) => {
                resolvers.push(resolve);
            })
    );

    const stalePreload = preloadSegmentsBackground("BV1JfLg6qEtf+" as NewVideoID);
    await flushQueue();
    expect(resolvers).toHaveLength(1);

    // Trigger ignoreCache=true refresh while preload is still in flight.
    const freshLookup = getSegmentsBackground("BV1JfLg6qEtf+123" as NewVideoID, true);
    await flushQueue();
    expect(resolvers).toHaveLength(2);

    // Newer refresh finishes first and caches freshPayload.
    resolvers[1]({ ok: true, status: 200, responseText: freshPayload });
    const freshResult = await freshLookup;
    expect(freshResult.segments?.[0].UUID).toBe("seg-fresh");

    // Earlier preload resolves later with stale payload; cache must NOT be overwritten.
    resolvers[0]({ ok: true, status: 200, responseText: samplePayload });
    await stalePreload;

    const cachedLookup = await getSegmentsBackground("BV1JfLg6qEtf+123" as NewVideoID, false);
    expect(mockedCallAPI).toHaveBeenCalledTimes(2);
    expect(cachedLookup.segments?.[0].UUID).toBe("seg-fresh");
});

test("stale in-flight preload resolving before ignoreCache refresh completes does not pollute cache", async () => {
    const resolvers: Array<(value: FetchResponse) => void> = [];
    mockedCallAPI.mockImplementation(
        () =>
            new Promise<FetchResponse>((resolve) => {
                resolvers.push(resolve);
            })
    );

    const stalePreload = preloadSegmentsBackground("BV1JfLg6qEtf+" as NewVideoID);
    await flushQueue();

    const refreshLookup = getSegmentsBackground("BV1JfLg6qEtf+123" as NewVideoID, true);
    await flushQueue();

    // Stale preload resolves while refresh is still pending.
    resolvers[0]({ ok: true, status: 200, responseText: samplePayload });
    await stalePreload;
    expect(await mockedCache.get("abcd")).toBeUndefined();

    // Refresh fails (500): stale preload must not have been written to cache.
    resolvers[1]({ ok: false, status: 500, responseText: "" });
    const refreshResult = await refreshLookup;
    expect(refreshResult.status).toBe(500);
    expect(await mockedCache.get("abcd")).toBeUndefined();
});

test("invalidateSegmentHash and invalidateAllSegmentHashes prevent in-flight requests from writing stale cache", async () => {
    let resolveFirst!: (value: FetchResponse) => void;
    mockedCallAPI.mockImplementationOnce(
        () =>
            new Promise<FetchResponse>((resolve) => {
                resolveFirst = resolve;
            })
    );

    const firstPreload = preloadSegmentsBackground("BV1JfLg6qEtf+" as NewVideoID);
    await flushQueue();
    invalidateSegmentHash("abcd");
    resolveFirst({ ok: true, status: 200, responseText: samplePayload });
    await firstPreload;
    expect(await mockedCache.get("abcd")).toBeUndefined();

    let resolveSecond!: (value: FetchResponse) => void;
    mockedCallAPI.mockImplementationOnce(
        () =>
            new Promise<FetchResponse>((resolve) => {
                resolveSecond = resolve;
            })
    );

    const secondPreload = preloadSegmentsBackground("BV1JfLg6qEtf+" as NewVideoID);
    await flushQueue();
    invalidateAllSegmentHashes();
    resolveSecond({ ok: true, status: 200, responseText: samplePayload });
    await secondPreload;
    expect(await mockedCache.get("abcd")).toBeUndefined();
});
