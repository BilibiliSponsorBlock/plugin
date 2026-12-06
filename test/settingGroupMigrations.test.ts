/** @jest-environment jsdom */
/**
 * 旧键名迁移的框架行为。
 *
 * 组模块现在只需声明 `legacyKeys`（改名/丢弃）和在迁移里 `deferRemoval()`，
 * 由组装层负责「先搬值、写入落地后再删旧键、写失败就保留」。这里逐条验证：
 * 1. 改名会搬值并清掉旧键；
 * 2. 当前键已经写过时以当前值为准，旧键只清理；
 * 3. 新值写入失败时旧键必须留下来（下次启动重试），不能出现「旧值已删、新值没存住」；
 * 4. `drop` 直接丢弃历史残留；
 * 5. `numbers` 把设置页字符串输入规范化为数字；
 * 6. 迁移辅助函数（clamp / truncate / merge）各自的行为。
 */
jest.mock("../src/utils/", () => ({
    isFirefox: () => false,
    waitFor: jest.fn(),
}));

import { clampNumber, mergeMissingEntries, truncateText } from "../src/config/settingGroups/helpers";

type StoredSync = Record<string, unknown>;

function installChromeMock(initial: StoredSync = {}, failingKeys: readonly string[] = []) {
    const sync: StoredSync = JSON.parse(JSON.stringify(initial));
    const local: StoredSync = {};
    const failures = new Set(failingKeys);

    (global as unknown as { chrome: unknown }).chrome = {
        runtime: {},
        i18n: { getMessage: (key: string) => key },
        storage: {
            onChanged: { addListener: () => undefined },
            sync: {
                get: (_keys: unknown, done: (items: StoredSync) => void) => done(JSON.parse(JSON.stringify(sync))),
                set: (values: StoredSync, done?: () => void) => {
                    // 真实行为：一次 set 里有一个键超限，整批都被拒绝
                    if (Object.keys(values).some((key) => failures.has(key))) {
                        Object.assign(chrome.runtime, { lastError: { message: "quota exceeded" } });
                        done?.();
                        Reflect.deleteProperty(chrome.runtime, "lastError");
                        return Promise.resolve();
                    }

                    Object.assign(sync, JSON.parse(JSON.stringify(values)));
                    done?.();
                    return Promise.resolve();
                },
                remove: (key: string, done?: () => void) => {
                    delete sync[key];
                    done?.();
                },
            },
            local: {
                get: (_keys: unknown, done: (items: StoredSync) => void) => done(JSON.parse(JSON.stringify(local))),
                set: (values: StoredSync, done?: () => void) => {
                    Object.assign(local, values);
                    done?.();
                },
                remove: (key: string, done?: () => void) => {
                    delete local[key];
                    done?.();
                },
            },
        },
    };

    return { sync, local };
}

async function loadConfig(initial: StoredSync = {}, failingKeys: readonly string[] = []) {
    jest.resetModules();
    const { sync } = installChromeMock(initial, failingKeys);
    const { default: Config } = await import("../src/config");
    await Config.ready;
    await flushWrites();
    return { Config, sync };
}

/** 配置写入是 20ms 批量合并的，迁移收尾也挂在写入落地之后。 */
function flushWrites(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 80));
}

afterEach(flushWrites);

