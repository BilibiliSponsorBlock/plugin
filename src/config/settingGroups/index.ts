/**
 * 设置键组的组装层。
 *
 * 每个功能模块（[account.ts](./account.ts)、[dynamicSponsor.ts](./dynamicSponsor.ts) …）
 * 声明自己那一组键，这里按固定顺序把它们合并成：
 * - `syncDefaults` / `localDefaults`：与 `Config.config` / `Config.local` 一一对应的默认值；
 * - `syncShardedCodecs`：需要分片存储的键与连接器；
 * - `runSettingGroupMigrations()`：旧键搬运 + 各组的迁移流水线；
 * - `normalizeSettingValue()` / `serializeSettingValue()`：读写时的格式修正。
 *
 * 存储键名保持不变：分组只是代码与文档层面的归属，不会改名、不会迁移用户数据。
 */
import { createArrayShardCodec, createStringShardCodec, ShardedCodec } from "../shardedStorage";
import { accountGroup } from "./account";
import { categoriesGroup } from "./categories";
import { commentSponsorGroup } from "./commentSponsor";
import { contributionsGroup } from "./contributions";
import { danmakuGroup } from "./danmaku";
import { dynamicSponsorGroup } from "./dynamicSponsor";
import { experimentalGroup } from "./experimental";
import { extensionUpdateGroup } from "./extensionUpdate";
import { asNumberSetting } from "./helpers";
import { interfaceGroup } from "./interface";
import { keybindsGroup } from "./keybinds";
import { noticesGroup } from "./notices";
import { runtimeGroup } from "./runtime";
import { serverGroup } from "./server";
import type { SBConfig, SBStorage } from "./settings";
import { skipBehaviorGroup } from "./skipBehavior";
import { skipEngineGroup } from "./skipEngine";
import { trackingGroup } from "./tracking";
import { uploaderSkipGroup } from "./uploaderSkip";
import { AnySettingGroup, MigrationContext, MigrationValues, SettingGroupHost } from "./types";

/**
 * 全部设置组。
 *
 * **顺序就是迁移顺序**：同一组内部的步骤保持原有先后，跨组的顺序只在
 * `server`（先改地址再推导偏好）和 `dynamicSponsor`（先改旧键名再迁移旧正则）内部有依赖。
 */
export const settingGroups: readonly AnySettingGroup[] = [
    accountGroup,
    skipEngineGroup,
    uploaderSkipGroup,
    skipBehaviorGroup,
    categoriesGroup,
    noticesGroup,
    danmakuGroup,
    keybindsGroup,
    interfaceGroup,
    contributionsGroup,
    serverGroup,
    trackingGroup,
    extensionUpdateGroup,
    dynamicSponsorGroup,
    commentSponsorGroup,
    experimentalGroup,
    runtimeGroup,
];

/** 逻辑键 -> 声明它的组，用于读写时的格式修正与调试 */
const groupBySyncKey = new Map<string, AnySettingGroup>();
const groupByLocalKey = new Map<string, AnySettingGroup>();

for (const group of settingGroups) {
    for (const key of Object.keys(group.sync)) groupBySyncKey.set(key, group);
    for (const key of Object.keys(group.local)) groupByLocalKey.set(key, group);
}

/** 声明本身写错时（键不在本组、旧键与当前键撞名）在加载阶段就失败，别等到运行期 */
function validateGroupDeclarations(): void {
    for (const group of settingGroups) {
        const syncKeys = group.sync as Record<string, unknown>;

        for (const key of group.numbers ?? []) {
            if (!(key in syncKeys)) {
                throw new Error(`Setting group "${group.id}" lists "${key}" as a number but does not declare it as a sync default`);
            }
        }

        for (const legacyKey of Object.keys(group.legacyKeys ?? {})) {
            if (legacyKey in syncKeys) {
                throw new Error(`Setting group "${group.id}" treats current setting "${legacyKey}" as a legacy key`);
            }
        }
    }
}

validateGroupDeclarations();

function mergeGroupDefaults(area: "sync" | "local"): Record<string, unknown> {
    const merged: Record<string, unknown> = {};
    const declaredBy = new Map<string, string>();

    for (const group of settingGroups) {
        for (const [key, value] of Object.entries(group[area] as Record<string, unknown>)) {
            const previous = declaredBy.get(key);
            if (previous !== undefined) {
                // 同一个键被两组声明：必然是拆分时漏删了一处，直接失败比静默覆盖安全
                throw new Error(`Setting key "${key}" is declared by both "${previous}" and "${group.id}"`);
            }
            declaredBy.set(key, group.id);
            merged[key] = value;
        }
    }

    return merged;
}

