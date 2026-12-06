import { isFirefox } from "../utils/";
import { SERVER_ROUTER_STORAGE_KEY } from "./serverConfig";
import { logLocalStorageError } from "../utils/storage";
import {
    ShardPayload,
    ShardedCodec,
    isShardPayload,
    shardKeyPattern,
    storageValueEquals,
} from "./shardedStorage";

export interface SyncStorage {
    invidiousInstances: string[];
}

export interface LocalStorage {
    navigationApiAvailable: boolean;
}

interface StorageObjects<T, U> {
    sync: T;
    local: U;
}

export type StorageChangesObject = { [key: string]: chrome.storage.StorageChange };

export type Keybind = {
    key: string | null;
    code?: string | null;
    ctrl?: boolean | null;
    alt?: boolean | null;
    shift?: boolean | null;
};

/** 分片写入的归属信息，用于写入成功后清理残留分片、失败后回滚缓存 */
interface ShardOwner {
    logicalKey: string;
    /** 本次写入用到的分片数 */
    shardCount: number;
    /** 本次写入的逻辑值 */
    value: unknown;
}

interface SyncEntry {
    value: unknown;
    owner?: ShardOwner;
}

export class ProtoConfig<T extends SyncStorage, U extends LocalStorage> {
    configLocalListeners: Array<(changes: StorageChangesObject) => unknown> = [];
    configSyncListeners: Array<(changes: StorageChangesObject) => unknown> = [];
    syncDefaults: T;
    localDefaults: U;
    cachedSyncConfig: T | null = null;
    cachedLocalStorage: U | null = null;
    config: T | null = null;
    local: U | null = null;
    readonly ready: Promise<void>;
    inDeArrow = false;
    /** 需要分片存储的逻辑键：键名 -> 连接器 */
    shardedCodecs: Map<string, ShardedCodec<unknown>>;
    /** 逻辑键当前已知的分片载荷，改动时同步维护，避免每次变更都回读存储 */
    private shardedPayloads = new Map<string, (ShardPayload<unknown> | undefined)[]>();
    /** 逻辑键已确认落地的值，写入失败时用它回滚 */
    private shardedCommitted = new Map<string, unknown>();
    /** 逻辑键写过的最大的分片下标，缩容时用它找出残留分片 */
    private shardedMaxIndex = new Map<string, number>();
    /** 逻辑键的分片键正则缓存 */
    private shardPatterns = new Map<string, RegExp>();
    /** 已清理过未切片裸键的逻辑键（老版本留下的写法） */
    private bareKeysCleaned = new Set<string>();
    /** 最近一次写入失败的逻辑键 */
    private failedSyncWrites = new Set<string>();
    private inFlightSyncWrites = 0;
    private syncWriteWaiters: Array<() => void> = [];

    constructor(
        syncDefaults: T,
        localDefaults: U,
        migrateOldSyncFormats: (config: T, initialSyncKeys: ReadonlySet<string>) => void,
        inDeArrow = false,
        shardedCodecs: Map<string, ShardedCodec<unknown>> = new Map()
    ) {
        this.syncDefaults = syncDefaults;
        this.localDefaults = localDefaults;
        this.inDeArrow = inDeArrow;
        this.shardedCodecs = shardedCodecs;

        this.ready = this.setupConfig(migrateOldSyncFormats).then((result) => {
            this.config = result?.sync;
            this.local = result?.local;
        });
    }

