import {
    ExtensionUpdateState,
    UpdateChannel,
    UpdateFrequency,
    normalizeUpdateFrequency,
} from "../extensionUpdate";
import { ExtensionUpdateNotices } from "../extensionUpdateNotice";
import { defineSettingGroup } from "./types";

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

const defaults = {
    extensionUpdateChannel: "stable" as UpdateChannel,
    extensionUpdateFrequency: "daily" as UpdateFrequency,
};

/** 插件自身的更新检查：检查频率同步，检查结果与提示记录只存本地。 */
export const extensionUpdateGroup = defineSettingGroup<ExtensionUpdateSettings, ExtensionUpdateStorage>({
    id: "extensionUpdate",
    label: "插件更新检查",
    sync: defaults,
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
