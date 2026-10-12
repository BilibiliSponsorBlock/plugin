import {
    SYNC_ITEM_BUDGET,
    SYNC_ITEM_LIMIT,
    ShardPayload,
    createArrayShardCodec,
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

describe("storageValueEquals", () => {
    test("treats values as equal even though storage reorders object keys", () => {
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
