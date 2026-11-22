/**
 * 全部设置的类型并集：每个功能组声明自己那一片，这里只是把它们拼起来。
 *
 * 拼装放在单独文件里，避免组模块反过来 import Config 造成循环依赖；
 * `SBConfig` / `SBStorage` 只描述内存里的逻辑键，存储键名与分组无关。
 */
import type { AccountSettings } from "./account";
import type { CategorySettings } from "./categories";
import type { CommentSponsorSettings } from "./commentSponsor";
import type { ContributionsStorage } from "./contributions";
import type { DanmakuSettings } from "./danmaku";
import type { DynamicSponsorSettings, DynamicSponsorStorage } from "./dynamicSponsor";
import type { ExperimentalSettings } from "./experimental";
import type { ExtensionUpdateSettings, ExtensionUpdateStorage } from "./extensionUpdate";
import type { InterfaceSettings } from "./interface";
import type { KeybindSettings } from "./keybinds";
import type { NoticeSettings, NoticeStorage } from "./notices";
import type { RuntimeStorage } from "./runtime";
import type { ServerSettings, ServerStorage } from "./server";
import type { SkipBehaviorSettings } from "./skipBehavior";
import type { SkipEngineSettings } from "./skipEngine";
import type { TrackingSettings } from "./tracking";
import type { UploaderSkipStorage } from "./uploaderSkip";

/** 同步存储里的全部设置（`Config.config`） */
export interface SBConfig extends
    AccountSettings,
    SkipEngineSettings,
    SkipBehaviorSettings,
    CategorySettings,
    NoticeSettings,
    DanmakuSettings,
    KeybindSettings,
    InterfaceSettings,
    ServerSettings,
    TrackingSettings,
    ExtensionUpdateSettings,
    DynamicSponsorSettings,
    CommentSponsorSettings,
    ExperimentalSettings {}

/** 只存在本地的设置与运行数据（`Config.local`） */
export interface SBStorage extends
    NoticeStorage,
    ServerStorage,
    DynamicSponsorStorage,
    ContributionsStorage,
    ExtensionUpdateStorage,
    UploaderSkipStorage,
    RuntimeStorage {}
