/**
 * 同步存储的分片连接器。
 *
 * chrome.storage.sync 对**单个键**有 8192 字节上限（键名 + JSON 值），一旦超限，
 * 同一次 set 里的所有键都会被一起拒绝，而配置代理只会打印一条 console 错误，
 * 于是「改过的大数组」看起来保存成功、重载后却消失。
 *
 * 这里把一个大数组拆成 `键名__0`、`键名__1` … 若干物理键，每个物理键都留在单项
 * 上限之内；读写时由 codec 负责拆开与合并，逻辑键（`Config.config.xxx`）本身
 * 不再写进同步存储。
 */

/** chrome.storage.sync 的单项字节上限 */
export const SYNC_ITEM_LIMIT = 8192;
/** 分片目标大小：给键名和打包字段留出余量，避免刚好卡在上限上 */
export const SYNC_ITEM_BUDGET = 7000;
/** 分片数上限：正常数组远达不到，纯粹用来挡住损坏的载荷 */
export const MAX_SHARD_COUNT = 64;

/**
 * 分片载荷。每一片都自带总片数与本批版本，因此：
 * - 任意一片单独读出来就能知道该读几片；
 * - 写入缩容后残留的旧分片（索引 >= n）会被忽略，不需要原子删除；
 * - 多设备并发写入造成的混装（各片版本不一致）能被识别出来，而不是静默拼错。
 */
export interface ShardPayload<T> {
    /** 同一批分片共用的版本戳 */
    v: string;
    /** 总片数 */
    n: number;
    /** 本片索引 */
    i: number;
    /** 本片承载的数据 */
    items: T[];
}

export interface ShardedCodec<V> {
    /** 逻辑键 -> 第 index 片的物理键 */
    shardKey(index: number): string;
    /** 逻辑值 -> 各分片载荷；无法装进单项时返回 null，由调用方提示而不是静默丢弃 */
    encode(value: V): ShardPayload<unknown>[] | null;
    /** 各分片载荷 -> 逻辑值；分片缺失或版本不一致时返回 undefined */
    decode(payloads: (ShardPayload<unknown> | undefined)[]): V | undefined;
}

/** 与 chrome.storage.sync 一致的口径：键名 + JSON 值的 UTF-8 字节数 */
export function syncItemBytes(key: string, value: unknown): number {
    return new TextEncoder().encode(JSON.stringify({ [key]: value })).length;
}

export function isShardPayload(value: unknown): value is ShardPayload<unknown> {
    if (typeof value !== "object" || value === null) return false;
    const payload = value as ShardPayload<unknown>;
    return (
        typeof payload.v === "string" &&
        typeof payload.n === "number" &&
        Number.isInteger(payload.n) &&
        payload.n >= 1 &&
        payload.n <= MAX_SHARD_COUNT &&
        typeof payload.i === "number" &&
        Number.isInteger(payload.i) &&
        payload.i >= 0 &&
        payload.i < payload.n &&
        Array.isArray(payload.items)
    );
}

export function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 匹配某个逻辑键的所有分片键，捕获下标 */
export function shardKeyPattern(logicalKey: string): RegExp {
    return new RegExp(`^${escapeRegExp(logicalKey)}__(\\d+)$`);
}

/**
 * 比较两个存储值。chrome.storage 回读时会**重排对象键**（按字母序），
 * 所以直接比 JSON 文本会把「自己写的回显」误判成远端变更，这里按规范化文本比较。
 */
export function storageValueEquals(first: unknown, second: unknown): boolean {
    return canonicalJson(first) === canonicalJson(second);
}

function canonicalJson(value: unknown): string | undefined {
    return JSON.stringify(value, (_key, nested) => {
        if (nested && typeof nested === "object" && !Array.isArray(nested)) {
            return Object.fromEntries(
                Object.entries(nested as Record<string, unknown>).sort(([first], [second]) =>
                    first < second ? -1 : first > second ? 1 : 0
                )
            );
        }

        return nested;
    });
}

/**
 * 数组专用连接器：按单项预算把数组顺序切成若干片。
 *
 * 单片上限比逻辑键的 8KB 更紧（要装下打包字段），因此切片是在保存前完成的，
 * 写入时不会再撞上配额。
 */
