import {
    MAX_SHARD_COUNT,
    SYNC_ITEM_BUDGET,
    SYNC_ITEM_LIMIT,
    ShardPayload,
    createArrayShardCodec,
    createStringShardCodec,
    storageValueEquals,
    syncItemBytes,
} from "../src/config/shardedStorage";

interface Item {
    id: string;
    pattern: string;
}

const logicalKey = "testShardedRules";
const codec = createArrayShardCodec<Item>(logicalKey);

function items(count: number, patternLength = 10): Item[] {
    return Array.from({ length: count }, (_, index) => ({
        id: `item_${index}`,
        pattern: "广".repeat(patternLength),
    }));
}

function shardSizes(payloads: ShardPayload<unknown>[]): number[] {
    return payloads.map((payload, index) => syncItemBytes(codec.shardKey(index), payload));
}

describe("createArrayShardCodec", () => {
    test("round-trips a small array through a single shard", () => {
        const value = items(2);
        const payloads = codec.encode(value);

        expect(payloads).toHaveLength(1);
        expect(payloads![0]).toMatchObject({ n: 1, i: 0 });
        expect(codec.decode(payloads!)).toEqual(value);
    });

    test("round-trips an empty array", () => {
        const payloads = codec.encode([]);

        expect(payloads).toHaveLength(1);
        expect(codec.decode(payloads!)).toEqual([]);
    });

    test("keeps every shard inside the per-item limit for a large array", () => {
        // 30 条 × 500 汉字 ≈ 47KB，远超 8KB 单项上限
        const value = items(30, 500);
        const payloads = codec.encode(value);

        expect(payloads).not.toBeNull();
        expect(payloads!.length).toBeGreaterThan(1);
        expect(codec.decode(payloads!)).toEqual(value);

        for (const size of shardSizes(payloads!)) {
            expect(size).toBeLessThanOrEqual(SYNC_ITEM_BUDGET);
            expect(size).toBeLessThan(SYNC_ITEM_LIMIT);
        }
    });

    test("uses the same version and shard count on every shard", () => {
        const payloads = codec.encode(items(20, 400))!;

        const versions = new Set(payloads.map((payload) => payload.v));
        const counts = new Set(payloads.map((payload) => payload.n));

        expect(versions.size).toBe(1);
        expect(counts).toEqual(new Set([payloads.length]));
        expect(payloads.map((payload) => payload.i)).toEqual(payloads.map((_, index) => index));
    });

    test("refuses to encode when a single item cannot fit in one storage item", () => {
        // 单条 4000 汉字 ≈ 12KB，已经超过 8KB 单项上限，任何切片都装不下
        expect(codec.encode([{ id: "huge", pattern: "广".repeat(4000) }])).toBeNull();
    });

    test("refuses to encode more shards than the decoder accepts", () => {
        // 解码只认 MAX_SHARD_COUNT 片，超出后写进去也读不回来
        const tooMany = items(MAX_SHARD_COUNT + 1, 2400);
        expect(codec.encode(tooMany)).toBeNull();
    });

    test("rejects an incomplete shard set instead of returning partial data", () => {
        const payloads = codec.encode(items(20, 400))!;

        const missingTail = payloads.slice(0, payloads.length - 1);
        expect(codec.decode(missingTail as (ShardPayload<unknown> | undefined)[])).toBeUndefined();

        const missingHead = [{ ...payloads[0], v: "" }, ...payloads.slice(1)];
        expect(codec.decode(missingHead)).toBeUndefined();
    });

    test("rejects shards from different writes so concurrent devices cannot be mixed", () => {
        const first = codec.encode(items(20, 400))!;
        const second = codec.encode(items(20, 400))!;

        const mixed = [first[0], ...second.slice(1)];
        expect(codec.decode(mixed)).toBeUndefined();
    });

    test("ignores stale shards left above the declared shard count", () => {
        const payloads = codec.encode(items(2))!;

        // 缩容后残留的旧分片：下标 >= n，不参与合并
        const withStale = [...payloads, { v: payloads[0].v, n: payloads[0].n, i: 1, items: [{ id: "stale", pattern: "x" }] }];
        expect(codec.decode(withStale)).toEqual(items(2));
    });
});

