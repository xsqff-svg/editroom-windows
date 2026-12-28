# Magic（Windows 版）：Hermes 驱动 Editroom 时间线

Mac 原版的 "Magic" 是应用内输入一句话 → 由 Claude / ChatGPT / Apple 本地模型剪时间线。
Windows 版没有这个 UI 入口；等价能力 = **Hermes 作为大脑 + Editroom 内置的 50 个 MCP 工具作为手脚**。

## 接线（一次性，已完成）

- Editroom 启动时在 `http://127.0.0.1:47920/mcp` 开 MCP 服务器（HTTP JSON-RPC，127.0.0.1-only，无鉴权）。
- Hermes 侧已注册纯 MCP 服务器 `editroom` → **50 个工具**以 `mcp__editroom__*` 名字出现在延迟工具目录里（`tool_search` / `tool_describe` / `tool_call` 使用）。
- 新增工具：`tag_media`（画面内容打标）、`set_eq`（3 段 EQ）、`even_audio_levels`（EBU R128 音量均衡）、`separate_vocals`（Demucs 人声/伴奏分离）、`list_fonts`、`set_effects`（胶片颗粒 Grain + 18 种 Blend 混合模式）、`remove_range`（删除时间区间并闭合空隙）；`reverse_clip` 支持 `clip_ids` 多选与 `as_group` 整组倒放；`set_title_style` 新增 `tracking` / `shadow_angle`；`set_track` 新增 `name`；2026-12-21 新增 `new_project` / `open_project`，`save_project` 支持 `path` / `overwrite`；2026-12-24 新增 `insert_gap`，`trim_clip` 增加 `ripple` 选项；2026-12-28 工具数仍为 50，仅 UI 能力新增：多录音来源、0.5×–2× 播放速度、窄窗口播放条、坏起点视频修复。
- 前提：**Editroom 桌面程序必须开着**（MCP 服务器进程内嵌在 Electron 主进程）。
- 自检：`node D:\ai-projects\editroom-windows\scripts\mcp_smoke.mjs` → 打印 server / tools: 50 / smoke OK。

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
- **EQ**：`set_eq {clip_id, preset:"clearerVoice"|"backgroundMusic"|"fuller"|"crisper"|"phoneCall"}` 或 `{clip_id, low:-3, mid:4, high:2, cut_rumble:true}` / `{enabled:false}`。导出与预览同频段（110Hz / 1kHz / 8kHz，`cutRumble` 为 80Hz 高通）。
- **响度均衡**：`even_audio_levels {target_lufs:-16}` → 逐 audio clip 测 EBU R128，返回 measured_lufs / gain_db_before / gain_db_after 并写入 `gainDB`。
- **人声分离**：`separate_vocals {asset_id}` → 用 `.venv-demucs` 跑 htdemucs，自动导入 `..._vocals.wav` / `..._accompaniment.wav` 为新素材（返回 stem ids），再 `add_clip` 用哪一轨都行。耗时参考：15s 音频 cuda 首跑含模型下载 ~127s。
- **助手脚本**：`node scripts/mcp_call.mjs <tool> '<json>'` 可直接手工调任意工具（M5 端到端演示用它）；`node scripts/mcp_smoke.mjs` 自检（≥41 工具）。

## 标题字体与文字样式（2026-12-18）

- **字体下拉（UI）**：选中文字标题 clip 后，Inspector「文字标题」里新增字体选择（系统字体 220+ 族 + 导入字体分组）、「导入字体」按钮支持 `.ttf/.otf`（复制到 `%APPDATA%\editroom-windows\fonts`，自动解析 family name 入库）。
- **文字样式**：除加粗、字号、颜色外，新增斜体、描边（开关/颜色/粗细 1–24）与阴影（开关/颜色/不透明度/模糊/距离）；预览为 Canvas 2D + WebGL 合成，导出用 ASS 样式（斜体 flag、描边/阴影），导出时 `ass` 滤镜带 `fontsdir='%APPDATA%\editroom-windows\fonts'` 使 libass 使用导入字体。
- **MCP**：新增 `list_fonts`（工具总数 47）；`add_title {font, italic}`；`set_title_style` 新增 `font / italic / outline_on / outline_color / outline_width / shadow_on / shadow_color / shadow_opacity / shadow_blur / shadow_distance`（也接受嵌套 `outline:{on,color,width}` / `shadow:{on,color,opacity,blur,distance}`）。
- **坑**：`document.fonts.check('16px "自定义族名"')` 对未注册族名也返回 true（视作 fallback），不能用它判断是否已加载——要查 `document.fonts` 列表里是否有精确 family。导入字体必须在调用/切到该族前 `await FontFace.load()` 并 `document.fonts.add()`，预览 canvas 才会用到。
- 实测（安装版）：`list_fonts` → system 220 + custom `FZXiaoZhuanTi-S13T`；`add_title {font,italic}` 返回 font 正确；`set_title_style` 全套样式后 `get_frame` 目视：手写/书法体（非 sans-serif fallback）、斜体、红描边 + 蓝阴影；MCP `export` 输出 4s mp4 后用 ffmpeg 抽帧目视确认导出字体/样式与预览一致；typecheck + vitest 18 passed。


