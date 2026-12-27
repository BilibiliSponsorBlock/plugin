import Config from "../src/config";
import { videoLabelCache } from "../src/requests/background/backgroundCache";
import { getVideoLabelBackground, getVideoLabelsBackground } from "../src/requests/background/videoLabelRequest";
import { callAPI } from "../src/requests/background-request-proxy";
import { BVID, Category, CategorySelection, CategorySkipOption } from "../src/types";

jest.mock("../src/config", () => ({
    __esModule: true,
    default: { config: { enableCache: true, categorySelections: [] } },
}));
jest.mock("../src/requests/background-request-proxy", () => ({ callAPI: jest.fn() }));
jest.mock("../src/requests/background/backgroundCache", () => ({
    videoLabelCache: {
        get: jest.fn(async () => undefined),
        set: jest.fn(async () => undefined),
        delete: jest.fn(async () => undefined),
        clear: jest.fn(async () => undefined),
    },
}));

const api = callAPI as jest.Mock;
const cache = videoLabelCache as jest.Mocked<typeof videoLabelCache>;

const reply = (body: unknown) => ({ status: 200, ok: true, responseText: JSON.stringify(body) });
const label = (videoID: string, ...categories: string[]) => ({
    videoID,
    segments: categories.map((category) => ({
        cid: "1",
        category,
        UUID: "u",
        locked: 0,
        votes: 1,
        videoDuration: 100,
    })),
});
const bv = (id: number | string) =>
    (typeof id === "string" && id.length === 12 ? id : `BV1${String(id).padStart(9, "0")}`) as BVID;
const bvids = (count: number): BVID[] =>
    Array.from({ length: count }, (_, i) => bv(i));

beforeEach(() => {
    api.mockReset().mockResolvedValue(reply([]));
    (cache.get as jest.Mock).mockReset().mockResolvedValue(undefined);
    (cache.set as jest.Mock).mockReset().mockResolvedValue(undefined);
    Config.config.categorySelections = [
        { name: "sponsor" as Category, option: CategorySkipOption.AutoSkip },
        { name: "aigc" as Category, option: CategorySkipOption.Disabled },
    ] as CategorySelection[];
});

test("posts one batch request, dedupes bvids, aggregates categories and caches every result", async () => {
    api.mockResolvedValueOnce(reply([
        label(bv(1), "aigc_video"),
        label(bv(1), "sponsor"),
        label(bv(2), "aigc_video"),
        label(bv(3), "sponsor"),
    ]));

    const result = await getVideoLabelsBackground([bv(1), bv(1), bv(2), bv(3), bv(4)], false);

    expect(api).toHaveBeenCalledTimes(1);
    expect(api.mock.calls[0].slice(0, 3)).toEqual([
        "POST",
        "/api/videoLabels/batch",
        { videoIDs: [bv(1), bv(2), bv(3), bv(4)] },
    ]);
    expect(result).toEqual({ [bv(1)]: "sponsor", [bv(2)]: null, [bv(3)]: "sponsor", [bv(4)]: null });
    expect(cache.set).toHaveBeenCalledTimes(4);
    expect(cache.set).toHaveBeenCalledWith(bv(2), "aigc_video");
});

test("coalesces concurrent label lookups into one batch request", async () => {
    api.mockResolvedValueOnce(reply([
        label(bv(1), "sponsor"),
        label(bv(2), "sponsor"),
    ]));

    const [first, second, third] = await Promise.all([
        getVideoLabelBackground(`${bv(1)}+123` as never, false),
        getVideoLabelsBackground([bv(1), bv(2)], false),
        getVideoLabelBackground(bv(3), false),
    ]);

    expect(api).toHaveBeenCalledTimes(1);
    expect(api.mock.calls[0].slice(0, 3)).toEqual([
        "POST",
        "/api/videoLabels/batch",
        { videoIDs: [bv(1), bv(2), bv(3)] },
    ]);
    expect(first).toBe("sponsor");
    expect(second).toEqual({ [bv(1)]: "sponsor", [bv(2)]: "sponsor" });
    expect(third).toBeNull();
});

test("filters invalid video IDs so one malformed ID cannot fail the batch", async () => {
    api.mockResolvedValueOnce(reply([label(bv(1), "sponsor")]));

    const result = await getVideoLabelsBackground(["BV1" as BVID, "invalid" as BVID, bv(1)], false);

    expect(api).toHaveBeenCalledTimes(1);
    expect(api.mock.calls[0][2]).toEqual({ videoIDs: [bv(1)] });
    expect(result).toEqual({ [bv(1)]: "sponsor" });
    expect(cache.set).toHaveBeenCalledTimes(1);
    expect(cache.set).toHaveBeenCalledWith(bv(1), "sponsor");
});

test("cached videos are skipped and disabled categories are filtered before returning", async () => {
    (cache.get as jest.Mock).mockImplementation(async (bvId: string) =>
        bvId === bv(1) ? "sponsor" : bvId === bv(2) ? "aigc_video" : undefined
    );

    const result = await getVideoLabelsBackground([bv(1), bv(2), bv(3)], false);

    expect(result).toEqual({ [bv(1)]: "sponsor", [bv(2)]: null, [bv(3)]: null });
    expect(api).toHaveBeenCalledTimes(1);
    expect(api.mock.calls[0][2]).toEqual({ videoIDs: [bv(3)] });
});

test("refreshCache bypasses cache and coalescing queue and refreshes stored entries", async () => {
    (cache.get as jest.Mock).mockResolvedValue("sponsor");
    api.mockResolvedValueOnce(reply([label(bv(1), "sponsor")]));

    const result = await getVideoLabelsBackground([bv(1)], true);

    expect(cache.get).not.toHaveBeenCalled();
    expect(api).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ [bv(1)]: "sponsor" });
    expect(cache.set).toHaveBeenCalledWith(bv(1), "sponsor");
});

test("splits more than 100 bvids into multiple batch requests", async () => {
    const ids = bvids(205);
    api.mockResolvedValue(reply([]));

    const result = await getVideoLabelsBackground(ids, false);

    expect(api).toHaveBeenCalledTimes(3);
    expect(api.mock.calls.map((call) => call[2].videoIDs.length)).toEqual([100, 100, 5]);
    expect(Object.keys(result)).toHaveLength(205);
});

test("failed batch does not poison cache and returns null categories", async () => {
    api.mockResolvedValueOnce({ status: 500, ok: false, responseText: "" });

    const result = await getVideoLabelsBackground([bv(1)], false);

    expect(result).toEqual({ [bv(1)]: null });
    expect(cache.set).not.toHaveBeenCalled();
});

test("malformed JSON is treated as a failed batch", async () => {
    api.mockResolvedValueOnce({ status: 200, ok: true, responseText: "not json" });

    const result = await getVideoLabelsBackground([bv(1)], false);

    expect(result).toEqual({ [bv(1)]: null });
    expect(cache.set).not.toHaveBeenCalled();
});

test("single-video wrapper parses bvid and reuses the batch path", async () => {
    api.mockResolvedValueOnce(reply([label(bv(2), "sponsor")]));

    await expect(getVideoLabelBackground(`${bv(2)}+123` as never, false)).resolves.toBe("sponsor");
    expect(api.mock.calls[0][2]).toEqual({ videoIDs: [bv(2)] });
});
