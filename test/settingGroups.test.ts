/** @jest-environment jsdom */
/**
 * 设置键组的结构约束。
 *
 * 拆分只是代码与文档层面的归属，所以这里守住三件事：
 * 1. 每个设置键只属于一个组，组外没有游离键（新增设置必须归类）；
 * 2. 组装出的默认值与各组声明一致，且分片键确实在本组的同步设置里；
 * 3. 动态匹配 / OTA 正则这一簇相关设置真的在同一组——分组的目的就是让人一眼找得到。
 */
jest.mock("../src/utils/", () => ({
    isFirefox: () => false,
    waitFor: jest.fn(),
}));

import Config from "../src/config";
import { settingGroupOf, settingGroups, syncShardedCodecs } from "../src/config/settingGroups";

describe("setting groups", () => {
    test("每个键只由一个组声明，组外没有游离键", () => {
        const syncOwners = new Map<string, string>();
        const localOwners = new Map<string, string>();

        for (const group of settingGroups) {
            for (const key of Object.keys(group.sync)) {
                expect(syncOwners.has(key)).toBe(false);
                syncOwners.set(key, group.id);
            }
            for (const key of Object.keys(group.local)) {
                expect(localOwners.has(key)).toBe(false);
                localOwners.set(key, group.id);
            }
        }

        // 组装结果必须与「所有组的并集」完全一致：漏写、多写都能在这里发现
        expect([...syncOwners.keys()].sort()).toEqual(Object.keys(Config.syncDefaults).sort());
        expect([...localOwners.keys()].sort()).toEqual(Object.keys(Config.localDefaults).sort());
    });

    test("组装后的默认值就是各组声明的值", () => {
        for (const group of settingGroups) {
            for (const [key, value] of Object.entries(group.sync)) {
                expect(Config.syncDefaults[key]).toBe(value);
            }
            for (const [key, value] of Object.entries(group.local)) {
                expect(Config.localDefaults[key]).toBe(value);
            }
        }
    });

    test("组标识唯一，且每个设置键都能查到所属组", () => {
        const ids = settingGroups.map((group) => group.id);
        expect(new Set(ids).size).toBe(ids.length);

        for (const key of Object.keys(Config.syncDefaults)) expect(settingGroupOf(key)).toBeDefined();
        for (const key of Object.keys(Config.localDefaults)) expect(settingGroupOf(key)).toBeDefined();
        expect(settingGroupOf("notARealSetting")).toBeUndefined();
    });

    test("分片键必须是本组声明的同步设置", () => {
        for (const group of settingGroups) {
            for (const key of Object.keys(group.sharded ?? {})) {
                expect(Object.keys(group.sync)).toContain(key);
                expect(settingGroupOf(key)?.id).toBe(group.id);
            }
        }

        // 两个会增长到 8KB 以上的键各自在自己的组里声明分片
        expect([...syncShardedCodecs.keys()].sort()).toEqual([
            "commentAicgCustomRules",
            "dynamicAndCommentSponsorRegexUserRules",
        ]);
        expect(settingGroupOf("dynamicAndCommentSponsorRegexUserRules")?.id).toBe("dynamicSponsor");
        expect(settingGroupOf("commentAicgCustomRules")?.id).toBe("commentSponsor");
    });

    test("动态匹配 / OTA 正则相关设置归在同一组", () => {
        const dynamicSponsorKeys = [
            "dynamicAndCommentSponsorBlocker",
            "dynamicAndCommentSponsorWhitelistedChannels",
            "dynamicAndCommentSponsorRegexUserRules",
            "dynamicAndCommentSponsorRegexFlags",
            "dynamicAndCommentSponsorRegexPatternKeywordNumber",
            "dynamicSponsorBlock",
            "dynamicSponsorSelections",
            "dynamicSponsorTypes",
        ];
        for (const key of dynamicSponsorKeys) expect(settingGroupOf(key)?.id).toBe("dynamicSponsor");

        // OTA 快照与检查节流状态也在这一组，虽然它们存在 local
        for (const key of ["sponsorRegexRemoteConfig", "lastSponsorRegexConfigCheck", "lastSponsorRegexConfigCheckFailed"]) {
            expect(settingGroupOf(key)?.id).toBe("dynamicSponsor");
        }
    });
});
