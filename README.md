<div align="center">
  <a href="https://github.com/BilibiliSponsorBlock/plugin">
    <img src="public/icons/LogoSponsorBlocker.svg" width="180" height="180" alt="BiliFlashDrop Logo" />
  </a>

  <h1>我将如闪电般空降 (BiliFlashDrop)</h1>

  <p>
    <strong>恰饭？桌子都给你掀了 (/= _ =)/~┴┴</strong><br />
    基于众包标注的 B 站精准空降扩展，自动跳过赞助广告、片头片尾与一键三连提醒，直达高能时刻。
  </p>

  <p>
    <a href="https://chromewebstore.google.com/detail/bpheenkkpfbnibpaigfbpgpdgegicnlk">
      <img src="https://img.shields.io/chrome-web-store/v/bpheenkkpfbnibpaigfbpgpdgegicnlk?style=flat-square&label=Chrome%20Web%20Store" alt="Chrome Web Store" />
    </a>
    <a href="https://microsoftedge.microsoft.com/addons/detail/cijfppphclkccmodoeibogbfdmheojae">
      <img src="https://img.shields.io/badge/dynamic/json?url=https://microsoftedge.microsoft.com/addons/getproductdetailsbycrxid/cijfppphclkccmodoeibogbfdmheojae&query=$.version&prefix=v&style=flat-square&label=Edge%20Add-ons&color=green" alt="Microsoft Edge Add-ons" />
    </a>
    <a href="https://github.com/BilibiliSponsorBlock/plugin/actions/workflows/ci.yml">
      <img src="https://img.shields.io/github/actions/workflow/status/BilibiliSponsorBlock/plugin/ci.yml?style=flat-square&label=CI" alt="CI Status" />
    </a>
    <a href="LICENSE">
      <img src="https://img.shields.io/github/license/BilibiliSponsorBlock/plugin?style=flat-square" alt="LICENSE" />
    </a>
    <a href="https://t.me/ReBiliSponsorBlock">
      <img src="https://img.shields.io/badge/Telegram-@ReBiliSponsorBlock-2CA5E0?style=flat-square&logo=telegram&logoColor=white" alt="Telegram Channel" />
    </a>
  </p>

  <p>
    <a href="#安装">快速安装</a> ·
    <a href="#核心功能">核心功能</a> ·
    <a href="#api-与隐私政策">节点与隐私</a> ·
    <a href="#问题反馈">问题反馈</a> ·
    <a href="#致谢与声明">致谢与声明</a>
  </p>

  <sub>Logo based on <a href="https://github.com/munadikieh">@munadikieh</a></sub>
</div>

## 简介

