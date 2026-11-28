import { ProtoConfig, StorageChangesObject } from "../src/config/config";
import { ShardedCodec, createArrayShardCodec, createStringShardCodec, syncItemBytes } from "../src/config/shardedStorage";

jest.mock("../src/utils/", () => ({ isFirefox: () => false }));

type Rule = { id: string; pattern: string; enabled?: boolean; name?: string };
type Settings = {
    invidiousInstances: string[];
    duration: number;
    dynamicAndCommentSponsorRegexUserRules: Rule[];
    sampleLongText: string;
};
type LocalSettings = { navigationApiAvailable: boolean };

const logicalKey = "dynamicAndCommentSponsorRegexUserRules";
const textKey = "sampleLongText";
/** 与浏览器实测一致的单项上限 */
const ITEM_LIMIT = 8192;

const defaults: Settings = {
    invidiousInstances: [],
    duration: 4,
    dynamicAndCommentSponsorRegexUserRules: [],
    sampleLongText: "",
};

const shardedCodecs = new Map<string, ShardedCodec<unknown>>([
    [logicalKey, createArrayShardCodec<Rule>(logicalKey)],
    [textKey, createStringShardCodec(textKey)],
]);

function rules(count: number, patternLength = 500): Rule[] {
    return Array.from({ length: count }, (_, index) => ({
        id: `rule_${index}`,
        pattern: "广".repeat(patternLength),
        enabled: true,
    }));
}

async function setup(existing: Record<string, unknown> = {}) {
    jest.useFakeTimers();

    const persisted: Record<string, unknown> = JSON.parse(JSON.stringify(existing));
    let onChanged: (changes: StorageChangesObject, area: string) => void = () => undefined;
    const writeAttempts: Array<Record<string, unknown>> = [];

    const applyChanges = (changes: StorageChangesObject) => onChanged(changes, "sync");

    global.chrome = {
        runtime: {},
        storage: {
            onChanged: {
                addListener: (listener: (changes: StorageChangesObject, area: string) => void) => {
                    onChanged = listener;
                },
            },
            sync: {
                get: (keys: string | string[] | null, done: (items: Record<string, unknown>) => void) => {
                    if (keys === null) {
                        done(JSON.parse(JSON.stringify(persisted)));
                        return;
                    }

                    const requested = Array.isArray(keys) ? keys : [keys];
                    const result: Record<string, unknown> = {};
                    for (const key of requested) {
                        if (key in persisted) result[key] = JSON.parse(JSON.stringify(persisted[key]));
                    }
                    done(result);
                },
                set: (values: Record<string, unknown>, done: () => void = () => undefined) => {
                    writeAttempts.push(JSON.parse(JSON.stringify(values)));

                    // 真实行为：只要有一个键超限，整批 set 都会被拒绝，且什么都不写入
                    const oversized = Object.entries(values).some(
                        ([key, value]) => syncItemBytes(key, value) > ITEM_LIMIT
                    );
                    if (oversized) {
                        Object.assign(chrome.runtime, { lastError: { message: "quota exceeded" } });
                        done();
                        Reflect.deleteProperty(chrome.runtime, "lastError");
                        return;
                    }

                    const changes: StorageChangesObject = {};
                    for (const [key, value] of Object.entries(values)) {
                        changes[key] = { oldValue: persisted[key], newValue: value };
                        persisted[key] = JSON.parse(JSON.stringify(value));
                    }

                    applyChanges(changes);
                    done();
                },
                remove: (keys: string | string[], done: () => void = () => undefined) => {
                    const changes: StorageChangesObject = {};
                    for (const key of Array.isArray(keys) ? keys : [keys]) {
                        changes[key] = { oldValue: persisted[key], newValue: undefined };
                        delete persisted[key];
                    }

                    applyChanges(changes);
                    done();
                },
            },
            local: { get: (_keys: null, done: (items: Record<string, unknown>) => void) => done({}) },
        },
    } as unknown as typeof chrome;

    const config = new ProtoConfig<Settings, LocalSettings>(
        defaults,
        { navigationApiAvailable: false },
        () => undefined,
        false,
        shardedCodecs
    );
    await config.ready;

    return {
        config,
        persisted,
        writeAttempts,
        shardKeys: () => Object.keys(persisted).filter((key) => key.startsWith(`${logicalKey}__`)),
        /** 让 20ms 合批的写入落地 */
        flush: () => jest.advanceTimersByTime(50),
        external: (values: Record<string, unknown>) => {
            const changes: StorageChangesObject = {};
            for (const [key, value] of Object.entries(values)) {
                changes[key] = { oldValue: persisted[key], newValue: value };
                persisted[key] = value;
            }
            applyChanges(changes);
        },
    };
}

afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
});

test("a rule set larger than the 8KB item limit is stored as shards without losing anything", async () => {
    const { config, persisted, shardKeys } = await setup();
    const value = rules(30);

    // 整组一起写会超过单项上限，正是会静默丢数据的场景
    expect(syncItemBytes(logicalKey, value)).toBeGreaterThan(ITEM_LIMIT);

    config.config.dynamicAndCommentSponsorRegexUserRules = value;

    expect(shardKeys().length).toBeGreaterThan(1);
    // 逻辑键本身不再写进存储
    expect(persisted[logicalKey]).toBeUndefined();
    for (const key of shardKeys()) {
        expect(syncItemBytes(key, persisted[key])).toBeLessThanOrEqual(ITEM_LIMIT);
    }

    // 重新加载（模拟重开选项页/新会话）后内容完整
    const reloaded = await setup(persisted);
    expect(reloaded.config.config.dynamicAndCommentSponsorRegexUserRules).toEqual(value);
});

test("shards fold back into the logical key and the raw shard keys stay out of the config", async () => {
    const { config, persisted } = await setup();
    config.config.dynamicAndCommentSponsorRegexUserRules = rules(12);

    const reloaded = await setup(persisted);

    expect(reloaded.config.cachedSyncConfig![logicalKey]).toEqual(rules(12));
    for (const key of Object.keys(reloaded.config.cachedSyncConfig!)) {
        expect(key.startsWith(`${logicalKey}__`)).toBe(false);
    }
});

test("a write from this page does not notify its own listeners", async () => {
    const { config } = await setup();
    const observed = jest.fn();
    config.configSyncListeners.push(observed);

    config.config.dynamicAndCommentSponsorRegexUserRules = rules(12);

    expect(observed).not.toHaveBeenCalled();
});

test("a multi-shard write is merged as one batch, without incomplete-shard noise", async () => {
    const { config } = await setup();
    const log = jest.spyOn(console, "error").mockImplementation(() => undefined);

    config.config.dynamicAndCommentSponsorRegexUserRules = rules(30);

    // 同一次 set 的各个分片必须一起合并，否则中间状态会被当成「分片不齐」
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
});

test("shards delivered one event at a time merge once the set is complete", async () => {
    const { config, external } = await setup();
    const log = jest.spyOn(console, "error").mockImplementation(() => undefined);
    const debug = jest.spyOn(console, "debug").mockImplementation(() => undefined);
    const observed = jest.fn();
    config.configSyncListeners.push(observed);
    const codec = shardedCodecs.get(logicalKey)!;
    const remote = rules(12);
    const payloads = codec.encode(remote)!;
    expect(payloads.length).toBeGreaterThan(1);

    // 同步可能分批送达：凑齐之前保留旧值，而不是拼出半份数据
    for (const [index, payload] of payloads.entries()) {
        external({ [codec.shardKey(index)]: payload });
    }

    expect(config.config.dynamicAndCommentSponsorRegexUserRules).toEqual(remote);
    // 中间状态是正常现象，不该当成错误刷控制台；也只通知一次最终值
    expect(log).not.toHaveBeenCalled();
    expect(debug).toHaveBeenCalled();
    expect(observed).toHaveBeenCalledTimes(1);
    log.mockRestore();
    debug.mockRestore();
});

test("a remote shard change notifies listeners with the merged value", async () => {
    const { config, external } = await setup();
    config.config.dynamicAndCommentSponsorRegexUserRules = rules(12);

    const observed = jest.fn();
    config.configSyncListeners.push(observed);

    const remote = rules(3);
    const codec = shardedCodecs.get(logicalKey)!;
    const payloads = codec.encode(remote)!;
    external(Object.fromEntries(payloads.map((payload, index) => [codec.shardKey(index), payload])));

    expect(observed).toHaveBeenCalledTimes(1);
    expect(config.config.dynamicAndCommentSponsorRegexUserRules).toEqual(remote);
});

test("shrinking the rule set removes the shards that are no longer used", async () => {
    const { config, shardKeys, flush } = await setup();
    config.config.dynamicAndCommentSponsorRegexUserRules = rules(30);
    flush();
    const grown = shardKeys();
    expect(grown.length).toBeGreaterThan(1);

    config.config.dynamicAndCommentSponsorRegexUserRules = rules(1);
    flush();

    expect(shardKeys()).toEqual([`${logicalKey}__0`]);
});

