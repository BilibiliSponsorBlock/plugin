import { clampNumber, truncateText } from "./helpers";
import { defineSettingGroup } from "./types";

export interface CommentSponsorSettings {
    commentSponsorBlock: boolean;
    commentSponsorReplyBlock: boolean;
    /** 疑似 AICG 的判定阈值；处理方式由 dynamicSponsorSelections 的 dynamicSponsor_aicg 决定 */
    commentAicgThreshold: number;
    /** 短于该长度的评论不做结构类检测 */
    commentAicgMinLength: number;
    /** 在标签上显示命中的检测特征，便于用户判断 */
    commentAicgDebug: boolean;
    /**
     * 用户自定义正则（每行一条）：命中的评论直接按该类别处理方式标记。
     * 这是显式教学——用户比通用规则更了解自己评论区的黑话。
     */
    commentAicgCustomRules: string;
}

const defaults = {
    commentSponsorBlock: true,
    commentSponsorReplyBlock: false,
    commentAicgThreshold: 0.55,
    commentAicgMinLength: 12,
    commentAicgDebug: false,
    commentAicgCustomRules: "",
};

/**
 * 评论区广告与疑似 AICG 评论的识别参数。
 *
 * 自定义正则是单段文本、按 4000 字符截断，写满汉字约 12KB，
 * 会越过 chrome.storage.sync 的单项上限，所以在这个组里声明分片。
 */
export const commentSponsorGroup = defineSettingGroup<CommentSponsorSettings>({
    id: "commentSponsor",
    label: "评论区广告与 AICG",
    sync: defaults,
    local: {},

    sharded: {
        commentAicgCustomRules: "string",
    },

    // 设置页的 number 输入读回的是字符串，读入时统一转成数字，
    // 让内存值、存储值和导出文件里的类型保持一致。
    numbers: ["commentAicgThreshold", "commentAicgMinLength"],

    migrate(config) {
        // 阈值与最短长度只接受范围内的数字；处理方式走类别表里的 dynamicSponsor_aicg 行。
        clampNumber(config, "commentAicgThreshold", defaults.commentAicgThreshold, { min: 0, max: 1 });
        clampNumber(config, "commentAicgMinLength", defaults.commentAicgMinLength, { min: 0 });
        // 自定义正则总量设上限，防止异常大的值把存储和每次扫描都拖垮。
        truncateText(config, "commentAicgCustomRules", 4000, defaults.commentAicgCustomRules);
    },
});
