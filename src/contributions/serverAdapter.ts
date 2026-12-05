import { asyncRequestToServer } from "../requests/requests";
import { FetchResponse } from "../requests/type/requestType";
import { ct } from "./i18n";
import { ContributionStats, isContributionStats } from "./model";

export interface UserProfileInfo {
    userID: string;
    userName: string;
    minutesSaved: number;
    segmentCount: number;
    ignoredSegmentCount: number;
    viewCount: number;
    ignoredViewCount: number;
    warnings: number;
    warningReason: string;
    reputation: number;
    vip: boolean;
    lastSegmentID: string | null;
    banned: boolean;
    permissions: Record<string, boolean>;
}

export interface UserStatsBreakdown {
    userID: string;
    userName: string;
    overallStats: {
        minutesSaved: number;
        segmentCount: number;
    };
    categoryCount: Record<string, number>;
    actionTypeCount: Record<string, number>;
}

export interface SegmentDetail {
    UUID: string;
    videoID: string;
    cid: string;
    startTime: number;
    endTime: number;
    votes: number;
    locked: boolean;
    timeSubmitted: number;
    views: number;
    category: string;
    actionType: string;
    hidden: boolean;
    shadowHidden: boolean;
}

export interface ServerCapabilitiesInfo {
    apiVersion: number;
    role: string;
    readOnly: boolean;
    writePolicy: string;
    dataSource: string;
    heartbeat?: {
        updatedAt: string;
        ageSeconds: number;
        stale: boolean;
    };
}

export type ExtendedStatsStatus = "available" | "disabled" | "unsupported" | "error";

export interface ContributionDashboardData {
    fetchedAt: string;
    serverAddress: string;
    isTestingServer: boolean;
    publicUserID: string;
    profile: UserProfileInfo;
    breakdown: UserStatsBreakdown | null;
    latestSegment: SegmentDetail | null;
    capabilities: ServerCapabilitiesInfo | null;
    extended: ContributionStats | null;
    extendedStatus: ExtendedStatsStatus;
    extendedMessage: string;
}

export const USER_INFO_VALUES = [
    "userID",
    "userName",
    "minutesSaved",
    "segmentCount",
    "ignoredSegmentCount",
    "viewCount",
    "ignoredViewCount",
    "warnings",
    "warningReason",
    "reputation",
    "vip",
    "lastSegmentID",
    "banned",
    "permissions",
];

const SEGMENT_UUID_PATTERN = /^[a-f0-9]{65}$/;

const isRecord = (v: unknown): v is Record<string, unknown> =>
    typeof v === "object" && v !== null && !Array.isArray(v);

const finiteNumber = (v: unknown, fallback: number | null = null): number | null => {
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && v.trim() !== "") {
        const parsed = Number(v);
        if (Number.isFinite(parsed)) return parsed;
    }
    return fallback;
};

const nonNegNumber = (v: unknown, fallback = 0): number => {
    const parsed = finiteNumber(v);
    return parsed !== null && parsed >= 0 ? parsed : fallback;
};

const stringValue = (v: unknown, maxLen = 512, fallback = ""): string =>
    typeof v === "string" ? v.slice(0, maxLen) : fallback;

const parseJsonSafe = (raw: string): unknown => {
    try {
        return JSON.parse(raw);
    } catch {
        return null;
    }
};

function parseCountMap(value: unknown): Record<string, number> {
    if (!isRecord(value)) return {};
    const out: Record<string, number> = {};
    for (const [key, raw] of Object.entries(value)) {
        const n = finiteNumber(raw);
        if (n !== null && n >= 0) {
            out[key] = n;
        }
    }
    return out;
}

