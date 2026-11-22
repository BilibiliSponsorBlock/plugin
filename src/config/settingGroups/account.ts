import { Category } from "../../types";
import { defineSettingGroup } from "./types";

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
