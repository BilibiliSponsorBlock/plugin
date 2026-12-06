# 设置键组

插件的设置原本是一张扁平的键表：109 个同步键、10 个本地键，默认值、格式修正、一次性迁移都堆在 `src/config.ts` 里。现在按功能把它们拆成 6 个**设置组**（每组一个文件，文件里由若干小的功能模块合成，见 `compose.ts`），每组只负责自己那一簇键（合并上游 0.21.0 后为 108 个同步键 + 14 个本地键：捐赠入口已随上游移除，新增贡献日历、插件更新检查与按 UP 主跳过片头）。

分组只是**代码与文档层面的归属**：存储键名、导出/导入格式、老用户的同步数据都保持原样，不会改名也不会迁移。`Config.config.xxx`、`Config.local.xxx` 的访问方式也没有变化。

## 结构

```text
src/config.ts                     组装入口：构造 Config、转发格式修正、跨组操作（重置全部）
src/config/settingGroups/
  types.ts                        SettingGroup 约定（默认值、分片、数字项、旧键名、normalize/migrate）
  settings.ts                     SBConfig / SBStorage：各组设置接口的并集
  index.ts                        组列表 + 默认值合并 + 分片表 + 迁移流水线 + 旧键收尾
  helpers.ts                      迁移辅助：asNumberSetting / clampNumber / truncateText / mergeMissingEntries
  account.ts  skipEngine.ts  uploaderSkip.ts  skipBehavior.ts  categories.ts  notices.ts
  danmaku.ts  keybinds.ts    interface.ts      contributions.ts  server.ts  tracking.ts
  extensionUpdate.ts  dynamicSponsor.ts  commentSponsor.ts  experimental.ts  runtime.ts

scripts/settings-overview.ts     打印分组概览（npm run settings:overview）
```

每个组模块声明：

| 字段 | 作用 |
| --- | --- |
| `id` / `label` | 分组标识与中文名，写进文档和测试 |
| `sync` / `local` | 本组的键与默认值（**漏键会编译失败**） |
| `sharded` | 本组里会增长到 8KB 以上的键，以及用数组还是长文本连接器 |
| `numbers` | 设置页 number 输入写回字符串的键，读入时自动转成数字 |
| `legacyKeys` | 旧键名 → 改名 / 丢弃规则，启动时自动搬运，写入落地后自动清理 |
| `normalize` / `serialize` | 读回时修正历史格式、写入前转换存储格式 |
| `migrate` | 一次性迁移，只改本组的键；跨组修改要写明原因 |

想看当前的全部分组（新增设置后用来更新下面的「分组一览」）：

```bash
npm run settings:overview
```

## 分组一览

### 账号与服务（`account`）

#### 账号与统计

- id: `account`
- 同步（7）: `userID`, `isVip`, `permissions`, `minutesSaved`, `skipCount`, `sponsorTimesContributed`, `submissionCountSinceCategories`

#### 服务器与镜像

- id: `server`
- 同步（5）: `invidiousInstances`, `serverAddress`, `mirrorServerAddresses`, `serverPreferences`, `testingServer`
- 本地（1）: `officialServers`
- 格式修正：`serverPreferences`
- 迁移：两个历史默认地址 → 当前默认；没存过偏好时从旧地址字段推导一次（**依赖「先改地址、后推导偏好」的顺序**）

#### 统计上报

- id: `tracking`
- 同步（4）: `trackViewCount`, `trackViewCountInPrivate`, `trackDownvotes`, `trackDownvotesInPrivate`

#### 贡献统计

- id: `contributions`
- 本地（1）: `contributionCalendarNewDismissed`
- 说明：贡献日历页面只保存「新标记已读」这类界面状态，统计数字来自服务端，不落同步存储

### 跳过引擎与行为（`skip`）

#### 跳过引擎与规则灰度

