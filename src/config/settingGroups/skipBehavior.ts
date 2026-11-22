import { defineSettingGroup } from "./types";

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
