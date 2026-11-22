import {
    Category,
    CategorySelection,
    CategorySkipOption,
    HideFullVideoLabels,
    PreviewBarOption,
    WhitelistedChannel,
} from "../../types";
import { decodeBarColors, encodeBarColors, RuntimeColors } from "../categoryColors";
import { migrateCategorySelections } from "../categoryConfig";
import { getCategoryList } from "../categoryGroups";
import { defineSettingGroup } from "./types";

export interface CategorySettings {
    defaultCategory: Category;
    categorySelections: CategorySelection[];
    paddingCategoryMigrated: boolean;
    categoryPillUpdate: boolean;
    showCategoryWithoutPermission: boolean;
    forceChannelCheck: boolean;
    whitelistedChannels: WhitelistedChannel[];
    fullVideoLabelsOnThumbnailsMode: number;
    categoryPillColors: {
        [key in Category]: {
            lastColor: string;
            textColor: string;
        };
    };
    colorPalette: {
        red: string;
        white: string;
        locked: string;
    };
    // Preview bar
    barTypes: {
        "preview-chooseACategory": PreviewBarOption;
        "sponsor": PreviewBarOption;
        "preview-sponsor": PreviewBarOption;
        "selfpromo": PreviewBarOption;
        "preview-selfpromo": PreviewBarOption;
        "exclusive_access": PreviewBarOption;
        "interaction": PreviewBarOption;
        "preview-interaction": PreviewBarOption;
        "intro": PreviewBarOption;
        "preview-intro": PreviewBarOption;
        "outro": PreviewBarOption;
        "preview-outro": PreviewBarOption;
        "preview": PreviewBarOption;
        "preview-preview": PreviewBarOption;
        "music_offtopic": PreviewBarOption;
        "preview-music_offtopic": PreviewBarOption;
        "poi_highlight": PreviewBarOption;
        "preview-poi_highlight": PreviewBarOption;
        "filler": PreviewBarOption;
        "preview-filler": PreviewBarOption;
        "aigc": PreviewBarOption;
    };
}

