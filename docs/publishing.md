# 发布浏览器扩展

商店发布工作流已启用，文件为 `.github/workflows/publish-stores.yml`。数字版本 tag 会自动触发 Edge 商店发布；Chrome 和 Firefox 仍只在手动运行工作流并勾选对应选项时发布。工作流只支持更新已有商店项目，不创建新的商店条目。

推送 tag 时，`release.yml` 和商店发布工作流会各启动一次，分别负责 GitHub Release 和 Edge 商店提交。创建 GitHub Release 不会再次触发商店工作流，因为商店工作流没有监听 `release` 事件。

## 自动构建 GitHub Release

`Upload Release Build`（`.github/workflows/release.yml`）会在推送任意新 tag 时自动运行，检出该 tag 对应的代码，安装依赖并构建插件。每种浏览器构建前都会清空 `dist`，生成的 ZIP 根目录直接包含 `manifest.json`。

四种浏览器构建全部成功后，工作流会创建与 tag 同名的 GitHub Release，并自动生成发布说明；如果 Release 已存在，则保留其说明和发布状态，只上传或替换同名附件：

- `ChromeExtension.zip`
- `FirefoxExtension.zip`
- `EdgeExtension.zip`
- `SafariExtension.zip`

Safari macOS 应用独立构建，成功后还会上传 `Safari-macOS-universal.zip`。该应用构建失败不影响上述四个 ZIP 的发布。

发布步骤：

1. 提交并推送工作流和功能变更，无需为发布手动修改 `manifest/manifest.json`，也无需单独创建版本 bump commit。
2. 确认目标提交的 CI 通过，在该提交上创建版本 tag 并推送。例如发布 `0.19.1`：

   ```bash
   git tag 0.19.1
   git push origin 0.19.1
   ```

3. 在 `Actions > Upload Release Build` 查看构建结果，完成后从对应 Release 下载附件。自动生成的发布说明可以在 Release 页面编辑。

tag 指向的提交必须包含这份工作流及版本准备脚本。数字版本 tag 是发布版本来源，允许 `v` 前缀：构建前执行 `node scripts/publish-extension-update.mjs --prepare-version`，将 `0.19.1` / `v0.19.1` 写成构建工作区中的 `manifest.version=0.19.1`，不修改 `package.json`，也不回写 Git 提交。Chrome、Firefox、Edge、Safari ZIP 和独立 Safari macOS 任务都使用同一 tag。每次构建后还会校验 `dist/manifest.json`，防止附件内版本与 tag 不符。

非数字 tag（例如 `preview` 或 `0.19.1-beta`）保留源码中的有效开发版本，不向稳定更新渠道发布。普通本地构建没有版本准备步骤，仍读取源码 manifest。已有 tag 若指向旧工作流，重跑仍使用旧逻辑；应在包含新流程的提交上创建后续版本 tag。

GitHub Release 附件上传使用自动提供的 `GITHUB_TOKEN` 和 `contents: write` 权限。工作流只由 tag 推送触发，手动发布或编辑已有 tag 的 Release 不会再次构建；同一 tag 的运行会串行执行，失败后可以在 Actions 页面重新运行，已有同名附件会被替换。工作流自动创建 Release 也不会触发第二次构建。

四种浏览器 ZIP 上传完成后，工作流读取实际 Release 元数据，通过 `POST /api/update` 向指定服务器发布稳定版版本号及 Release 页面链接。草稿、标记为 prerelease 的 Release 和非数字版本 tag 不进入稳定渠道。Safari macOS 应用的独立构建不阻塞上述版本发布。

### 版本检查服务配置

在插件仓库的 `Settings > Secrets and variables > Actions` 配置以下**仓库级**值（不是下文的 `browser-stores` 环境）：

| 类型 | 名称 | 内容 |
| --- | --- | --- |
| Variable | `UPDATE_SERVER_URL` | 提供版本接口的 HTTPS 服务器根地址，例如 `https://updates.example.com`；脚本自动追加 `/api/update`，不可含账号密码、查询参数或 fragment |
| Secret | `UPDATE_PUBLISH_KEY` | 至少 32 字符、不含空白的专用随机发布密钥，须与后端进程的同名环境变量一致 |

先部署后端版本接口并配置密钥，再发布使用此工作流的稳定版。后端通过第 46 号数据库迁移持久化保存版本记录，发布目标应是插件当前使用的可写主站。若使用多个查询入口，应确保它们能够读取同一份版本记录；接口与鉴权配置见后端 `doc/Extension-Update-API.md`。

发布密钥仅用于 Actions 到后端的 Bearer 鉴权，不放进 `config.json`、manifest、安装包或仓库文件。插件只调用公开的 `GET /api/update?channel=stable`。发布脚本只连接 HTTPS，拒绝重定向，网络错误或服务端临时错误最多重试三次，不输出密钥及响应正文。后端拒绝降级，相同版本和链接可幂等重试。

稳定版缺少上述变量/Secret、鉴权失败或服务端拒绝发布时，更新发布步骤会失败，不会把“仅上传了附件”报告成“已发布更新”。已成功上传的 Release 附件会保留，可修正配置后重跑 workflow。发布脚本的本地测试不需要真实服务器或密钥：

