import { defineSettingGroup } from "./types";

export interface DanmakuSettings {
    enableClickableTimeDanmaku: boolean;
    enableDanmakuSkip: boolean;
    enableAutoSkipDanmakuSkip: boolean;
    enableMenuDanmakuSkip: boolean;
    danmakuOffsetMatchingRegexPattern: string;
    checkTimeDanmakuSkip: boolean;
}

const defaults = {
    enableClickableTimeDanmaku: false,
    enableDanmakuSkip: false,
    enableAutoSkipDanmakuSkip: false,
    enableMenuDanmakuSkip: false,
    danmakuOffsetMatchingRegexPattern: "(?:^|(右|右滑|按|右下|右向|右方向|→|⇒|⇢|⇨|⮕|🡆|🠺|🠾|🢒|👉))(\\d+)(下|次)?",
    checkTimeDanmakuSkip: true,
};

/** 时间点弹幕（"空降"）相关的识别与跳过开关。 */
export const danmakuGroup = defineSettingGroup<DanmakuSettings>({
    id: "danmaku",
    label: "弹幕时间点",
    sync: defaults,
    local: {},

    legacyKeys: {
        // "danmakuRegexPattern" 在 0.6.0 被拆分后移除
        danmakuRegexPattern: "drop",
        // "danmakuTimeMatchingRegexPattern" 在 0.6.1 移除
        danmakuTimeMatchingRegexPattern: "drop",
    },

    migrate(config) {
        // 0.6.0 的默认表达式末尾要求匹配到行尾，升级后换成当前默认值
        const legacyDefaults = [
            "(?:^|(右|右滑|按|右下|右向|右方向|→|⇒|⇢|⇨|⮕|🡆|🠺|🠾|🢒|👉))(\\d+)(下|次)?$",
        ];
        if (legacyDefaults.includes(config["danmakuOffsetMatchingRegexPattern"])) {
            config["danmakuOffsetMatchingRegexPattern"] = defaults.danmakuOffsetMatchingRegexPattern;
        }
    },
});