export function createArrayShardCodec<T>(logicalKey: string): ShardedCodec<T[]> {
    const shardKey = (index: number) => `${logicalKey}__${index}`;

    return {
        shardKey,

        encode(items: T[]): ShardPayload<unknown>[] | null {
            const version = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
            const chunks: T[][] = [];

            for (const item of items) {
                const current = chunks[chunks.length - 1];
                if (!current) {
                    chunks.push([item]);
                    continue;
                }

                const candidate = [...current, item];
                // 估大小时还不知道最终片数，n 先写 0；余量足够覆盖这几个字节的差
                const size = syncItemBytes(shardKey(chunks.length - 1), {
                    v: version,
                    n: 0,
                    i: chunks.length - 1,
                    items: candidate,
                });
                if (size > SYNC_ITEM_BUDGET) chunks.push([item]);
                else chunks[chunks.length - 1] = candidate;
            }

            if (chunks.length === 0) chunks.push([]);
            // 解码端只接受不超过 MAX_SHARD_COUNT 片；多出来的片写进去也读不回来，宁可当场失败
            if (chunks.length > MAX_SHARD_COUNT) return null;

            const payloads = chunks.map((chunk, index) => ({
                v: version,
                n: chunks.length,
                i: index,
                items: chunk as unknown[],
            }));

            for (let index = 0; index < payloads.length; index++) {
                // 单条数据自己就超过单项上限：拒绝写入，交给上层提示，而不是丢掉它
                if (syncItemBytes(shardKey(index), payloads[index]) > SYNC_ITEM_LIMIT) return null;
            }

            return payloads;
        },

        decode(payloads: (ShardPayload<unknown> | undefined)[]): T[] | undefined {
            const head = payloads[0];
            if (!isShardPayload(head)) return undefined;

            const items: T[] = [];
            for (let index = 0; index < head.n; index++) {
                const payload = payloads[index];
                // 缺片、越界或版本不一致（多设备混装）都视为无效，保留旧值而不是拼出半份数据
                if (!isShardPayload(payload) || payload.n !== head.n || payload.i !== index || payload.v !== head.v) {
                    return undefined;
                }

                items.push(...(payload.items as T[]));
            }

            return items;
        },
    };
}

/**
 * 字符串专用连接器：按单项预算把一段长文本切成若干片。
 *
 * 数组连接器按「整条」切片，一条数据自己就超过单项上限时只能拒绝写入；
 * 单段文本（例如「每行一条」的用户正则）没有可切的条目，只能按字符切，
 * 所以这里按 JSON 编码后的字节数累积，并且只在码点边界断开，不会切坏汉字或代理对。
 */
export function createStringShardCodec(logicalKey: string): ShardedCodec<string> {
    const shardKey = (index: number) => `${logicalKey}__${index}`;

    /** 单片的固定开销：载荷字段本身 + 字符串两侧的引号 */
    const shardOverhead = (index: number, version: string) =>
        syncItemBytes(shardKey(index), { v: version, n: 0, i: index, items: [] }) + 2;

    /** 一个码点写进 JSON 后占的字节数（不含外层引号）；转义字符按转义后的长度算 */
    const charCosts = new Map<string, number>();
    const charCost = (char: string) => {
        let cost = charCosts.get(char);
        if (cost === undefined) {
            cost = new TextEncoder().encode(JSON.stringify(char)).length - 2;
            charCosts.set(char, cost);
        }

        return cost;
    };

    return {
        shardKey,

        encode(text: string): ShardPayload<unknown>[] | null {
            const version = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
            const chars = Array.from(text);
            const chunks: string[] = [];

            let cursor = 0;
            while (cursor < chars.length) {
                // 剩下一个字符都放不下的预算说明键名过长，直接回退，避免死循环
                const allowance = SYNC_ITEM_BUDGET - shardOverhead(chunks.length, version);
                if (allowance <= 0) return null;

                let used = 0;
                let chunk = "";
                while (cursor < chars.length) {
                    const cost = charCost(chars[cursor]);
                    if (used + cost > allowance) break;
                    used += cost;
                    chunk += chars[cursor];
                    cursor++;
                }

                if (chunk === "") return null;
                chunks.push(chunk);
            }

            // 空字符串也要留一片，读回来才知道「这个键存在且为空」
            if (chunks.length === 0) chunks.push("");
            // 解码端只接受不超过 MAX_SHARD_COUNT 片；多出来的片写进去也读不回来，宁可当场失败
            if (chunks.length > MAX_SHARD_COUNT) return null;

            const payloads = chunks.map((chunk, index) => ({
                v: version,
                n: chunks.length,
                i: index,
                items: [chunk as unknown],
            }));

            for (let index = 0; index < payloads.length; index++) {
                if (syncItemBytes(shardKey(index), payloads[index]) > SYNC_ITEM_LIMIT) return null;
            }

            return payloads;
        },

        decode(payloads: (ShardPayload<unknown> | undefined)[]): string | undefined {
            const head = payloads[0];
            if (!isShardPayload(head)) return undefined;

            let text = "";
            for (let index = 0; index < head.n; index++) {
                const payload = payloads[index];
                // 缺片、越界或版本不一致（多设备混装）都视为无效，保留旧值而不是拼出半份文本
                if (!isShardPayload(payload) || payload.n !== head.n || payload.i !== index || payload.v !== head.v) {
                    return undefined;
                }
                if (payload.items.length !== 1 || typeof payload.items[0] !== "string") return undefined;

                text += payload.items[0];
            }

            return text;
        },
    };
}
