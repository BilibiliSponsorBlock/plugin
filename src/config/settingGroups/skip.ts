import { UploaderSkipRule } from "../../types";
import { SkipRulesNotice, SkipRulesRollout, migrateSkipRulesRollout } from "../skipRulesRollout";
import { composeSettingGroup } from "./compose";
import { defineSettingGroup } from "./types";

// ───── skipEngine ─────

export type SkipEngineMode = "legacy" | "shadow" | "rules";

export interface SkipEngineSettings {
    skipEngineMode: SkipEngineMode;
    skipRulesRollout: SkipRulesRollout;
    skipRulesNotice: SkipRulesNotice;
}

/** 跳过引擎的选择与灰度状态。引擎本身的行为参数在 skipBehavior 组。 */
export const skipEngineGroup = defineSettingGroup<SkipEngineSettings>({
    id: "skipEngine",
    label: "跳过引擎与规则灰度",
    sync: {
        skipEngineMode: "legacy",
        skipRulesRollout: "pending",
        skipRulesNotice: "unseen",
    },
    local: {},
    migrate(config, context) {
        // 灰度判定会读账号的 userID 与界面组的弹窗开关，见 migrateSkipRulesRollout 的入参。
        migrateSkipRulesRollout(config as unknown as Parameters<typeof migrateSkipRulesRollout>[0], context.initialSyncKeys);
    },
});

// ───── uploaderSkip ─────

export interface UploaderSkipStorage {
    /** 按 UP 主跳过片头的本地规则：只对当前浏览器生效，不跟随同步账号漂移 */
    uploaderSkipRules: UploaderSkipRule[];
}

/** 「按 UP 主跳过片头」的规则列表（本地存储）。 */
export const uploaderSkipGroup = defineSettingGroup<object, UploaderSkipStorage>({
    id: "uploaderSkip",
    label: "按 UP 主跳过片头",
    sync: {},
    local: {
        uploaderSkipRules: [],
    },
});

// ───── skipBehavior ─────

export type ResumeAction = "continue" | "manual";

export interface SkipBehaviorSettings {
    disableSkipping: boolean;
    enableSpeedUp: boolean;
    speedUpPlaybackRate: number;
    skipResumeAction: ResumeAction;
    speedUpResumeAction: ResumeAction;
    skipOnSeekToSegment: boolean;
    previewIncludeOtherSegments: boolean;
    minDuration: number;
    manualSkipOnFullVideo: boolean;
    fullVideoSegments: boolean;
    autoSkipOnMusicVideos: boolean;
    muteSegments: boolean;
    showTimeWithSkips: boolean;
}

/** 跳过/快进本身的行为参数：是否跳过、命中后的动作、时长门槛与整段视频处理。 */
export const skipBehaviorGroup = defineSettingGroup<SkipBehaviorSettings>({
    id: "skipBehavior",
    label: "跳过行为与快进",
    sync: {
        disableSkipping: false,
        enableSpeedUp: false,
        speedUpPlaybackRate: 2,
        skipResumeAction: "continue",
        speedUpResumeAction: "continue",
        skipOnSeekToSegment: false,
        previewIncludeOtherSegments: false,
        minDuration: 0,
        manualSkipOnFullVideo: false,
        fullVideoSegments: true,
        autoSkipOnMusicVideos: false,
        muteSegments: true,
        showTimeWithSkips: true,
    },
    local: {},
});

/** 跳过引擎与行为：由 skipEngine, uploaderSkip, skipBehavior 几个功能模块合成。 */
export const skipSettingGroup = composeSettingGroup("skip", "跳过引擎与行为", [skipEngineGroup, uploaderSkipGroup, skipBehaviorGroup]);
