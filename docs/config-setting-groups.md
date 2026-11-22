# 设置键组

插件的设置原本是一张扁平的键表：113 个同步键、10 个本地键，默认值、格式修正、一次性迁移都堆在 `src/config.ts` 里。现在按功能把它们拆成 14 个**设置组**，每组只负责自己那一簇键。

分组只是**代码与文档层面的归属**：存储键名、导出/导入格式、老用户的同步数据都保持原样，不会改名也不会迁移。`Config.config.xxx`、`Config.local.xxx` 的访问方式也没有变化。

## 结构

```text
src/config.ts                     组装入口：构造 Config、转发格式修正、跨组操作（重置全部）
src/config/settingGroups/
  types.ts                        SettingGroup 约定（默认值、分片、normalize/serialize、migrate/finalize）
  settings.ts                     SBConfig / SBStorage：各组设置接口的并集
  index.ts                        组列表 + 默认值合并 + 分片表 + 迁移流水线
  account.ts  skipEngine.ts  skipBehavior.ts  categories.ts  notices.ts
  danmaku.ts  keybinds.ts    interface.ts      server.ts      tracking.ts
  dynamicSponsor.ts  commentSponsor.ts  experimental.ts  runtime.ts
```

每个组模块声明：

| 字段 | 作用 |
| --- | --- |
| `id` / `label` | 分组标识与中文名，写进文档和测试 |
| `sync` / `local` | 本组的键与默认值（**漏键会编译失败**） |
| `sharded` | 本组里会增长到 8KB 以上的键，以及用数组还是长文本连接器 |
| `normalize` / `serialize` | 读回时修正历史格式、写入前转换存储格式 |
| `migrate` | 一次性迁移，只改本组的键；跨组修改要写明原因 |
| `finalize` | 迁移写入落地后的收尾（如删掉被取代的旧键） |

## 分组一览

### 账号、统计与捐赠

- id: `account`
- 同步（10）: `userID`, `isVip`, `permissions`, `minutesSaved`, `skipCount`, `sponsorTimesContributed`, `submissionCountSinceCategories`, `showDonationLink`, `showPopupDonationCount`, `donateClicked`

### 跳过引擎与规则灰度

- id: `skipEngine`
- 同步（3）: `skipEngineMode`, `skipRulesRollout`, `skipRulesNotice`
- 迁移：灰度分区（会读账号的 `userID` 与界面组的 `showNewFeaturePopups`，只读）

### 跳过行为与快进

- id: `skipBehavior`
- 同步（13）: `disableSkipping`, `enableSpeedUp`, `speedUpPlaybackRate`, `skipResumeAction`, `speedUpResumeAction`, `skipOnSeekToSegment`, `previewIncludeOtherSegments`, `minDuration`, `manualSkipOnFullVideo`, `fullVideoSegments`, `autoSkipOnMusicVideos`, `muteSegments`, `showTimeWithSkips`

### 类别、颜色与白名单

- id: `categories`
- 同步（11）: `defaultCategory`, `categorySelections`, `paddingCategoryMigrated`, `categoryPillUpdate`, `showCategoryWithoutPermission`, `forceChannelCheck`, `whitelistedChannels`, `fullVideoLabelsOnThumbnailsMode`, `categoryPillColors`, `colorPalette`, `barTypes`
- 格式修正：`barTypes`（存储为 `[正常色, 预览色]`，内存里是 `{ color, opacity }`）
- 迁移：类别表补齐（含 padding 一次性迁移）、白名单 `string[]` → `{ id, name }[]`、`fullVideoLabelsOnThumbnails` → 三态枚举

### 跳过通知与提示

- id: `notices`
- 同步（11）: `dontShowNotice`, `noticeVisibilityMode`, `skipNoticeDuration`, `skipNoticeDurationBefore`, `advanceSkipNotice`, `audioNotificationOnSkip`, `skipSoundVolume`, `skipSoundFadeStart`, `showCategoryGuidelines`, `showShortcutPopover`, `showSegmentFailedToFetchWarning`
- 本地（1）: `customSkipSound`

### 弹幕时间点

- id: `danmaku`
- 同步（6）: `enableClickableTimeDanmaku`, `enableDanmakuSkip`, `enableAutoSkipDanmakuSkip`, `enableMenuDanmakuSkip`, `danmakuOffsetMatchingRegexPattern`, `checkTimeDanmakuSkip`
- 迁移：删除 0.6.0/0.6.1 的两个旧键，替换 0.6.0 的默认正则

### 快捷键

- id: `keybinds`
- 同步（9）: `skipKeybind`, `skipToHighlightKeybind`, `startSponsorKeybind`, `submitKeybind`, `actuallySubmitKeybind`, `previewKeybind`, `nextFrameKeybind`, `previousFrameKeybind`, `closeSkipNoticeKeybind`
- 迁移：同一个快捷键绑给多个动作时按「越新的绑定越有效」解绑

### 播放器与界面

