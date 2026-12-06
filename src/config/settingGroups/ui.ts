import { NoticeVisibilityMode } from "../../types";
import { Keybind, keybindEquals } from "../config";
import { composeSettingGroup } from "./compose";
import { defineSettingGroup } from "./types";

// ───── notices ─────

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

// ───── interface ─────

export interface InterfaceSettings {
    hideVideoPlayerControls: boolean;
    hideInfoButtonPlayerControls: boolean;
    hideDeleteButtonPlayerControls: boolean;
    hideUploadButtonPlayerControls: boolean;
    hideSkipButtonPlayerControls: boolean;
    autoHideInfoButton: boolean;
    allowScrollingToEdit: boolean;
    showPortVideoButton: boolean;
    showPreviewYoutubeButton: boolean;
    showChapterInfoMessage: boolean;
    showSegmentNameInChapterBar: boolean;
    useVirtualTime: boolean;
    renderSegmentsAsChapters: boolean;
    scrollToEditTimeUpdate: boolean;
    showNewIcon: boolean;
    darkMode: boolean;
    cleanPopup: boolean;
    showNewFeaturePopups: boolean;
    hideDiscordLink: boolean;
    hideDiscordLaunches: number;
}

/** 播放器内控件、章节栏、弹窗与整体外观（暗色模式、赞助入口等）。 */
export const interfaceGroup = defineSettingGroup<InterfaceSettings>({
    id: "interface",
    label: "播放器与界面",
    sync: {
        hideVideoPlayerControls: false,
        hideInfoButtonPlayerControls: false,
        hideDeleteButtonPlayerControls: false,
        hideUploadButtonPlayerControls: false,
        hideSkipButtonPlayerControls: false,
        autoHideInfoButton: true,
        allowScrollingToEdit: true,
        showPortVideoButton: true,
        showPreviewYoutubeButton: true,
        showChapterInfoMessage: true,
        showSegmentNameInChapterBar: true,
        useVirtualTime: true,
        renderSegmentsAsChapters: false,
        scrollToEditTimeUpdate: false, // false means the tooltip will be shown
        showNewIcon: true,
        darkMode: true,
        cleanPopup: false,
        showNewFeaturePopups: true,
        hideDiscordLink: false,
        hideDiscordLaunches: 0,
    },
    local: {},
});

// ───── keybinds ─────

export interface KeybindSettings {
    skipKeybind: Keybind;
    skipToHighlightKeybind: Keybind;
    startSponsorKeybind: Keybind;
    submitKeybind: Keybind;
    actuallySubmitKeybind: Keybind;
    previewKeybind: Keybind;
    nextFrameKeybind: Keybind;
    previousFrameKeybind: Keybind;
    closeSkipNoticeKeybind: Keybind;
}

/**
 * Default keybinds should not set "code" as that's gonna be different based on the user's locale. They should also only use EITHER ctrl OR alt modifiers (or none).
 * Using ctrl+alt, or shift may produce a different character that we will not be able to recognize in different locales.
 * The exception for shift is letters, where it only capitalizes. So shift+A is fine, but shift+1 isn't.
 * Don't forget to add the new keybind to the checks in "KeybindDialogComponent.isKeybindAvailable()" and in "migrateOldFormats()"!
 */
export const keybindsGroup = defineSettingGroup<KeybindSettings>({
    id: "keybinds",
    label: "快捷键",
    sync: {
        skipKeybind: { key: "Enter" },
        skipToHighlightKeybind: { key: "Enter", ctrl: true },
        startSponsorKeybind: { key: ";" },
        submitKeybind: { key: "'" },
        actuallySubmitKeybind: { key: "'", ctrl: true },
        previewKeybind: { key: ";", ctrl: true },
        nextFrameKeybind: { key: "." },
        previousFrameKeybind: { key: "," },
        closeSkipNoticeKeybind: { key: "Backspace" },
    },
    local: {},

    migrate(config) {
        // 老版本允许把同一个快捷键绑给多个动作；按「越新的绑定越有效」解绑重复项。
        const keybindKeys = ["skipKeybind", "startSponsorKeybind", "submitKeybind"];
        for (let i = keybindKeys.length - 1; i >= 0; i--) {
            for (let j = 0; j < keybindKeys.length; j++) {
                if (i == j) continue;
                if (keybindEquals(config[keybindKeys[i]], config[keybindKeys[j]])) config[keybindKeys[i]] = null;
            }
        }
    },
});

/** 界面、提示与快捷键：由 notices, interface, keybinds 几个功能模块合成。 */
export const uiSettingGroup = composeSettingGroup("ui", "界面、提示与快捷键", [noticesGroup, interfaceGroup, keybindsGroup]);
