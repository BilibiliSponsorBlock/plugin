import * as shippedSponsorRegexConfig from "../../../ota/sponsorRegex.json";
import { Category, DynamicSponsorOption, DynamicSponsorSelection, PreviewBarOption } from "../../types";
import { DynamicSponsorRegexRule, sanitizeSponsorRegexFlags, splitLegacySponsorPattern, splitTopLevelAlternatives, stripEmptySponsorAlternatives, todaySponsorRuleDate } from "../../utils/sponsorRegex";
import { RuntimeColors, decodeDynamicSponsorColors, encodeDynamicSponsorColors } from "../categoryColors";
import type { SponsorRegexRemoteConfig } from "../sponsorRegexOTA";
import { composeSettingGroup } from "./compose";
import { defineSettingGroup } from "./types";

// ───── danmaku ─────

export interface DanmakuSettings {
    enableClickableTimeDanmaku: boolean;
    enableDanmakuSkip: boolean;
    enableAutoSkipDanmakuSkip: boolean;
    enableMenuDanmakuSkip: boolean;
    danmakuOffsetMatchingRegexPattern: string;
    checkTimeDanmakuSkip: boolean;
}

const danmakuDefaults = {
    enableClickableTimeDanmaku: false,
    enableDanmakuSkip: false,
    enableAutoSkipDanmakuSkip: false,
    enableMenuDanmakuSkip: false,
    danmakuOffsetMatchingRegexPattern: "(?:^|(右|右滑|按|右下|右向|右方向|→|⇒|⇢|⇨|⮕|🡆|🠺|🠾|🢒|👉))(\\d+)(下|次)?",
    checkTimeDanmakuSkip: true,
};

/** 时间点弹幕（"空降"）相关的识别与跳过开关。 */
export const danmakuGroup = defineSettingGroup<DanmakuSettings>({
    id: "danmaku",
    label: "弹幕时间点",
    sync: danmakuDefaults,
    local: {},

    legacyKeys: {
        // "danmakuRegexPattern" 在 0.6.0 被拆分后移除
        danmakuRegexPattern: "drop",
        // "danmakuTimeMatchingRegexPattern" 在 0.6.1 移除
        danmakuTimeMatchingRegexPattern: "drop",
    },

    migrate(config) {
        // 0.6.0 的默认表达式末尾要求匹配到行尾，升级后换成当前默认值
        const legacyDefaults = [
            "(?:^|(右|右滑|按|右下|右向|右方向|→|⇒|⇢|⇨|⮕|🡆|🠺|🠾|🢒|👉))(\\d+)(下|次)?$",
        ];
        if (legacyDefaults.includes(config["danmakuOffsetMatchingRegexPattern"])) {
            config["danmakuOffsetMatchingRegexPattern"] = danmakuDefaults.danmakuOffsetMatchingRegexPattern;
        }
    },
});

// ───── dynamicSponsor ─────

export interface DynamicSponsorSettings {
    dynamicAndCommentSponsorWhitelistedChannels: boolean;
    dynamicAndCommentSponsorBlocker: boolean;
    /** 用户改动过的词条（改过的内置词条 + 自建词条），生效时优先于默认词条 */
    dynamicAndCommentSponsorRegexUserRules: DynamicSponsorRegexRule[];
    dynamicAndCommentSponsorRegexFlags: string;
    dynamicAndCommentSponsorRegexPatternKeywordNumber: number;
    dynamicSponsorBlock: boolean;
    dynamicSponsorBlockerDebug: boolean;
    dynamicSpaceSponsorBlocker: boolean;
    // 动态主页 / 评论区贴片广告
    dynamicSponsorSelections: DynamicSponsorSelection[];
    dynamicSponsorTypes: {
        "dynamicSponsor_sponsor": PreviewBarOption;
        "dynamicSponsor_forward_sponsor": PreviewBarOption;
        "dynamicSponsor_suspicion_sponsor": PreviewBarOption;
    };
}

export interface DynamicSponsorStorage {
    // 已应用的 OTA 默认规则快照，仅保存在本地；null 时使用随包规则。
    sponsorRegexRemoteConfig: SponsorRegexRemoteConfig | null;
    // 上次 OTA 检查开始时间，单位为毫秒；用于跨后台生命周期节流。
    lastSponsorRegexConfigCheck: number;
    // 检查开始前置为 true，成功后清除；后台中断也按失败间隔重试。
    lastSponsorRegexConfigCheckFailed: boolean;
}

