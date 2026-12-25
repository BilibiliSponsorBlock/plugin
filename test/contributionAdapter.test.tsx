/** @jest-environment jsdom */
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { asyncRequestToServer } from "../src/requests/requests";
import {
    loadContributionDashboard,
    parseSegmentDetail,
    parseServerCapabilities,
    parseUserProfileInfo,
    parseUserStatsBreakdown,
} from "../src/contributions/serverAdapter";
import {
    AccountStandingPanel,
    CategoryBreakdownPanel,
    NoServerSetup,
    ProfileSummaryGrid,
} from "../src/contributions/StandardPanels";

jest.mock("../src/requests/requests", () => ({ asyncRequestToServer: jest.fn() }));
jest.mock("../src/utils/categoryUtils", () => ({
    shortCategoryName: (name: string) =>
        ({
            sponsor: "赞助/恰饭",
            intro: "片头",
            outro: "片尾",
        })[name] ?? name,
}));

const PUBLIC_ID = "a".repeat(64);
const SEG_UUID = "b".repeat(65);

const render = (element: React.ReactElement) => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(element);
    return host;
};

describe("serverAdapter parsers", () => {
    test("parses valid userInfo, userStats, segmentInfo, and capabilities payloads", () => {
        const profile = parseUserProfileInfo({
            userID: PUBLIC_ID,
            userName: "UploaderA",
            minutesSaved: 12.5,
            segmentCount: 4,
            ignoredSegmentCount: 1,
            viewCount: 30,
            ignoredViewCount: 2,
            warnings: 1,
            warningReason: "check timestamps",
            reputation: 3.5,
            vip: true,
            lastSegmentID: SEG_UUID,
            banned: false,
            permissions: { sponsor: true, filler: false },
        });
        expect(profile).toEqual({
            userID: PUBLIC_ID,
            userName: "UploaderA",
            minutesSaved: 12.5,
            segmentCount: 4,
            ignoredSegmentCount: 1,
            viewCount: 30,
            ignoredViewCount: 2,
            warnings: 1,
            warningReason: "check timestamps",
            reputation: 3.5,
            vip: true,
            lastSegmentID: SEG_UUID,
            banned: false,
            permissions: { sponsor: true, filler: false },
        });

        const breakdown = parseUserStatsBreakdown({
            userID: PUBLIC_ID,
            userName: "UploaderA",
            overallStats: { minutesSaved: 12.5, segmentCount: 4 },
            categoryCount: { sponsor: 3, intro: 1 },
            actionTypeCount: { skip: 4 },
        });
        expect(breakdown?.categoryCount).toEqual({ sponsor: 3, intro: 1 });

        const seg = parseSegmentDetail([
            {
                UUID: SEG_UUID,
                videoID: "BV1xx411c7mD",
                cid: "123",
                startTime: 10,
                endTime: 45,
                votes: 2,
                locked: 0,
                timeSubmitted: 1700000000000,
                views: 88,
                category: "sponsor",
                actionType: "skip",
                hidden: 0,
                shadowHidden: 0,
            },
        ]);
        expect(seg).toMatchObject({
            UUID: SEG_UUID,
            videoID: "BV1xx411c7mD",
            views: 88,
            votes: 2,
            locked: false,
            hidden: false,
        });

        const caps = parseServerCapabilities({
            apiVersion: 1,
            role: "primary",
            readOnly: false,
            writePolicy: "local",
            dataSource: "authoritative",
            heartbeat: { updatedAt: "2026-12-05T15:00:00Z", ageSeconds: 12, stale: false },
        });
        expect(caps?.readOnly).toBe(false);
        expect(caps?.heartbeat?.ageSeconds).toBe(12);
    });

    test("rejects malformed payloads safely", () => {
        expect(parseUserProfileInfo(null)).toBeNull();
        expect(parseUserProfileInfo({ userID: 123 })).toBeNull();
        expect(parseUserStatsBreakdown({ userID: PUBLIC_ID })).toBeNull();
        expect(parseSegmentDetail([{ UUID: SEG_UUID, videoID: "BV1", startTime: 20, endTime: 10 }])).toBeNull();
        expect(parseServerCapabilities({ role: "primary" })).toBeNull();
    });
});