/** `Config.config` 的默认值（全部同步键） */
export const syncDefaults = mergeGroupDefaults("sync") as unknown as SBConfig;
/** `Config.local` 的默认值（全部本地键） */
export const localDefaults = mergeGroupDefaults("local") as unknown as SBStorage;

function buildShardedCodecs(): Map<string, ShardedCodec<unknown>> {
    const codecs = new Map<string, ShardedCodec<unknown>>();

    for (const group of settingGroups) {
        for (const [key, kind] of Object.entries(group.sharded ?? {})) {
            if (!(key in (group.sync as Record<string, unknown>))) {
                throw new Error(`Setting group "${group.id}" shards "${key}" but does not declare it as a sync default`);
            }
            const codec = kind === "string" ? createStringShardCodec(key) : createArrayShardCodec<unknown>(key);
            codecs.set(key, codec as ShardedCodec<unknown>);
        }
    }

    return codecs;
}

/** 需要分片存储的同步键与连接器 */
export const syncShardedCodecs = buildShardedCodecs();

/** 从存储读回后修正值（历史格式、设置页字符串输入、数字项） */
export function normalizeSettingValue(key: string, value: unknown): unknown {
    if (value === undefined) return value;

    const group = groupBySyncKey.get(key);
    if (!group) return value;

    const next = group.numbers?.includes(key) ? asNumberSetting(value) : value;
    return group.normalize ? group.normalize(key, next) : next;
}

/** 写入存储前转换格式 */
export function serializeSettingValue(key: string, value: unknown): unknown {
    if (value === undefined) return value;
    const serialize = groupBySyncKey.get(key)?.serialize;
    return serialize ? serialize(key, value) : value;
}

interface DeferredRemoval {
    groupId: string;
    legacyKey: string;
    /** 等这个键的写入确认落地后再删旧键 */
    afterWrite?: string;
}

/** 本次启动待清理的旧键；写入落地后由 runSettingGroupFinalizers 统一处理 */
const deferredRemovals: DeferredRemoval[] = [];

/**
 * 旧键名声明式迁移：`legacyKeys` 里登记过的键在启动时自动搬运或丢弃。
 *
 * 只有存储里真的存在过旧键才动手，避免把默认值当成「用户设置」；
 * 新键已经写过时以新值为准，旧键只负责清理。
 */
function applyLegacyKeyRules(
    group: AnySettingGroup,
    config: MigrationValues,
    context: MigrationContext
): void {
    for (const [legacyKey, rule] of Object.entries(group.legacyKeys ?? {})) {
        if (!context.initialSyncKeys.has(legacyKey)) continue;

        if (rule === "drop") {
            // 历史残留或派生缓存：不值得搬运，直接丢掉
            delete config[legacyKey];
            continue;
        }

        if ((rule.preferCurrent ?? true) && context.initialSyncKeys.has(rule.renamedTo)) {
            context.deferRemoval(legacyKey);
            continue;
        }

        config[rule.renamedTo] = config[legacyKey];
        // 搬运成功后旧键等新键落地再删：写入失败时旧值还在，下次启动会再试一次
        context.deferRemoval(legacyKey, rule.renamedTo);
    }
}

/** 启动时按组顺序跑旧键搬运与一次性迁移 */
export function runSettingGroupMigrations(config: MigrationValues, initialSyncKeys: ReadonlySet<string>): void {
    deferredRemovals.length = 0;

    for (const group of settingGroups) {
        const context: MigrationContext = {
            initialSyncKeys,
            deferRemoval: (legacyKey, afterWrite) => {
                deferredRemovals.push({ groupId: group.id, legacyKey, afterWrite });
            },
        };

        applyLegacyKeyRules(group, config, context);
        group.migrate?.(config, context);
    }
}

/** 迁移写入落地后的收尾：删除已确认被新值取代的旧键 */
export function runSettingGroupFinalizers(host: SettingGroupHost): void {
    const removals = deferredRemovals.splice(0, deferredRemovals.length);

    for (const { groupId, legacyKey, afterWrite } of removals) {
        if (afterWrite && host.hasFailedSyncWrite(afterWrite)) {
            console.error(
                `Could not migrate legacy setting "${legacyKey}" of group "${groupId}", keeping it for the next launch`
            );
            continue;
        }

        host.deleteSyncKey(legacyKey);
    }
}

/** 某个逻辑键所属的组，用于文档与调试；未声明时返回 undefined */
export function settingGroupOf(key: string): AnySettingGroup | undefined {
    return groupBySyncKey.get(key) ?? groupByLocalKey.get(key);
}
