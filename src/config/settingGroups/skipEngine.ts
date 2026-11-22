import { migrateSkipRulesRollout, SkipRulesNotice, SkipRulesRollout } from "../skipRulesRollout";
import { defineSettingGroup } from "./types";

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
