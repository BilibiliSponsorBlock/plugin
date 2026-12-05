# 版本与 GitHub Release

## 发版前盘点

在仓库根目录执行只读检查：

```bash
git status --short --branch
git fetch origin master --tags
git log --oneline --decorate -20
git tag --sort=-version:refname | head -15
gh api 'repos/BilibiliSponsorBlock/plugin/releases?per_page=10' \
  --jq '.[] | {tag_name,name,published_at,html_url,assets:[.assets[].name]}'
```

确认目标版本高于 GitHub Release 和三个商店已有版本。若用户没有指定版本，根据变更兼容性建议 patch/minor/major，但在修改前让用户确认。

查看上一版本以来的真实变更：

```bash
git log PREVIOUS_TAG..HEAD --reverse --format='%h%x09%an%x09%s'
git diff --stat PREVIOUS_TAG..HEAD
```

不要只依据 commit 标题；对模糊的重构或修复查看实际 diff。

## 版本 tag 与构建版本

稳定版以数字版本 tag 为来源，允许可选的 v 前缀。先提交并推送功能、CI 和文档改动，再在通过检查的目标提交上创建版本 tag；不需要手动修改源码 manifest，也不需要单独创建版本 bump commit。

发布工作流在构建前运行：

```bash
node scripts/publish-extension-update.mjs --prepare-version
```

脚本读取 RELEASE_TAG，并将目标版本写入构建工作区的 manifest/manifest.json。例如 0.19.1 和 v0.19.1 均写入 0.19.1。package.json 版本保持不变，工作流不会提交或推送 manifest 修改。每种浏览器构建后检查 dist/manifest.json；独立 Safari macOS 构建也检出同一 tag 并执行版本准备。

非数字 tag 保留源码开发版本，不上报稳定渠道。旧 tag 指向旧版工作流时，重跑不会取得 master 上的新流程；不要为修复流水线擅自移动已公开 tag。

提交前运行 git diff --check。远端 master 已前进时，fetch 后审查新增提交并 rebase，保留远端变更。

## 本地与 GitHub CI 验证

至少运行：

```bash
cp config.json.example config.json  # 仅当 config.json 不存在
npm ci
npm run lint
npm run test
```

推送后等待仓库原有的 `CI` 和 `Tests`。`Tests` 包含 Playwright 集成测试。不要在它们失败时创建 Release，除非用户明确接受并说明原因。

需要验证发布流水线但不触碰商店时：

```bash
gh workflow run publish-stores.yml --ref master \
  -f chrome=false -f firefox=false -f edge=false
```

等待 `Test and package` 完成，确认三种 ZIP 版本一致且 artifact 上传成功。

## Release 文案风格

先查看最近几个 Release 的正文：

```bash
for tag in 0.13.1 0.13.0 0.12.1; do
  gh api "repos/BilibiliSponsorBlock/plugin/releases/tags/$tag" \
    --jq '{tag_name,body}'
done
```

本仓库使用简短中文无序列表：

```markdown
- 修复……的问题
- 添加……功能 #123 @contributor
- 优化……
```

写作规则：

- 不加“更新内容”“What's Changed”等标题。
- 不保留只有 `Full Changelog` 的自动生成正文。
- 每条描述一个用户能理解的修复、功能、兼容性变化、重要测试能力或发布能力。
- 合并相近的内部提交，不逐条复制 commit log。
- 破坏性变化、移除的功能和默认行为变化必须明确写出。
- 有外部贡献者时沿用历史格式标记 `@username`，相关 issue/PR 编号确有帮助时再添加。
- 不夸大“上传成功”为“已上线”。

创建 Release 前用临时 notes 文件复查文字和版本范围。

## 创建 Release

先推送目标提交并等待 CI 通过，再创建并推送版本 tag，触发工作流自动创建同名 Release：

```bash
version='X.Y.Z'
release_commit="$(git rev-parse HEAD)"
git push origin master
git tag "$version" "$release_commit"
git push origin "refs/tags/$version"
```

创建前确认 tag 和 Release 均不存在；不要移动已公开 tag。工作流仅监听 tag 推送，不监听 Release 发布事件。已有 tag 上手动发布 Release 不会触发构建；失败时重跑原工作流。

创建后可以核对 tag 与目标提交的 SHA：

```bash
git fetch origin "tag" "$version"
tag_commit="$(git rev-parse "$version^{commit}")"
echo "commit=$release_commit tag=$tag_commit"
```

推送版本 tag 会触发 `.github/workflows/release.yml` 的 `Upload Release Build`，该 workflow 应创建或更新 Release 并上传：

```text
ChromeExtension.zip
FirefoxExtension.zip
EdgeExtension.zip
SafariExtension.zip
```

等待 workflow：

```bash
gh run list --workflow release.yml --limit 3
gh run watch RUN_ID --exit-status
```

最后通过 Releases API 核对正文、tag、目标 commit、附件名称和大小。核对 tag SHA 是否等于目标提交 SHA，以及附件中的 manifest 版本是否与 tag 一致。若 Release 已创建但文案需要修正，使用 `gh release edit X.Y.Z --notes-file ...`；修改正文不会重新触发附件构建。
