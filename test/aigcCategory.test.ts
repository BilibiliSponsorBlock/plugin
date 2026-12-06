/**
 * 整片标签类别组（AIGC 内容）的单元测试：
 * 组键与子项、名字本地拼接、full-only 判定、显示优先级让位，以及三语词条齐全。
 * 分组定义只有 config.json 一个来源，没有内置回退。
 */
import * as fs from "fs";
import * as path from "path";

// 与被测代码共享同一个 config.json 模块实例，才能验证“组定义只来自配置”
// eslint-disable-next-line @typescript-eslint/no-var-requires
const configJson = require("../config.json") as {
    categoryList: string[];
    categorySupport: Record<string, readonly string[]>;
    categoryGroups?: Record<string, readonly string[]>;
};
import {
    getCategoryDisplayPriority,
    getCategoryGroupIds,
    getCategoryGroupInfo,
    getCategoryGroups,
    getCategoryGroupSubIds,
    getCategoryList,
    getCategoryRecordKey,
    getCategorySupport,
    isCategoryGroupKey,
    isFullVideoOnlyCategory,
    pickPreferredFullVideoCategory,
    pickPreferredFullVideoSegment,
} from "../src/config/categoryGroups";
import { migrateCategorySelections } from "../src/config/categoryConfig";
import { Category, CategorySkipOption } from "../src/types";
import {
    categoryDescription,
    categoryDisplayName,
    categoryPillDescription,
    categoryShortDisplayName,
    getCategorySuffix,
} from "../src/utils/categoryUtils";

type MessageFile = Record<string, { message: string }>;

const localesRoot = path.join(__dirname, "..", "public", "_locales");
const localeNames = ["zh_CN", "zh_TW", "en"];
const groupIds = () => getCategoryGroups().flatMap((group) => getCategoryGroupIds(group));
const readLocale = (locale: string): MessageFile =>
    JSON.parse(fs.readFileSync(path.join(localesRoot, locale, "messages.json"), "utf8")) as MessageFile;

const zhCN = readLocale("zh_CN");
Object.assign(globalThis, {
    chrome: { i18n: { getMessage: (key: string) => zhCN[key]?.message ?? "" } },
});

test("组键由子项拼出类别 ID", () => {
    const aigc = getCategoryGroups().find((group) => group.key === "aigc");
    expect(aigc).toBeDefined();
    expect(aigc.subs).toEqual(["voiceover", "script", "video", "overall"]);
    expect(getCategoryGroupIds(aigc)).toEqual([
        "aigc_voiceover",
        "aigc_script",
        "aigc_video",
        "aigc_overall",
    ]);
});

test("组定义只来自 config.json，代码里没有内置分组", () => {
    const groups = configJson.categoryGroups;
    configJson.categoryGroups = { ...groups, tmpgroup: ["first", "second"] };
    try {
        // 代码不认识的组，只要 config.json 声明了就生效：没有内置回退列表
        expect(isCategoryGroupKey("tmpgroup")).toBe(true);
        expect(getCategoryGroupInfo("tmpgroup_first")).toEqual({ group: "tmpgroup", sub: "first" });
        expect(getCategoryRecordKey("tmpgroup_second")).toBe("tmpgroup");
        expect(getCategoryGroupSubIds("tmpgroup")).toEqual(["tmpgroup_first", "tmpgroup_second"]);
    } finally {
        configJson.categoryGroups = groups;
    }

    expect(isCategoryGroupKey("tmpgroup")).toBe(false);
    expect(getCategoryGroups().map((group) => group.key)).toEqual(["aigc"]);
});

test("组值不是数组时按空组忽略，不影响其它组", () => {
    const groups = configJson.categoryGroups;
    configJson.categoryGroups = {
        ...groups,
        broken: "oops" as unknown as string[],
        mixed: ["ok", 42 as unknown as string, "ok"],
    } as Record<string, string[]>;
    try {
        const loaded = getCategoryGroups();
        expect(loaded.map((group) => group.key)).toEqual(["aigc", "mixed"]);
        expect(loaded.find((group) => group.key === "mixed").subs).toEqual(["ok"]);
        expect(isCategoryGroupKey("broken")).toBe(false);
    } finally {
        configJson.categoryGroups = groups;
    }
});

