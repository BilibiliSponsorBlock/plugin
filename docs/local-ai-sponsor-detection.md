# 端侧字幕恰饭检测（Local AI Sponsor Detection）落地方案

## 1. 目标与边界

基于本地微调完成的 `jhu-clsp/mmBERT-base`（0.31B 双向 ModernBERT Token Classification），在 Chromium MV3（Chrome / Edge）扩展内实现**纯端侧、离线可用的 B 站字幕恰饭片段检测**：

- **一期（V1）**：覆盖 B 站官方中文字幕（人工 `zh-CN`/`zh-Hans` > `ai-zh`），零音频解码延迟。
- **二期（可选）**：无字幕视频的本地 Whisper ASR 兜底，复用同一套 `mmBERT-base` 推理与后处理链路。
- **独立隔离**：端侧检测产物标记为 `SponsorSourceType.LocalAI`，与社区服务器片段清晰隔离，拥有独立开关、触发时机、跳过模式、灵敏度阈值与 UI 样式，绝不触发社区投票接口。

---

## 2. 硬件实测基线（2026-12-12）

| 设备 & 后端 | 模型变体（体积） | 首次加载 | `seq=1024` | `seq=432` (动态) | `seq=317` (动态) | 中位视频 (3 窗) | `mean \|Δp\|` |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| RTX 5070 Ti · WebGPU | `q4f16` (221 MB) | 2.07 s | 43.9 ms | ~25 ms | ~20 ms | ~0.12 s | 0.00165 |
| Apple M5 · WebGPU (Metal-3) | `fp16` (587 MB) | 1.71 s | 182.5 ms | 156.8 ms | 49.9 ms | ~0.52 s | 0.00068 |
| Apple M5 · WebGPU (Metal-3) | `q4f16` (221 MB) | 1.22 s *(缓存 0.36 s)* | 1,462.7 ms | 661.2 ms | 562.0 ms | ~3.6 s | 0.00250 |
| Apple M5 · WASM SIMD 4T (COOP/COEP) | `fp32` (1.1 GB) | 2.69 s | 1,539.5 ms | 562.5 ms | 390.7 ms | ~3.6 s | 0.00042 |
| Apple M5 · WASM SIMD 4T (COOP/COEP) | `fp16` (587 MB) | 1.76 s | 1,820.6 ms | 628.8 ms | 440.0 ms | ~4.3 s | 0.00039 |
| Apple M5 · WASM SIMD 1T (无 COOP/COEP) | `fp32` (1.1 GB) | 2.49 s | 5,430.2 ms | 1,919.3 ms | 1,384.5 ms | ~12.8 s | 0.00042 |
| WASM（任意线程） | `q4f16` (221 MB) | ❌ 不支持 `GatherBlockQuantized` | — | — | — | — | — |

实测带来的架构决策：
1. **多变体抽象**：模型存储与加载器统一支持 `q4f16`（仅 WebGPU）、`fp16`（WebGPU + WASM 通用）、`int8`（后续 WASM 小体积优化）、`fp32`（兼容兜底）；后端按用户偏好与本地已安装变体自动匹配。
2. **动态尾窗**：仅满窗为 1024 token，尾窗直接传入实际长度 `vlen`（精度误差 `< 0.0002`，耗时降低 60%–75%）。
3. **开启 MV3 COOP/COEP**：为 Chromium MV3 配置 `cross_origin_opener_policy: same-origin` 与 `cross_origin_embedder_policy: require-corp`，使 `offscreen` worker 在无 WebGPU 环境下自动获得 `SharedArrayBuffer` 与 4 线程 WASM SIMD（`Math.min(4, hardwareConcurrency)`）；不支持隔离时静默降级为 1 线程。

---

## 3. 模块架构与边界