test("a rule too large for a single item is rejected and the cached value rolls back", async () => {
    const { config, persisted, shardKeys } = await setup();
    const log = jest.spyOn(console, "error").mockImplementation(() => undefined);

    const saved = rules(2, 20);
    config.config.dynamicAndCommentSponsorRegexUserRules = saved;
    expect(shardKeys()).toEqual([`${logicalKey}__0`]);

    // 单条 4000 汉字 ≈ 12KB，切到哪一片都超过 8KB
    config.config.dynamicAndCommentSponsorRegexUserRules = [{ id: "huge", pattern: "广".repeat(4000) }];

    expect(config.hasFailedSyncWrite(logicalKey)).toBe(true);
    expect(log).toHaveBeenCalled();
    // 界面读到的仍是已经落地的旧值，而不是「看起来保存成功」的新值
    expect(config.config.dynamicAndCommentSponsorRegexUserRules).toEqual(saved);
    expect(syncItemBytes(`${logicalKey}__0`, persisted[`${logicalKey}__0`])).toBeLessThanOrEqual(ITEM_LIMIT);

    log.mockRestore();
});

test("deleting the key removes every shard", async () => {
    const { config, persisted } = await setup();
    config.config.dynamicAndCommentSponsorRegexUserRules = rules(30);

    Reflect.deleteProperty(config.config, logicalKey);

    expect(Object.keys(persisted).filter((key) => key.startsWith(logicalKey))).toEqual([]);
});

test("removeSyncKey removes a sharded key and all of its shards", async () => {
    const { config, persisted } = await setup();
    config.config.dynamicAndCommentSponsorRegexUserRules = rules(30);
    expect(Object.keys(persisted).filter((key) => key.startsWith(`${logicalKey}__`)).length).toBeGreaterThan(1);

    // 迁移收尾用这个入口：旧键可能是分片键，残留分片会读回旧值
    config.removeSyncKey(logicalKey);

    expect(Object.keys(persisted).filter((key) => key.startsWith(logicalKey))).toEqual([]);
    // 删除事件会让缓存回落到默认值；关键是存储里既没有裸键也没有残留分片
    expect(config.config.dynamicAndCommentSponsorRegexUserRules).toEqual([]);
});

test("an upgraded install reads the legacy bare key, then normalises it to shards", async () => {
    // 升级路径：老版本把同一个键写成未切片的一条数组
    const legacy = rules(3, 20);
    const { config, persisted } = await setup({ [logicalKey]: legacy });

    expect(config.config.dynamicAndCommentSponsorRegexUserRules).toEqual(legacy);

    config.config.dynamicAndCommentSponsorRegexUserRules = rules(2, 20);

    // 分片落地后，未切片的裸键被清掉，且清理不会把缓存清空
    expect(persisted[logicalKey]).toBeUndefined();
    expect(Object.keys(persisted).filter((key) => key.startsWith(`${logicalKey}__`))).not.toEqual([]);
    expect(config.config.dynamicAndCommentSponsorRegexUserRules).toEqual(rules(2, 20));
});

test("shards win over a leftover bare key at startup", async () => {
    const codec = shardedCodecs.get(logicalKey)!;
    const shardValue = rules(4, 20);
    const payloads = codec.encode(shardValue)!;

    const { config } = await setup({
        [logicalKey]: rules(9, 20),
        ...Object.fromEntries(payloads.map((payload, index) => [codec.shardKey(index), payload])),
    });

    expect(config.config.dynamicAndCommentSponsorRegexUserRules).toEqual(shardValue);
});

test("a long single setting is stored as shards and read back whole", async () => {
    const { config, persisted, shardKeys } = await setup();
    // 4000 个汉字 ≈ 12KB：单条键必然超限，而这是这个文本框自己的字符上限
    const text = "广".repeat(4000);
    expect(syncItemBytes(textKey, text)).toBeGreaterThan(ITEM_LIMIT);

    config.config.sampleLongText = text;

    const textShardKeys = Object.keys(persisted).filter((key) => key.startsWith(`${textKey}__`));
    expect(textShardKeys.length).toBeGreaterThan(1);
    expect(persisted[textKey]).toBeUndefined();
    for (const key of textShardKeys) expect(syncItemBytes(key, persisted[key])).toBeLessThanOrEqual(ITEM_LIMIT);

    const reloaded = await setup(persisted);
    expect(reloaded.config.config.sampleLongText).toBe(text);
    // 分片键不能泄漏成配置项本身
    expect(Object.keys(reloaded.config.cachedSyncConfig!).some((key) => key.startsWith(`${textKey}__`))).toBe(false);
    expect(shardKeys).toBeDefined();
});

test("an empty long-text setting round-trips as an empty string", async () => {
    const { config, persisted, flush } = await setup();
    config.config.sampleLongText = "彻底隔离|写操作全原子锁";

    config.config.sampleLongText = "";
    flush();

    const reloaded = await setup(persisted);
    expect(reloaded.config.config.sampleLongText).toBe("");
});
