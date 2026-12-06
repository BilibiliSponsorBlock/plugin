import { BVID, CID, SponsorHideType, SponsorTime } from "../../types";
import type { HashedValue } from "../../utils/hash";
import { ExtensionUpdateState, UpdateChannel, UpdateFrequency, normalizeUpdateFrequency } from "../extensionUpdate";
import { ExtensionUpdateNotices } from "../extensionUpdateNotice";
import { composeSettingGroup } from "./compose";
import { defineSettingGroup } from "./types";

// ───── extensionUpdate ─────

export interface ExtensionUpdateSettings {
    /** 只发布 stable 通道；读取时强制归一，避免旧版本写入的值残留 */
    extensionUpdateChannel: UpdateChannel;
    extensionUpdateFrequency: UpdateFrequency;
}

export interface ExtensionUpdateStorage {
    /** 最近一次检查更新的结果（版本、状态、发布时间） */
    extensionUpdate: ExtensionUpdateState;
    /** 已展示/忽略过的版本更新提示 */
    extensionUpdateNotices: ExtensionUpdateNotices;
}

const extensionUpdateDefaults = {
    extensionUpdateChannel: "stable" as UpdateChannel,
    extensionUpdateFrequency: "daily" as UpdateFrequency,
};

/** 插件自身的更新检查：检查频率同步，检查结果与提示记录只存本地。 */
export const extensionUpdateGroup = defineSettingGroup<ExtensionUpdateSettings, ExtensionUpdateStorage>({
    id: "extensionUpdate",
    label: "插件更新检查",
    sync: extensionUpdateDefaults,
    local: {
        extensionUpdate: { lastCheck: 0, status: "never", release: null },
        extensionUpdateNotices: {},
    },

    normalize(key, value) {
        if (key === "extensionUpdateChannel") return "stable";
        if (key === "extensionUpdateFrequency") return normalizeUpdateFrequency(value);
        return value;
    },

    serialize(key, value) {
        if (key === "extensionUpdateChannel") return "stable";
        if (key === "extensionUpdateFrequency") return normalizeUpdateFrequency(value);
        return value;
    },
});

// ───── experimental ─────

export interface ExperimentalSettings {
    allowExperiments: boolean;
    enableCache: boolean;
    lifecycleDebug: boolean;
    checkForUnlistedVideos: boolean;
    ytInfoPermissionGranted: boolean;
}

/** 实验性与诊断开关：缓存、后台生命周期日志、未列入视频检查等。 */
export const experimentalGroup = defineSettingGroup<ExperimentalSettings>({
    id: "experimental",
    label: "实验与诊断",
    sync: {
        allowExperiments: true,
        enableCache: true,
        lifecycleDebug: false,
        checkForUnlistedVideos: false,
        ytInfoPermissionGranted: false,
    },
    local: {},
});

// ───── runtime ─────

export type VideoDownvotes = {
    segments: { uuid: HashedValue; hidden: SponsorHideType }[];
    lastAccess: number;
};

export interface RuntimeStorage {
    /* VideoID prefixes to UUID prefixes */
    downvotedSegments: Record<BVID & HashedValue, VideoDownvotes>;
    navigationApiAvailable: boolean;
    // Used when sync storage disabled
    alreadyInstalled: boolean;
    /* Contains unsubmitted segments that the user has created. */
    unsubmittedSegments: Record<string, SponsorTime[]>;
    // 未提交片段对应稿件的 CID 映射集合，用于跨上下文共享
    videoPageCidMap: Record<BVID, Record<string, CID>>;
}

/**
 * 只存在本地的运行数据：踩的缓存、未提交片段、导航能力探测等。
 * 这些不是用户能直接调的设置，放本地是为了不占同步配额、也不跨设备漂移。
 */
export const runtimeGroup = defineSettingGroup<object, RuntimeStorage>({
    id: "runtime",
    label: "本地运行数据",
    sync: {},
    local: {
        downvotedSegments: {},
        navigationApiAvailable: null,
        alreadyInstalled: false,
        unsubmittedSegments: {},
        videoPageCidMap: {},
    },
});

/** 更新、实验与运行数据：由 extensionUpdate, experimental, runtime 几个功能模块合成。 */
export const systemSettingGroup = composeSettingGroup("system", "更新、实验与运行数据", [extensionUpdateGroup, experimentalGroup, runtimeGroup]);
