/**
 * 全部设置的类型并集：每个功能组声明自己那一片，这里只是把它们拼起来。
 *
 * 拼装放在单独文件里，避免组模块反过来 import Config 造成循环依赖；
 * `SBConfig` / `SBStorage` 只描述内存里的逻辑键，存储键名与分组无关。
 */
import type { AccountSettings, ContributionsStorage, ServerSettings, ServerStorage, TrackingSettings } from "./account";
import type { CategorySettings } from "./categories";
import type { CommentSponsorSettings, DanmakuSettings, DynamicSponsorSettings, DynamicSponsorStorage } from "./contentFilter";
import type { ExperimentalSettings, ExtensionUpdateSettings, ExtensionUpdateStorage, RuntimeStorage } from "./system";
import type { InterfaceSettings, KeybindSettings, NoticeSettings, NoticeStorage } from "./ui";
import type { SkipBehaviorSettings, SkipEngineSettings, UploaderSkipStorage } from "./skip";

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