export function parseUserProfileInfo(value: unknown): UserProfileInfo | null {
    if (!isRecord(value)) return null;
    if (typeof value.userID !== "string" || typeof value.userName !== "string") return null;

    const permissions: Record<string, boolean> = {};
    if (isRecord(value.permissions)) {
        for (const [k, v] of Object.entries(value.permissions)) {
            if (typeof v === "boolean") permissions[k] = v;
        }
    }

    const lastSegmentID =
        typeof value.lastSegmentID === "string" && value.lastSegmentID.trim() !== ""
            ? value.lastSegmentID.trim()
            : null;

    return {
        userID: value.userID,
        userName: value.userName.slice(0, 512),
        minutesSaved: nonNegNumber(value.minutesSaved, 0),
        segmentCount: Math.trunc(nonNegNumber(value.segmentCount, 0)),
        ignoredSegmentCount: Math.trunc(nonNegNumber(value.ignoredSegmentCount, 0)),
        viewCount: nonNegNumber(value.viewCount, 0),
        ignoredViewCount: nonNegNumber(value.ignoredViewCount, 0),
        warnings: Math.trunc(nonNegNumber(value.warnings, 0)),
        warningReason: stringValue(value.warningReason, 512, ""),
        reputation: finiteNumber(value.reputation, 0) ?? 0,
        vip: Boolean(value.vip),
        lastSegmentID,
        banned: Boolean(value.banned),
        permissions,
    };
}

export function parseUserStatsBreakdown(value: unknown): UserStatsBreakdown | null {
    if (!isRecord(value) || typeof value.userID !== "string") return null;
    if (!isRecord(value.overallStats)) return null;

    return {
        userID: value.userID,
        userName: stringValue(value.userName, 512, value.userID),
        overallStats: {
            minutesSaved: nonNegNumber(value.overallStats.minutesSaved, 0),
            segmentCount: Math.trunc(nonNegNumber(value.overallStats.segmentCount, 0)),
        },
        categoryCount: parseCountMap(value.categoryCount),
        actionTypeCount: parseCountMap(value.actionTypeCount),
    };
}

export function parseSegmentDetail(value: unknown): SegmentDetail | null {
    const raw = Array.isArray(value) ? value[0] : value;
    if (!isRecord(raw)) return null;
    if (typeof raw.UUID !== "string" || typeof raw.videoID !== "string") return null;
    const startTime = finiteNumber(raw.startTime);
    const endTime = finiteNumber(raw.endTime);
    if (startTime === null || startTime < 0 || endTime === null || endTime < startTime) return null;

    return {
        UUID: raw.UUID,
        videoID: raw.videoID,
        cid: stringValue(raw.cid, 128, ""),
        startTime,
        endTime,
        votes: Math.trunc(finiteNumber(raw.votes, 0) ?? 0),
        locked: Boolean(raw.locked),
        timeSubmitted: nonNegNumber(raw.timeSubmitted, 0),
        views: nonNegNumber(raw.views, 0),
        category: stringValue(raw.category, 100, "sponsor"),
        actionType: stringValue(raw.actionType, 30, "skip"),
        hidden: Boolean(raw.hidden),
        shadowHidden: Boolean(raw.shadowHidden),
    };
}

export function parseServerCapabilities(value: unknown): ServerCapabilitiesInfo | null {
    if (!isRecord(value)) return null;
    const apiVersion = finiteNumber(value.apiVersion);
    if (apiVersion === null) return null;

    let heartbeat: ServerCapabilitiesInfo["heartbeat"];
    if (isRecord(value.heartbeat) && typeof value.heartbeat.updatedAt === "string") {
        heartbeat = {
            updatedAt: value.heartbeat.updatedAt,
            ageSeconds: nonNegNumber(value.heartbeat.ageSeconds, 0),
            stale: Boolean(value.heartbeat.stale),
        };
    }

    return {
        apiVersion,
        role: stringValue(value.role, 64, "primary"),
        readOnly: Boolean(value.readOnly),
        writePolicy: stringValue(value.writePolicy, 64, "local"),
        dataSource: stringValue(value.dataSource, 64, "authoritative"),
        heartbeat,
    };
}

function userInfoErrorMessage(status: number): string {
    if (status === 429) {
        return ct("contribRateLimited", "请求过于频繁，请稍后重试。");
    }
    if (status === 503) {
        return ct("contribServerUnavailable", "统计服务暂不可用，请稍后重试。");
    }
    if (status === 404) {
        return ct("contribUnsupported", "当前服务器尚未支持“我的贡献”。");
    }
    if (status <= 0) {
        return ct("contribNetworkError", "网络连接失败，请稍后重试。");
    }
    return ct("contribFetchFailed", "暂时无法读取贡献数据，请稍后重试。");
}

function extractSettledResponse(result: PromiseSettledResult<FetchResponse>): FetchResponse | null {
    return result.status === "fulfilled" ? result.value : null;
}

