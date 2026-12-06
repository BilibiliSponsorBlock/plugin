import type { UploaderSkipRule } from "../types";

/** Keep editable blank rows, but never interpret malformed imported settings as active rules. */
export function normalizeUploaderSkipRules(value: unknown): UploaderSkipRule[] {
    if (!Array.isArray(value)) return [];
    return value.filter((rule): rule is Record<string, unknown> => Boolean(rule) && typeof rule === "object")
        .map(rule => ({
            uploaderID: typeof rule.uploaderID === "string" ? rule.uploaderID.trim() : "",
            seconds: typeof rule.seconds === "number" && Number.isFinite(rule.seconds) && rule.seconds > 0 ? rule.seconds : 0,
            enabled: rule.enabled === true,
        }));
}

/** A UID stays a string: large Bilibili IDs must not be rounded by number conversion. */
export function uploaderIntroSeconds(value: unknown, uploaderID: string): number {
    if (!/^[1-9]\d*$/.test(uploaderID)) return 0;
    return normalizeUploaderSkipRules(value).reduce((seconds, rule) =>
        rule.enabled && rule.uploaderID === uploaderID ? Math.max(seconds, rule.seconds) : seconds, 0);
}
