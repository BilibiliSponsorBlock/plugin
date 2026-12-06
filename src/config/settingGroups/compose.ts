import type { AnySettingGroup, MigrationContext, MigrationValues } from "./types";

/**
 * 把若干功能模块（部件）合成一个设置组。
 *
 * 部件各自声明默认值、分片、旧键名、格式修正与迁移，文件保持小而专注；
 * 对外（文档、`settingGroupOf`、迁移顺序）只看合成后的组，避免组数太碎。
 *
 * 合成规则：
 * - 默认值 / 分片 / 数字项 / 旧键名按部件顺序合并；同一个键被两个部件声明时直接报错；
 * - `normalize` / `serialize` 交给声明该键的部件处理；
 * - `migrate` 按部件顺序依次执行。
 */
export function composeSettingGroup(id: string, label: string, parts: readonly AnySettingGroup[]): AnySettingGroup {
    const sync: Record<string, unknown> = {};
    const local: Record<string, unknown> = {};
    const sharded: Record<string, "array" | "string"> = {};
    const legacyKeys: NonNullable<AnySettingGroup["legacyKeys"]> = {};
    const numbers: string[] = [];
    const partBySyncKey = new Map<string, AnySettingGroup>();

    for (const part of parts) {
        for (const [key, value] of Object.entries(part.sync as Record<string, unknown>)) {
            if (key in sync) throw new Error(`Setting key "${key}" is declared twice in group "${id}"`);
            sync[key] = value;
            partBySyncKey.set(key, part);
        }
        for (const [key, value] of Object.entries(part.local as Record<string, unknown>)) {
            if (key in local) throw new Error(`Setting key "${key}" is declared twice in group "${id}"`);
            local[key] = value;
        }
        Object.assign(sharded, part.sharded);
        Object.assign(legacyKeys, part.legacyKeys);
        numbers.push(...((part.numbers ?? []) as string[]));
    }

    const migrators = parts.filter((part) => part.migrate);

    return {
        id,
        label,
        sync,
        local,
        sharded,
        numbers,
        legacyKeys,
        normalize(key: string, value: unknown) {
            const part = partBySyncKey.get(key);
            return part?.normalize ? part.normalize(key, value) : value;
        },
        serialize(key: string, value: unknown) {
            const part = partBySyncKey.get(key);
            return part?.serialize ? part.serialize(key, value) : value;
        },
        migrate(config: MigrationValues, context: MigrationContext) {
            for (const part of migrators) part.migrate!(config, context);
        },
    };
}