```text
src/ai/
├── types.ts                  # 纯类型与常量（模型变体、推理契约、消息协议、配置枚举）
├── postprocess.ts            # 纯算法：滑窗切分、fp16 解码、bidirectional_max_margin、cue 聚合、区间合并过滤
├── urls.ts                   # 规范化 Cache Key（https://model-cache.bsb.invalid/...）与多镜像解析
├── device.ts                 # WebGPU / WASM 多线程能力探测与后端/变体匹配
├── modelStore.ts             # Cache Storage 管理：HTTP 镜像流式下载、本地文件/目录流式导入、校验与清理
├── subtitleFetcher.ts        # B 站字幕选轨（zh-CN/zh-Hans 人工 > ai-zh）、清洗、WBI 主动兜底
├── offscreenManager.ts       # Background 侧 OffscreenManager（懒创建、并发合并、5 分钟空闲回收、请求覆盖）
└── offscreen/
    ├── offscreen.ts          # offscreen.html 入口：管理 Dedicated Worker 与消息桥接
    └── inference.worker.ts   # 唯一引入 @huggingface/transformers 的模块：Tokenizer + ONNX 会话 + 推理
```

入口隔离红线：
- `content.ts`、`popup`、`options.ts`、`background.ts` **绝不引入** `@huggingface/transformers` 或 `onnxruntime-web`。
- 仅 Chromium MV3 构建（`chrome` / `edge`）打入 `offscreen`、`inference.worker` 和 `dist/ort/`（27 MB ORT JSEP WASM），Firefox / Safari 包体零增加。
- Webpack 剥离 `@huggingface/transformers/dist/transformers.web.js` 内的 `cdn.jsdelivr.net` 默认 URL，并在构建守卫脚本中断言 `dist/` 零远程代码 CDN 引用（Chrome Web Store Blue Argon 合规）。

---

## 4. 模型获取与本地导入

所有来源均写入同一个 `Cache Storage` bucket（`transformers-cache`），使用与来源无关的规范化 Key（`https://model-cache.bsb.invalid/{repo}/resolve/main/{file}`）：

1. **HTTP 下载**：支持 `auto`（ModelScope → Hugging Face 回退）、`modelscope`、`hf-mirror`、`huggingface`、`custom`（开发期可直接填 `http://127.0.0.1:xxxx`）。
2. **本地上传导入**：Options 页支持**选择整个导出目录**（`webkitdirectory`）或**多选散文件**，自动识别并校验 `config.json`、`tokenizer.json`、`tokenizer_config.json`、`postprocess.json` 与 `onnx/model_*.onnx` + `.onnx_data` 配对，通过 `new Response(file.stream(), ...)` 流式写入 Cache Storage（零内存峰值，不 OOM）。

---

## 5. 字幕采集、跳过引擎与 UI 隔离

- **字幕获取**：
  - 主路径：`src/document/document.ts`（`MAIN` world，`document_start`）被动监听页面自身的 `/x/player/wbi/v2` 响应并按 `${bvid}:${cid}` 缓存字幕列表，**0 额外风控请求**。
  - 兜底路径：漏截时通过 `localStorage.wbi_img_urls`（或 `/x/web-interface/nav`）执行 WBI 签名请求。
- **跳过引擎与触发模式**：
  - `SponsorSourceType.LocalAI = 4` 同时接入 `SkipRulesRuntime` 与 legacy `skipScheduler` / `speedUpManager`。
  - 默认配置：`localAiEnabled = false`（需主动下载/导入后启用）、`localAiTriggerMode = "fallback"`（仅社区无 `sponsor` 片段或接口失败时触发）、`localAiSkipOption = CategorySkipOption.ManualSkip`、`localAiSensitivity = "balanced"`（阈值 `0.90`）。
- **UI 区分**：
  - 进度条：`sbAiSegment` 斜纹半透明样式，悬停显示 `AI 推断 · 推广 (XX%)`。
  - 跳过卡片：显示 AI 检测标识，隐藏社区投票按钮，提供“忽略此段”与“转存为待提交片段”。
  - Popup：带 `[AI]` 徽标，隐藏社区投票图标，显示检测状态与“重新检测”入口。
  - Options：新增本地 AI 检测配置区（设备探测、本地文件夹/文件导入、镜像下载、删除缓存、内置样本一键自检、行为与灵敏度设置）。