    configProxy(): StorageObjects<T, U> {
        const codecs = this.shardedCodecs;
        const pendingSync = new Map<string, SyncEntry>();

        const releaseGuards = (items: Map<string, SyncEntry>) => {
            for (const [key, entry] of items) {
                if (pendingSync.get(key) === entry) pendingSync.delete(key);
            }
        };

        const writeSync = (items: Map<string, SyncEntry>) => {
            const values = Object.fromEntries([...items].map(([key, entry]) => [key, this.serializeSyncValue(key, entry.value)]));
            chrome.storage.sync.set(values, () => {
                const error = chrome.runtime.lastError;
                releaseGuards(items);

                // 记录/清除每个逻辑键的写入结论：迁移收尾据此判断能不能删掉旧键。
                for (const [key, entry] of items) {
                    // 分片的物理键（`键名__N`）不记：逻辑键的结论由下面的 commit/rollback 负责
                    if (entry.owner) continue;
                    if (error) this.failedSyncWrites.add(key);
                    else this.failedSyncWrites.delete(key);
                }

                const owners = new Map<string, ShardOwner>();
                for (const [key, entry] of items) {
                    if (!entry.owner) continue;

                    // 头片（__0）每次写入都会被覆盖，它的归属就是这次写入的真实片数；
                    // 只认头片，避免用到更早那次写入的片数去清理这次刚写好的分片
                    const codec = this.shardedCodecs.get(entry.owner.logicalKey);
                    if (codec && key === codec.shardKey(0)) owners.set(entry.owner.logicalKey, entry.owner);
                }

                if (error) {
                    console.error("Could not save settings:", error.message);
                    for (const owner of owners.values()) this.rollbackShardedWrite(owner);
                } else {
                    for (const owner of owners.values()) this.commitShardedWrite(owner);
                }

                // 放在最后：等 flushSyncWrites 的调用方看到的一定是已经定论的结果
                this.settleSyncWrite();
            });
        };

        chrome.storage.onChanged.addListener((changes: { [key: string]: chrome.storage.StorageChange }, areaName) => {
            if (areaName === "sync") {
                const currentChanges: StorageChangesObject = {};
                // 同一批 set 里的分片要一起合并，否则中间状态会被当成「分片不齐」
                const shardChanges = new Map<string, Array<{ index: number; newValue: unknown }>>();

                for (const key in changes) {
                    const shard = this.findShard(key);
                    if (shard) {
                        const updates = shardChanges.get(shard.logicalKey) ?? [];
                        updates.push({ index: shard.index, newValue: changes[key].newValue });
                        shardChanges.set(shard.logicalKey, updates);
                        continue;
                    }

                    // 分片存储的逻辑键只会以分片形式存在；裸键是写入后的清理残留，别让它清空缓存
                    if (codecs.has(key) && changes[key].newValue === undefined) continue;

                    const pending = pendingSync.get(key);
                    const newValue = this.normalizeSyncValue(key, changes[key].newValue);
                    // An older write may finish while a newer local edit is queued or in flight.
                    if (pending && !storageValueEquals(pending.value, newValue)) continue;
                    this.cachedSyncConfig![key] = newValue;
                    currentChanges[key] = { ...changes[key], newValue };
                }

                for (const [logicalKey, updates] of shardChanges) {
                    // 合并结果没变就不上报，天然抑制自己写入产生的回显
                    const change = this.applyShardChanges(logicalKey, updates);
                    if (change) currentChanges[logicalKey] = change;
                }

                if (Object.keys(currentChanges).length) for (const callback of this.configSyncListeners) {
                    callback(currentChanges);
                }
            } else if (areaName === "local") {
                for (const key in changes) {
                    // skip bsb_cache
                    if (key.startsWith("bsb_cache") || key === SERVER_ROUTER_STORAGE_KEY) {
                        continue;
                    }
                    this.cachedLocalStorage![key] = changes[key].newValue;
                }

                for (const callback of this.configLocalListeners) {
                    callback(changes);
                }
            }
        });

        let lastSet = 0;
        const nextToUpdate = new Map<string, SyncEntry>();
        let activeTimeout: NodeJS.Timeout | null = null;

        const queueSyncWrite = (entries: Map<string, SyncEntry>) => {
            for (const [key, entry] of entries) pendingSync.set(key, entry);

            if (Date.now() - lastSet < 100) {
                for (const [key, entry] of entries) nextToUpdate.set(key, entry);
                if (!activeTimeout) {
                    this.trackSyncWrite();
                    activeTimeout = setTimeout(() => {
                        const items = new Map(nextToUpdate);
                        nextToUpdate.clear();
                        activeTimeout = null;
                        if (items.size) writeSync(items);
                        else this.settleSyncWrite();
                    }, 20);
                }

                return;
            }

            for (const key of entries.keys()) nextToUpdate.delete(key);
            this.trackSyncWrite();
            writeSync(entries);

            lastSet = Date.now();
        };

        const self = this;
        const syncHandler: ProxyHandler<SyncStorage> = {
            set<K extends keyof SyncStorage>(obj: SyncStorage, prop: K, value: SyncStorage[K]) {
                const logicalKey = prop as string;
                const codec = codecs.get(logicalKey);
                value = self.normalizeSyncValue(logicalKey, value) as SyncStorage[K];

                if (codec) {
                    const payloads = codec.encode(value);
                    if (payloads === null) {
                        // 单条数据自己就超过单项上限：拒绝写入并回滚，避免界面显示已保存
                        console.error(`Could not save settings: ${logicalKey} does not fit in a storage item`);
                        self.failedSyncWrites.add(logicalKey);
                        return true;
                    }

                    const owner: ShardOwner = { logicalKey, shardCount: payloads.length, value };
                    self.cachedSyncConfig![prop] = value;
                    self.shardedMaxIndex.set(
                        logicalKey,
                        Math.max(self.shardedMaxIndex.get(logicalKey) ?? -1, payloads.length - 1)
                    );
                    self.shardedPayloads.set(logicalKey, payloads);

                    queueSyncWrite(
                        new Map(payloads.map((payload, index) => [codec.shardKey(index), { value: payload, owner }]))
                    );

                    return true;
                }

                self.cachedSyncConfig![prop] = value;
                const entry = { value };
                queueSyncWrite(new Map([[logicalKey, entry]]));

                return true;
            },

            get<K extends keyof SyncStorage>(obj: SyncStorage, prop: K): SyncStorage[K] {
                const data = self.cachedSyncConfig![prop];

                return obj[prop] || data;
            },

            deleteProperty(obj: SyncStorage, prop: keyof SyncStorage) {
                const logicalKey = prop as string;
                const codec = codecs.get(logicalKey);
                if (codec) {
                    // 丢掉这个键已排队的写入，否则合批定时器会把刚删掉的分片写回来
                    const pattern = shardKeyPattern(logicalKey);
                    for (const key of [...nextToUpdate.keys()]) if (pattern.test(key)) nextToUpdate.delete(key);
                    for (const key of [...pendingSync.keys()]) if (pattern.test(key)) pendingSync.delete(key);

                    self.removeShards(logicalKey);
                    return true;
                }

                nextToUpdate.delete(logicalKey);
                pendingSync.delete(logicalKey);
                // 缓存里也要删掉，否则删除后 get 仍会回读到旧值。
                if (self.cachedSyncConfig) delete self.cachedSyncConfig[logicalKey];
                void chrome.storage.sync.remove(logicalKey);

                return true;
            },
        };

        const localHandler: ProxyHandler<LocalStorage> = {
            set<K extends keyof LocalStorage>(obj: LocalStorage, prop: K, value: LocalStorage[K]) {
                self.cachedLocalStorage![prop] = value;

                self.writeLocal(prop, value, ["unsubmittedSegments", "customSkipSound"].includes(prop));

                return true;
            },

            get<K extends keyof LocalStorage>(obj: LocalStorage, prop: K): LocalStorage[K] {
                const data = self.cachedLocalStorage![prop];

                return obj[prop] || data;
            },

            deleteProperty(obj: LocalStorage, prop: keyof LocalStorage) {
                chrome.storage.local.remove(<string>prop, () => {
                    const error = chrome.runtime.lastError;
                    if (error) logLocalStorageError("remove", prop, error);
                });

                return true;
            },
        };

        return {
            sync: new Proxy<T>({ handler: syncHandler } as unknown as T, syncHandler),
            local: new Proxy<U>({ handler: localHandler } as unknown as U, localHandler),
        };
    }

