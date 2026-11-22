import { UploaderSkipRule } from "../../types";
import { defineSettingGroup } from "./types";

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