- id: `skipEngine`
- 同步（3）: `skipEngineMode`, `skipRulesRollout`, `skipRulesNotice`
- 迁移：灰度分区（会读账号的 `userID` 与界面组的 `showNewFeaturePopups`，只读）
- 0.18.0 起灰度比例是 100%：新用户与「只关过功能弹窗」的老用户都会直接落到 rules 引擎；
  重置全部设置时 `ConfigClass.resetToDefault()` 也会先跑一遍这个迁移，把 `pending`
  解析成明确的引擎选择

#### 按 UP 主跳过片头

- id: `uploaderSkip`
- 本地（1）: `uploaderSkipRules`
- 说明：按 UP 主配置的片头跳过秒数只存本地，避免别人的规则随账号同步覆盖过来

#### 跳过行为与快进

- id: `skipBehavior`
- 同步（13）: `disableSkipping`, `enableSpeedUp`, `speedUpPlaybackRate`, `skipResumeAction`, `speedUpResumeAction`, `skipOnSeekToSegment`, `previewIncludeOtherSegments`, `minDuration`, `manualSkipOnFullVideo`, `fullVideoSegments`, `autoSkipOnMusicVideos`, `muteSegments`, `showTimeWithSkips`

### 类别、颜色与白名单（`categories`）

#### 类别、颜色与白名单

- id: `categories`
- 同步（11）: `defaultCategory`, `categorySelections`, `paddingCategoryMigrated`, `categoryPillUpdate`, `showCategoryWithoutPermission`, `forceChannelCheck`, `whitelistedChannels`, `fullVideoLabelsOnThumbnailsMode`, `categoryPillColors`, `colorPalette`, `barTypes`
- 格式修正：`barTypes`（存储为 `[正常色, 预览色]`，内存里是 `{ color, opacity }`；含 AIGC 整片标签色 `aigc`）
- 迁移：类别表补齐（含 padding 一次性迁移、AICG→AIGC 组改名）、白名单 `string[]` → `{ id, name }[]`、`fullVideoLabelsOnThumbnails` → 三态枚举（写入落地后才删旧键）；类别列表取自 `categoryGroups.getCategoryList()`

### 界面、提示与快捷键（`ui`）

#### 跳过通知与提示

- id: `notices`
- 同步（11）: `dontShowNotice`, `noticeVisibilityMode`, `skipNoticeDuration`, `skipNoticeDurationBefore`, `advanceSkipNotice`, `audioNotificationOnSkip`, `skipSoundVolume`, `skipSoundFadeStart`, `showCategoryGuidelines`, `showShortcutPopover`, `showSegmentFailedToFetchWarning`
- 本地（1）: `customSkipSound`

#### 播放器与界面

- id: `interface`
- 同步（20）: `hideVideoPlayerControls`, `hideInfoButtonPlayerControls`, `hideDeleteButtonPlayerControls`, `hideUploadButtonPlayerControls`, `hideSkipButtonPlayerControls`, `autoHideInfoButton`, `allowScrollingToEdit`, `showPortVideoButton`, `showPreviewYoutubeButton`, `showChapterInfoMessage`, `showSegmentNameInChapterBar`, `useVirtualTime`, `renderSegmentsAsChapters`, `scrollToEditTimeUpdate`, `showNewIcon`, `darkMode`, `cleanPopup`, `showNewFeaturePopups`, `hideDiscordLink`, `hideDiscordLaunches`

#### 快捷键

- id: `keybinds`
- 同步（9）: `skipKeybind`, `skipToHighlightKeybind`, `startSponsorKeybind`, `submitKeybind`, `actuallySubmitKeybind`, `previewKeybind`, `nextFrameKeybind`, `previousFrameKeybind`, `closeSkipNoticeKeybind`
- 迁移：同一个快捷键绑给多个动作时按「越新的绑定越有效」解绑

### 弹幕、动态与评论过滤（`contentFilter`）

#### 弹幕时间点