describe("loadContributionDashboard", () => {
    beforeEach(() => {
        jest.mocked(asyncRequestToServer).mockReset();
    });

    test("loads standard server mode cleanly when contributionStats returns 503 unavailable", async () => {
        jest.mocked(asyncRequestToServer).mockImplementation(async (_method, endpoint) => {
            if (endpoint === "/api/userInfo") {
                return {
                    status: 200,
                    ok: true,
                    responseText: JSON.stringify({
                        userID: PUBLIC_ID,
                        userName: "Tester",
                        minutesSaved: 45,
                        segmentCount: 5,
                        ignoredSegmentCount: 1,
                        viewCount: 120,
                        ignoredViewCount: 3,
                        warnings: 0,
                        warningReason: "",
                        reputation: 2,
                        vip: true,
                        lastSegmentID: SEG_UUID,
                        banned: false,
                        permissions: { sponsor: true, intro: false },
                    }),
                };
            }
            if (endpoint === "/api/userStats") {
                return {
                    status: 200,
                    ok: true,
                    responseText: JSON.stringify({
                        userID: PUBLIC_ID,
                        userName: "Tester",
                        overallStats: { minutesSaved: 45, segmentCount: 5 },
                        categoryCount: { sponsor: 4, intro: 1 },
                        actionTypeCount: { skip: 5 },
                    }),
                };
            }
            if (endpoint === "/api/contributionStats") {
                return {
                    status: 503,
                    ok: false,
                    responseText: JSON.stringify({ error: "contribution_stats_unavailable" }),
                };
            }
            if (endpoint === "/api/capabilities") {
                return {
                    status: 200,
                    ok: true,
                    responseText: JSON.stringify({
                        apiVersion: 1,
                        role: "primary",
                        readOnly: false,
                        writePolicy: "local",
                        dataSource: "authoritative",
                    }),
                };
            }
            if (endpoint === "/api/segmentInfo") {
                return {
                    status: 200,
                    ok: true,
                    responseText: JSON.stringify([
                        {
                            UUID: SEG_UUID,
                            videoID: "BV1xx411c7mD",
                            cid: "99",
                            startTime: 12,
                            endTime: 32,
                            votes: 4,
                            locked: 0,
                            timeSubmitted: 1700000000000,
                            views: 19,
                            category: "sponsor",
                            actionType: "skip",
                            hidden: 0,
                            shadowHidden: 0,
                        },
                    ]),
                };
            }
            throw new Error(`Unexpected endpoint: ${endpoint}`);
        });

        const data = await loadContributionDashboard(PUBLIC_ID, 2026, "https://example.invalid", false);
        expect(data.extendedStatus).toBe("disabled");
        expect(data.extended).toBeNull();
        expect(data.profile.userName).toBe("Tester");
        expect(data.profile.vip).toBe(true);
        expect(data.breakdown?.categoryCount.sponsor).toBe(4);
        expect(data.latestSegment?.videoID).toBe("BV1xx411c7mD");
        expect(data.capabilities?.role).toBe("primary");
    });

    test("skips segmentInfo lookup when extended contributionStats is available", async () => {
        const extPayload = {
            apiVersion: 1,
            publicUserID: PUBLIC_ID,
            year: 2026,
            userName: "ExtendedUser",
            todaySubmissions: 1,
            today: "2026-12-05",
            detailStart: "2026-11-29",
            timezone: "Asia/Shanghai",
            generatedAt: "2026-12-05T10:00:00Z",
            collectionStartedAt: "2026-01-01T00:00:00Z",
            submissionBasis: "existing_segments",
            submissions: [],
            categories: [],
            topSegments: { bySkips: [], bySavedMs: [] },
            impact: Array.from({ length: 90 }, (_, i) => ({
                date: new Date(Date.parse("2026-12-05") - (89 - i) * 86400000).toISOString().slice(0, 10),
                skips: 0,
                savedMs: 0,
                status: i === 89 ? "partial" : "complete",
            })),
        };

        jest.mocked(asyncRequestToServer).mockImplementation(async (_method, endpoint) => {
            if (endpoint === "/api/userInfo") {
                return {
                    status: 200,
                    ok: true,
                    responseText: JSON.stringify({
                        userID: PUBLIC_ID,
                        userName: "ExtendedUser",
                        minutesSaved: 10,
                        segmentCount: 2,
                        ignoredSegmentCount: 0,
                        viewCount: 20,
                        ignoredViewCount: 0,
                        warnings: 0,
                        warningReason: "",
                        reputation: 1,
                        vip: false,
                        lastSegmentID: SEG_UUID,
                        banned: false,
                        permissions: { sponsor: true },
                    }),
                };
            }
            if (endpoint === "/api/contributionStats") {
                return { status: 200, ok: true, responseText: JSON.stringify(extPayload) };
            }
            return { status: 404, ok: false, responseText: "" };
        });

        const data = await loadContributionDashboard(PUBLIC_ID, 2026, "https://example.invalid", false);
        expect(data.extendedStatus).toBe("available");
        expect(data.extended?.userName).toBe("ExtendedUser");
        expect(data.latestSegment).toBeNull();
        expect(jest.mocked(asyncRequestToServer)).not.toHaveBeenCalledWith(
            "GET",
            "/api/segmentInfo",
            expect.anything()
        );
    });

    test("accepts extended contributionStats when Go server omits collectionStartedAt", async () => {
        const extPayload = {
            apiVersion: 1,
            publicUserID: PUBLIC_ID,
            year: 2026,
            userName: "GoServerUser",
            todaySubmissions: 0,
            today: "2026-12-05",
            detailStart: "2026-11-29",
            timezone: "Asia/Shanghai",
            generatedAt: "2026-12-05T10:00:00Z",
            submissionBasis: "existing_segments",
            submissions: [],
            categories: [],
            topSegments: { bySkips: [], bySavedMs: [] },
            impact: Array.from({ length: 90 }, (_, i) => ({
                date: new Date(Date.parse("2026-12-05") - (89 - i) * 86400000).toISOString().slice(0, 10),
                skips: i < 80 ? null : 0,
                savedMs: i < 80 ? null : 0,
                status: i < 80 ? "unavailable" : i === 89 ? "partial" : "complete",
            })),
        };

        jest.mocked(asyncRequestToServer).mockImplementation(async (_method, endpoint) => {
            if (endpoint === "/api/userInfo") {
                return {
                    status: 200,
                    ok: true,
                    responseText: JSON.stringify({
                        userID: PUBLIC_ID,
                        userName: "GoServerUser",
                        minutesSaved: 10,
                        segmentCount: 2,
                        ignoredSegmentCount: 0,
                        viewCount: 20,
                        ignoredViewCount: 0,
                        warnings: 0,
                        warningReason: "",
                        reputation: 1,
                        vip: false,
                        lastSegmentID: SEG_UUID,
                        banned: false,
                        permissions: { sponsor: true },
                    }),
                };
            }
            if (endpoint === "/api/contributionStats") {
                return { status: 200, ok: true, responseText: JSON.stringify(extPayload) };
            }
            return { status: 404, ok: false, responseText: "" };
        });

        const data = await loadContributionDashboard(PUBLIC_ID, 2026, "https://example.invalid", false);
        expect(data.extendedStatus).toBe("available");
        expect(data.extended?.collectionStartedAt).toBeUndefined();
    });

    test("throws descriptive error when userInfo returns 503 or 429", async () => {
        jest.mocked(asyncRequestToServer).mockResolvedValue({
            status: 429,
            ok: false,
            responseText: "rate limited",
        });
        await expect(loadContributionDashboard(PUBLIC_ID, 2026, "https://example.invalid", false)).rejects.toThrow(
            "请求过于频繁"
        );
    });
});

