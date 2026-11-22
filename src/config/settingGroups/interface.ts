import { defineSettingGroup } from "./types";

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
