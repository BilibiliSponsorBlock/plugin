# 发布浏览器扩展

Chrome、Edge 和 Firefox 商店发布流程位于 `.github/workflows/publish-stores.yml`。工作流使用 `build:*:store` 模式打包（在商店包中自动隐藏商店外下载更新入口并移除仅用于自检更新的 `alarms` 权限）。该工作流只支持更新已有商店项目，首次上架需在各商店后台手动创建条目。

## 自动构建 GitHub Release

`Upload Release Build`（`.github/workflows/release.yml`）会在推送任意新 tag 时自动运行，检出该 tag 对应的代码，安装依赖并构建侧载版插件。每种浏览器构建前都会清空 `dist`，生成的 ZIP 根目录直接包含 `manifest.json`。

构建全部成功后，工作流会创建与 tag 同名的 GitHub Release，并自动生成发布说明；如果 Release 已存在，则保留其说明和发布状态，只上传或替换同名附件：

- `ChromeExtension.zip`
- `FirefoxExtension.zip`
- `EdgeExtension.zip`

发布步骤：

1. 先提交工作流和功能变更，再修改 `manifest/manifest.json` 中的版本号，以 `Bump Version X.Y.Z` 单独提交。
2. 确认版本提交的 CI 通过，在该提交上创建同名 tag 并推送。例如发布 `0.19.0`：

   ```bash
   git tag 0.19.0
   git push origin 0.19.0
   ```

3. 在 `Actions > Upload Release Build` 查看构建结果，完成后从对应 Release 下载附件。自动生成的发布说明可以在 Release 页面编辑。

tag 指向的提交必须包含这份工作流。扩展版本号仍来自 `manifest/manifest.json`，不会自动根据 tag 改写，也不使用 `package.json` 的版本号。稳定版 tag 必须与 manifest 版本一致（允许 `v` 前缀），不一致时在构建前失败，防止发布版本号与 ZIP 内版本不符。

GitHub Release 附件上传使用自动提供的 `GITHUB_TOKEN` 和 `contents: write` 权限。它也保留了手动发布 Release 的触发方式；同一 tag 的运行会串行执行，失败后可以在 Actions 页面重新运行，已有同名附件会被替换。自动创建 Release 使用 `GITHUB_TOKEN`，不会再次触发 Release 事件产生重复构建。

如在仓库配置了 `UPDATE_SERVER_URL` 与 `UPDATE_PUBLISH_KEY`，三种浏览器 ZIP 上传完成后还会通过 `POST /api/update` 向版本服务发布稳定版元数据。

### 版本检查服务配置（可选）

在插件仓库的 `Settings > Secrets and variables > Actions` 配置以下**仓库级**值（不是下文的 `browser-stores` 环境）：

| 类型 | 名称 | 内容 |
| --- | --- | --- |
| Variable | `UPDATE_SERVER_URL` | 提供版本接口的 HTTPS 服务器根地址，例如 `https://updates.example.com`；脚本自动追加 `/api/update`，不可含账号密码、查询参数或 fragment |
| Secret | `UPDATE_PUBLISH_KEY` | 至少 32 字符、不含空白的专用随机发布密钥，须与后端进程的同名环境变量一致 |

先部署后端版本接口并配置密钥，再发布使用此工作流的稳定版。后端通过第 46 号数据库迁移持久化保存版本记录，发布目标应是插件当前使用的可写主站。若使用多个查询入口，应确保它们能够读取同一份版本记录；接口与鉴权配置见后端 `doc/Extension-Update-API.md`。

发布密钥仅用于 Actions 到后端的 Bearer 鉴权，不放进 `config.json`、manifest、安装包或仓库文件。插件只调用公开的 `GET /api/update?channel=stable`。发布脚本只连接 HTTPS，拒绝重定向，网络错误或服务端临时错误最多重试三次，不输出密钥及响应正文。后端拒绝降级，相同版本和链接可幂等重试。

发布脚本的本地测试不需要真实服务器或密钥：

```bash
node --test scripts/publish-extension-update.test.mjs
```

插件侧载版设置中的“更新渠道”目前只有“稳定版”，“检查频率”支持每天、每周、每月（30 天）。发现新版本后提供 Release 下载入口，不会自行安装 ZIP。浏览器商店构建版（`build:*:store`）会隐藏该入口，改由商店自身管理更新。

## 首次配置

在 GitHub 仓库的 `Settings > Environments` 中创建 `browser-stores` 环境。把下面的普通标识保存为 environment variables：

| Variable | 用途 |
| --- | --- |
| `CHROME_PUBLISHER_ID` | Chrome Web Store 的 Publisher ID |
| `CHROME_ITEM_ID` | 你在 Chrome Web Store 创建条目后获得的 32 位扩展 ID |
| `FIREFOX_ADDON_ID` | AMO Add-on ID；未配置时使用当前扩展的 `bilisponsorblock-flash@hsskyboy.github.io` |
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

1. 修改 `manifest/manifest.json` 中的版本号并提交。商店不接受重复或降低的版本号。
2. 确认准备发布的 commit 已推送到 GitHub。
3. 打开仓库的 `Actions > Publish extension stores > Run workflow`。
4. 选择要发布的 branch 或 tag。三个商店默认全部选中，也可以暂时关闭其中一个。
5. 点击 `Run workflow`。

工作流先运行 lint、测试和三种构建，并确认三个 ZIP 中的版本号一致。通过后，三个商店提交任务并行运行：

- Chrome 上传后提交审核，审核通过后自动发布。
- Firefox 以 `listed` 渠道提交，并附带构建所对应的源码归档。
- Edge 上传后提交认证，并附带版本、commit 和最新提交说明。

工作流会保留构建包 14 天。商店审核结果和实际上线时间仍由各商店决定。
