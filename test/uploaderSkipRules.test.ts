import { normalizeUploaderSkipRules, uploaderIntroSeconds } from "../src/config/uploaderSkipRules";

it("preserves blank editable rows and large string UIDs without loss of precision", () => {
    const rules = [
        { uploaderID: "", seconds: 0, enabled: true },
        { uploaderID: " 12345678901234567890 ", seconds: 1.25, enabled: true },
    ];
    expect(normalizeUploaderSkipRules(rules)).toEqual([rules[0], { ...rules[1], uploaderID: "12345678901234567890" }]);
    expect(uploaderIntroSeconds(rules, "12345678901234567890")).toBe(1.25);
});

it("only enables well-formed rules and uses the longest enabled duplicate", () => {
    expect(uploaderIntroSeconds([
        { uploaderID: "123", seconds: 60, enabled: false },
        { uploaderID: "123", seconds: 10, enabled: true },
        { uploaderID: "123", seconds: 20, enabled: true },
        { uploaderID: "124", seconds: 30, enabled: true },
    ], "123")).toBe(20);
});

it.each([null, {}, "bad", [null, false, "bad"], [
    { uploaderID: "123", seconds: Infinity, enabled: true },
    { uploaderID: "123", seconds: NaN, enabled: true },
    { uploaderID: "123", seconds: -10, enabled: true },
    { uploaderID: "123", seconds: "10", enabled: true },
    { uploaderID: "123", seconds: 10, enabled: "true" },
    { uploaderID: 123, seconds: 10, enabled: true },
]])("rejects malformed imported storage: %j", value => {
    expect(uploaderIntroSeconds(value, "123")).toBe(0);
});

it.each(["", "0", "-1", "1.2", "001", "https://space.bilibili.com/123"])("never matches invalid UID %s", uploaderID => {
    expect(uploaderIntroSeconds([{ uploaderID, seconds: 10, enabled: true }], uploaderID)).toBe(0);
});
