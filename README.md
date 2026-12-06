<p align="center">
  <a href="https://github.com/HSSkyBoy/BiliFlashDrop"><img src="public/icons/LogoSponsorBlocker.svg" width="256" height="256" alt="Logo"></img></a>
  <br/>
  <sub>Logo based on <a href="https://github.com/munadikieh">@munadikieh</a></sub>
</p>

<h1 align="center">我将如闪电般空降 (BiliFlashDrop)</h1>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/HSSkyBoy/BiliFlashDrop" alt="LICENSE" /></a>
  <a href="https://github.com/HSSkyBoy/BiliFlashDrop/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/HSSkyBoy/BiliFlashDrop/ci.yml" alt="CI Status" /></a>
</p>

恰饭？桌子都给你掀了(/= _ =)/~┴┴ 带你精准空降到赞助广告结束或者高能时刻，自动跳过视频中的赞助广告、片头片尾、一键三连提醒等片段，让你的视频体验毫无中断！

除了广告之外，插件还支持跳过开场结尾动画、一键三连提示，或者直接空降到高能时刻。插件中所有的标注片段都来自网友众包标注，您也可以提交自己的片段来为空降指挥部添砖加瓦。

本插件移植自 [SponsorBlock](https://github.com/ajayyy/SponsorBlock)，保留了大部分的 UI 和使用方法，并针对中文视频网站做了深度适配。

### 维护频道

[![Channel](https://img.shields.io/badge/Telegram-@ReBiliSponsorBlock-2CA5E0?style=flat-square&logo=telegram&logoColor=white)](https://t.me/ReBiliSponsorBlock)

# 安装

- 环境要求：Chrome、Edge 及其他 Chromium 浏览器需要 102 或更新版本；Firefox 需要 140 或更新版本（Android 版需要 142+）；macOS Safari 支持 Apple Silicon 与 Intel 通用应用。
- 前往 [GitHub Release](https://github.com/HSSkyBoy/BiliFlashDrop/releases/latest) 页面按浏览器下载对应安装包：

  - **Chrome / Edge（及其他 Chromium 浏览器）**：下载 `ChromeExtension.crx`（Edge 可直接使用同一 CRX 包）。打开扩展管理页面（`chrome://extensions/` 或 `edge://extensions/`），开启“开发者模式”，将 `.crx` 文件直接拖入页面即可安装。
  - **Firefox**：下载已通过 AMO 签名的 `FirefoxExtension.xpi`，直接拖入 Firefox 窗口，或在 `about:addons` 中选择“从文件安装附加组件”完成安装。
  - **Safari（macOS，实验性支持）**：下载 `Safari-macOS-universal.zip` 并解压得到 `BiliFlashDrop.app`（ad-hoc 签名、未公证）。在 Safari 中依次开启 **设置 → 高级 → 显示网页开发者功能**，并在 **开发者** 中勾选 **允许未签名的扩展**；随后运行 `BiliFlashDrop.app` 并在 Safari 扩展设置中启用即可。

# 自行构建

```bash
cp config.json.example config.json
npm ci

# 侧载版构建（包含内置更新检查）
npm run build:chrome
npm run build:edge
npm run build:firefox
npm run build:safari

# Safari macOS 通用应用打包（需 macOS + Xcode）
npm run build:safari:app

# 商店版构建（禁用商店外下载提示并精简权限）
npm run build:chrome:store
npm run build:edge:store
npm run build:firefox:store
```

更多开发与测试说明见 [CONTRIBUTING.md](CONTRIBUTING.md)，商店发布说明见 [docs/publishing.md](docs/publishing.md)。

# 功能

## 使用说明

如果你使用过原版 SponsorBlock，核心功能和交互基本保持一致。可以在这个[示例视频](https://www.bilibili.com/video/BV1bY4y1v7Mb/)上体验精准空降。

## 相比 [原插件](https://github.com/ajayyy/SponsorBlock) 变化

- 专注简体和繁体中文体验。
- 加入绑定搬运视频功能，绑定的视频可自动从 SponsorBlock 数据库获取片段信息。
- 内置灵活的跳过规则引擎、自定义快捷键与个人贡献统计面板。

# API 与隐私政策

- 服务端文档：[BilibiliSponsorBlock/server](https://github.com/BilibiliSponsorBlock/server/tree/master/doc)
- 原项目文档：[SponsorBlock API Docs](https://wiki.sponsor.ajay.app/w/API_Docs)
- 隐私政策：[https://nkbe.top/bilisponsorblock/privacy.html](https://nkbe.top/bilisponsorblock/privacy.html)

# 致谢

感谢 [ajayyy](https://github.com/ajayyy) 创造的 [SponsorBlock](https://github.com/ajayyy/SponsorBlock)！

感谢原项目作者前期的开源开发。本仓库为社区独立维护的分支，与原作者及其已停更项目、域名、频道及任何捐赠渠道均无关联。

# 开源协议

本项目遵循 GNU GPL v3 开源协议。