    /** 迁移写入落地后的收尾（例如删除已被新值取代的旧键），默认无操作 */
    finalizeSyncMigration: ((sync: T) => void) | null = null;

    /** 等待所有已排队的同步写入落地（含 20ms 合批） */
    flushSyncWrites(): Promise<void> {
        if (this.inFlightSyncWrites <= 0) return Promise.resolve();

        return new Promise((resolve) => this.syncWriteWaiters.push(resolve));
    }

    /** 某个逻辑键最近一次同步写入是否失败 */
    hasFailedSyncWrite(key: string): boolean {
        return this.failedSyncWrites.has(key);
    }

    private trackSyncWrite(): void {
        this.inFlightSyncWrites += 1;
    }

    private settleSyncWrite(): void {
        this.inFlightSyncWrites -= 1;
        if (this.inFlightSyncWrites > 0) return;

        const waiters = this.syncWriteWaiters;
        this.syncWriteWaiters = [];
        for (const resolve of waiters) resolve();
    }

    private getCachedSync(logicalKey: string): unknown {
        return (this.cachedSyncConfig as unknown as Record<string, unknown>)[logicalKey];
    }

    private setCachedSync(logicalKey: string, value: unknown): void {
        (this.cachedSyncConfig as unknown as Record<string, unknown>)[logicalKey] = value;
    }