describe("StandardPanels rendering", () => {
    test("renders NoServerSetup with settings links and local savings", () => {
        const host = render(<NoServerSetup localSkips={42} localMinutesSaved={12} />);
        expect(host.textContent).toContain("尚未配置后端服务器");
        expect(host.textContent).toContain("12 分钟");
        expect(host.textContent).toContain("42");
        expect(host.querySelector('a[href="../options/options.html#advanced"]')).not.toBeNull();
        expect(host.querySelector('a[href="../options/options.html#experiment"]')).not.toBeNull();
    });

    test("renders ProfileSummaryGrid, CategoryBreakdownPanel, and AccountStandingPanel", () => {
        const dashboardData = {
            fetchedAt: "2026-12-05T15:00:00Z",
            serverAddress: "https://example.invalid",
            isTestingServer: false,
            publicUserID: PUBLIC_ID,
            profile: {
                userID: PUBLIC_ID,
                userName: "Tester",
                minutesSaved: 90,
                segmentCount: 5,
                ignoredSegmentCount: 1,
                viewCount: 320,
                ignoredViewCount: 4,
                warnings: 1,
                warningReason: "precision",
                reputation: 4,
                vip: true,
                lastSegmentID: SEG_UUID,
                banned: false,
                permissions: { sponsor: true, intro: false },
            },
            breakdown: {
                userID: PUBLIC_ID,
                userName: "Tester",
                overallStats: { minutesSaved: 90, segmentCount: 5 },
                categoryCount: { sponsor: 4, intro: 1, outro: 0 },
                actionTypeCount: { skip: 5, mute: 0 },
            },
            latestSegment: {
                UUID: SEG_UUID,
                videoID: "BV1xx411c7mD",
                cid: "1",
                startTime: 60,
                endTime: 90,
                votes: 3,
                locked: false,
                timeSubmitted: 1700000000000,
                views: 15,
                category: "sponsor",
                actionType: "skip",
                hidden: false,
                shadowHidden: false,
            },
            capabilities: null,
            extended: null,
            extendedStatus: "disabled" as const,
            extendedMessage: "standard only",
        };

        const summary = render(
            <ProfileSummaryGrid data={dashboardData} localSkips={10} localMinutesSaved={2} />
        );
        expect(summary.textContent).toContain("320");
        expect(summary.textContent).toContain("1.5 小时");
        expect(summary.textContent).toContain("5");
        expect(summary.textContent).toContain("2 分钟");

        const cats = render(<CategoryBreakdownPanel breakdown={dashboardData.breakdown} />);
        expect(cats.textContent).toContain("赞助/恰饭");
        expect(cats.textContent).toContain("80%");
        expect(cats.textContent).not.toContain("片尾");

        const standing = render(
            <AccountStandingPanel
                profile={dashboardData.profile}
                latestSegment={dashboardData.latestSegment}
                showLatestSegment={true}
            />
        );
        expect(standing.textContent).toContain("BV1xx411c7mD");
        expect(standing.textContent).toContain("声望 4");
        expect(standing.textContent).toContain("precision");
        expect(standing.querySelectorAll(".perm-chip")).toHaveLength(2);
    });
});
