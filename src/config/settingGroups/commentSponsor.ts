import { defineSettingGroup } from "./types";

export interface CommentSponsorSettings {
    commentSponsorBlock: boolean;
    commentSponsorReplyBlock: boolean;
}

/** 评论区广告识别开关。 */
export const commentSponsorGroup = defineSettingGroup<CommentSponsorSettings>({
    id: "commentSponsor",
    label: "评论区广告",
    sync: {
        commentSponsorBlock: true,
        commentSponsorReplyBlock: false,
    },
    local: {},
});
