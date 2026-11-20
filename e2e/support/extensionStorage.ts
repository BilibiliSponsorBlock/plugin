import type { Worker } from "@playwright/test";

export async function readSyncStorage<T>(serviceWorker: Worker, key: string): Promise<T> {
    return await serviceWorker.evaluate(async (storageKey) => {
        const chromeApi = (globalThis as { chrome: typeof chrome }).chrome;
        const result = await chromeApi.storage.sync.get(storageKey);
        return result[storageKey];
    }, key);
}

export async function readLocalStorage<T>(serviceWorker: Worker, key: string): Promise<T> {
    return await serviceWorker.evaluate(async (storageKey) => {
        const chromeApi = (globalThis as { chrome: typeof chrome }).chrome;
        const result = await chromeApi.storage.local.get(storageKey);
        return result[storageKey];
    }, key);
}

export async function writeSyncStorage(serviceWorker: Worker, values: Record<string, unknown>): Promise<void> {
    await serviceWorker.evaluate(async (storageValues) => {
        const chromeApi = (globalThis as { chrome: typeof chrome }).chrome;
        await chromeApi.storage.sync.set(storageValues);
    }, values);
}

export async function writeLocalStorage(serviceWorker: Worker, values: Record<string, unknown>): Promise<void> {
    await serviceWorker.evaluate(async (storageValues) => {
        const chromeApi = (globalThis as { chrome: typeof chrome }).chrome;
        await chromeApi.storage.local.set(storageValues);
    }, values);
}

/**
 * 读取分片存储的逻辑键。连接器把它拆成了 `键名__0`、`键名__1` …，
 * 逻辑键本身不再写进存储，所以测试也要按分片合并回来。
 */
export async function readShardedSyncStorage<T>(serviceWorker: Worker, logicalKey: string): Promise<T[] | undefined> {
    return await serviceWorker.evaluate(async (key) => {
        const chromeApi = (globalThis as { chrome: typeof chrome }).chrome;
        const all = (await chromeApi.storage.sync.get(null)) as Record<string, unknown>;

        const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const pattern = new RegExp(`^${escaped}__(\\d+)$`);
        const shards: Array<{ v: string; n: number; i: number; items: unknown[] } | undefined> = [];

        for (const [storageKey, value] of Object.entries(all)) {
            const match = pattern.exec(storageKey);
            if (match) shards[Number(match[1])] = value as { v: string; n: number; i: number; items: unknown[] };
        }

        const head = shards[0];
        if (!head || typeof head.n !== "number") return undefined;

        const items: unknown[] = [];
        for (let index = 0; index < head.n; index++) {
            const shard = shards[index];
            if (!shard || shard.n !== head.n || shard.v !== head.v) return undefined;
            items.push(...shard.items);
        }

        return items as T[];
    }, logicalKey);
}

/**
 * 读取分片存储的**长文本**逻辑键（如 commentAicgCustomRules）。
 * 每片只装一段文本，合并就是把各片按顺序拼起来。
 */
export async function readShardedSyncText(serviceWorker: Worker, logicalKey: string): Promise<string | undefined> {
    return await serviceWorker.evaluate(async (key) => {
        const chromeApi = (globalThis as { chrome: typeof chrome }).chrome;
        const all = (await chromeApi.storage.sync.get(null)) as Record<string, unknown>;

        const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const pattern = new RegExp(`^${escaped}__(\\d+)$`);
        const shards: Array<{ v: string; n: number; i: number; items: unknown[] } | undefined> = [];

        for (const [storageKey, value] of Object.entries(all)) {
            const match = pattern.exec(storageKey);
            if (match) shards[Number(match[1])] = value as { v: string; n: number; i: number; items: unknown[] };
        }

        const head = shards[0];
        if (!head || typeof head.n !== "number") return undefined;

        let text = "";
        for (let index = 0; index < head.n; index++) {
            const shard = shards[index];
            if (!shard || shard.n !== head.n || shard.v !== head.v) return undefined;
            if (shard.items.length !== 1 || typeof shard.items[0] !== "string") return undefined;
            text += shard.items[0];
        }

        return text;
    }, logicalKey);
}

/** 逻辑键当前占用的物理分片键，用来断言「切片」确实生效 */export async function listShardKeys(serviceWorker: Worker, logicalKey: string): Promise<string[]> {
    return await serviceWorker.evaluate(async (key) => {
        const chromeApi = (globalThis as { chrome: typeof chrome }).chrome;
        const all = await chromeApi.storage.sync.get(null);
        return Object.keys(all)
            .filter((storageKey) => storageKey.startsWith(`${key}__`))
            .sort();
    }, logicalKey);
}

/** 每个同步存储项的字节数（键名 + JSON 值），与 chrome 的计费口径一致 */
export async function readSyncItemSizes(serviceWorker: Worker): Promise<Record<string, number>> {
    return await serviceWorker.evaluate(async () => {
        const chromeApi = (globalThis as { chrome: typeof chrome }).chrome;
        const all = await chromeApi.storage.sync.get(null);
        const encoder = new TextEncoder();

        const sizes: Record<string, number> = {};
        for (const [key, value] of Object.entries(all)) {
            sizes[key] = encoder.encode(JSON.stringify({ [key]: value })).length;
        }

        return sizes;
    });
}