- id: `danmaku`
- 同步（6）: `enableClickableTimeDanmaku`, `enableDanmakuSkip`, `enableAutoSkipDanmakuSkip`, `enableMenuDanmakuSkip`, `danmakuOffsetMatchingRegexPattern`, `checkTimeDanmakuSkip`
- 旧键（`legacyKeys`，直接丢弃）: `danmakuRegexPattern`（0.6.0 移除）、`danmakuTimeMatchingRegexPattern`（0.6.1 移除）
- 迁移：替换 0.6.0 的默认正则（末尾要求行尾匹配）

#### 动态与评论区商品链接（含匹配正则 / OTA）

- id: `dynamicSponsor`
- 同步（10）: `dynamicAndCommentSponsorWhitelistedChannels`, `dynamicAndCommentSponsorBlocker`, `dynamicAndCommentSponsorRegexUserRules`, `dynamicAndCommentSponsorRegexFlags`, `dynamicAndCommentSponsorRegexPatternKeywordNumber`, `dynamicSponsorBlock`, `dynamicSponsorBlockerDebug`, `dynamicSpaceSponsorBlocker`, `dynamicSponsorSelections`, `dynamicSponsorTypes`
- 本地（3）: `sponsorRegexRemoteConfig`, `lastSponsorRegexConfigCheck`, `lastSponsorRegexConfigCheckFailed`
- 分片: `dynamicAndCommentSponsorRegexUserRules`（数组连接器，见 [config-sync-sharding.md](./config-sync-sharding.md)）
- 格式修正：`dynamicSponsorTypes`
- 旧键（`legacyKeys`，改名）: `dynamicSponsorRegexPattern` → `dynamicAndCommentSponsorRegexPattern`、`dynamicSponsorBlocker` → `dynamicAndCommentSponsorBlocker`、`dynamicSponsorWhitelistedChannels` → `dynamicAndCommentSponsorWhitelistedChannels`
- 迁移：旧正则字符串 → 用户词条；被取代的旧正则键在新值落地后才删

这一组就是「动态匹配 / OTA 正则这些相关设置归为一组」的落点：总开关、白名单、匹配词条与 flags、关键词命中数、OTA 快照与检查状态、类别表与颜色都在同一处，改正则相关逻辑不用再横跨整个 `config.ts`。

#### 评论区广告

- id: `commentSponsor`
- 同步（2）: `commentSponsorBlock`, `commentSponsorReplyBlock`

### 更新、实验与运行数据（`system`）

#### 插件更新检查

- id: `extensionUpdate`
- 同步（2）: `extensionUpdateChannel`, `extensionUpdateFrequency`
- 本地（2）: `extensionUpdate`, `extensionUpdateNotices`
- 格式修正：通道始终归一为 `stable`，频率用 `normalizeUpdateFrequency()` 收敛到 daily/weekly/monthly
- 说明：检查频率跟随账号同步；最近一次检查结果与「新版本提示已看/忽略」记录只存本地

#### 实验与诊断

- id: `experimental`
- 同步（5）: `allowExperiments`, `enableCache`, `lifecycleDebug`, `checkForUnlistedVideos`, `ytInfoPermissionGranted`

#### 本地运行数据

- id: `runtime`
- 本地（5）: `downvotedSegments`, `navigationApiAvailable`, `alreadyInstalled`, `unsubmittedSegments`, `videoPageCidMap`

## 迁移顺序

`src/config/settingGroups/index.ts` 里 `settingGroups` 的**数组顺序就是迁移顺序**，组内按部件顺序依次迁移。目前没有跨组的迁移依赖；两处内部依赖都在各自部件里：

1. `server` 部件：先改旧默认地址，再据此推导 `serverPreferences`；
2. `dynamicSponsor` 部件：先改旧键名，再迁移旧正则。

新增迁移时优先写进所属组的 `migrate`；如果必须依赖另一组的迁移结果，就写明理由并把两组顺序固定下来。

## 旧键名迁移

旧键不再需要每个组手写「搬值 + 删除 + 写失败怎么办」，两种机制覆盖了绝大多数情况：

