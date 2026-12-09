import { ProtoConfig, StorageChangesObject, SYNC_STORAGE_ERROR_KEY } from '../src/config/config';
import {
    decodeShardedValue, encodeShardedValue, SHARD_ITEM_BUDGET, shardKey, storedShardCount,
    SYNC_QUOTA_BYTES, SYNC_QUOTA_BYTES_PER_ITEM, syncItemBytes,
} from '../src/config/shardedStorage';

jest.mock('../src/utils/', () => ({ isFirefox: () => false }));

const channel = (i: number) => ({ id: `${10000000 + i}`, name: `频道 "${i}" \\ 🎬 UP主` });
const channels = (count: number) => Array.from({ length: count }, (_, i) => channel(i));

describe('shard codec', () => {
    test('values that fit keep the bare layout', () => {
        const encoded = encodeShardedValue('whitelistedChannels', channels(3));
        expect(encoded).toEqual({ items: { whitelistedChannels: channels(3) }, remove: [], count: 0 });
    });

    test('oversized values split into chunks within the per-item quota and round-trip', () => {
        const value = channels(400);
        expect(syncItemBytes('whitelistedChannels', value)).toBeGreaterThan(SYNC_QUOTA_BYTES_PER_ITEM);
        const encoded = encodeShardedValue('whitelistedChannels', value);
        expect(encoded.count).toBeGreaterThan(1);
        for (const [key, item] of Object.entries(encoded.items)) {
            expect(syncItemBytes(key, item)).toBeLessThanOrEqual(SHARD_ITEM_BUDGET);
        }
        expect(decodeShardedValue('whitelistedChannels', encoded.items)).toEqual({ complete: true, value });
    });

    test('chunks never split surrogate pairs even with a tiny budget', () => {
        const value = ['🎬🎬🎬🎬🎬🎬🎬🎬', '“引号” \\ "quote"'];
        const encoded = encodeShardedValue('k', value, 0, 40);
        expect(encoded.count).toBeGreaterThan(2);
        for (let i = 0; i < encoded.count; i++) {
            const data = (encoded.items[shardKey('k', i)] as { data: string }).data;
            expect(data).not.toMatch(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/);
        }
        expect(decodeShardedValue('k', encoded.items)).toEqual({ complete: true, value });
    });

    test('missing, mismatched or corrupt chunks are reported as incomplete', () => {
        const encoded = encodeShardedValue('k', channels(400));
        const missing = { ...encoded.items };
        delete missing[shardKey('k', 1)];
        expect(decodeShardedValue('k', missing)).toEqual({ complete: false });

        const other = encodeShardedValue('k', channels(401), 0, SHARD_ITEM_BUDGET, 'other');
        expect(decodeShardedValue('k', { ...encoded.items, [shardKey('k', 0)]: other.items[shardKey('k', 0)] })).toEqual({ complete: false });
    });

    test('shrinking a value removes chunks that are no longer referenced', () => {
        const large = encodeShardedValue('k', channels(400));
        const smaller = encodeShardedValue('k', channels(150), large.count);
        expect(smaller.count).toBeLessThan(large.count);
        expect(smaller.remove).toEqual(Array.from({ length: large.count - smaller.count }, (_, i) => shardKey('k', smaller.count + i)));
        expect(encodeShardedValue('k', channels(1), smaller.count).remove).toHaveLength(smaller.count);
        // Orphans left by an interrupted cleanup are counted as well.
        expect(storedShardCount('k', { k: [], [shardKey('k', 0)]: {}, [shardKey('k', 1)]: {} })).toBe(2);
    });
});

type Settings = { invidiousInstances: string[]; whitelistedChannels: unknown[]; duration: number };

/** chrome.storage fake that enforces Chrome's sync quotas and fans out onChanged. */
function createStorage() {
    const sync: Record<string, unknown> = {};
    const local: Record<string, unknown> = {};
    const listeners: Array<(changes: StorageChangesObject, area: string) => void> = [];
    const runtime: { lastError?: { message: string } } = {};
    const clone = <V>(value: V): V => value === undefined ? value : JSON.parse(JSON.stringify(value));
    const fail = (message: string, done?: () => void) => { runtime.lastError = { message }; done?.(); delete runtime.lastError; };
    const emit = (changes: StorageChangesObject, area = 'sync') => { for (const listener of listeners) listener(clone(changes), area); };
    let paused: StorageChangesObject[] | null = null;
    const dispatch = (changes: StorageChangesObject) => { if (paused) paused.push(changes); else emit(changes); };

    global.chrome = {
        runtime,
        storage: {
            onChanged: { addListener: (listener) => listeners.push(listener) },
            sync: {
                get: (_keys, done) => done(clone(sync)),
                set: (values: Record<string, unknown>, done?: () => void) => {
                    for (const [key, value] of Object.entries(values)) {
                        if (syncItemBytes(key, value) > SYNC_QUOTA_BYTES_PER_ITEM) return fail('QUOTA_BYTES_PER_ITEM quota exceeded', done);
                    }
                    const next = { ...sync, ...clone(values) };
                    const total = Object.entries(next).reduce((sum, [key, value]) => sum + syncItemBytes(key, value), 0);
                    if (total > SYNC_QUOTA_BYTES) return fail('QUOTA_BYTES quota exceeded', done);
                    const changes: StorageChangesObject = {};
                    for (const [key, value] of Object.entries(values)) {
                        if (JSON.stringify(sync[key]) !== JSON.stringify(value)) changes[key] = { oldValue: sync[key], newValue: clone(value) };
                    }
                    Object.assign(sync, clone(values));
                    if (Object.keys(changes).length) dispatch(changes);
                    done?.();
                    return Promise.resolve();
                },
                remove: (keys: string | string[], done?: () => void) => {
                    const changes: StorageChangesObject = {};
                    for (const key of ([] as string[]).concat(keys)) {
                        if (key in sync) changes[key] = { oldValue: sync[key] };
                        delete sync[key];
                    }
                    if (Object.keys(changes).length) dispatch(changes);
                    done?.();
                    return Promise.resolve();
                },
            },
            local: {
                get: (_keys, done) => done(clone(local)),
                set: (values, done?: () => void) => { Object.assign(local, values); done?.(); },
                remove: (key: string, done?: () => void) => { delete local[key]; done?.(); },
            },
        },
    } as unknown as typeof chrome;

    return {
        sync, local, emit,
        /** Hold storage events, e.g. to deliver them out of order. */
        pause: () => { paused = []; },
        held: () => { const events = paused ?? []; paused = null; return events; },
    };
}