    private getDefaultSync(logicalKey: string): unknown {
        return (this.syncDefaults as unknown as Record<string, unknown>)[logicalKey];
    }

    /** 分片键 -> 逻辑键与下标；不是分片键时返回 undefined */
    private findShard(key: string): { logicalKey: string; index: number } | undefined {
        for (const logicalKey of this.shardedCodecs.keys()) {
            const match = this.shardPatternFor(logicalKey).exec(key);
            if (match) return { logicalKey, index: Number(match[1]) };
        }

        return undefined;
    }

    private shardPatternFor(logicalKey: string): RegExp {
        let pattern = this.shardPatterns.get(logicalKey);
        if (!pattern) {
            pattern = shardKeyPattern(logicalKey);
            this.shardPatterns.set(logicalKey, pattern);
        }

        return pattern;
    }

    /** 把存储里的 `键名__N` 折叠回逻辑键，并清掉裸分片键，避免导出/调试信息泄漏分片 */
    private foldShardedStorage(store: Record<string, unknown>): void {
        for (const [logicalKey, codec] of this.shardedCodecs) {
            const pattern = this.shardPatternFor(logicalKey);
            const payloads: (ShardPayload<unknown> | undefined)[] = [];
            let maxIndex = -1;

            for (const key of Object.keys(store)) {
                const match = pattern.exec(key);
                if (!match) continue;

                const index = Number(match[1]);
                const value = store[key];
                payloads[index] = isShardPayload(value) ? value : undefined;
                maxIndex = Math.max(maxIndex, index);
                delete store[key];
            }

            if (maxIndex < 0) continue;

            this.shardedMaxIndex.set(logicalKey, maxIndex);
            this.shardedPayloads.set(logicalKey, payloads);

            const decoded = codec.decode(payloads);
            if (decoded === undefined) {
                console.error(`Incomplete sharded settings for ${logicalKey}, falling back to defaults`);
                continue;
            }

            store[logicalKey] = decoded;
            this.shardedCommitted.set(logicalKey, decoded);
        }
    }