- id: `interface`
- 同步（20）: `hideVideoPlayerControls`, `hideInfoButtonPlayerControls`, `hideDeleteButtonPlayerControls`, `hideUploadButtonPlayerControls`, `hideSkipButtonPlayerControls`, `autoHideInfoButton`, `allowScrollingToEdit`, `showPortVideoButton`, `showPreviewYoutubeButton`, `showChapterInfoMessage`, `showSegmentNameInChapterBar`, `useVirtualTime`, `renderSegmentsAsChapters`, `scrollToEditTimeUpdate`, `showNewIcon`, `darkMode`, `cleanPopup`, `showNewFeaturePopups`, `hideDiscordLink`, `hideDiscordLaunches`

### 服务器与镜像

- id: `server`
- 同步（5）: `invidiousInstances`, `serverAddress`, `mirrorServerAddresses`, `serverPreferences`, `testingServer`
- 本地（1）: `officialServers`
- 格式修正：`serverPreferences`
- 迁移：两个历史默认地址 → 当前默认；没存过偏好时从旧地址字段推导一次（**依赖「先改地址、后推导偏好」的顺序**）

### 统计上报

- id: `tracking`
- 同步（4）: `trackViewCount`, `trackViewCountInPrivate`, `trackDownvotes`, `trackDownvotesInPrivate`

### 动态与评论区商品链接（含匹配正则 / OTA）

- id: `dynamicSponsor`
- 同步（10）: `dynamicAndCommentSponsorWhitelistedChannels`, `dynamicAndCommentSponsorBlocker`, `dynamicAndCommentSponsorRegexUserRules`, `dynamicAndCommentSponsorRegexFlags`, `dynamicAndCommentSponsorRegexPatternKeywordNumber`, `dynamicSponsorBlock`, `dynamicSponsorBlockerDebug`, `dynamicSpaceSponsorBlocker`, `dynamicSponsorSelections`, `dynamicSponsorTypes`
- 本地（3）: `sponsorRegexRemoteConfig`, `lastSponsorRegexConfigCheck`, `lastSponsorRegexConfigCheckFailed`
- 分片: `dynamicAndCommentSponsorRegexUserRules`（数组连接器，见 [config-sync-sharding.md](./config-sync-sharding.md)）
- 格式修正：`dynamicSponsorTypes`
- 迁移：旧正则字符串 → 用户词条（迁移写入确认落地后才删旧键）、`dynamicSponsorBlocker` / `dynamicSponsorWhitelistedChannels` 改名、类别表补齐、类别颜色补齐、旧 `commentAicgAction` → 类别表、AICG 选项兜底

这一组就是「动态匹配 / OTA 正则这些相关设置归为一组」的落点：总开关、白名单、匹配词条与 flags、关键词命中数、OTA 快照与检查状态、类别表与颜色都在同一处，改正则相关逻辑不用再横跨整个 `config.ts`。

### 评论区广告与 AICG

- id: `commentSponsor`
- 同步（6）: `commentSponsorBlock`, `commentSponsorReplyBlock`, `commentAicgThreshold`, `commentAicgMinLength`, `commentAicgDebug`, `commentAicgCustomRules`
- 分片: `commentAicgCustomRules`（长文本连接器）
- 格式修正：两个数字项（设置页输入是字符串）
- 迁移：阈值范围兜底、自定义正则截断到 4000 字符

### 实验与诊断

- id: `experimental`
- 同步（5）: `allowExperiments`, `enableCache`, `lifecycleDebug`, `checkForUnlistedVideos`, `ytInfoPermissionGranted`

### 本地运行数据

- id: `runtime`
- 本地（5）: `downvotedSegments`, `navigationApiAvailable`, `alreadyInstalled`, `unsubmittedSegments`, `videoPageCidMap`

## 迁移顺序

`src/config/settingGroups/index.ts` 里 `settingGroups` 的**数组顺序就是迁移顺序**。跨组之间只有两处内部依赖，已经由数组顺序保证：

1. `server`：先改旧默认地址，再据此推导 `serverPreferences`；
2. `dynamicSponsor`：先补类别表，再迁移旧 AICG 动作，最后兜底类别选项。

新增迁移时优先写进所属组的 `migrate`；如果必须依赖另一组的迁移结果，就写明理由并把两组顺序固定下来。

## 新增一个设置

1. 在所属组模块的接口里加字段，并在 `sync` / `local` 默认值里给默认值；漏写会编译失败。
2. 需要分片（可能长到 8KB 以上）就同时写进本组的 `sharded`。
3. 读回格式需要修正就加到本组 `normalize`；存储格式与内存不同再加 `serialize`。
4. 设置页的 `data-sync` 属性、导出/导入、同步存储都直接用这个键名，不需要额外登记。
5. 顺手更新本文件的分组一览。

## 约束与验证

- 每个键只能由一个组声明：`mergeGroupDefaults()` 发现重复键会直接抛错。
- 分片键必须出现在本组的同步默认值里，否则启动即抛错。
- `test/settingGroups.test.ts` 守住：键覆盖完整、无重复归属、默认值与组声明一致、分片键归属正确、动态正则/OTA 相关键同组。
- 重构前后逐键对比过默认值（113 同步 + 10 本地完全一致），迁移行为由既有用例覆盖：`test/aicgConfig.test.ts`、`test/configShardedSync.test.ts`、`test/skipRulesRollout.test.ts`、`test/serverRouter.test.ts` 以及 `e2e/sponsor-regex-rules.spec.ts`、`e2e/aicg-options.spec.ts`、`e2e/rule-settings.spec.ts`。
