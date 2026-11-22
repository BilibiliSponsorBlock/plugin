import * as shippedSponsorRegexConfig from "../../../ota/sponsorRegex.json";
import { Category, DynamicSponsorOption, DynamicSponsorSelection, PreviewBarOption } from "../../types";
import {
    DynamicSponsorRegexRule,
    sanitizeSponsorRegexFlags,
    splitLegacySponsorPattern,
    splitTopLevelAlternatives,
    stripEmptySponsorAlternatives,
    todaySponsorRuleDate,
} from "../../utils/sponsorRegex";
import {
    decodeDynamicSponsorColors,
    encodeDynamicSponsorColors,
    RuntimeColors,
} from "../categoryColors";
import type { SponsorRegexRemoteConfig } from "../sponsorRegexOTA";
import { mergeMissingEntries } from "./helpers";
import { defineSettingGroup } from "./types";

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
        "dynamicSponsor_aicg": PreviewBarOption;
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

const defaults = {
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
        {
            // 疑似 AICG 内容：与上面几个类别并列，默认禁用，避免升级后改变现有体验
            name: "dynamicSponsor_aicg" as Category,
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
        dynamicSponsor_aicg: {
            color: "#8e2de2",
            opacity: "0.7",
        },
    },
};

/** 旧版独立 AICG 模式值（0 禁用 / 1 标签 / 2 隐藏内容 / 3 隐藏卡片）到动态类别选项的映射，仅用于一次性迁移。 */
function legacyAicgOption(value: unknown): DynamicSponsorOption {
    switch (Number(value)) {
        case 1:
            return DynamicSponsorOption.ShowOverlay;
        case 2:
            return DynamicSponsorOption.Hide;
        case 3:
            return DynamicSponsorOption.HideCard;
        default:
            return DynamicSponsorOption.Disabled;
    }
}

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
    sync: defaults,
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
        if (key === "dynamicSponsorTypes") return decodeDynamicSponsorColors(value, defaults.dynamicSponsorTypes);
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

        // 已有的 dynamicSponsorSelections 是在旧版本里写过盘的数组，addDefaults 只看「键存不存在」，
        // 不会把新增的类别补进去。这里按名字合并一次，保证新类别（如 dynamicSponsor_aicg）
        // 对老用户也真实存在——否则 getAicgOption() 永远读到「禁用」，功能看起来完全没生效。
        // 只有确实补了东西才写回，避免每次启动都重写一遍存储。
        mergeMissingEntries(
            config,
            "dynamicSponsorSelections",
            defaults.dynamicSponsorSelections,
            (selection: DynamicSponsorSelection) => selection?.name
        );

        // dynamicSponsorTypes 同理：缺了键就没有 --sb-category-* 颜色变量，标签会变成白底白图标。
        if (config["dynamicSponsorTypes"] && typeof config["dynamicSponsorTypes"] === "object") {
            const types = config["dynamicSponsorTypes"] as Record<string, PreviewBarOption>;
            const missingTypes = Object.entries(defaults.dynamicSponsorTypes)
                .filter(([name]) => !types[name]);
            if (missingTypes.length > 0) {
                const merged = { ...types };
                for (const [name, fallback] of missingTypes) merged[name] = { ...fallback };
                config["dynamicSponsorTypes"] = merged;
            }
        }

        // 旧版把 AICG 处理方式单独存成 commentAicgAction（0 禁用 / 1 标签 / 2 隐藏内容 / 3 隐藏卡片）。
        // 它写进的是本组的类别表，所以这个一次性迁移也放在这里。
        const legacyAicgAction = config["commentAicgAction"];
        if (legacyAicgAction !== undefined) {
            const mapped = legacyAicgOption(legacyAicgAction);
            const selections: DynamicSponsorSelection[] = Array.isArray(config["dynamicSponsorSelections"])
                ? [...config["dynamicSponsorSelections"]]
                : [];
            const index = selections.findIndex((selection) => selection?.name === "dynamicSponsor_aicg");
            const existing = index >= 0 ? Number(selections[index].option) : DynamicSponsorOption.Disabled;

            // 默认值就是「禁用」，所以「已存在且非禁用」才说明用户自己选过，这时不动它。
            if (mapped !== DynamicSponsorOption.Disabled && existing === DynamicSponsorOption.Disabled) {
                const entry = { name: "dynamicSponsor_aicg" as Category, option: mapped };
                if (index >= 0) selections[index] = entry;
                else selections.push(entry);
                config["dynamicSponsorSelections"] = selections;
            }
            // 旧值等类别表写入落地后再删；写失败就留着，下次启动再迁移一次
            context.deferRemoval("commentAicgAction", "dynamicSponsorSelections");
        }

        // 类别表里的 AICG 选项也要挡住非法值（导入的历史配置可能带未知枚举）。
        if (Array.isArray(config["dynamicSponsorSelections"])) {
            config["dynamicSponsorSelections"] = (config["dynamicSponsorSelections"] as DynamicSponsorSelection[]).map((selection) => {
                if (selection?.name !== "dynamicSponsor_aicg") return selection;
                const option = Number(selection.option);
                return {
                    ...selection,
                    option: option === DynamicSponsorOption.ShowOverlay
                        || option === DynamicSponsorOption.Hide
                        || option === DynamicSponsorOption.HideCard
                        ? option
                        : DynamicSponsorOption.Disabled,
                };
            });
        }
    },
});