    /**
     * 在内存里合并一批分片变更。
     * 头片（下标 0）决定片数与版本，因此缩容后残留的更高下标会被裁掉；
     * 合并结果与缓存一致时不返回变更，天然抑制自己写入产生的回显。
     */
    private applyShardChanges(
        logicalKey: string,
        updates: Array<{ index: number; newValue: unknown }>
    ): chrome.storage.StorageChange | undefined {
        const payloads = this.shardedPayloads.get(logicalKey) ?? [];
        const previousValue = this.getCachedSync(logicalKey);

        for (const { index, newValue } of updates) {
            payloads[index] = newValue === undefined || !isShardPayload(newValue) ? undefined : newValue;
        }

        const head = payloads[0];
        if (!isShardPayload(head)) {
            // 头片不在（被删除或损坏）：整个逻辑键视为已删除，回到默认值
            this.shardedPayloads.delete(logicalKey);
            this.shardedCommitted.delete(logicalKey);

            const fallback = this.getDefaultSync(logicalKey);
            if (storageValueEquals(previousValue, fallback)) return undefined;

            this.setCachedSync(logicalKey, fallback);

            return { oldValue: previousValue, newValue: fallback };
        }

        // 头片决定片数：缩容后残留的更高下标在这里被裁掉
        if (payloads.length > head.n) payloads.length = head.n;
        this.shardedPayloads.set(logicalKey, payloads);

        const codec = this.shardedCodecs.get(logicalKey)!;
        const decoded = codec.decode(payloads);
        if (decoded === undefined) {
            // 分片不齐或版本不一致：保留旧值，等完整的一批到达再合并。
            //
            // 这是**正常**的中间状态，不是错误：chrome.storage.sync 是按键同步的，
            // 一次 set 写入的多个分片可能被拆成多条 onChanged 逐个送达，也可能与
            // 其他上下文（后台、另一个设置页）的写入交错。真正落地的内容是否完整，
            // 由启动时的 foldShardedStorage() 判断并在那里报错；这里只记一条调试日志，
            // 免得每次多片写入都往控制台刷错误。
            console.debug(`Sharded settings for ${logicalKey} are not complete yet, keeping the previous value`);
            return undefined;
        }

        this.shardedCommitted.set(logicalKey, decoded);
        if (storageValueEquals(previousValue, decoded)) return undefined;

        this.setCachedSync(logicalKey, decoded);

        return { oldValue: previousValue, newValue: decoded };
    }

    /** 删除逻辑键的全部分片 */
    private removeShards(logicalKey: string): void {
        const codec = this.shardedCodecs.get(logicalKey);
        if (!codec) return;

        const payloads = this.shardedPayloads.get(logicalKey) ?? [];
        const maxIndex = Math.max(this.shardedMaxIndex.get(logicalKey) ?? -1, payloads.length - 1);

        this.shardedPayloads.delete(logicalKey);
        this.shardedCommitted.delete(logicalKey);
        this.shardedMaxIndex.delete(logicalKey);
        delete (this.cachedSyncConfig as unknown as Record<string, unknown>)[logicalKey];

        // 老版本可能留下的未切片裸键也要一起清掉
        const keys: string[] = [logicalKey];
        for (let index = 0; index <= maxIndex; index++) keys.push(codec.shardKey(index));

        void chrome.storage.sync.remove(keys, () => {
            if (chrome.runtime.lastError) console.error("Could not remove settings:", chrome.runtime.lastError.message);
        });
    }

