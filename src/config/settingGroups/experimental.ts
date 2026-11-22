import { defineSettingGroup } from "./types";

export interface ExperimentalSettings {
    allowExperiments: boolean;
    enableCache: boolean;
    lifecycleDebug: boolean;
    checkForUnlistedVideos: boolean;
    ytInfoPermissionGranted: boolean;
}

/** 实验性与诊断开关：缓存、后台生命周期日志、未列入视频检查等。 */
export const experimentalGroup = defineSettingGroup<ExperimentalSettings>({
    id: "experimental",
    label: "实验与诊断",
    sync: {
        allowExperiments: true,
        enableCache: true,
        lifecycleDebug: false,
        checkForUnlistedVideos: false,
        ytInfoPermissionGranted: false,
    },
    local: {},
});