**BiliFlashDrop（我将如闪电般空降）** 移植自开源项目 [SponsorBlock](https://github.com/ajayyy/SponsorBlock)，在保留原版成熟交互与界面习惯的基础上，针对中文视频网站进行了深度适配。

所有跳过与空降片段均来自社区用户的众包标注——你既可以享受“无中断”的流畅观影体验，也可以随时提交自己的标注，为空降指挥部添砖加瓦。

> [!TIP]
> **立即体验**：安装插件后，可前往[示例视频（BV1bY4y1v7Mb）](https://www.bilibili.com/video/BV1bY4y1v7Mb/)实测精准空降效果。

## 核心功能

- **多类型片段自动处理**：支持跳过赞助广告（恰饭）、开场/结尾动画、一键三连提醒等片段，或直接空降到高能时刻。
- **搬运视频联动 SponsorBlock**：支持绑定原视频信息，自动从原版 SponsorBlock 数据库拉取对应片段。
- **灵活的跳过规则引擎**：内置可定制的跳过策略，按需控制不同类别片段的自动跳过、手动提示或仅高亮行为。
- **快捷键与贡献统计**：支持自定义操作快捷键，并提供个人贡献统计面板，记录你为空降指挥部节省的时间。
- **WebDAV 云端备份**：支持将同步设置、本地 UP 主片头规则与自定义提示音备份至坚果云、Nextcloud、Alist、NAS 等 WebDAV 服务并预览恢复，默认不上传匿名 User ID。
- **中文体验深度优化**：专注简体中文与繁体中文界面及本地使用习惯。

## 安装

| 浏览器 | 支持版本 | 安装方式 |
| --- | --- | --- |
| **Chrome / Chromium 系** | 102+ | 前往 [Chrome Web Store](https://chromewebstore.google.com/detail/bpheenkkpfbnibpaigfbpgpdgegicnlk) |
| **Microsoft Edge** | 102+ | 前往 [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/cijfppphclkccmodoeibogbfdmheojae) |
| **Firefox** | 桌面端 140+ / Android 142+ | 前往 [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/biliflashdrop/)，或从 [GitHub Release](https://github.com/BilibiliSponsorBlock/plugin/releases/latest) 下载经 Mozilla 签名的 `FirefoxExtension.xpi` 直接安装 |
| **Safari（实验性）** | macOS | 从 [GitHub Release](https://github.com/BilibiliSponsorBlock/plugin/releases/latest) 下载 `Safari-macOS-universal.dmg` |

<details>
<summary><strong>Chrome / Edge 手动安装（.crx）步骤</strong></summary>

1. 从 [GitHub Release](https://github.com/BilibiliSponsorBlock/plugin/releases/latest) 下载 `ChromeExtension.crx`。
2. 打开浏览器扩展管理页面（`chrome://extensions/` 或 `edge://extensions/`）。
3. 开启右上角的 **开发者模式**。
4. 将下载好的 `.crx` 文件直接拖入扩展管理页面完成安装。

</details>

<details>
<summary><strong>Safari（macOS）手动启用步骤</strong></summary>

Safari 版本目前为 ad-hoc 签名、未公证，需按以下步骤启用：

1. 双击打开 `Safari-macOS-universal.dmg`，将 `BiliFlashDrop.app` 拖入 **Applications（应用程序）** 文件夹。
2. 打开 Safari，依次进入 **设置 → 高级**，勾选 **显示网页开发者功能**。
3. 进入 **开发者** 标签页，勾选 **允许未签名的扩展**。
4. 运行一次 `BiliFlashDrop.app`，随后在 Safari 扩展设置中勾选启用即可。

</details>

## API 与隐私政策

| 项目 | 链接与说明 |
| --- | --- |
| **官方节点配置** | [servers.v4.json](https://nkbe.top/bilisponsorblock/servers.v4.json) |
| **服务端文档** | [BilibiliSponsorBlock/server](https://github.com/BilibiliSponsorBlock/server/tree/master/doc) |
| **原项目 API 文档** | [SponsorBlock API Docs](https://wiki.sponsor.ajay.app/w/API_Docs) |
| **隐私政策** | [privacy.html](https://nkbe.top/bilisponsorblock/privacy.html) |

## 问题反馈

遇到问题或有功能建议，欢迎在 [GitHub Issues](https://github.com/BilibiliSponsorBlock/plugin/issues) 提交，或关注 Telegram 维护频道 [@ReBiliSponsorBlock](https://t.me/ReBiliSponsorBlock)。

提交 Issue 前请先确认插件已更新至最新版本，并在描述中附带以下信息以便排查：

- 浏览器名称与版本
- 安装来源（Chrome Web Store / GitHub Release 等）
- 插件版本号
- 当前使用的服务端节点

## 致谢与声明

- 感谢 [ajayyy](https://github.com/ajayyy) 创造并开源了 [SponsorBlock](https://github.com/ajayyy/SponsorBlock)。
- 感谢原项目作者前期的开源开发工作。

> [!NOTE]
> 本仓库为社区独立维护的分支，与原作者及其已停更项目、域名、频道及任何捐赠渠道均无关联。

## 开源协议

本项目遵循 [GNU GPL v3](LICENSE) 开源协议。
