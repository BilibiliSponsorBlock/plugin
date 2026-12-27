import Config from "../src/config";
import { callAPI } from "../src/requests/background-request-proxy";
import { segmentsCache } from "../src/requests/background/backgroundCache";
import { getSegmentsBackground, preloadSegmentsBackground } from "../src/requests/background/segmentRequest";
import { FetchResponse } from "../src/requests/type/requestType";
import { ActionType, Category, CategorySkipOption, NewVideoID } from "../src/types";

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