const dynamicSponsorDefaults = {
    dynamicAndCommentSponsorWhitelistedChannels: false,
    dynamicAndCommentSponsorBlocker: false,
    dynamicAndCommentSponsorRegexUserRules: [],
    dynamicAndCommentSponsorRegexFlags: "gi",
    dynamicAndCommentSponsorRegexPatternKeywordNumber: 1,
    dynamicSponsorBlock: true,
    dynamicSponsorBlockerDebug: false,
    dynamicSpaceSponsorBlocker: false,
    dynamicSponsorSelections: [
        {
            name: "dynamicSponsor_sponsor" as Category,
            option: DynamicSponsorOption.Hide,
        },
        {
            name: "dynamicSponsor_forward_sponsor" as Category,
            option: DynamicSponsorOption.Hide,
        },
        {
            name: "dynamicSponsor_suspicion_sponsor" as Category,
            option: DynamicSponsorOption.Disabled,
        },
    ],
    dynamicSponsorTypes: {
        dynamicSponsor_sponsor: {
            color: "#007800",
            opacity: "0.7",
        },
        dynamicSponsor_forward_sponsor: {
            color: "#bfbf35",
            opacity: "0.7",
        },
        dynamicSponsor_suspicion_sponsor: {
            color: "#a6634a",
            opacity: "0.7",
        },
    },
};

/** 用于识别旧配置中的默认分支；修改当前规则时仍需保留这些已发布值。 */
const legacyDefaultSponsorRegexPatterns = [
    // 0.7.4
    "(618|11(?!1).11|双(11|十一|12|十二))|恰(?:个|了|到)?饭|((领(?:取)?|抢|有)(?:神|优惠)?券|券后)|(淘宝|京东|拼多多)搜索|(点(?:击)|戳|来|我)评论区(?:置顶)|(立即|蓝链)(?:购买|下单)|满\\d+|(大促|促销)|折扣|特价|秒杀|广告|低至|热卖|抢购|新品|豪礼|赠品",
    // 0.8.1
    "(618|11(?!1).11|双(11|十一|12|十二))|(恰|接)(?:个|了|到)?(饭|广)|((?:领(?:取|张)?|抢|有)(?:神|优惠)?(券|卷)|券后|卷后)|(淘宝|京东|拼多多)搜索|(点(?:击)|戳|来|我)评论区(?:置顶)|(立即|蓝链)(?:购买|下单)|满\\d+|(大促|促销)|折扣|特价|秒杀|广告|低至|热卖|抢购|新品|豪礼|赠品|同款",
    // 0.11.1
    "/(618|11(?!1).11|双(?:11|十一|12|十二)|女神节)|恰(?:个|了|到)?饭|金主|(?:评论区)?(?:领(?:取|张|到)?|抢|有|送|得)(?:我的)?(?:神|优惠|红包|折扣|福利|无门槛|隐藏|秘密|专属|(?:超)?大(?:额)?|额外)*(?:券|卷|劵|q(?:uan)?)?(?:后|到手|价|使用|下单)?|(?:优惠|(?:券|卷|劵)后|到手|促销|活动|神)价|(?:淘宝|tb|京东|jd|狗东|拼多多|pdd|天猫|tmall)搜索|(?:随(便|时)|任意)(?:退|退货|换货)|(?:免费|无偿)(?:换(?:个)?新|替换|更换)(?:商品|物品)?|(?:点(?:击)?|戳|来|我)评论区(?:置顶)?|(?:立即|蓝链|链接|🔗)(?:购买|下单)|(?:vx|wx|微信|软件)扫码(?:领)?(?:优惠|红包|券)?|(?:我的)?同款(?:[的]?(?:推荐|好物|商品|入手|购买|拥有|分享|安利)?)|满\\d+|大促|促销|折扣|特价|秒杀|广告|推广|低至|热卖|抢购|新品|豪礼|赠品/gi",
];

let knownSponsorAlternatives: Set<string> | null = null;

function getKnownSponsorAlternatives(): Set<string> {
    if (knownSponsorAlternatives) return knownSponsorAlternatives;

    const alternatives = new Set<string>();
    const add = (pattern: string) => {
        for (const alternative of splitTopLevelAlternatives(pattern)) {
            const trimmed = alternative.trim();
            if (trimmed) alternatives.add(trimmed);
        }
    };

    for (const pattern of legacyDefaultSponsorRegexPatterns) add(splitLegacySponsorPattern(pattern).source);
    // 默认停用的规则不参与识别，避免移除用户仍需启用的分支。
    for (const rule of shippedSponsorRegexConfig.data.rules) if (rule.enabled) add(rule.pattern);

    knownSponsorAlternatives = alternatives;
    return alternatives;
}