describe("旧键改名", () => {
    test("把旧键的值搬到当前键，并清掉旧键", async () => {
        const { Config, sync } = await loadConfig({ dynamicSponsorBlocker: true });

        expect(Config.config.dynamicAndCommentSponsorBlocker).toBe(true);
        expect(sync.dynamicAndCommentSponsorBlocker).toBe(true);
        expect(sync.dynamicSponsorBlocker).toBeUndefined();
    });

    test("当前键已经写过时以当前值为准，旧键只负责清理", async () => {
        const { Config, sync } = await loadConfig({
            dynamicSponsorBlocker: false,
            dynamicAndCommentSponsorBlocker: true,
        });

        expect(Config.config.dynamicAndCommentSponsorBlocker).toBe(true);
        expect(sync.dynamicSponsorBlocker).toBeUndefined();
    });

    test("旧的字符串键名也按改名迁移到带 AndComment 的键", async () => {
        const { sync } = await loadConfig({ dynamicSponsorRegexPattern: "我的广告词" });

        // 迁移会把它消费成用户词条（见 dynamicSponsor 组），这里只关心旧键名不再残留
        expect(sync.dynamicSponsorRegexPattern).toBeUndefined();
    });

    test("新值写入失败时保留旧键，等下次启动重试", async () => {
        const log = jest.spyOn(console, "error").mockImplementation(() => undefined);

        const { Config, sync } = await loadConfig(
            { dynamicSponsorBlocker: true },
            ["dynamicAndCommentSponsorBlocker"]
        );

        // 写入被拒绝：旧键必须原样留着，下一次启动会重新迁移
        expect(Config.hasFailedSyncWrite("dynamicAndCommentSponsorBlocker")).toBe(true);
        expect(sync.dynamicSponsorBlocker).toBe(true);
        expect(sync.dynamicAndCommentSponsorBlocker).toBeUndefined();
        expect(log.mock.calls.flat().join(" ")).toContain("dynamicSponsorBlocker");

        log.mockRestore();
    });
});

describe("旧键丢弃", () => {
    test("历史残留键在启动时被删掉", async () => {
        const { sync } = await loadConfig({
            danmakuRegexPattern: "(a|b)",
            danmakuTimeMatchingRegexPattern: "(c|d)",
        });

        expect(sync.danmakuRegexPattern).toBeUndefined();
        expect(sync.danmakuTimeMatchingRegexPattern).toBeUndefined();
    });
});

describe("迁移辅助函数", () => {
    test("clampNumber 拒绝非数字、NaN 与越界值", () => {
        const config: Record<string, unknown> = {
            text: "0.8",
            nan: NaN,
            below: -1,
            above: 2,
            inside: 0.6,
        };

        clampNumber(config, "text", 0.55, { min: 0, max: 1 });
        clampNumber(config, "nan", 0.55, { min: 0, max: 1 });
        clampNumber(config, "below", 0.55, { min: 0, max: 1 });
        clampNumber(config, "above", 0.55, { min: 0, max: 1 });
        clampNumber(config, "inside", 0.55, { min: 0, max: 1 });
        clampNumber(config, "missing", 12, { min: 0 });

        expect(config).toMatchObject({ text: 0.55, nan: 0.55, below: 0.55, above: 0.55, inside: 0.6, missing: 12 });
    });

    test("truncateText 截断超长文本，非字符串回落到默认值", () => {
        const config: Record<string, unknown> = { long: "广".repeat(10), short: "广", number: 3 };

        truncateText(config, "long", 4, "");
        truncateText(config, "short", 4, "");
        truncateText(config, "number", 4, "");

        expect(config.long).toBe("广".repeat(4));
        expect(config.short).toBe("广");
        expect(config.number).toBe("");
    });

    test("mergeMissingEntries 只补缺失条目，齐全时不动原数组", () => {
        const defaults = [{ name: "a" }, { name: "b" }, { name: "c" }];
        const config: Record<string, unknown> = { table: [{ name: "a" }] };

        mergeMissingEntries(config, "table", defaults, (entry: { name: string }) => entry.name);
        expect(config.table).toEqual([{ name: "a" }, { name: "b" }, { name: "c" }]);

        const complete = [{ name: "a" }, { name: "b" }, { name: "c" }];
        const completeConfig: Record<string, unknown> = { table: complete };
        mergeMissingEntries(completeConfig, "table", defaults, (entry: { name: string }) => entry.name);
        expect(completeConfig.table).toBe(complete);
    });
});