test("组名不是类别：只有 <组键>_<子项> 才算组内类别", () => {
    expect(getCategoryGroupInfo("aigc_overall")).toEqual({ group: "aigc", sub: "overall" });
    expect(getCategoryGroupInfo("aigc")).toBeNull();
    expect(getCategoryGroupInfo("aigc_unknown")).toBeNull();
    expect(getCategoryGroupInfo("sponsor")).toBeNull();
});

test("设置页与提交下拉都只有一个组入口，子项交给复用的 radio 选择", () => {
    expect(isCategoryGroupKey("aigc")).toBe(true);
    expect(isCategoryGroupKey("aigc_voiceover")).toBe(false);
    expect(getCategoryGroupSubIds("aigc")).toEqual(groupIds());
    expect(getCategoryGroupSubIds("aigc_voiceover")).toEqual([]);

    // 子项不再单独占一行/一个下拉选项
    for (const id of groupIds()) expect(getCategoryList()).not.toContain(id);
    expect(getCategorySupport("aigc" as Category)).toEqual(["full"]);
    expect(isFullVideoOnlyCategory("aigc" as Category)).toBe(true);
});

test("类别列表就是 config.json 的顺序，整片标签排在最后", () => {
    expect(getCategoryList()).toEqual(configJson.categoryList as Category[]);
    expect(getCategoryList().slice(-1)).toEqual(["aigc"]);
    expect(getCategoryList()).toContain("sponsor" as Category);
});

test("启用状态、颜色等按组记录：子项都映射到组键", () => {
    expect(getCategoryRecordKey("aigc_voiceover")).toBe("aigc");
    expect(getCategoryRecordKey("aigc_overall")).toBe("aigc");
    expect(getCategoryRecordKey("aigc")).toBe("aigc");
    expect(getCategoryRecordKey("sponsor")).toBe("sponsor");
    expect(getCategoryRecordKey("exclusive_access")).toBe("exclusive_access");
});

test("组内子项按组键取支持与链接；exclusive_access 的行为保持不变", () => {
    for (const category of groupIds()) {
        expect(getCategorySupport(category as Category)).toEqual(["full"]);
        expect(isFullVideoOnlyCategory(category as Category)).toBe(true);
    }
    expect(isFullVideoOnlyCategory("exclusive_access" as Category)).toBe(true);
    expect(isFullVideoOnlyCategory("sponsor" as Category)).toBe(false);
    expect(isFullVideoOnlyCategory("poi_highlight" as Category)).toBe(false);
    expect(getCategorySuffix("aigc_overall" as Category)).toBe("_full");
    expect(getCategorySuffix("exclusive_access" as Category)).toBe("_full");
    expect(getCategorySuffix("poi_highlight" as Category)).toBe("_POI");
    expect(getCategorySuffix("sponsor" as Category)).toBe("");
});

test("同时存在多个整片标签时组内标签让位", () => {
    expect(pickPreferredFullVideoCategory(["aigc_video", "sponsor"])).toBe("sponsor");
    expect(pickPreferredFullVideoCategory(["sponsor", "aigc_video"])).toBe("sponsor");
    expect(pickPreferredFullVideoCategory(["aigc_video", "aigc_overall"])).toBe("aigc_video");
    expect(pickPreferredFullVideoCategory([])).toBeUndefined();
    expect(getCategoryDisplayPriority("aigc_script")).toBeGreaterThan(
        getCategoryDisplayPriority("exclusive_access")
    );

    const sponsorSegment = { category: "sponsor", UUID: "b" };
    const aigcSegment = { category: "aigc_script", UUID: "a" };
    expect(pickPreferredFullVideoSegment([aigcSegment, sponsorSegment])).toBe(sponsorSegment);
    expect(pickPreferredFullVideoSegment([aigcSegment])).toBe(aigcSegment);
    expect(pickPreferredFullVideoSegment([])).toBeUndefined();
});

