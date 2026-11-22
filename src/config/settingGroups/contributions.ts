import { defineSettingGroup } from "./types";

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
