import * as CompileConfig from "../../../config.json";
import { Category } from "../../types";
import { OfficialServers, ServerPreferences, migrateServerPreferences, normalizeServerPreferences } from "../officialServers";
import type { ServerNodeMetadata } from "../serverImport";
import { composeSettingGroup } from "./compose";
import { defineSettingGroup } from "./types";

// ───── account ─────

export interface Permission {
    canSubmit: boolean;
}

export interface AccountSettings {
    userID: string;
    isVip: boolean;
    permissions: Partial<Record<Category, Permission | boolean>>;
    minutesSaved: number;
    skipCount: number;
    sponsorTimesContributed: number;
    submissionCountSinceCategories: number; // 用于显示「阅读提交规范」提示的计数
}

/** 账号身份与本地累计统计；这些值由服务端或使用过程写入，设置页只读。 */
export const accountGroup = defineSettingGroup<AccountSettings>({
    id: "account",
    label: "账号与统计",
    sync: {
        userID: null,
        isVip: false,
        permissions: {},
        minutesSaved: 0,
        skipCount: 0,
        sponsorTimesContributed: 0,
        submissionCountSinceCategories: 0,
    },
    local: {},
});

// ───── server ─────

export interface ServerSettings {
    invidiousInstances: string[];
    serverAddress: string;
    mirrorServerAddresses: string[];
    serverPreferences: ServerPreferences;
    testingServer: boolean;
}

export interface ServerStorage {
    // 官方服务器节点列表由 OTA 下发，仅保存在本地
    officialServers: OfficialServers | null;
    serverMetadata: Record<string, ServerNodeMetadata>;
}

const serverDefaults = {
    invidiousInstances: ["invidious.snopyta.org"], // leave as default
    serverAddress: CompileConfig.serverAddress,
    mirrorServerAddresses: CompileConfig.mirrorServerAddresses,
    serverPreferences: {
        migratedFrom: "0.16.0" as const,
        primary: null,
        followOfficial: true,
        excludedIds: [],
        added: [],
    },
    testingServer: false,
};

/** 服务器地址、镜像与 Invidious 实例：决定请求发到哪。 */
export const serverGroup = defineSettingGroup<ServerSettings, ServerStorage>({
    id: "server",
    label: "服务器与镜像",
    sync: serverDefaults,
    local: {
        officialServers: null,
        serverMetadata: {},
    },

    normalize(key, value) {
        if (value === undefined) return value;
        if (key === "serverPreferences" && value !== null) return normalizeServerPreferences(value as ServerPreferences);
        return value;
    },

    migrate(config, context) {
        // v0.1.8 / v0.8.2 的旧默认服务器地址
        if (config["serverAddress"].includes("47.103.74.95")) {
            config["serverAddress"] = CompileConfig.serverAddress;
        }
        if (config["serverAddress"].includes("115.190.32.254")) {
            config["serverAddress"] = CompileConfig.serverAddress;
        }

        // 服务器偏好在 0.16.0 引入；只有用户从没存过偏好时，才从旧的地址字段推导一次
        if (!context.initialSyncKeys.has("serverPreferences") || !config["serverPreferences"]) {
            config["serverPreferences"] = migrateServerPreferences(
                config["serverAddress"],
                config["mirrorServerAddresses"],
                context.initialSyncKeys.has("mirrorServerAddresses")
            );
        }
    },
});

// ───── tracking ─────

export interface TrackingSettings {
    trackViewCount: boolean;
    trackViewCountInPrivate: boolean;
    trackDownvotes: boolean;
    trackDownvotesInPrivate: boolean;
}

/** 观看数与踩的统计上报开关；隐私相关，单独成组便于在「高级」页集中说明。 */
export const trackingGroup = defineSettingGroup<TrackingSettings>({
    id: "tracking",
    label: "统计上报",
    sync: {
        trackViewCount: true,
        trackViewCountInPrivate: true,
        trackDownvotes: true,
        trackDownvotesInPrivate: false,
    },
    local: {},
});

// ───── contributions ─────

export interface ContributionsStorage {
    /** 弹窗里的贡献日历入口是否已读：读过就不再显示「新」标记 */
    contributionCalendarNewDismissed: boolean;
}

/**
 * 贡献统计页面的界面状态。
 *
 * 0.18.0 新增的贡献日历是一个独立页面；这里只保存「新功能标记已读」这类本地状态，
 * 统计数字本身来自服务端，不落同步存储。
 */
export const contributionsGroup = defineSettingGroup<object, ContributionsStorage>({
    id: "contributions",
    label: "贡献统计",
    sync: {},
    local: {
        contributionCalendarNewDismissed: false,
    },
});

/** 账号与服务：由 account, server, tracking, contributions 几个功能模块合成。 */
export const accountSettingGroup = composeSettingGroup("account", "账号与服务", [accountGroup, serverGroup, trackingGroup, contributionsGroup]);