## 同步原版 1.3.7–1.3.10（2026-12-18）

- **Grain / Blend**：`set_effects {clip_id|clip_ids, grain:{remove|on|amount|size|roughness|chroma}, blend:{remove|on|mode|opacity}}`；18 种模式取值：`normal, darken, multiply, color_burn, linear_burn, lighten, screen, color_dodge, add, overlay, soft_light, hard_light, difference, exclusion, hue, saturation, color, luminosity`。上层轨道的 clip 与下方轨道混合（V1 最底）。预览全部 18 种精确；FFmpeg 导出对 Hue/Saturation/Color/Luminosity 退化为 Normal（FFmpeg 无 HSL blend 滤镜）。
- **remove_range**：`remove_range {start, end, tracks?}` 删除 [start,end) 并闭合所有未锁定轨道空隙，跨边界裁剪/拆分，之后内容左移，锁定轨道不动。
- **insert_gap**：`insert_gap {at, duration, tracks?}` 在所有/指定未锁定轨道开一段空白（reverse of remove_range），跨界片段切开、之后内容右移；返回 `gap, tracks, cut`。
- **ripple trim / ripple delete**：`trim_clip {clip_id, start?, end?, ripple:true}` 让后续所有未锁定轨道跟着让位/回收；`delete_clips {ripple:true}` 在所有空闲未锁定轨道闭合空隙（有音乐等占用的轨道不动，链接音画一起动）。
- **Join Clips**：时间线工具栏「合并片段」把仍保持分割时状态的相邻片段接回去（分割→选中→Join 可逆；裁剪/调色/移动/转场/变速/解锁等会拒绝）。
- **整组倒放**：`reverse_clip {clip_ids:[...], as_group:true}` 镜像选中片段的时间顺序并倒放；不带 `as_group` 只倒放各片段。
- **按节复制粘贴 / 悬停移除**：Inspector 效果区块标题悬停出现 复制 / 粘贴 / 垃圾桶；粘贴把最近复制的那个区块设置应用到所有选中兼容 clip。
- **其他**：标题 `tracking` / `shadow_angle`、轨道重命名、字幕字体/字间距/对齐/阴影、EQ 5 预设 + 80Hz 低切、缺文件同路径重导入就地刷新、暂停拖动帧级阈值 1ms、标签拖拽排序。
- 验证：typecheck 通过；vitest 24 → 25 passed（新增 remove_range / 整组倒放 / grain / blend overlay / 标题与字幕导出测试）；安装版实测预览 overlay 像素 183/255、颗粒标准差 15.3、播放/暂停预览正常；MCP 工具 47 个。


## 项目管理与标签页保护（同步原版 main 2026-12-21）

- `new_project {path?}`：新建空项目（独立标签页；若当前标签页为空则复用），带 `path` 会立刻写成 `.editroom.json` 并切入该文件；`open_project {path}`：打开/聚焦工程文件，返回 `name,path,clips,media,sequence`，已打开时带 `was_open:true`，缺失素材列在 `missing_media`；`save_project {path?, overwrite?}`：保存当前工程或另存为，目标已存在需 `overwrite:true`，不能覆盖另一个标签页正在打开的文件；`get_project` 带 `path`。
- 归属：AI 第一次调用任意工具/`get_project` 后记录它正在操作的项目实例；若用户切换了标签页，编辑类工具会被拒绝并说明当前/原项目与回到原项目的方法，`list_looks` 只读放行；`get_project` 可在给用户提示后重新归属。`new_project` / `open_project` 会把归属切到新项目。多客户端按 MCP `mcp-session-id` / 客户端名分别记录。
- 覆盖报告：`add_clip / add_title / add_solid / move_clip / trim_clip / duplicate_clip` 结果返回 `overwrote:[{id,name,kind,track,change,was,now?}]` 与 `note`；`duplicate_clip` 支持 `start`。`add_clip` 的带声音视频在所有音轨忙时新建音轨（如 A3），无声音视频返回 `note`。
- 验证：MCP 工具 49（12-24 后续增至 50）；安装版实测 `new_project` 带/不带路径、`save_project` 另存/覆盖/拒绝占用、`open_project` 复用/缺失素材/非法文件、音轨 A1/A2 占用时视频声音自动进 A3、静音视频提示、覆盖报告、真实界面切标签后 `add_title` 被拒绝、`get_project` 提示后可继续编辑。单元/集成测试 12 文件 / 31 测试通过。