test("组内类别名在本地拼接：AIGC内容 · 配音", () => {
    expect(categoryDisplayName("aigc_voiceover" as Category)).toBe("AIGC内容 · 配音");
    expect(categoryDisplayName("aigc_script" as Category)).toBe("AIGC内容 · 文案");
    expect(categoryDisplayName("aigc_video" as Category)).toBe("AIGC内容 · 视频");
    expect(categoryDisplayName("aigc_overall" as Category)).toBe("AIGC内容 · 整体");
    expect(categoryShortDisplayName("aigc_voiceover" as Category)).toBe("AIGC · 配音");

    // 非组内类别保持原来的单键行为
    expect(categoryDisplayName("sponsor" as Category)).toBe(zhCN.category_sponsor.message);
    expect(categoryShortDisplayName("sponsor" as Category)).toBe(
        zhCN.category_sponsor_short?.message ?? zhCN.category_sponsor.message
    );
});

test("子项没有自己的描述时回落到组的描述", () => {
    expect(categoryDescription("aigc_video" as Category)).toBe(zhCN.category_aigc_description.message);
    expect(categoryPillDescription("aigc_video" as Category)).toBe(zhCN.category_aigc_pill.message);
    expect(categoryDescription("sponsor" as Category)).toBe(zhCN.category_sponsor_description.message);
});

test.each(localeNames)("%s 词条齐全", (locale) => {
    const messages = readLocale(locale);
    const requiredKeys = [
        "category_aigc",
        "category_aigc_short",
        "category_aigc_description",
        "category_aigc_guideline1",
        "category_aigc_guideline2",
        "category_aigc_pill",
        "confirmNoticeTitleFullVideo",
        "showOverlay_full",
        ...groupIds().map((id) => `category_${id}`),
    ];
    for (const key of requiredKeys) {
        expect(messages[key]?.message).toBeTruthy();
    }
});

test("旧 AICG 的类别设置沿用为 AIGC", () => {
    const config = {
        categorySelections: [
            { name: "aicg" as Category, option: CategorySkipOption.ShowOverlay },
            { name: "aicg_overall" as Category, option: CategorySkipOption.Disabled },
        ],
        paddingCategoryMigrated: true,
    };

    migrateCategorySelections(config, getCategoryList());

    expect(config.categorySelections.find((selection) => selection.name === "aigc")?.option).toBe(
        CategorySkipOption.ShowOverlay
    );
    expect(config.categorySelections.some((selection) => String(selection.name).startsWith("aicg"))).toBe(false);
});

test("整片标签的文案只讲整个视频，不套用片段说法", () => {
    // 角标 tooltip 用组级简短描述，不再出现“内容过于紧凑，无法分开”
    expect(zhCN.category_aigc_pill.message).toContain("整个视频");
    expect(zhCN.category_aigc_pill.message).not.toContain("紧凑");
    expect(categoryPillDescription("aigc_overall" as Category)).toBe(zhCN.category_aigc_pill.message);

    // 提交提示与指南都强调“整个视频”，指南里不再有分段建议
    expect(zhCN.category_aigc_guideline2.message).toContain("整个视频");
    expect(zhCN.confirmNoticeTitleFullVideo.message).toContain("整个视频");
});

test("config.json.example 与代码里的组定义保持同步", () => {
    const example = JSON.parse(
        fs.readFileSync(path.join(__dirname, "..", "config.json.example"), "utf8")
    ) as {
        categoryList: string[];
        categorySupport: Record<string, string[]>;
        categoryGroups: Record<string, string[]>;
    };

    expect(example.categoryGroups.aigc).toEqual(
        getCategoryGroups().find((group) => group.key === "aigc").subs
    );
    // 配置里只有组键一个类别，子项由 categoryGroups 推导
    expect(example.categoryList).toContain("aigc");
    expect(example.categorySupport.aigc).toEqual(["full"]);
    expect(example.categoryList.slice(-1)).toEqual(["aigc"]);
    for (const category of groupIds()) {
        expect(example.categoryList).not.toContain(category);
        expect(example.categorySupport[category]).toBeUndefined();
    }
});
