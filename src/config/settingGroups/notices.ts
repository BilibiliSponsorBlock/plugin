import { NoticeVisibilityMode } from "../../types";
import { defineSettingGroup } from "./types";

export interface NoticeSettings {
    dontShowNotice: boolean;
    noticeVisibilityMode: NoticeVisibilityMode;
    skipNoticeDuration: number;
    skipNoticeDurationBefore: number;
    advanceSkipNotice: boolean;
    audioNotificationOnSkip: boolean;
    skipSoundVolume: number;
    skipSoundFadeStart: number;
    showCategoryGuidelines: boolean;
    showShortcutPopover: boolean;
    showSegmentFailedToFetchWarning: boolean;
}

export interface NoticeStorage {
    // 自定义跳过提示音，name 用于设置页展示；null 表示使用内置 beep.ogg。
    // 放在 local 而非 sync，避免超出 chrome.storage.sync 单条 8KB 限额
    customSkipSound: { dataUrl: string; name: string } | null;
}

/** 跳过通知卡片的显示方式、倒计时、提示音与各类一次性提示。 */
export const noticesGroup = defineSettingGroup<NoticeSettings, NoticeStorage>({
    id: "notices",
    label: "跳过通知与提示",
    sync: {
        dontShowNotice: false,
        noticeVisibilityMode: NoticeVisibilityMode.FadedForAutoSkip,
        skipNoticeDuration: 4,
        skipNoticeDurationBefore: 3,
        advanceSkipNotice: false,
        audioNotificationOnSkip: false,
        skipSoundVolume: 0.1,
        skipSoundFadeStart: 1,
        showCategoryGuidelines: true,
        showShortcutPopover: true,
        showSegmentFailedToFetchWarning: true,
    },
    local: {
        customSkipSound: null,
    },
});