    /** 写入成功：记录已落地的值，并清理缩容后多出来的分片 */
    private commitShardedWrite(owner: ShardOwner): void {
        const codec = this.shardedCodecs.get(owner.logicalKey);
        if (!codec) return;

        this.failedSyncWrites.delete(owner.logicalKey);
        this.shardedCommitted.set(owner.logicalKey, owner.value);

        // 分片已经落地，老版本写下的未切片裸键就可以丢掉了（每个逻辑键每次会话只清理一次）
        if (!this.bareKeysCleaned.has(owner.logicalKey)) {
            this.bareKeysCleaned.add(owner.logicalKey);
            void chrome.storage.sync.remove(owner.logicalKey, () => {
                if (chrome.runtime.lastError) {
                    console.error("Could not remove settings:", chrome.runtime.lastError.message);
                }
            });
        }

        // 缩容后多出来的分片已经不在头片的片数里，直接删掉
        const maxIndex = this.shardedMaxIndex.get(owner.logicalKey) ?? owner.shardCount - 1;
        const staleKeys: string[] = [];
        for (let index = owner.shardCount; index <= maxIndex; index++) staleKeys.push(codec.shardKey(index));
        if (!staleKeys.length) return;

        this.shardedMaxIndex.set(owner.logicalKey, owner.shardCount - 1);

        void chrome.storage.sync.remove(staleKeys, () => {
            if (chrome.runtime.lastError) {
                console.error("Could not remove stale settings:", chrome.runtime.lastError.message);
            }
        });
    }

    /** 写入失败时把缓存回滚到已落地的值，避免界面显示已保存、重载后却丢失 */
    private rollbackShardedWrite(owner: ShardOwner): void {
        this.failedSyncWrites.add(owner.logicalKey);

        // 只有缓存里还是这次失败的值时才回滚，别盖掉更新的编辑
        if (this.getCachedSync(owner.logicalKey) !== owner.value) return;

        const committed = this.shardedCommitted.get(owner.logicalKey);
        this.setCachedSync(owner.logicalKey, committed ?? this.getDefaultSync(owner.logicalKey));
    }

    forceSyncUpdate(prop: string): void {
        this.config![prop] = this.cachedSyncConfig![prop];
    }

    /**
     * 删除一个同步键（分片键会连所有分片一起删），用于迁移收尾。
     *
     * 不依赖配置代理是否已就绪：迁移收尾可能在 `Config.config` 赋值前跑，
     * 因此这里直接操作缓存与存储。
     */
    removeSyncKey(key: string): void {
        if (this.shardedCodecs.has(key)) {
            this.removeShards(key);
            return;
        }

        if (this.cachedSyncConfig) delete (this.cachedSyncConfig as unknown as Record<string, unknown>)[key];
        void chrome.storage.sync.remove(key);
    }

    /** 子类可在写入和同步事件的入口兼容历史配置格式。 */
    protected normalizeSyncValue(_key: string, value: unknown): unknown {
        return value;
    }

    /** 存储格式与提供给业务代码的格式可以不同。 */
    protected serializeSyncValue(_key: string, value: unknown): unknown {
        return value;
    }

