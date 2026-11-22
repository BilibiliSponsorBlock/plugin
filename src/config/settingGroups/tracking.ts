import { defineSettingGroup } from "./types";

export interface TrackingSettings {
    trackViewCount: boolean;
    trackViewCountInPrivate: boolean;
    trackDownvotes: boolean;
    trackDownvotesInPrivate: boolean;
}

/** 观看数与踩的统计上报开关；隐私相关，单独成组便于在「高级」页集中说明。 */
export const trackingGroup = defineSettingGroup<TrackingSettings>({
    id: "tracking",
    label: "统计上报",
    sync: {
        trackViewCount: true,
        trackViewCountInPrivate: true,
        trackDownvotes: true,
        trackDownvotesInPrivate: false,
    },
    local: {},
});
