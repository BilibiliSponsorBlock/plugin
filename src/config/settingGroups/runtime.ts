import { BVID, CID, SponsorHideType, SponsorTime } from "../../types";
import type { HashedValue } from "../../utils/hash";
import { defineSettingGroup } from "./types";

export type VideoDownvotes = {
    segments: { uuid: HashedValue; hidden: SponsorHideType }[];
    lastAccess: number;
};

export interface RuntimeStorage {
    /* VideoID prefixes to UUID prefixes */
    downvotedSegments: Record<BVID & HashedValue, VideoDownvotes>;
    navigationApiAvailable: boolean;
    // Used when sync storage disabled
    alreadyInstalled: boolean;
    /* Contains unsubmitted segments that the user has created. */
    unsubmittedSegments: Record<string, SponsorTime[]>;
    // 未提交片段对应稿件的 CID 映射集合，用于跨上下文共享
    videoPageCidMap: Record<BVID, Record<string, CID>>;
}

/**
 * 只存在本地的运行数据：踩的缓存、未提交片段、导航能力探测等。
 * 这些不是用户能直接调的设置，放本地是为了不占同步配额、也不跨设备漂移。
 */
export const runtimeGroup = defineSettingGroup<object, RuntimeStorage>({
    id: "runtime",
    label: "本地运行数据",
    sync: {},
    local: {
        downvotedSegments: {},
        navigationApiAvailable: null,
        alreadyInstalled: false,
        unsubmittedSegments: {},
        videoPageCidMap: {},
    },
});