describe("createStringShardCodec", () => {
    const textKey = "commentAicgCustomRules";
    const textCodec = createStringShardCodec(textKey);

    function textSizes(payloads: ShardPayload<unknown>[]): number[] {
        return payloads.map((payload, index) => syncItemBytes(textCodec.shardKey(index), payload));
    }

    test("round-trips a short text through a single shard", () => {
        const value = "彻底隔离|写操作全原子锁\n同款链接";
        const payloads = textCodec.encode(value)!;

        expect(payloads).toHaveLength(1);
        expect(payloads[0]).toMatchObject({ n: 1, i: 0 });
        expect(textCodec.decode(payloads)).toBe(value);
    });

    test("round-trips an empty text, so the key still exists but is empty", () => {
        const payloads = textCodec.encode("")!;

        expect(payloads).toHaveLength(1);
        expect(textCodec.decode(payloads)).toBe("");
    });

    test("keeps every shard inside the per-item limit for a text at the character cap", () => {
        // 设置里的上限是 4000 个字符；写满汉字时是 12KB，正是会静默丢数据的场景
        const value = "广".repeat(4000);
        expect(syncItemBytes(textKey, value)).toBeGreaterThan(SYNC_ITEM_LIMIT);

        const payloads = textCodec.encode(value)!;

        expect(payloads.length).toBeGreaterThan(1);
        expect(textCodec.decode(payloads)).toBe(value);
        for (const size of textSizes(payloads)) {
            expect(size).toBeLessThanOrEqual(SYNC_ITEM_BUDGET);
            expect(size).toBeLessThan(SYNC_ITEM_LIMIT);
        }
    });

    test("keeps newlines and surrogate pairs intact while splitting", () => {
        // 换行在 JSON 里是两字节，emoji 是代理对；两种都必须原样读回
        const value = `彻底隔离\n写操作全原子锁\n${"😀".repeat(2000)}`;
        const payloads = textCodec.encode(value)!;

        expect(payloads.length).toBeGreaterThan(1);
        expect(textCodec.decode(payloads)).toBe(value);
    });

    test("rejects an incomplete shard set instead of returning partial text", () => {
        const payloads = textCodec.encode("广".repeat(4000))!;

        const missingTail = payloads.slice(0, payloads.length - 1);
        expect(textCodec.decode(missingTail as (ShardPayload<unknown> | undefined)[])).toBeUndefined();

        const mixedVersion = [{ ...payloads[0], v: "" }, ...payloads.slice(1)];
        expect(textCodec.decode(mixedVersion)).toBeUndefined();
    });

    test("rejects shard contents that are not text", () => {
        const payloads = textCodec.encode("广".repeat(4000))!;
        const corrupted = [{ ...payloads[0], items: [{ not: "text" }] }];

        expect(textCodec.decode(corrupted)).toBeUndefined();
    });

    test("refuses text that would need more shards than the decoder accepts", () => {
        // 约 445KB：按 7KB 一片算会超过 MAX_SHARD_COUNT，写进去也读不回来
        expect(textCodec.encode("广".repeat(MAX_SHARD_COUNT * 2400))).toBeNull();
    });
});

describe("storageValueEquals", () => {    test("treats values as equal even though storage reorders object keys", () => {
        const written = [{ id: "delivery", pattern: "外卖", enabled: false, name: "Food Delivery" }];
        const readBack = [{ enabled: false, id: "delivery", name: "Food Delivery", pattern: "外卖" }];

        expect(JSON.stringify(written)).not.toBe(JSON.stringify(readBack));
        expect(storageValueEquals(written, readBack)).toBe(true);
    });

    test("still detects real differences, including array order", () => {
        expect(storageValueEquals([{ a: 1 }], [{ a: 2 }])).toBe(false);
        expect(storageValueEquals([{ a: 1 }, { b: 2 }], [{ b: 2 }, { a: 1 }])).toBe(false);
        expect(storageValueEquals([1, 2], [2, 1])).toBe(false);
    });
});
