import { defaultWrappedYear, parseWrapped, parseWrappedYear, videoUrl, wrappedWindowYear } from "../src/wrapped/model";

const taipei = (iso: string) => Date.parse(`${iso}+08:00`);

describe("wrapped model", () => {
    it("offers the previous year's review only during January in Taipei time", () => {
        expect(wrappedWindowYear(taipei("2026-12-31T23:59:59"))).toBeNull();
        expect(wrappedWindowYear(taipei("2027-01-01T00:00:00"))).toBe(2026);
        expect(wrappedWindowYear(taipei("2027-01-31T23:59:59"))).toBe(2026);
        expect(wrappedWindowYear(taipei("2027-02-01T00:00:00"))).toBeNull();
        // 2026-12-31T16:30Z is already New Year's Day in Taipei.
        expect(wrappedWindowYear(Date.parse("2026-12-31T16:30:00Z"))).toBe(2026);
    });

    it("validates the requested year", () => {
        const now = taipei("2027-01-05T12:00:00");
        expect(defaultWrappedYear(now)).toBe(2026);
        expect(parseWrappedYear("2025", now)).toBe(2025);
        expect(parseWrappedYear("2027", now)).toBe(2027);
        for (const value of [null, "", "2019", "2028", "25", "2025x"]) expect(parseWrappedYear(value, now)).toBe(2026);
    });

    const valid = {
        apiVersion: 1, year: 2026, userName: "NkBe", submissions: 3, videos: 2, skips: 10, savedMs: 5000,
        categories: [{ category: "sponsor", segments: 3 }], months: [1, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0],
        busiestDay: { date: "2026-06-03", submissions: 2 }, firstSubmission: "2026-01-01",
        topVideos: [{ videoID: "BV1xx411c7mD", title: null, skips: 10 }],
        fastest: { videoID: "BV1xx411c7mD", title: "T", afterPublishMs: 600000 },
    };

    it("accepts a well-formed response", () => {
        const { apiVersion, ...rest } = valid;
        expect(apiVersion).toBe(1);
        expect(parseWrapped(valid)).toEqual(rest);
    });

    it("rejects malformed responses", () => {
        const broken: Record<string, unknown>[] = [
            { apiVersion: 2 }, { months: [1, 2] }, { skips: -1 }, { userName: 3 }, { busiestDay: { date: "x", submissions: 1 } },
            { firstSubmission: "2026/01/01" }, { topVideos: [{ videoID: "BV", title: 1, skips: 1 }] }, { fastest: {} },
            { categories: [{ category: "sponsor" }] },
        ];
        for (const patch of broken) expect(parseWrapped({ ...valid, ...patch })).toBeNull();
        expect(parseWrapped(null)).toBeNull();
        expect(parseWrapped({ ...valid, busiestDay: null, fastest: null, firstSubmission: null, topVideos: [] })).not.toBeNull();
    });

    it("only links real Bilibili video IDs", () => {
        expect(videoUrl("BV1xx411c7mD")).toBe("https://www.bilibili.com/video/BV1xx411c7mD/");
        expect(videoUrl("av170001")).toBe("https://www.bilibili.com/video/av170001/");
        expect(videoUrl("javascript:alert(1)")).toBeNull();
    });
});