**1. 改名 / 丢弃：写在 `legacyKeys` 里**

```ts
legacyKeys: {
    dynamicSponsorBlocker: { renamedTo: "dynamicAndCommentSponsorBlocker" }, // 改名
    danmakuRegexPattern: "drop",                                            // 历史残留直接丢
},
```

启动时处理：

- 只处理**存储里真的存在过**的旧键，不会把默认值当成用户设置；
- 改名时，如果当前键已经被用户写过，就以当前值为准（`preferCurrent: false` 可强制用旧值覆盖）；
- 旧键一律**等新值写入确认落地后**才删除；写入失败就保留旧键，下次启动重新迁移；
- `migrate` 在该组的 `legacyKeys` 之后运行，因此迁移代码只面对统一后的键名。

**2. 值是「半成品」需要转换：在 `migrate` 里 `context.deferRemoval()`**

```ts
migrate(config, context) {
    config["fullVideoLabelsOnThumbnailsMode"] = legacy ? HideFullVideoLabels.Overlay : HideFullVideoLabels.Disabled;
    context.deferRemoval("fullVideoLabelsOnThumbnails", "fullVideoLabelsOnThumbnailsMode");
}
```

第二个参数是「等哪个键写入落地」。收尾由组装层统一执行（`runSettingGroupFinalizers`），写入失败时只打一条带组名的日志并保留旧键。不许在迁移里直接 `delete`：那会在写入失败时留下「旧值已删、新值没存住」的数据丢失。

`hasFailedSyncWrite()` 现在对**所有同步键**都有效（分片键按逻辑键记录），因此非分片的改名也能安全收尾。

**3. 常见修正用 `helpers.ts`**

| 函数 | 用途 |
| --- | --- |
| `asNumberSetting(value)` | 设置页字符串 → 数字（`numbers` 声明已自动调用） |
| `clampNumber(config, key, fallback, { min, max })` | 类型不对、NaN、越界都回落默认值 |
| `truncateText(config, key, maxLength, fallback)` | 非字符串回落、超长截断 |
| `mergeMissingEntries(config, key, defaults, identity)` | 旧版本写过盘的数组补齐新增条目 |

## 新增一个设置

1. 在所属组模块的接口里加字段，并在 `sync` / `local` 默认值里给默认值；漏写会编译失败。
2. 需要分片（可能长到 8KB 以上）就同时写进本组的 `sharded`。
3. 设置页是 number 输入（写回字符串）就加进本组的 `numbers`，不用手写 normalize。
4. 旧版本有别的键名就写进 `legacyKeys`；值需要转换则在 `migrate` 里 `context.deferRemoval()`。
5. 读回格式需要修正就加到本组 `normalize`；存储格式与内存不同再加 `serialize`。
6. 设置页的 `data-sync` 属性、导出/导入、同步存储都直接用这个键名，不需要额外登记。
7. 跑 `npm run settings:overview`，把输出贴进本文件的「分组一览」。

## 约束与验证

- 每个键只能由一个组声明：`mergeGroupDefaults()` 发现重复键会直接抛错。
- 分片键、`numbers` 里列出的键必须出现在本组的同步默认值里；`legacyKeys` 的旧键不能和当前键同名——都在加载阶段抛错。
- `test/settingGroups.test.ts` 守住：键覆盖完整、无重复归属、默认值与组声明一致、分片键归属正确、动态正则/OTA 相关键同组。
- `test/settingGroupMigrations.test.ts` 守住：改名搬值、当前键优先、写入失败保留旧键、`drop` 清理，以及 `clampNumber` / `truncateText` / `mergeMissingEntries` 的行为。
- 重构前后逐键对比过默认值（109 同步 + 10 本地完全一致），迁移行为由既有用例覆盖：`test/configShardedSync.test.ts`、`test/skipRulesRollout.test.ts`、`test/serverRouter.test.ts` 以及 `e2e/sponsor-regex-rules.spec.ts`、`e2e/rule-settings.spec.ts`。
