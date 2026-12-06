/**
 * 迁移里反复出现的几种修正，集中在这里，组模块只描述「要修正什么」。
 *
 * 这些都直接改 `config` 视图：通过配置代理写入，因此同样会走分片、回滚与
 * 迁移收尾，不需要组模块关心存储细节。
 */
import { MigrationValues } from "./types";

/** 设置页的 number 输入读回的是字符串；能解析成有限数字就转成数字，否则原样保留。 */
export function asNumberSetting(value: unknown): unknown {
    if (typeof value === "string" && value.trim() !== "") {
        const parsed = Number(value);
        if (Number.isFinite(parsed)) return parsed;
    }
    return value;
}

/**
 * 数字项校正：不是有限数字、或超出范围时回落到默认值。
 *
 * 用于挡住导入的历史配置与异常值；范围本身代表这个设置允许的取值。
 */
export function clampNumber(
    config: MigrationValues,
    key: string,
    fallback: number,
    range: { min?: number; max?: number } = {}
): void {
    const value = config[key];
    const min = range.min ?? -Infinity;
    const max = range.max ?? Infinity;

    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
        config[key] = fallback;
    }
}

/** 长文本校正：非字符串回落到默认值，超过上限按上限截断（防止把存储和扫描拖垮）。 */
export function truncateText(config: MigrationValues, key: string, maxLength: number, fallback: string): void {
    const value = config[key];

    if (typeof value !== "string") {
        config[key] = fallback;
    } else if (value.length > maxLength) {
        config[key] = value.slice(0, maxLength);
    }
}

/**
 * 按身份字段补齐数组里缺失的默认条目。
 *
 * 旧版本写过盘的数组会让 `addDefaults` 认为「键已存在」，新加的类别因此不会出现；
 * 这里按身份字段合并一次，只有真的补了东西才写回，避免每次启动都重写存储。
 */
export function mergeMissingEntries<T>(
    config: MigrationValues,
    key: string,
    defaults: readonly T[],
    identity: (entry: T) => unknown
): void {
    const current: T[] | undefined = config[key];
    if (!Array.isArray(current)) return;

    const missing = defaults.filter((entry) => !current.some((existing) => identity(existing) === identity(entry)));
    if (missing.length > 0) config[key] = [...current, ...missing.map((entry) => ({ ...entry }))];
}