```bash
node --test scripts/publish-extension-update.test.mjs
```

插件设置中的“更新渠道”目前只有“稳定版”，“检查频率”支持每天、每周、每月（30 天）。发现新版本后，设置页、popup 和视频页右下角的更新提示提供 Release 下载入口，不会自行安装 ZIP。浏览器商店安装的版本仍由浏览器管理程序更新。

视频页更新提示按本地自然日限制，同一版本在整个浏览器中每天最多展示一次，不会在多个标签页或刷新后重复弹出。“关闭”只关闭本次提示；“此版本不再显示”会持久屏蔽该版本，不影响后续新版本。隐藏标签页及非播放页面不消耗展示次数。查询频率和提示频率分别控制：提示读取本地已检查到的新版信息，不额外发起版本查询。

此工作流与版本 Release 工作流相互独立。数字版本 tag 推送时会自动运行 Edge job；其余商店不会因 tag 自动发布。手动运行时可以选择 Chrome、Firefox 和 Edge 的开关。提交浏览器商店前必须先配置 `browser-stores` 环境中的凭据。

## 首次配置

在 GitHub 仓库的 `Settings > Environments` 中创建 `browser-stores` 环境。把下面的普通标识保存为 environment variables：

| Variable | 用途 |
| --- | --- |
| `CHROME_PUBLISHER_ID` | Chrome Web Store 的 Publisher ID |
| `CHROME_ITEM_ID` | Chrome 扩展 ID；未配置时使用当前扩展的 `eaoelafamejbnggahofapllmfhlhajdd` |
| `FIREFOX_ADDON_ID` | AMO Add-on ID；未配置时使用当前扩展的 `{f10c197e-c2a4-43b6-a982-7e186f7c63d9}` |
| `EDGE_PRODUCT_ID` | Partner Center 中的 Edge Product ID |

把凭据保存为 environment secrets：

| Secret | 获取位置 |
| --- | --- |
| `CHROME_CLIENT_ID` | Google Cloud OAuth client |
| `CHROME_CLIENT_SECRET` | Google Cloud OAuth client |
| `CHROME_REFRESH_TOKEN` | 使用 Chrome Web Store scope 生成的 OAuth refresh token |
| `FIREFOX_API_KEY` | AMO API Credentials 页面中的 JWT issuer |
| `FIREFOX_API_SECRET` | AMO API Credentials 页面中的 JWT secret |
| `EDGE_CLIENT_ID` | Partner Center 的 Publish API 页面 |
| `EDGE_API_KEY` | Partner Center 的 Publish API 页面 |

凭据创建说明：

- [Chrome Web Store API](https://developer.chrome.com/docs/webstore/using-api)
- [Firefox Add-ons API credentials](https://addons.mozilla.org/developers/addon/api/key/)
- [Microsoft Edge Add-ons API](https://learn.microsoft.com/microsoft-edge/extensions/update/api/using-addons-api)

不要把凭据写进仓库文件、Issue、Actions 日志或聊天记录。

## Chrome 凭据定期检查

`Check Chrome credentials` 工作流每周一北京时间 09:23 运行，也可以在 Actions 页面手动选择 `Run workflow`。定时任务使用默认分支上的工作流，GitHub 调度繁忙时可能延迟。

检查复用 `browser-stores` 中的 Chrome 凭据，先用 refresh token 换取临时 access token，再调用只读的 `fetchStatus` 查询当前扩展。它不构建、上传或发布扩展，也不修改 GitHub Secrets。日志和运行摘要只记录检查结果，不输出 token 或完整 API 响应。

失败会使工作流标红。请在个人 GitHub 通知设置中开启 Actions 失败通知。`invalid_grant` 需要重新授权并更新 `CHROME_REFRESH_TOKEN`；`invalid_client` 需要检查 Client ID 和 Client Secret。网络错误、限流或服务端错误可以先手动重试。

定期检查不能保证 refresh token 永不失效。公开仓库连续 60 天没有活动时，GitHub 会自动停用定时工作流，需要到 Actions 页面重新启用。

检查脚本的本地测试不需要真实凭据：

```bash
node --test scripts/check-chrome-credentials.test.mjs
```

## 发布

自动 Edge 发布流程：

1. 确认准备发布的 commit 已推送到 GitHub，并且普通 CI 和 Tests 工作流通过。
2. 在该 commit 上创建数字版本 tag，例如 `0.19.1` 或 `v0.19.1`：

   ```bash
   git tag 0.19.1
   git push origin 0.19.1
   ```

3. GitHub Actions 自动运行 `Publish extension stores`，构建工作区会从 tag 写入对应的 manifest 版本，然后只发布 Edge。
4. 在 Actions 中查看 Edge job 的结果；Edge API 返回提交认证流程只表示已提交审核，不代表已经公开上线。

Chrome/Firefox 手动发布流程：

1. 打开仓库的 `Actions > Publish extension stores > Run workflow`。
2. 选择目标 branch 或 tag，并只勾选要发布的商店。
3. 点击 `Run workflow`。

不要手动修改源码 `manifest/manifest.json` 作为版本 bump；稳定版本以数字 tag 为准，`package.json` 版本也不需要随发布版本修改。
