# Magic（Windows 版）：Hermes 驱动 Editroom 时间线

Mac 原版的 "Magic" 是应用内输入一句话 → 由 Claude / ChatGPT / Apple 本地模型剪时间线。
Windows 版没有这个 UI 入口；等价能力 = **Hermes 作为大脑 + Editroom 内置的 40 个 MCP 工具作为手脚**。

## 接线（一次性，已完成）

- Editroom 启动时在 `http://127.0.0.1:47920/mcp` 开 MCP 服务器（HTTP JSON-RPC，127.0.0.1-only，无鉴权）。
- Hermes 侧已注册纯 MCP 服务器 `editroom` → **45 个工具**以 `mcp__editroom__*` 名字出现在延迟工具目录里（`tool_search` / `tool_describe` / `tool_call` 使用）。
- 新增工具：`tag_media`（画面内容打标）、`set_eq`（3 段 EQ）、`even_audio_levels`（EBU R128 音量均衡）、`separate_vocals`（Demucs 人声/伴奏分离）。
- 前提：**Editroom 桌面程序必须开着**（MCP 服务器进程内嵌在 Electron 主进程）。
- 自检：`node D:\ai-projects\editroom-windows\scripts\mcp_smoke.mjs` → 打印 server / tools: 40 / smoke OK。

## 怎么用（对 Hermes 说人话即可）

示例指令：
> "把 D:\...\shot1.mp4 和 shot2.mp4 放到 V1，4 秒处切 wipe 转场 1 秒，前半段套 Teal and orange，0.8 秒起加标题《M2 试片》，导出 640x360 mp4。"

Hermes 会按需调 `import_media → add_clip → set_transition / set_grade / add_title → export`。
读状态用 `get_project` / `list_media` / `get_frame` / `look_at_media`；撤销用 `history`。

## 本次端到端验证记录（2026-12-17，M2 验收）

输入素材：`magic-demo/assets/shot1.mp4`（testsrc2 4s）、`shot2.mp4`（gradient 4s，640x360@30）。
Hermes 经 MCP 调用链：
`set_sequence 640x360@30` → `import_media(2 files)` → `add_clip ×2`（0–4s、4–8s on V1）→
`set_transition(wipe, 1s)` on 第二段 → `set_grade(Teal and orange)` on 第一段 →
`add_title("M2 试片 · Hermes 一句话剪", 0.8s, 3s)` → `set_marker(4s)` → `export`。
输出：`magic-demo/out/m2_demo.mp4`（8.000s，640x360，h264+aac，1.8MB）。

像素验证：
- wipe 中段（t=4.25/4.5/4.75）：黑/画面分界分别在 x≈480/320/160，与 `x >= (1-p)·W` 预览语义一致；t=5.2 全幅为第二段。
- 标题帧（t=1.5）人工看片确认文字 "M2 试片 · Hermes 一句话剪" 正常渲染。

## 已知边界

- MCP 只绑 127.0.0.1 且**无鉴权**：本机任何进程都能控时间线（单用户桌面使用可接受；不要暴露到网络）。
- 没有应用内聊天框 / 没有 Apple Intelligence：所有"Magic"对话都走 Hermes。
- 工具调用在服务器内串行排队（确定性优先）；一次导出是同步等待，长片请留意 60s 级工具超时窗口（`invokeRendererMcp` 60s；`export` 走独立路径，实测 8s 片约 1–2s）。

## M3/M4 用法补充（2026-12-17）

- **打标**：`import_media` 之后调 `tag_media`（或 `tag_media {asset_ids:[...], force:true}`），每个视频/图片素材出 15–30 个中英关键词（存 `asset.contentTags`，`get_project` 里可见），之后 `search_media {shows:"蓝色"}` / `shows:"渐变"` 都能命中内容而不是文件名。
  - 端点配置在 userData `settings.json`：`visionBaseUrl`（默认 `http://127.0.0.1:8080/v1` = 本机 llama-server + Qwen3.5-9B + mmproj）、`visionModel`（空=自动取 /models 第一个）、`visionApiKey`、`visionHeaders`。也可指任何 OpenAI 兼容视觉服务（如 opencode-go `qwen3.8-flash`，需 headers 带 `x-opencode-session`）。
- **EQ**：`set_eq {clip_id, preset:"clearerVoice"|"backgroundMusic"}` 或 `{clip_id, low:-3, mid:4, high:2}` / `{enabled:false}`。导出与预览同频段（110Hz / 1kHz / 8kHz）。
- **响度均衡**：`even_audio_levels {target_lufs:-16}` → 逐 audio clip 测 EBU R128，返回 measured_lufs / gain_db_before / gain_db_after 并写入 `gainDB`。
- **人声分离**：`separate_vocals {asset_id}` → 用 `.venv-demucs` 跑 htdemucs，自动导入 `..._vocals.wav` / `..._accompaniment.wav` 为新素材（返回 stem ids），再 `add_clip` 用哪一轨都行。耗时参考：15s 音频 cuda 首跑含模型下载 ~127s。
- **助手脚本**：`node scripts/mcp_call.mjs <tool> '<json>'` 可直接手工调任意工具（M5 端到端演示用它）；`node scripts/mcp_smoke.mjs` 自检（≥41 工具）。

## 标题字体与文字样式（2026-12-18）

- **字体下拉（UI）**：选中文字标题 clip 后，Inspector「文字标题」里新增字体选择（系统字体 220+ 族 + 导入字体分组）、「导入字体」按钮支持 `.ttf/.otf`（复制到 `%APPDATA%\editroom-windows\fonts`，自动解析 family name 入库）。
- **文字样式**：除加粗、字号、颜色外，新增斜体、描边（开关/颜色/粗细 1–24）与阴影（开关/颜色/不透明度/模糊/距离）；预览为 Canvas 2D + WebGL 合成，导出用 ASS 样式（斜体 flag、描边/阴影），导出时 `ass` 滤镜带 `fontsdir='%APPDATA%\editroom-windows\fonts'` 使 libass 使用导入字体。
- **MCP**：新增 `list_fonts`（工具总数 45）；`add_title {font, italic}`；`set_title_style` 新增 `font / italic / outline_on / outline_color / outline_width / shadow_on / shadow_color / shadow_opacity / shadow_blur / shadow_distance`（也接受嵌套 `outline:{on,color,width}` / `shadow:{on,color,opacity,blur,distance}`）。
- **坑**：`document.fonts.check('16px "自定义族名"')` 对未注册族名也返回 true（视作 fallback），不能用它判断是否已加载——要查 `document.fonts` 列表里是否有精确 family。导入字体必须在调用/切到该族前 `await FontFace.load()` 并 `document.fonts.add()`，预览 canvas 才会用到。
- 实测（安装版）：`list_fonts` → system 220 + custom `FZXiaoZhuanTi-S13T`；`add_title {font,italic}` 返回 font 正确；`set_title_style` 全套样式后 `get_frame` 目视：手写/书法体（非 sans-serif fallback）、斜体、红描边 + 蓝阴影；MCP `export` 输出 4s mp4 后用 ffmpeg 抽帧目视确认导出字体/样式与预览一致；typecheck + vitest 18 passed。
