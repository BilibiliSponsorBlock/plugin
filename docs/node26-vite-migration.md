# Node.js 26 与 Vite 迁移说明

本次迁移将项目的开发、构建和 CI 环境切换到 Node.js 26，并将扩展打包从 Webpack 迁移到 Vite。常用的 `npm run build:*`、`npm run dev` 和 `npm test` 继续作为项目入口，各浏览器扩展都输出到 `dist/`。

## 工具链版本

| 工具 | 迁移后的版本 |
| --- | --- |
| Node.js / npm | 本地验证使用 Node.js 26.15.1 和 npm 11.21.3。项目要求 Node.js 26 或以上，CI 使用 26.x |
| Vite | 8.4.6，使用 Rolldown 打包 |
| React / React DOM | 19.3.1 |
| TypeScript | 6.0.3，在当前 TypeScript ESLint 的支持范围内 |
| Jest / Playwright | 30.5.2 / 1.66.1 |
| ESLint | 9.39.5，使用 flat config，与当前 `eslint-plugin-react` 的 peer dependency 匹配 |
| web-ext | 10.10.0 |

[构建入口](../scripts/build-extension.mjs)先运行 TypeScript 类型检查，再调用 [Vite 配置](../build/vite-config.mjs)。后台脚本、内容脚本和页面桥接脚本分别打成独立的经典脚本，供 manifest 或注入逻辑加载。Popup、选项页等扩展页面使用 ES 模块，可以共享代码块。构建阶段也负责生成各浏览器的 manifest、复制静态资源、处理语言文件和压缩生产 CSS。

## 本地准备

在项目根目录执行以下命令。使用 nvm 时，可用 `nvm use 26.15.1` 切换到本次验证的版本。如果还没有 `config.json`，先从 `config.json.example` 复制一份。

```sh
node --version
npm --version
npm ci
npx playwright install --no-shell chromium
```

使用锁文件安装可以复现构建所用的依赖版本。Playwright 升级后需要安装与当前版本配套的 Chromium。如果出现 `Executable doesn't exist`，重新执行上面的浏览器安装命令。Linux CI 可以加上 `--with-deps` 安装系统依赖。

## 构建

| 目标 | 命令 |
| --- | --- |
| Chrome 发布版 | `npm run build` 或 `npm run build:chrome` |
| Firefox 发布版 | `npm run build:firefox` |
| Edge 发布版 | `npm run build:edge` |
| Safari 扩展 | `npm run build:safari` |
| Chrome、Firefox、Edge 商店版 | `npm run build:chrome:store`、`npm run build:firefox:store`、`npm run build:edge:store` |
| Chrome 或 Firefox 开发版 | `npm run build:dev` 或 `npm run build:dev:firefox` |
| 监听源码变化并重新构建 | `npm run build:watch` 或 `npm run build:watch:firefox` |
| 构建开发版、启动浏览器并监听变更 | `npm run dev` 或 `npm run dev:firefox` |
| Safari 的 Xcode 工程或 macOS 通用 DMG | `npm run build:safari:macos` 或 `npm run build:safari:app`，需要 macOS 和 Xcode |

各目标共用 `dist/`。普通构建会清空并重新生成该目录。需要保留多个浏览器产物时，每次构建后将产物复制或打包到独立目录。Firefox 构建后可运行 `npm run web-lint` 检查扩展。该命令会加载项目为 `web-ext` 的 HTML 检查依赖提供的兼容层。

## 测试和检查

| 检查 | 命令与范围 |
| --- | --- |
| TypeScript | `npm run typecheck` 检查源码类型 |
| ESLint | `npm run lint` |
| 构建回归测试 | `npm run test:build` 检查四个浏览器的产物入口，以及经典脚本是否可以独立加载 |
| 单测及构建回归 | `npm test` 先构建 Chrome 发布版，再运行构建回归测试和 Jest |
| 仅运行 Jest | `npm run test-without-building` |
| 常规 Chromium 集成测试 | `npm run test:e2e` 先构建 Chrome 开发版，再运行模拟页面用例 |
| 真实站点或本地服务集成测试 | `npm run test:e2e:real` 或 `npm run test:e2e:local-server`，环境配置见 [Playwright 集成测试说明](playwright-e2e.md) |
| OTA 配置检查 | `npm run validate:ota` |
| 依赖安全审计 | `npm audit` |

如果要用生产版扩展验证浏览器行为，先构建 Chrome 发布版，再直接运行 Playwright。这样浏览器测试会加载当前 `dist/` 中的生产产物。

```sh
npm run build:chrome
npx playwright test e2e/main-world.spec.ts e2e/popup.spec.ts --grep "injects the page bridge|opens and closes|toggles skipping"
```

## 本地验证记录

- Windows 上使用 Node.js 26.15.1 执行了干净安装。最终锁文件的 `npm audit` 报告 **0 项漏洞**。
- TypeScript、ESLint、OTA 检查、2 项构建回归测试和 **97 个 Jest 套件、965 项用例**均通过。Vite 的监听模式也完成了首次构建。
- 已验证 Chrome、Firefox、Edge 和 Safari 扩展构建。Firefox ZIP 打包成功，扩展检查报告 **0 项错误、4 项 `innerHTML` 静态分析警告**。部分生产包仍有 Vite 体积警告。
- 常规 Playwright 全量首轮 **221 项中通过 218 项**。另外 3 项涉及 Popup 重开和片段跳过的时序断言，调整等待条件后分别并行重跑两次，**6 次均通过**。生产构建的 3 项 Chromium 冒烟测试也通过。
- 真实站点 e2e、本地服务 e2e、GitHub Actions 和 Safari macOS DMG 打包未纳入本次本地验证记录。