export async function loadContributionDashboard(
    publicUserID: string,
    year: number,
    serverAddress: string,
    isTestingServer: boolean
): Promise<ContributionDashboardData> {
    const [userInfoRes, userStatsRes, contributionStatsRes, capabilitiesRes] = await Promise.allSettled([
        asyncRequestToServer("GET", "/api/userInfo", {
            publicUserID,
            values: USER_INFO_VALUES,
        }),
        asyncRequestToServer("GET", "/api/userStats", {
            publicUserID,
            fetchCategoryStats: true,
            fetchActionTypeStats: true,
        }),
        asyncRequestToServer("GET", "/api/contributionStats", { publicUserID, year }),
        asyncRequestToServer("GET", "/api/capabilities"),
    ]);

    const userInfo = extractSettledResponse(userInfoRes);
    if (!userInfo) {
        if (userInfoRes.status === "rejected" && userInfoRes.reason instanceof Error && userInfoRes.reason.message) {
            throw userInfoRes.reason;
        }
        throw new Error(ct("contribNetworkError", "网络连接失败，请稍后重试。"));
    }
    if (userInfo.status !== 200) {
        throw new Error(userInfoErrorMessage(userInfo.status));
    }

    const profile = parseUserProfileInfo(parseJsonSafe(userInfo.responseText));
    if (!profile) {
        throw new Error(ct("contribInvalidFormat", "服务器返回的数据格式不正确。"));
    }

    const userStats = extractSettledResponse(userStatsRes);
    const breakdown =
        userStats?.status === 200 ? parseUserStatsBreakdown(parseJsonSafe(userStats.responseText)) : null;

    const caps = extractSettledResponse(capabilitiesRes);
    const capabilities = caps?.status === 200 ? parseServerCapabilities(parseJsonSafe(caps.responseText)) : null;

    let extended: ContributionStats | null = null;
    let extendedStatus: ExtendedStatsStatus = "error";
    let extendedMessage = "";

    const extResponse = extractSettledResponse(contributionStatsRes);
    if (extResponse?.status === 200) {
        const parsedExt = parseJsonSafe(extResponse.responseText);
        if (isContributionStats(parsedExt, publicUserID, year)) {
            extended = parsedExt;
            extendedStatus = "available";
        } else {
            extendedStatus = "error";
            extendedMessage = ct("contribInvalidFormat", "服务器返回的数据格式不正确。");
        }
    } else if (extResponse?.status === 503) {
        const body = parseJsonSafe(extResponse.responseText);
        if (isRecord(body) && body.error === "contribution_stats_unavailable") {
            extendedStatus = "disabled";
            extendedMessage = ct(
                "contribExtendedNoticeDisabled",
                "当前服务器仅开启基础贡献统计（/api/userInfo、/api/userStats），未启用每日趋势、日历热力图与社区排行榜（/api/contributionStats 未开启）。"
            );
        } else {
            extendedStatus = "error";
            extendedMessage = ct("contribServerUnavailable", "统计服务暂不可用，请稍后重试。");
        }
    } else if (extResponse?.status === 404) {
        extendedStatus = "unsupported";
        extendedMessage = ct(
            "contribExtendedNoticeUnsupported",
            "当前服务器版本不支持扩展统计接口，已自动展示标准贡献与分类统计。"
        );
    } else {
        extendedStatus = "error";
        extendedMessage = extResponse
            ? userInfoErrorMessage(extResponse.status)
            : ct("contribNetworkError", "网络连接失败，请稍后重试。");
    }

    let latestSegment: SegmentDetail | null = null;
    if (!extended && profile.lastSegmentID && SEGMENT_UUID_PATTERN.test(profile.lastSegmentID)) {
        try {
            const segRes = await asyncRequestToServer("GET", "/api/segmentInfo", {
                UUID: profile.lastSegmentID,
            });
            if (segRes.status === 200) {
                latestSegment = parseSegmentDetail(parseJsonSafe(segRes.responseText));
            }
        } catch {
            latestSegment = null;
        }
    }

    return {
        fetchedAt: new Date().toISOString(),
        serverAddress,
        isTestingServer,
        publicUserID,
        profile,
        breakdown,
        latestSegment,
        capabilities,
        extended,
        extendedStatus,
        extendedMessage,
    };
}
