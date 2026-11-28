/**
 * 打印设置键组概览（markdown）。
 *
 * 新增/移动设置后跑一次，把输出贴进 docs/config-setting-groups.md 的「分组一览」，
 * 文档就和代码一致了：
 *
 *     npm run settings:overview
 */
import { settingGroups } from "../src/config/settingGroups";

for (const group of settingGroups) {
    console.log(`### ${group.label}\n`);
    console.log(`- id: \`${group.id}\``);

    const syncKeys = Object.keys(group.sync);
    const localKeys = Object.keys(group.local);
    const shardedKeys = Object.keys(group.sharded ?? {});
    const legacyKeys = Object.entries(group.legacyKeys ?? {});
    const numbers = [...(group.numbers ?? [])];

    if (syncKeys.length) console.log(`- 同步（${syncKeys.length}）: ${syncKeys.map((key) => `\`${key}\``).join(", ")}`);
    if (localKeys.length) console.log(`- 本地（${localKeys.length}）: ${localKeys.map((key) => `\`${key}\``).join(", ")}`);
    if (shardedKeys.length) console.log(`- 分片: ${shardedKeys.map((key) => `\`${key}\``).join(", ")}`);
    if (numbers.length) console.log(`- 数字项: ${numbers.map((key) => `\`${key}\``).join(", ")}`);
    if (legacyKeys.length) {
        const rules = legacyKeys.map(([legacyKey, rule]) =>
            rule === "drop" ? `\`${legacyKey}\`（丢弃）` : `\`${legacyKey}\` → \`${rule.renamedTo}\``
        );
        console.log(`- 旧键: ${rules.join(", ")}`);
    }
    console.log("");
}
