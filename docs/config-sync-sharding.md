# 同步设置的分片存储

`chrome.storage.sync` 对每个键有 8192 字节上限（键名 + JSON 值）。只要一次 `set` 里有任意一项超限，**整批写入都会被拒绝**：配置代理原本只打印一行 `console.error`，于是「刚改好的大设置」看起来保存成功，重载后却只剩旧值。

分片存储把这类设置拆成 `键名__0`、`键名__1` … 若干物理键，每个物理键都留在单项上限之内；`Config.config.键名` 仍然是原来的完整值，业务代码不需要知道分片存在。

实现分为三层：

- [`src/config/shardedStorage.ts`](../src/config/shardedStorage.ts)：连接器（codec），负责「逻辑值 ↔ 分片载荷」的切分与合并，以及 `syncItemBytes()` 这个与 chrome 口径一致的字节估算。
- [`src/config/config.ts`](../src/config/config.ts)：`ProtoConfig` 接管分片键的读写、跨设备合并、缩容清理、失败回滚与启动时折叠。
- [`src/config/settingGroups/`](../src/config/settingGroups/index.ts)：设置组各自在 `sharded` 里声明「这个键要分片、用数组还是长文本连接器」，组装层据此生成分片表。

## 当前分片的键

| 键 | 所属组 | 连接器 | 为什么会超限 |
| --- | --- | --- | --- |
| `dynamicAndCommentSponsorRegexUserRules` | `dynamicSponsor` | 数组 | 用户词条可以有几十条，每条又是长正则；这个键同时是旧正则迁移的写入目标，写入被拒会让迁移内容永久丢失 |
| `commentAicgCustomRules` | `commentSponsor` | 长文本 | 单段文本按 4000 字符截断，而一个汉字在 UTF-8 里占 3 字节，写满就是 12KB |

新增一个可能增长到 8KB 以上的键时，在**它所属的设置组**里加一行 `sharded`：数组用 `"array"`，单段文本用 `"string"`。组装时会检查这个键确实在本组的 `sync` 默认值里，写错组会启动即报错。不要给上限明确的标量键（布尔、枚举、短字符串、固定长度的对象）注册，分片只会让每项多占一个 `__0` 后缀。分组规则见 [config-setting-groups.md](./config-setting-groups.md)。

## 分片载荷

```json
{ "v": "lq3k9f-a1b2c3", "n": 2, "i": 0, "items": ["..."] }
```

- `v`：同一批分片共用的版本戳。多设备并发写入造成的「混装」能被识别出来，而不是拼出一个错值。
- `n`：总片数。每片自带片数，因此缩容后残留的旧分片（下标 ≥ `n`）会被忽略，不需要原子删除。
- `i`：本片下标。
- `items`：本片承载的数据。数组连接器装若干条目，字符串连接器只装一段文本。

数组按「整条」切片，单条数据自己超过单项上限时 `encode()` 返回 `null`，上层报错并回滚缓存，不会静默丢数据。字符串没有可切的条目，按码点边界累积到 `SYNC_ITEM_BUDGET`（7000 字节，给键名和载荷字段留余量）为止；切断只发生在码点边界，汉字、换行和代理对（emoji）都不会被切坏。

## 读写路径

启动时 `fetchConfig()` 读完整个同步区后调用 `foldShardedStorage()`：把 `键名__N` 折叠回逻辑键、清掉裸分片键、记录已落地的值，缺片或版本不一致时回退默认值而不是拼半份数据。业务代码读到的始终是完整值。

写入时代理把逻辑值编码成一批分片，一次 `set` 写出；20ms 内的连续写入仍按原逻辑合批。同一批 `onChanged` 事件里的分片会一起合并；合并结果与缓存一致时不上报变更，自己写入产生的回显因此不会触发监听器。

`chrome.storage.sync` 是按**键**同步的，一次 `set` 的多个分片可能被拆成多条 `onChanged` 逐个送达，也可能与其他上下文（后台、另一个设置页）的写入交错。因此「还没有凑齐一整批」是正常的中间状态：此时保留旧值、只记一条 `console.debug`，等下一片到达再合并，不当作错误往控制台刷。已落地内容是否完整由启动时的 `foldShardedStorage()` 判断，它才是报错的地方。

写入成功后删除缩容前的多余分片和旧版本留下的未切片裸键；写入失败则把缓存回滚到已落地的值，并记录 `hasFailedSyncWrite()`，供迁移收尾判断是否该删除旧键（见 `finalizeSyncMigration`）。

`resetToDefault()` 不会把分片键整块写回成裸键，而是同样走配置代理，保证重置后仍是分片形态。

## 验证

- 单元测试：[`test/shardedStorage.test.ts`](../test/shardedStorage.test.ts)、[`test/configShardedSync.test.ts`](../test/configShardedSync.test.ts)
- e2e：[`e2e/sponsor-regex-rules.spec.ts`](../e2e/sponsor-regex-rules.spec.ts)（数组键，含迁移失败时保留旧值、重置为分片）、[`e2e/aicg-options.spec.ts`](../e2e/aicg-options.spec.ts)（文本键，4000 汉字写满后仍能完整读回）

e2e 里的断言都按 chrome 的真实口径计算字节数（`readSyncItemSizes`），并直接检查每个分片 `≤ 8192`，因此能及时发现连接器预算被后续改动撑破。
