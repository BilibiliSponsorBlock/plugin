/**
 * 设置键组的公共约定。
 *
 * 每个功能模块声明自己那一组设置：同步/本地默认值、需要分片存储的键、数字项、
 * 旧键名、读回时的格式修正、写入前的序列化与一次性迁移。
 * 组装在 [index.ts](./index.ts) 里完成，`Config.config` 仍然是全部逻辑键的并集，
 * 调用点不需要知道分组存在，存储键名也保持原样。
 */
import type { ShardedCodec } from "../shardedStorage";

/** 迁移/收尾时组装层提供的能力；组模块不直接依赖 Config 类，避免循环引用 */
export interface SettingGroupHost {
    /** 某个逻辑键最近一次同步写入是否失败（迁移收尾据此决定能不能删旧键） */
    hasFailedSyncWrite(key: string): boolean;
    /** 删除同步存储里的键（缓存与存储一起），用于迁移收尾 */
    deleteSyncKey(key: string): void;
}

/** 一次性迁移的上下文 */
export interface MigrationContext {
    /** 启动时同步存储里已存在的键：用来判断「用户确实设置过这一项」 */
    readonly initialSyncKeys: ReadonlySet<string>;

    /**
     * 登记一个「等写入落地后再删」的旧键。
     *
     * 迁移先把新值写进 `afterWrite`（省略时表示不需要等某个键），确认落地后才删旧键；
     * 写入失败时旧键留着，下次启动重新迁移，避免「旧值已删、新值没存住」。
     */
    deferRemoval(legacyKey: string, afterWrite?: string): void;
}

/**
 * 迁移时读写的配置视图。
 *
 * 迁移处理的是历史遗留键，它们在 `SBConfig` 里并不存在，因此这里刻意放开类型，
 * 让迁移代码保持「按字符串键读写」的原貌；正确性由迁移用例保证。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type MigrationValues = Record<string, any>;

/** 需要分片存储的键；值决定用哪种连接器（数组 / 长文本） */
export type ShardKinds<TSync> = Partial<Record<Extract<keyof TSync, string>, "array" | "string">>;

/**
 * 旧键名的处理规则。
 *
 * - `{ renamedTo: "当前键" }`：把旧值搬到当前键。当前键已经被用户写过时以当前值为准
 *   （`preferCurrent: false` 可改成强制用旧值覆盖）。
 * - `"drop"`：旧键只是历史残留或派生缓存，直接丢掉。
 *
 * 两种情况都会等写入确认落地后才删除旧键；删除失败或写入失败都保留旧键，
 * 下次启动再试，不需要每个组自己写 finalize。
 */
export type LegacyKeyRule = { renamedTo: string; preferCurrent?: boolean } | "drop";

export interface SettingGroup<TSync extends object, TLocal extends object = Record<string, never>> {
    /** 分组标识，用于文档、调试与测试；不与存储键名耦合 */
    readonly id: string;
    /** 分组的中文名，写进文档 */
    readonly label: string;
    /** 本组的同步设置与默认值 */
    readonly sync: TSync;
    /** 本组的本地设置与默认值 */
    readonly local: TLocal;
    /** 本组里会增长到 8KB 以上的键，交给分片连接器 */
    readonly sharded?: ShardKinds<TSync>;
    /** 设置页的 number 输入读回字符串：列在这里的键会在读入时转成数字 */
    readonly numbers?: readonly Extract<keyof TSync, string>[];
    /** 旧键名 -> 改名/丢弃规则，启动时自动搬运，写入落地后自动清理 */
    readonly legacyKeys?: Record<string, LegacyKeyRule>;
    /** 从存储读回后把历史格式、设置页字符串输入修正成内存值 */
    normalize?(key: string, value: unknown): unknown;
    /** 写入存储前把内存值转换成存储格式 */
    serialize?(key: string, value: unknown): unknown;
    /** 一次性迁移：默认只改本组的键，跨组修改要写明原因 */
    migrate?(config: MigrationValues, context: MigrationContext): void;
}

/**
 * 定义一个设置组。
 *
 * 泛型参数让默认值必须覆盖本组接口的每个键——少写一个键、多写一个键都会编译失败，
 * 这样「一个设置只属于一个组」不需要靠人记。
 */
export function defineSettingGroup<TSync extends object, TLocal extends object = Record<string, never>>(
    group: SettingGroup<TSync, TLocal>
): SettingGroup<TSync, TLocal> {
    return group;
}

/** 组装时用的分片连接器构造器，避免每个组重复 import */
export type GroupShardCodecs = Map<string, ShardedCodec<unknown>>;

/**
 * 组装层用的宽类型。
 *
 * 各组的键类型由 `defineSettingGroup<TSync>` 管住；组装层只需要「有一组键」这个事实，
 * 用具体类型组成联合反而会把每个组的键都摊开，所以这里放宽。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnySettingGroup = SettingGroup<any, any>;