async function createConfig() {
    const config = new ProtoConfig<Settings, { navigationApiAvailable: boolean }>(
        { invidiousInstances: [], whitelistedChannels: [], duration: 4 }, { navigationApiAvailable: false },
        () => undefined, false, ['whitelistedChannels'],
    );
    await config.ready;
    return config;
}

describe('sharded sync settings', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

    test('an oversized list is stored in chunks and reaches another context intact', async () => {
        const storage = createStorage();
        const writer = await createConfig();
        const reader = await createConfig();
        const observed = jest.fn();
        reader.configSyncListeners.push(observed);

        writer.config.whitelistedChannels = channels(400);
        const chunkKeys = Object.keys(storage.sync).filter(key => key.startsWith('whitelistedChannels__'));
        expect(chunkKeys.length).toBeGreaterThan(1);
        expect(reader.config.whitelistedChannels).toEqual(channels(400));
        expect(observed).toHaveBeenCalledTimes(1);
        expect(Object.keys(observed.mock.calls[0][0])).toEqual(['whitelistedChannels']);
        expect(storage.local[SYNC_STORAGE_ERROR_KEY]).toBeUndefined();

        // A fresh context folds the chunks back on startup and never exposes them as settings.
        const restarted = await createConfig();
        expect(restarted.config.whitelistedChannels).toEqual(channels(400));
        expect(Object.keys(restarted.cachedSyncConfig).filter(key => key.includes('__'))).toEqual([]);
    });

    test('shrinking a list back below the quota restores the bare layout and removes chunks', async () => {
        const storage = createStorage();
        const writer = await createConfig();
        writer.config.whitelistedChannels = channels(400);
        jest.advanceTimersByTime(200);
        writer.config.whitelistedChannels = channels(2);
        expect(storage.sync.whitelistedChannels).toEqual(channels(2));
        expect(Object.keys(storage.sync).filter(key => key.startsWith('whitelistedChannels__'))).toEqual([]);
        expect((await createConfig()).config.whitelistedChannels).toEqual(channels(2));
    });

    test('chunks arriving before their manifest are only applied once complete', async () => {
        const storage = createStorage();
        const writer = await createConfig();
        const reader = await createConfig();
        const observed = jest.fn();
        reader.configSyncListeners.push(observed);

        storage.pause();
        writer.config.whitelistedChannels = channels(400);
        const [event] = storage.held();
        const manifest = { whitelistedChannels: event.whitelistedChannels };
        const chunks = Object.fromEntries(Object.entries(event).filter(([key]) => key !== 'whitelistedChannels'));
        const [firstChunk, ...otherChunks] = Object.entries(chunks);

        storage.emit({ [firstChunk[0]]: firstChunk[1] });
        storage.emit(manifest);
        expect(observed).not.toHaveBeenCalled();
        expect(reader.config.whitelistedChannels).toEqual([]);

        storage.emit(Object.fromEntries(otherChunks));
        expect(observed).toHaveBeenCalledTimes(1);
        expect(reader.config.whitelistedChannels).toEqual(channels(400));
    });

    test('an incomplete chunk set on startup falls back to the default value', async () => {
        const storage = createStorage();
        const writer = await createConfig();
        writer.config.whitelistedChannels = channels(400);
        delete storage.sync[shardKey('whitelistedChannels', 1)];
        expect((await createConfig()).config.whitelistedChannels).toEqual([]);
    });

    test('exceeding the total sync quota is recorded and cleared by the next successful write', async () => {
        const storage = createStorage();
        const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        const writer = await createConfig();
        writer.config.whitelistedChannels = channels(3000);
        expect(storage.local[SYNC_STORAGE_ERROR_KEY]).toMatchObject({ keys: ['whitelistedChannels'], message: 'QUOTA_BYTES quota exceeded' });
        expect(Object.keys(storage.sync).filter(key => key.startsWith('whitelistedChannels__'))).toEqual([]);

        jest.advanceTimersByTime(200);
        writer.config.whitelistedChannels = channels(400);
        expect(storage.local[SYNC_STORAGE_ERROR_KEY]).toBeUndefined();
        log.mockRestore();
    });

    test('deleting a sharded setting removes its chunks too', async () => {
        const storage = createStorage();
        const writer = await createConfig();
        writer.config.whitelistedChannels = channels(400);
        delete writer.config.whitelistedChannels;
        expect(Object.keys(storage.sync).filter(key => key.startsWith('whitelistedChannels'))).toEqual([]);
    });
});