// 不标 CategorySettings：默认值里包含已知类别的完整颜色表，多出的键（jumpscare/padding）
// 只是接口没有逐条列出；是否漏键交给 defineSettingGroup<CategorySettings> 检查。
const defaults = {
    defaultCategory: "chooseACategory" as Category,
    categorySelections: [
        { name: "jumpscare" as Category, option: CategorySkipOption.AutoSkip },
        {
            name: "filler" as Category,
            option: CategorySkipOption.Disabled,
        },
        {
            name: "sponsor" as Category,
            option: CategorySkipOption.AutoSkip,
        },
        {
            name: "selfpromo" as Category,
            option: CategorySkipOption.ManualSkip,
        },
        {
            name: "interaction" as Category,
            option: CategorySkipOption.ManualSkip,
        },
        {
            name: "intro" as Category,
            option: CategorySkipOption.ManualSkip,
        },
        {
            name: "outro" as Category,
            option: CategorySkipOption.ManualSkip,
        },
        {
            name: "preview" as Category,
            option: CategorySkipOption.ShowOverlay,
        },
        {
            name: "padding" as Category,
            option: CategorySkipOption.AutoSkip,
        },
        {
            name: "music_offtopic" as Category,
            option: CategorySkipOption.AutoSkip,
        },
        {
            name: "poi_highlight" as Category,
            option: CategorySkipOption.ManualSkip,
        },
        {
            name: "exclusive_access" as Category,
            option: CategorySkipOption.ShowOverlay,
        },
    ],
    paddingCategoryMigrated: false,
    categoryPillUpdate: false,
    showCategoryWithoutPermission: false,
    forceChannelCheck: false,
    whitelistedChannels: [],
    fullVideoLabelsOnThumbnailsMode: HideFullVideoLabels.Overlay,
    categoryPillColors: {},
    colorPalette: {
        red: "#780303",
        white: "#ffffff",
        locked: "#ffc83d",
    },

    // Preview bar
    barTypes: {
        "preview-chooseACategory": {
            color: "#ffffff",
            opacity: "0.7",
        },
        sponsor: {
            color: "#00d400",
            opacity: "0.7",
        },
        "preview-sponsor": {
            color: "#007800",
            opacity: "0.7",
        },
        selfpromo: {
            color: "#ffff00",
            opacity: "0.7",
        },
        "preview-selfpromo": {
            color: "#bfbf35",
            opacity: "0.7",
        },
        exclusive_access: {
            color: "#008a5c",
            opacity: "0.7",
        },
        interaction: {
            color: "#cc00ff",
            opacity: "0.7",
        },
        "preview-interaction": {
            color: "#6c0087",
            opacity: "0.7",
        },
        intro: {
            color: "#00ffff",
            opacity: "0.7",
        },
        "preview-intro": {
            color: "#008080",
            opacity: "0.7",
        },
        outro: {
            color: "#0202ed",
            opacity: "0.7",
        },
        "preview-outro": {
            color: "#000070",
            opacity: "0.7",
        },
        preview: {
            color: "#008fd6",
            opacity: "0.7",
        },
        "preview-preview": {
            color: "#005799",
            opacity: "0.7",
        },
        music_offtopic: {
            color: "#ff9900",
            opacity: "0.7",
        },
        "preview-music_offtopic": {
            color: "#a6634a",
            opacity: "0.7",
        },
        poi_highlight: {
            color: "#ff1684",
            opacity: "0.7",
        },
        "preview-poi_highlight": {
            color: "#9b044c",
            opacity: "0.7",
        },
        filler: {
            color: "#7300FF",
            opacity: "0.9",
        },
        "preview-filler": {
            color: "#2E0066",
            opacity: "0.7",
        },
        jumpscare: { color: "#e53935", opacity: "0.7" },
        "preview-jumpscare": { color: "#8e2424", opacity: "0.7" },
        padding: {
            color: "#222222",
            opacity: "0.7",
        },
        "preview-padding": {
            color: "#111111",
            opacity: "0.7",
        },
        // AIGC 内容整片标签：只有整片标签色，没有预览条（整片标记不进分段条）
        aigc: { color: "#7c4dff", opacity: "0.7" },
    },
};

/** 类别表、类别颜色、预览条颜色与频道白名单：决定「跳过什么、怎么显示」。 */
export const categoriesGroup = defineSettingGroup<CategorySettings>({
    id: "categories",
    label: "类别、颜色与白名单",
    sync: defaults,
    local: {},

    normalize(key, value) {
        if (value === undefined) return value;
        if (key === "barTypes") return decodeBarColors(value, defaults.barTypes);
        return value;
    },

    serialize(key, value) {
        if (value === undefined) return value;
        if (key === "barTypes") return encodeBarColors(value as RuntimeColors);
        return value;
    },

    migrate(config, context) {
        // 类别表补齐全部分类（含 padding 一次性迁移与 aicg→aigc 组改名）
        migrateCategorySelections(
            config as unknown as { categorySelections: CategorySelection[]; paddingCategoryMigrated: boolean },
            getCategoryList()
        );

        // 白名单从 string[] 迁移到 { id, name }[]
        const whitelistedChannels = config["whitelistedChannels"];
        if (whitelistedChannels && whitelistedChannels.length > 0 && typeof whitelistedChannels[0] === "string") {
            config["whitelistedChannels"] = (whitelistedChannels as unknown as string[]).map((id) => ({
                id,
                name: chrome.i18n.getMessage("whitelistUnknownUploader") || "Unknown UP",
            }));
        }

        // fullVideoLabelsOnThumbnails 是 0.9.2 之前的开关键，已由三态枚举取代
        const legacyFullVideoLabels = config["fullVideoLabelsOnThumbnails"];
        if (legacyFullVideoLabels) {
            config["fullVideoLabelsOnThumbnailsMode"] = legacyFullVideoLabels === true
                ? HideFullVideoLabels.Overlay
                : HideFullVideoLabels.Disabled;
            // 三态值写入落地后再删旧键；写失败就留着，下次启动再迁移一次
            context.deferRemoval("fullVideoLabelsOnThumbnails", "fullVideoLabelsOnThumbnailsMode");
        }
    },
});