/**
 * 动态/评论区商品链接这一整块设置：总开关、白名单、匹配正则与 OTA 快照、类别表与颜色。
 *
 * 正则词条（`dynamicAndCommentSponsorRegexUserRules`）可以有几十条长正则，是最容易
 * 越过 chrome.storage.sync 单项 8KB 上限的键，所以在这个组里直接声明分片。
 */
export const dynamicSponsorGroup = defineSettingGroup<DynamicSponsorSettings, DynamicSponsorStorage>({
    id: "dynamicSponsor",
    label: "动态与评论区商品链接（含匹配正则 / OTA）",
    sync: dynamicSponsorDefaults,
    local: {
        sponsorRegexRemoteConfig: null,
        lastSponsorRegexConfigCheck: 0,
        lastSponsorRegexConfigCheckFailed: false,
    },

    sharded: {
        dynamicAndCommentSponsorRegexUserRules: "array",
    },

    legacyKeys: {
        // 0.8.1 之前这几个键没有 "AndComment" 前缀
        dynamicSponsorRegexPattern: { renamedTo: "dynamicAndCommentSponsorRegexPattern" },
        dynamicSponsorBlocker: { renamedTo: "dynamicAndCommentSponsorBlocker" },
        dynamicSponsorWhitelistedChannels: { renamedTo: "dynamicAndCommentSponsorWhitelistedChannels" },
    },

    normalize(key, value) {
        if (value === undefined) return value;
        if (key === "dynamicSponsorTypes") return decodeDynamicSponsorColors(value, dynamicSponsorDefaults.dynamicSponsorTypes);
        return value;
    },

    serialize(key, value) {
        if (value === undefined) return value;
        if (key === "dynamicSponsorTypes") return encodeDynamicSponsorColors(value as RuntimeColors);
        return value;
    },

    migrate(config, context) {
        // 已识别的默认分支由内置规则提供；其余分支合并为一条用户规则。
        // 旧键名（dynamicSponsorRegexPattern）已经由 legacyKeys 搬到这个键上。
        const legacyRegexPattern = config["dynamicAndCommentSponsorRegexPattern"];
        if (legacyRegexPattern !== undefined) {
            const legacy = splitLegacySponsorPattern(legacyRegexPattern);

            const known = getKnownSponsorAlternatives();
            const userAlternatives = splitTopLevelAlternatives(legacy.source)
                .map((alternative) => alternative.trim())
                .filter((alternative) => alternative !== "" && !known.has(alternative));

            const leftover = stripEmptySponsorAlternatives(userAlternatives.join("|"));

            // 已经有用户词条说明上一次迁移已经写过、只是旧键没删干净，这次直接丢掉旧键
            const existingUserRules = config["dynamicAndCommentSponsorRegexUserRules"];
            const alreadyMigrated = Array.isArray(existingUserRules) && existingUserRules.length > 0;

            if (!leftover || alreadyMigrated) {
                context.deferRemoval("dynamicAndCommentSponsorRegexPattern");
            } else {
                // 旧版本无斜杠形式时不带任何 flags（区分大小写且只取首个命中），这里保持一致
                config["dynamicAndCommentSponsorRegexFlags"] = sanitizeSponsorRegexFlags(legacy.flags ?? "");
                config["dynamicAndCommentSponsorRegexUserRules"] = [
                    {
                        id: "legacyCustom",
                        name: chrome.i18n.getMessage("dynamicSponsorRuleName_legacyCustom"),
                        pattern: leftover,
                        enabled: true,
                        updateAt: todaySponsorRuleDate(),
                    },
                ];
                // 新值可能写不进去（单项上限、总配额），等写入确认落地后再删旧键：
                // 否则旧正则已删、新词条没存住，用户自定义的内容就永久丢了
                context.deferRemoval("dynamicAndCommentSponsorRegexPattern", "dynamicAndCommentSponsorRegexUserRules");
            }
        }
    },
});

// ───── commentSponsor ─────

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

/** 弹幕、动态与评论过滤：由 danmaku, dynamicSponsor, commentSponsor 几个功能模块合成。 */
export const contentFilterSettingGroup = composeSettingGroup("contentFilter", "弹幕、动态与评论过滤", [danmakuGroup, dynamicSponsorGroup, commentSponsorGroup]);
