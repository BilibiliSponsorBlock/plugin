/**
 * 插件配置的唯一入口。
 *
 * 设置本身按功能拆在 [config/settingGroups](./config/settingGroups/index.ts) 里：每个组
 * 声明自己的键、默认值、分片、格式修正与一次性迁移。这里只做三件事：
 * 1. 用组装好的默认值/分片表构造 `Config`（`Config.config` 仍是全部逻辑键的并集）；
 * 2. 把读写的格式修正转交给对应组；
 * 3. 保留跨组的通用操作（重置全部设置、迁移收尾）。
 *
 * 存储键名在分组前后完全一致，老用户的同步数据与导出文件都不需要迁移。
 */
import { ProtoConfig } from "./config/config";
import {
    localDefaults,
    normalizeSettingValue,
    runSettingGroupFinalizers,
    runSettingGroupMigrations,
    serializeSettingValue,
    syncDefaults,
    syncShardedCodecs,
} from "./config/settingGroups";
import type { MigrationValues } from "./config/settingGroups/types";
import type { SBConfig, SBStorage } from "./config/settingGroups/settings";
import { migrateSkipRulesRollout } from "./config/skipRulesRollout";

export type { Permission } from "./config/settingGroups/account";
export type { VideoDownvotes } from "./config/settingGroups/runtime";

class ConfigClass extends ProtoConfig<SBConfig, SBStorage> {
    finalizeSyncMigration = (): void => runSettingGroupFinalizers(this);

    constructor() {
        super(syncDefaults, localDefaults, migrateOldSyncFormats, false, syncShardedCodecs);
    }

    protected normalizeSyncValue(key: string, value: unknown): unknown {
        return normalizeSettingValue(key, value);
    }

    protected serializeSyncValue(key: string, value: unknown): unknown {
        return serializeSettingValue(key, value);
    }

    /** 迁移收尾：删掉被新值取代的同步键（分片键会连分片一起删） */
    deleteSyncKey(key: string): void {
        this.removeSyncKey(key);
    }

    resetToDefault() {
        const defaults = {
            ...this.syncDefaults,
            userID: this.config.userID,
            minutesSaved: this.config.minutesSaved,
            skipCount: this.config.skipCount,
            sponsorTimesContributed: this.config.sponsorTimesContributed,
        };

        // 重置也要先把灰度结果落成明确的引擎选择，否则 skipRulesRollout 会停在 pending。
        migrateSkipRulesRollout(defaults, new Set());

        const values = this.syncStorageValues(defaults) as unknown as Record<string, unknown>;

        // 分片存储的键不能整块写回，否则会多出一条未切片的裸键；改回走配置代理
        const shardedKeys = [...this.shardedCodecs.keys()];
        for (const key of shardedKeys) delete values[key];

        chrome.storage.sync.set(values);

        for (const key of shardedKeys) {
            (this.config as unknown as Record<string, unknown>)[key] = (
                this.syncDefaults as unknown as Record<string, unknown>
            )[key];
        }

        chrome.storage.local.set({
            ...this.localDefaults,
        });
    }
}

/** 启动时的一次性迁移：按设置组声明的顺序执行，细节在各自的组模块里。 */
function migrateOldSyncFormats(config: SBConfig, initialSyncKeys: ReadonlySet<string>): void {
    runSettingGroupMigrations(config as unknown as MigrationValues, initialSyncKeys);
}

const Config = new ConfigClass();
export default Config;