    syncStorageValues(values: Partial<T>): Record<string, unknown> {
        return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, this.serializeSyncValue(key, value)]));
    }

    forceLocalUpdate(prop: string): void {
        const value = this.cachedLocalStorage![prop];
        // These records are best-effort bookkeeping and should not interrupt browsing.
        this.writeLocal(prop, value, prop !== "navigationApiAvailable" && prop !== "downvotedSegments");
    }

    private writeLocal(prop: string, value: unknown, notify: boolean): void {
        chrome.storage.local.set({ [prop]: value }, () => {
            const error = chrome.runtime.lastError;
            if (!error) return;

            logLocalStorageError("set", prop, error);
            if (notify) alert(`${chrome.i18n.getMessage("storageWriteFailed")}\n\n${error.message}`);
        });
    }

    async fetchConfig(): Promise<void> {
        await Promise.all([
            new Promise<void>((resolve) => {
                chrome.storage.sync.get(null, (items) => {
                    this.cachedSyncConfig = <T>(<unknown>items);

                    if (this.cachedSyncConfig === undefined) {
                        this.cachedSyncConfig = {} as T;

                        if (this.inDeArrow || window.location.href.includes("options.html")) {
                            alert(
                                `${chrome.i18n.getMessage("syncDisabledWarning")}${
                                    this.inDeArrow ? `\n\n${chrome.i18n.getMessage("syncDisabledWarningDeArrow")}` : ``
                                }${
                                    isFirefox() ? `\n\n${chrome.i18n.getMessage("syncDisabledFirefoxSuggestions")}` : ``
                                }`
                            );
                        }
                    } else {
                        // 逻辑键在存储里是分片形式（`键名__N`），读进来先折叠回逻辑键
                        this.foldShardedStorage(<Record<string, unknown>>(<unknown>this.cachedSyncConfig));
                    }

                    resolve();
                });
            }),
            new Promise<void>((resolve) => {
                chrome.storage.local.get(null, (items) => {
                    const error = chrome.runtime.lastError;
                    if (error) logLocalStorageError("get", "*", error);
                    this.cachedLocalStorage = <U>(<unknown>(items ?? {}));
                    resolve();
                });
            }),
        ]);
    }

    async setupConfig(
        migrateOldSyncFormats: (config: T, initialSyncKeys: ReadonlySet<string>) => void
    ): Promise<StorageObjects<T, U>> {
        if (typeof chrome === "undefined") return null as unknown as StorageObjects<T, U>;

        await this.fetchConfig();
        const initialSyncKeys = new Set(Object.keys(this.cachedSyncConfig ?? {}));
        this.addDefaults();
        const result = this.configProxy();
        for (const key of Object.keys(this.cachedSyncConfig!)) {
            const stored = this.cachedSyncConfig![key];
            const normalized = this.normalizeSyncValue(key, stored);
            if (normalized === stored) continue;
            this.cachedSyncConfig![key] = normalized;
            if (initialSyncKeys.has(key) && JSON.stringify(this.serializeSyncValue(key, normalized)) !== JSON.stringify(stored)) {
                result.sync[key] = normalized;
            }
        }
        migrateOldSyncFormats(result.sync, initialSyncKeys);

        // 迁移的写入落地后才做收尾（例如删掉被新值取代的旧键），写入失败时保留旧值。
        // 这里不 await：ready 的解析时机是内容脚本启动路径上的既有竞态前提，推迟它会改变跳过行为
        void this.flushSyncWrites().then(() => this.finalizeSyncMigration?.(result.sync));

        return result;
    }

    // Add defaults
    addDefaults() {
        for (const key in this.syncDefaults) {
            if (!Object.prototype.hasOwnProperty.call(this.cachedSyncConfig, key)) {
                this.cachedSyncConfig![key] = this.syncDefaults[key];
            }
        }

        for (const key in this.localDefaults) {
            if (!Object.prototype.hasOwnProperty.call(this.cachedLocalStorage, key)) {
                this.cachedLocalStorage![key] = this.localDefaults[key];
            }
        }
    }

    isReady(): boolean {
        return this.config !== null;
    }
}

export function keybindEquals(first: Keybind, second: Keybind): boolean {
    if (
        first == null ||
        second == null ||
        Boolean(first.alt) != Boolean(second.alt) ||
        Boolean(first.ctrl) != Boolean(second.ctrl) ||
        Boolean(first.shift) != Boolean(second.shift) ||
        (first.key == null && first.code == null) ||
        (second.key == null && second.code == null)
    )
        return false;
    if (first.code != null && second.code != null) return first.code === second.code;
    if (first.key != null && second.key != null) return first.key.toUpperCase() === second.key.toUpperCase();
    return false;
}

export function formatKey(key: string): string {
    if (key == null) return "";
    else if (key == " ") return "Space";
    else if (key.length == 1) return key.toUpperCase();
    else return key;
}

export function keybindToString(keybind: Keybind): string {
    if (keybind == null || keybind.key == null) return "";

    let ret = "";
    if (keybind.ctrl) ret += "Ctrl + ";
    if (keybind.alt) ret += "Alt + ";
    if (keybind.shift) ret += "Shift + ";

    return (ret += formatKey(keybind.key));
}
