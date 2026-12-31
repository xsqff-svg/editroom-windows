# Fork notes — Windows 版复刻/增强台账

底座：`liyujinyu/Editroom-Windows`（MIT，复刻自 `robbietilton/Editroom`，Mac 原版仅作功能参照，不能直接编译到 Windows）。
工作目录：`D:\ai-projects\editroom-windows\windows`（Electron 35 + React 19 + TS + WebGL2 + FFmpeg 8.1，本机 node v25 / npm 11）。

## 五个里程碑（按 Neil 2026-12-17 指令顺序执行，每块做完停下验收）

| # | 内容 | 状态 | 验收 |
|---|---|---|---|
| M1 | 预览与导出一致：wipe 真滤镜、转场统一 | 完成（2026-12-17） | `npx vitest run tests/transitionExport.test.ts`（2 项像素断言通过）+ `npm run typecheck` + 全量 11 项测试通过 |
| M2 | Magic：把 40 个 MCP 工具接到 Hermes，自然语言剪一条试片 | 完成（2026-12-17） | Hermes 经 MCP 驱动 8s 试片导出（`magic-demo/out/m2_demo.mp4`）；`node scripts/mcp_smoke.mjs` → tools: 40 |
| M3 | 按画面内容打标 → `contentTags` → `search_media(shows=...)` | 完成（2026-12-17） | `tag_media` MCP 工具 + `search_media` 内容命中；`tests/visionTag.test.ts` 4 项通过；真图实测 tags 准确 |
| M4 | 音频：Demucs 人声分离 + EQ（预览/导出同频段） + 响度均衡 | 完成（2026-12-17） | `tests/audioEq.test.ts` 3 项通过（+12dB@1k → 导出 +~12 LU）；`separate_vocals` 实测 cuda 成功；`even_audio_levels` 实测写入 gainDB |
| M5 | 打包（NSIS）、依赖检测、装到 D 盘、端到端验收 | 完成（2026-12-17） | 安装包 `windows/dist/Editroom-Windows-Setup-1.0.0.exe`（94MB）；装到 `D:\Editroom`（桌面+开始菜单快捷方式、HKCU 卸载项正常）；安装版启动后 `scripts/mcp_smoke.mjs` → 44 工具；安装版跑通 M3+M4 端到端导出 `magic-demo/out/final_demo.mp4` |

## M1 改动要点

`windows/electron/ffmpeg.ts`（`startExportProject`）：
- 转场语义与 `src/engine/WebGLCompositor.ts:drawVisualClip` 对齐。预览的转场是"落在 clip 开头 `duration` 秒、叠在对下层/黑底上"：
  - `dissolve`：`alpha *= p` → 导出 `fade=t=in:...:alpha=1`（保留）；
  - `dipToBlack`：`rgb *= p`（不动 alpha）→ 导出 `fade=t=in:...:alpha=0`（保留）；
  - `wipe`：预览在 `uWipeX=1-p` 处硬切（`vUv.x < 1-p` discard，即从右往左揭示）。原先导出把 wipe 当 `fade alpha=1` 处理——已替换为真实 wipe：
    - `[源头] format=rgba, trim=0:wipeEnd, setpts=PTS-STARTPTS, geq(a=if(gte(X,W*(1-clip(T/D+p0,0,1))),alpha(X,Y),0)), setpts=PTS+offset/TB` → overlay 头段 `[offset, offset+wipeEnd)`；
    - 剩余主体 `trim=start=wipeEnd` 重置 PTS 后 offset 平移，再 overlay；`geq` 只跑转场那一小段（0.5s 级），不拖累长 clip 导出速度。
    - `p0 = -tl0/D` 处理导出 In/Out 切在转场中间时的时间对齐。
- 新增 `windows/tests/transitionExport.test.ts`：像素级验证
  1) wipe：t=2.25/2.75 左黑右蓝、临界点符合 `x >= (1-p)*W`、转场后整幅蓝色；
  2) dissolve 叠加下层 V1 绿轨（t=2.5 中心 ≈ (0,64,128)）vs dipToBlack 保持不透明只压暗（≈ (0,0,128)）。

已知残余（M1 未做，记录）：
- `fadeIn/OutCurve`（easeIn/easeOut/smooth）预览端生效、导出端仍线性（FFmpeg 视频 fade 无曲线参数；音频 afade 有曲线但参数集合不同）。若要做需同样走 geq alpha 表达式。
- 导出 In/Out 切在 dissolve 转场中段时，alpha 从 0 重新拉满而不是从 p0 续（wipe 已按 p0 处理）；正常从 clip 开头导出不受影响。

## M2 改动/产出

- Hermes 已注册 MCP 服务器 `editroom`（`http://127.0.0.1:47920/mcp`，auth none）→ 40 个 `mcp__editroom__*` 工具可用；前提是 Editroom 桌面程序在运行。
- 新增 `scripts/mcp_smoke.mjs`（自检，打印 server/tools/smoke OK）与 `MAGIC-HERMES.md`（接线方式、示例指令、已知边界）。
- 端到端试片：经 `import_media → add_clip×2 → set_transition(wipe 1s) → set_grade(Teal and orange) → add_title → set_marker → export` 导出 `magic-demo/out/m2_demo.mp4`（8s 640x360）。wipe 分界像素实测 4.25/4.5/4.75s 在 x≈480/320/160，标题帧经人眼确认。
- 注意：Electron 主进程的 MCP 只绑 127.0.0.1 无鉴权；无应用内 Magic 聊天框（Magic=Hermes）。

## M3 产出（视觉内容打标，工具数 40 → 44）

- `electron/visionTag.ts`：`extractContactSheetBase64` 出拼图 → 调 OpenAI 兼容 `/chat/completions`（image_url data URL）→ `parseContentTags` 清洗关键词（去编号/引号/JSON 数组/去重/上限 30）。
- `MediaAsset.contentTags?: string[]`；store 新 action `setAssetContentTags` + IPC `__list_asset_brief`/`__set_content_tags`；`list_media` 增加 `content_tags`；`search_media(shows=...)` 检索 `name + notes + contentTags` 并在命中里回 `content_tags`；`get_project` clips 带 `eq`。
- MCP：`tag_media {asset_ids?, force?, frames?}`（默认跳过已打标、跳过纯音频）。设置新增 `visionBaseUrl(默认 http://127.0.0.1:8080/v1) / visionModel / visionApiKey / visionHeaders`。
- 实测（真模型，非 mock）：见上文 M3 结果。注意：测试当天 ComfyUI 占满 3070 显存，本地 llama-server 起不来，测试临时把设置指到 opencode-go `qwen3.8-flash`（需要 `visionHeaders` 里带 `x-opencode-session`）；默认值仍是本机 8080。

## M4 产出

- `Clip.eq?: ClipEQ {low,mid,high,enabled,preset}` + `EQ_PRESETS`（clearerVoice: -5/+4/+3；backgroundMusic: +2/-3/-4）+ `eqBands()` 钳制 ±15。
- 导出 `electron/ffmpeg.ts`：`bass=g=..:f=110` → `equalizer=f=1000:t=q:w=1` → `treble=g=..:f=8000`；预览 `WebGLCompositor` 用 lowshelf/peaking/highshelf 同参数 BiquadFilter 链（按 assetID 建一次，逐帧取 clip.eq）。
- `electron/audioTools.ts: measureLoudness()`（ffmpeg ebur128 摘要取 I: LUFS）；MCP `even_audio_levels {clip_ids?, target_lufs=-16, apply=true}` 测每个 audio clip 并写 gainDB（实测 `__list_audio_brief` → set_audio）。
- `electron/vocals.ts` + `.venv-demucs`（uv venv --python ComfyUI python --system-site-packages，复用 cu130 torch；`uv pip install --no-deps demucs` + dora-search/einops/julius/lameenc/openunmix/pyyaml/tqdm/soundfile/sphn；venv 里误装的 cpu torch/torchaudio 已卸掉）。MCP `separate_vocals {asset_id, model?}`：ffmpeg 抽 44.1k 立体声 wav → `python -m demucs.separate --two-stems vocals -n htdemucs -d cuda|cpu` → wav 复制到 `userData/separations/` → import_media+注册。设置 `demucsPython`（空则用默认路径 / EDITROOM_DEMUCS_PYTHON）。

## M5 产出（依赖检测 / 打包）

- `app:doctor` IPC（preload `doctor()` + SettingsModal 常规页「依赖检测」卡片）：FFmpeg/FFprobe 版本、视觉端点可达性+模型、Demucs python、Whisper。
- `npm run package:win`（electron-builder NSIS，productName Editroom，输出 `windows/dist/`）。
- 测试：`npx vitest run` → 8 文件 18 项全过。

## M5 验收记录（2026-12-17）

- 打包：`cd windows && npm run package:win` → electron-builder NSIS（perMachine=false，无签名证书跳过签名，正常）；产物 `windows/dist/Editroom-Windows-Setup-1.0.0.exe` + `win-unpacked/`。
- 安装：`Editroom-Windows-Setup-1.0.0.exe /S "/D=D:\Editroom"`（**bash 里 /D 路径要双引号括住**，否则 `\E` 被吃掉变成 `D:Editroom`，安装器写坏注册表 InstallLocation 且静默重装会卡住）。装完 `D:\Editroom\Editroom.exe`（201MB）、`Uninstall Editroom.exe`、桌面 `Editroom.lnk`、开始菜单 `Editroom.lnk`、HKCU Uninstall 项 `Editroom 1.0.0`。
- 安装版实测：MCP 47920 起来、44 工具；userData 仍是 `%APPDATA%\editroom-windows`（与 dev 版共用 settings.json）。
- **最终端到端演示（安装版，MCP 驱动）** `magic-demo/out/final_demo.mp4`（11.5s，640×360@30，h264+aac，2.4MB，-16.2 LUFS）：
  素材 = 真实 MV 截图 + testsrc 测试源 + 真实歌曲片段(20s 从 MV_zhuang_v6 抽)。
  流程 = `import_media` → `tag_media`（3 个视觉素材全部打上中英标签，音频被正确跳过）→ `search_media(shows:"彩条")` 命中 shot1、`shows:"昏暗"` 命中 real_frame（按内容而非文件名）→ `separate_vocals`（Demucs htdemucs cuda，59s 出 vocals/accompaniment，安装版实测）→ 时间线：V1 图片 0-6s，V2 shot1 4-8s(wipe 1s)，V3 shot2 7.5-11.5s(dissolve 0.5s)，标题 "Editroom Windows · 成品演示" 0.8-3.8s，A1 用人声轨 0-11.5s → `set_eq(clearerVoice)` → `even_audio_levels(target -16)`（实测 measured -16.0 LUFS → gain 0）→ `export`。
  验证：4.25/4.5/4.75s 采样确认 wipe 硬边从右往左扫过；1.5s 帧目视确认标题与竖屏素材居中；4.5s 帧目视确认左=真实昏暗室内、右=彩条测试图（转场中态）；整片 ebur128 = -16.2 LUFS。
- 期间发现并修：`move_clip` 省略 `start` 时 `Number(undefined)-clip.start = NaN` 会把 clip.start 写成 NaN（get_project 显示 null）→ renderer `case 'move_clip'` 改为缺省取当前 clip.start；已重新打包并重装。
- 已知未实测评测项：`tag_media` 默认端点（本机 llama-server `http://127.0.0.1:8080/v1`）当日因 ComfyUI 任务长期占满 3070 显存/队列 busy 无法启动，测试临时把 `%APPDATA%\editroom-windows\settings.json` 的 vision 配置指到 opencode-go `qwen3.8-flash`（带 `visionHeaders: x-opencode-session`）。要改回本地：把 `visionBaseUrl` 改回 `http://127.0.0.1:8080/v1`、清空 `visionModel/visionApiKey/visionHeaders`，并先启 `Desktop\start-llm.bat`。

## 产品展示片（2026-12-17）

- 素材：`G:	ela\output` 的 H3 测试片（spell_v14 10.1s / fight_v56 · fight_v46 · fight_v42 各 5.17s，1280×736@24 带音轨）。
- 通过安装版 `D:\Editroom\Editroom.exe` 的 MCP 接口自动剪辑导出 3 条展示片：`magic-demo/showcase/showcase_spell.mp4`（10.125s）、`showcase_fight.mp4`（14.375s）、`showcase_all.mp4`（19.208s）；web 版 `*_web.mp4`（CRF24）与海报 `poster_*.jpg`；过程与命令见 `magic-demo/showcase/README.md`。
- 验收：frame 目检标题/转场硬边/叠化正常，ebur128：spell −17.4、fight −16.0、all −16.6 LUFS。
- 开源发布：GitHub `xsqff-svg/editroom-windows`、Gitee `aineil/editroom-windows`；安装包与演示片放 aineil.top `/downloads/` 并在首页 03 视频工具链给出下载入口。

## 预览黑屏修复（2026-12-17）

- **现象**：安装版里导入长视频（如 MiniMax-H3 的 1280×736 10 秒 clips）后预览窗口全黑，导出正常。
- **根因**：不是素材问题（ffmpeg 完全可解、直接用 `file://` 播放/seek 正常）；是 Electron 自定义协议 `editroom-media://` 返回的 Range 流在 Chromium `<video>` seek 时触发 `DEMUXER_ERROR_BITSTREAM_CONVERSION_FAILED` / `PIPELINE_ERROR_DECODE`（本地 HTTP + Range 完全正常）。
- **修复**：
  1. 主进程内起 127.0.0.1 随机端口 loopback HTTP 媒体服务（`/media?path=...`，支持 HEAD/Range/CORS），preload 通过 `ipcRenderer.sendSync('media:baseUrlSync')` 暴露 `window.editroom.mediaBaseUrl`，`WebGLCompositor.mediaUrlForAsset()` 优先用它，`editroom-media://` 保留兜底。
  2. 渲染层 `<video>` 解码失败时回调 `onSlotError` → `window.editroom.ensureProxy()` → 主进程 `transcodePreviewProxy()`（ffmpeg libx264 veryfast crf20 + faststart，缓存到 userData/cache/preview_*.mp4）→ `setAssetPlayablePath()` 换源重载。
- **验证**：typecheck 通过、vitest 18/18，重打包重装后导入 spell_v14 加时间线，预览画布平均亮度 111（修复前 0）。

## 窗口缩放时预览比例变形修复（2026-12-17）

- **现象**：拖动改变 Editroom 窗口大小（尤其变窄变高）时，预览画面比例被拉伸/压扁，不保持工程宽高比。
- **根因**：`PreviewView` 的预览容器用 `aspect-ratio` + `width: 100%` / `max-height: 100%`；窗口变窄后 `max-height` 把高度钳住、宽度仍 100% → 盒子比例失真，内部 canvas 100%×100% 跟着拉伸。
- **修复**：`stageRef` 上用 `ResizeObserver` 计算 `min((stageW-32)/projW, (stageH-32)/projH)`，用像素写死预览盒子 width/height（`stageBox`），保持 `aspect-ratio` 兜底；CSS 不再用 100%/maxWidth 组合。
- **验证**：typecheck 通过、vitest 全过；安装版实测 SetWindowPos 1480×900 → 900×1000 → 1600×650 → 760×900 → 1280×860，预览盒子比例恒 1.738–1.740（目标 1280/736=1.739）。

## 标题字体与文字样式（2026-12-18）

**需求**：标题原来只能改文本/字号/位置/加粗/颜色；补全「系统字体选择 + 导入自定义 .ttf/.otf + 斜体/描边/阴影」并同步 MCP。

**实现**：
- `TextStyle.italic?: boolean`（默认 false）；预览 `WebGLCompositor` ctx.font 加 `italic ` 前缀，阴影改为先画一次带 shadow 的 fill（单一阴影层，避免描边+填充两次投影的彩边），再画描边、再 fill；导出 ASS Style italic flag 第 9 字段 & 已有 outline/shadow 字段继续生效。
- `electron/main.ts`：`listSystemFonts()` 读 HKLM/HKCU `Fonts` 注册表键（`reg query`）+ 清理 style 后缀 + 常用字体兜底排序（实测 220 族）；`parseFontFamilyName()` 最小 SFNT `name` 表解析（nameID 1/4/16，UTF-16BE）；`listCustomFonts()` 扫 `userData/fonts`；IPC `fonts:list` / `fonts:import`（dialog 选 .ttf/.otf → 复制到 userData/fonts → 返回 family/file/name）/ `fonts:read`（仅允许 fontsDir 内 ttf/otf，防任意文件读）。
- `preload.ts` 暴露 `listFonts/importFont/readFontFile`；`src/shared/fonts.ts`：catalog 缓存 + `loadCustomFont`（IPC bytes → FontFace → `document.fonts.add`）+ `ensureFontFamilyLoaded`。PreviewView 挂载时 `loadAllCustomFonts()`；InspectorView 文字标题区新增字体 select（系统/导入分组）、导入按钮、斜体 checkbox、描边与阴影控件；i18n 中英 key 补齐。
- `ffmpeg.ts`：`startExportProject(..., fontsDir)`；有自定义字体文件时 ASS 滤镜追加 `:fontsdir='<userData>/fonts'`（main.ts 两处调用传该目录）。
- MCP：新增 `list_fonts`（44→45 工具）；`add_title` 加 `font/italic`；`set_title_style` 加 `font/italic/outline_*/shadow_*`（也兼容嵌套 outline/shadow 对象）；`add_title` 返回实际应用的 font。
- **踩坑**：`document.fonts.check('16px "FAMILY"')` 对不存在的 family 也返回 true（系统 fallback），不能当"已加载"判断——首版因此跳过加载、自定义字体渲染成 sans-serif；改为检查 `[...document.fonts].some(f=>f.family===family)` 后修复。`new FontFace(family, ArrayBuffer)` 需要切出精确 buffer 片段（Uint8Array byteOffset/byteLength）。

**验证（安装版 `D:\Editroom`，新包 94,093,644 B sha256 `61fc9eb0…`）**：
- typecheck 通过；vitest 8 文件 18 passed；`mcp_smoke.mjs` → tools: 45。
- `list_fonts` → system 220 + custom `FZXiaoZhuanTi-S13T`（把 `D:\ai-projects\mv\fonts\FZXiaoZhuan.ttf` 放进 `%APPDATA%\editroom-windows\fonts` 模拟导入；family 解析正确）。
- 重启后无需手动操作，PreviewView 自动 `document.fonts` 注册该字体（status loaded）；`add_title {font,italic}` 返回 font 正确。
- 1280×736 项目：标题 size 140、italic、outline red #FF3B30 width 8、shadow blue #0044FF opacity .8 blur 16 distance 8 → `get_frame` 目视 = 手写/书法体（非 sans-serif）、斜体、红描边蓝阴影。
- MCP `export` → 4.0s mp4（126,970 B），ffmpeg 抽帧目视确认导出与预览一致（自定义字体生效，未被替换）；UI 截图确认 Inspector 显示字体下拉（FZXiaoZhuanTi-S13T）、导入字体按钮、斜体、描边/阴影全套控件。
- 上游 `liyujinyu/Editroom-Windows` 今日无更新：`git fetch origin` 0 commits ahead，远程 API 最新 commit 仍 `247b212`（2026-12-04 initial release），无新 Release。


## 同步原版 1.3.11–1.3.12（2026-12-19）

- **v1.3.11（裁剪播放）**：TimelinePanel 为 clip 左右 7px 加 `trimHover` 状态，hover/拖拽/播放重绘期间保持 `ew-resize` 光标（根容器拖拽时也强制）；WebGLCompositor 加 `videoSync` 记录每个活动视频的 playhead/source 目标，检测到裁剪/移动导致的映射跳变（>max(12.5ms, 0.25 帧)）立即精确 seek，clip 离开活动集合时清掉同步记录并在重新进入时强制 seek，避免裁剪后残留旧帧；视频 `readyState<2` 期间复用上一帧纹理，避免 seek/裁剪结束时闪黑。
- **v1.3.12（分数帧率切点）**：ffmpeg.ts 导出加 `alignVideoBoundary`（按输出帧时钟对齐入出点）+ `totalFrames` 精确截帧；clip 源链按 `visFrames` 以 `trim=end_frame=N` 定帧数；overlay 位置提前 `1e-4s`、enable 窗口按精确边界、`eof_action=repeat`，避免 29.97 等帧率下首/末帧被小数舍入吞掉；最终 `trim=end_frame=totalFrames` 防音频尾巴多出黑帧。预览 `WebGLCompositor` 选 clip 加 `+1e-4` 容差。
- **v1.3.12（标题光标）**：InspectorView 标题 textarea 用 `key={clip.id}` 并从 `project.clips` 按 id 现取 `text.string`，避免旧快照导致输入时光标跳末尾。
- **验证**：`npm run typecheck` 通过；`npx vitest run` **10 文件 / 27 测试通过**（新增 `tests/fractionalCuts.test.ts`：29.97fps 281 帧切片像素断言）；CDP 实测：预览中 clip 边缘 cursor 在播放中保持 `ew-resize`；播放中裁剪头 0.0→0.3 预览连续无闪黑；裁剪头越过播放头后预览立即变黑、重新进入片段恢复；29.97 项目预览帧 271–274 暗 / 275–278 亮 / 279 黑 / 280 暗；标题中间输入选中位置保持；安装版 `D:\Editroom` 复测 smoke OK (47 tools)、光标 `ew-resize` 与标题插入光标正常。
- **安装包**：`windows/dist/Editroom-Windows-Setup-1.0.0.exe`，94,117,345 B，sha256 `b1c0fd1022eb208c81cfabd393a73ce1a6383762a9f11ddbf766877751bf9d71`。


## 时间线胶片条缩略图（CapCut style，2026-12-20）

- `MediaAsset` 新增 `filmstripDataUrl`（横向 JPEG 精灵图）与 `filmstripFrames`（精灵图帧数）；`electron/ffmpeg.ts` 新增 `extractFilmstripDataUrl`：帧数 `min(24, max(8, ceil(duration*1.5)))`；≤60s 用单次 `fps=N/duration,scale=160:-2,setsar=1,tile=Nx1` 解码输出 JPEG（16.8s 1080p ≈1.0s），>60s 用 4 并发精确 seek 各抽单帧再 hstack。**不要用 `-skip_frame nokey`**：多数视频关键帧间隔大，会得到大量重复帧/空输出，且全范围 YUV 喂 MJPEG 可能报错。原首帧 `thumbnailDataUrl` 仍保留给媒体库/兜底。
- `main.ts importMediaPaths`：缩略图与胶片条 `Promise.all` 并行生成；16.8s 41MB 1080p 整次 import 约 2.2s。
- `TimelinePanel` 新增 `Filmstrip` 组件：tile 高 `TRACK_H-10`、宽按素材宽高比夹在 20–140px；每个 tile 用同一张精灵图 `backgroundSize: frames*tileW px 100%`、`backgroundPosition: -frame*tileW 0`；源时间通过 `clipPlaybackSourceTime(clip, tl, asset.duration)` 计算（裁剪/倒放/变速/定格都跟随），图片或无胶片条旧工程退回 `thumbnailDataUrl` 单帧平铺；叠暗色渐变 + 文字阴影保证文件名可读。音频波形轨不变。
- 验证：`typecheck` 通过；`vitest` **11 文件 / 28 测试通过**（新增 `tests/filmstrip.test.ts` 验证精灵图帧数/尺寸/亮度随时间递增、音频返回 undefined）；CDP 实测 16.833s 片段 14 个 tile、14 个不同 backgroundPosition、截图目检每张静帧不同且无黑块；裁剪到 8–16.833s 后首帧位置从源 8s 附近开始；安装版复测 14 tile / 14 unique。
- 安装包：`windows/dist/Editroom-Windows-Setup-1.0.0.exe`，94,119,421 B，sha256 `685b494bf1e446a4a577ca595a926c87feda1ab3d977e9fe27007e8521ef92aa`。


## 同步原版 main 2026-12-21（项目操作、切换保护、覆盖报告、音频轨避让）

- **上游提交**：`005e051`（AI 应用创建/打开/保存项目）、`57d7453`（标签页切换后防止 AI 改错项目）、`a0f9e9d`（告知 AI 哪些片段被覆盖）、`6abf060`（视频声音避开已占用音轨）。`f4c78d0`（macOS AVAssetReader 停帧兜底）与 `16773e9`（Swift SelfTest 拆分）为 macOS 专属实现/测试，不移植。
- **项目 MCP**：`mcpServer.ts` 新增 `new_project`、`open_project` 定义并扩展 `save_project {path?,overwrite?}`，总数 47→49；`main.ts` 负责路径校验/扩展名补全/存在性与目录检查/原子写入（先读 `__get_project_raw`，写临时文件后 rename）、`missing_media` 检查和 `open_project` 已打开复用；`editorStore.ts` 的 WorkspaceTab 新增 `instanceId`，新增内部命令 `__mcp_list_tabs / __mcp_select_tab / __mcp_load_project / __mcp_new_project / __mcp_active_place / __mark_project_saved / __project_summary`，`__get_project_raw` 返回 `tabId`；`save_project` 写回前把 `project.name` 设为文件名并更新标签页文件路径/未保存标记。
- **标签页保护**：`EditroomMCPServer` 按 `sessionId || clientName` 保存项目位置；每次工具调用前用内部 `__mcp_active_place` 读取当前前台实例，若与记录实例不同则非 `get_project/new_project/open_project/list_looks` 工具返回拒绝文本且不执行；`get_project` 允许并追加 `Note:`，然后把归属更新到当前前台；`new_project/open_project` 成功后重新读取归属；`save_project` 成功后刷新路径/标题。单测用 mock executor 覆盖拒绝→提示→允许→`new_project` 切换。
- **覆盖报告**：`timelineOps.ts` 新增纯函数 `overwrittenClips(before, after, keptIds)`，按同轨道/同素材/同类型/原始范围内对比，区分 `trimmed / split / removed` 并输出前后范围；`add_clip/add_title/add_solid/move_clip/trim_clip/duplicate_clip` 接入 `overwrote` + `note`。`duplicateSelected(atTime?)` 返回副本数组，MCP `duplicate_clip` 支持 `start` 并返回 `copies`。
- **音频轨**：`addClipFromAsset` 的联动音频改为 `findFreeTrack` 无空闲则自动新建音轨（不再回退 A1 覆盖）；无声音视频 `add_clip` 返回 `note`。
- **打包修复**：electron-builder 26.18.0 的 NSIS 在 Windows 生成卸载器后可能被杀毒软件短暂锁定，随后 makensis 报 `failed opening file ...__uninstaller.exe`；`windows/scripts/patch-electron-builder-nsis.mjs` 幂等修补 `app-builder-lib/out/targets/nsis/NsisTarget.js`，在 `wineVm.exec` 生成卸载器后等待文件可读写（r+ 打开成功，最多 30 秒）再执行 signIf/最终 makensis，并接入 `package:win` 前置 `prepackage:win`。
- **测试**：`typecheck` 通过；`vitest` **12 文件 / 31 测试通过**（新增 `tests/upstream1221.test.ts`：覆盖报告 trimmed/split/removed、音轨占用时创建 A3、mock MCP 切标签拒绝→提示→放行/新项目；`mcpServer.test.ts` 断言 49 工具含新三工具）。
- **实测（开发版 + 安装版 `D:\Editroom`）**：MCP 49 工具；`new_project` 带路径/无路径/已存在/缺目录；`save_project` 另存、覆盖、未保存报错、拒绝另一标签页占用；`open_project` 存在复用（`was_open:true`）、非法 JSON/非工程/缺失文件报错、`missing_media` 正确列出；A1/A2 占用时带声音视频链接音频进 A3 且不覆盖；静音视频 note；`add_solid` 裁剪覆盖报告；`duplicate_clip start:8` 生效；真实点击时间线标签切换后 `add_title` 被拒绝，`get_project` 返回 Note 后 `add_title` 恢复；安装版 smoke OK。
- **安装包**：`windows/dist/Editroom-Windows-Setup-1.0.0.exe`，94,126,960 B，sha256 `2df7cc4dcdb7ce553e679451fd82457433635de3a6c87f8010f9509e1be82d53`；静默安装到 `D:\Editroom` 成功。


## 同步原版 v1.4–v1.5.1（Video Scopes + 播放声音容错，2026-12-23）

- **上游提交**：`1b75293`（预览旁新增波形/分量/矢量示波器）、`8526177`（示波器按钮独立图标）、`a714116`（Intel Mac 半浮点解码，Mac 构建专属）、`b8a8599`（循环/reader 失败时保持播放声音）、`e6dcebf`（Magic 增加 Opus 5.6，macOS 内置 AI 选项）、`8ec7c99`（修复播放中编辑后暂停/跳转崩溃 + 声音重启）；版本号/update feed 提交不移植。
- **Video Scopes（Windows 实现）**：
  - 新增 `src/shared/videoScopes.ts`：`scopeWeights`（SDR 54/19、HDR 67/15）、`scopePlace/scopeTarget`、`readScopes(rgba,w,h,hdr)` 从 256×144 采样生成三个 256×256 白字黑底迹线（波形 row=(255-y), x；RGB Parade 三通道按列 thirds 0/85/170；矢量按 row/col；命中先 80 再 +20 / +3，亮度累加）。
  - 新增 `src/components/VideoScopesPanel.tsx`：三块 panel 固定 240px，绘制 ImageData（parade 红绿蓝染色），叠加亮度网格 0/100、矢量圆/十字/肤色线/75% 六色标；`objectFit: contain` 保持矢量方形。
  - `PreviewView.tsx`：传输栏循环旁加自定义 scopes 图标按钮（`showScopes`/`toggleScopes` store，默认关，不持久化）；开启时 stage 采样 `glCanvas`（preserveDrawingBuffer=true）经隐藏 2D canvas `drawImage → getImageData(256×144) → readScopes`，节流 15fps；关闭即清空 traces 并卸载面板；布局把 stage 与面板放横向 flex，stage 保持剩余宽度与自适应缩放，不挤压预览比例。
  - `i18n.ts` 新增中英文 `prev.scopes` 与 `scopes.*` 标题/提示；`editorStore.ts` 新增 `showScopes` 与 `toggleScopes`。
  - 验证：`tests/videoScopes.test.ts` 单测权重/灰/红/HDR/黑白像素迹线索引；真实 dev 与安装版：彩条视频 t=1s 三个 canvas 亮像素 4815/8394/4863（另一次 3 项均有值），切 t=3 黑场变为 1641/1641/2129，点击关闭面板 canvas 数 5→2；截图目视三图迹线可见无变形。
- **播放声音容错（Windows 实现）**：
  - 新增 `src/shared/playbackResilience.ts`：`audioRetryDelay(failuresBefore)` = 首次 50ms，之后 250ms 翻倍，封顶 4s（对照上游 `retryLater`）。
  - `MediaSlot` 及倒放音频槽增加 `failed / failures / retryAt`；`onerror`（音频）记录日志并设退避重试，不再只走代理/当作结束；`onloadeddata` 清零失败计数；渲染循环在失败且到点时设置 `src=url` 并 `load()`，成功后恢复当前时间映射；正常/倒放音频播放分支增加 `el.ended` 时重置 `currentTime` 并继续 `play()`。
  - 修复配套隐患：`syncMediaAssets` 因 `playablePath` 代理替换而销毁旧媒体元素时，`disconnectAudioSource(assetId)` 断开并删除旧 `MediaElementAudioSourceNode` / GainNode 连接；否则新元素无法接入 WebAudio，电平表为 0 且无声音；同时清理被移除素材的倒放槽。
  - 验证：`audioRetryDelay` 单测 [0,1,2,3,4,5,9]→[50,250,500,1000,2000,4000,4000]；真实页面：同步播放 music.wav 时电平表 12%；强制把音频元素 `src` 改坏触发 error 后，`load` 在 +52ms 恢复原 URL、随后 `play()` 恢复，音频时间继续前进且电平表恢复 12%。上游 8ec7c99 的 AVPlayerItem 崩溃在 HTMLMediaElement 架构不存在；e6dcebf (Magic Opus 5.6)、a714116 (Intel Mac Half Float) 与版本 feed 不适用。
- **打包**：`npm run package:win` 首次遇 7za「另一个程序正在使用此文件 `.\Editroom.exe`」（杀软扫描/占锁）；杀进程并等待后清 `dist/win-unpacked` 重跑成功。产物 `windows/dist/Editroom-Windows-Setup-1.0.0.exe` **94,130,775 B**，sha256 `1f91bbcb3e1c532d628ad45f17eb747057b2914eab4268fecc34ce33aff07d97`；静默安装 `D:\Editroom` 成功，安装版 smoke OK（49 工具）并复测示波器按钮/三迹线/关闭正常。
- **测试基线**：`typecheck` 通过；`vitest` **13 文件 / 35 测试通过**（新增 `tests/videoScopes.test.ts` 4 测试）。


## 同步原版 2026-12-24（Join Clips / 全轨波纹 / insert_gap / 标记改进，2026-12-24）

- **上游提交**：`dce0659`（Ripple Delete 全轨闭合 + `insert_gap` + `trim_clip ripple`）、`6223da9`（标记名按空间截断、仅旗标可点）、`84d2d56`（拖动标记时间读数使用标记颜色）、`2abd387`（媒体列表滚动条稳定占位修复 SwiftUI 崩溃）、`7839378`（Join Clips + split 不复制 transitionIn）；上游仍无新 Release（最新发布 v1.5.1）。
- **Windows 对应实现**：
  - `src/shared/timelineOps.ts`：新增 `rippleDelete`（按上游算法跨空闲未锁定轨道闭合、按 track depth/链接组处理 overPicture、busy 轨道不动、链接音画一起动或不动、锁定不动）；`insertGap`（原样时间，不额外 snap；切跨界 clip 再右移）；`rippleTrim` + `makeRoom`（长→推后、短→左闭；改起点时前移/后移全部轨道，已有音乐不被切）；`joinedClip/nextJoin/canJoin/joinClips`（按源起点、fade/transition、speed、transform/grade/grain/blend/eq/text/ramp/gain 等全量归一化比对，视频与链接音频成组；支持多段连续分割一次还原；锁定/任一修改拒绝）；`removeRange` 改为按原始时间计算（MCP 层帧对齐），`splitClip` 原有清 `transitionIn` 保持并加回归测试。
  - `src/store/editorStore.ts`：`deleteSelected(ripple)` 走 `rippleDelete`；新增 `joinSelectedClips` / `moveMarker`；MCP `trim_clip` 计算 clamped newStart/newEnd，`ripple:true` 走 `rippleTrim` 并检查锁定；新增 `insert_gap` 校验帧对齐/锁定轨道/返回 `{gap,tracks,cut}`；`remove_range` 先帧对齐再调 `removeRange`。
  - `electron/mcpServer.ts`：新增 `insert_gap` 工具定义（第 50 个）、更新 `trim_clip` 描述与 `ripple` schema、`MCP_INSTRUCTIONS`；`tests/mcpServer.test.ts` 断言 50 工具含 `insert_gap`。
  - `src/components/TimelinePanel.tsx`：工具栏 Split 旁新增 Join Clips（不可合并时禁用）；标记按 tint 使用原版色值并显示名称标签（Canvas 测宽，最大 150px、到下一个标记前截断、<30px 隐藏，tooltip 完整名；仅旗标可右键删除/拖动，名称区域走标尺移动播放头）；新增 marker 拖动模式、帧对齐移动与标记色读数（深色字）；`data-clip-id`/`data-join-clips`/`data-marker-*` 仅作点验钩子。
  - `src/components/LibraryView.tsx`：资源列表 `scrollbarGutter:'stable'` 固定预留滚动条槽位（Windows 是普通 flex 列表，无 SwiftUI 双向重排崩溃；此为等价预防）。
  - `src/shared/i18n.ts`：`tl.join` / `tl.joinTip` 中英文。
- **Linux/Windows 差异**：上游代码是 Swift/AppKit；`installed` 的 `TimelineCanvas` 标记拖拽/绘制与 `LibraryView` 布局为等价重写。上游 `MagicPlan` 只影响其内建 Magic；Windows 的 `splitClip` 已对 MCP/UI 统一清右侧转场。
- **测试**：`typecheck` 通过；`vitest` **14 文件 / 41 测试通过**（新增 `tests/upstream1224.test.ts` 6 测试覆盖上游 SelfTest 的 Ripple/Join 场景与 8 种拒绝）。`mcp_smoke.mjs` 打印 **50 工具** / smoke OK。
- **手工/CDP 实测（dev + 安装版）**：MCP `insert_gap {at:2,duration:1.5}` 在 V1/V2/A1/A2 开洞、切分 solid 与音乐并返回 cut；`remove_range 2–3.5` 还原 b 4–8/title 5–6；`delete_clips {ripple:true}` 删除 4–8 的 Solid 使晚于它的 V2 标题 9→5，音乐 0–10 不动；`trim_clip {clip_id, end:6, ripple:true}` 使 V1 0→6 且 V2 标题 5–6→7–8，再缩回 4 恢复标题 5–6；Split 0–6 at3 后真实鼠标选左段 + 点 Join Clips → 合成 0–6 且按钮禁用；标记至少两条时首条标签 CSS 截断（`scrollWidth 451 / clientWidth 46`，显宽 60），短名完整（28/28）；点击名称只移动播放头不改标记；拖旗标 60px → 时间 1→1.9333，拖动中读数 `00:00:01:28`、背景 `rgb(240,80,60)` 深色字，松开消失；媒体列表 `scrollbarGutter` 为 `stable`。
- **打包**：`npm run package:win` 遇 7za 锁文件 `resources\elevate.exe`（杀软扫描临时锁；两次重试等待后成功）；产物 **94,139,558 B**，sha256 **aed5282e5e044e1bc08cc22c14d12dfbffc95c437528949d139e41511ad31379**；静默安装 `D:\Editroom` 成功；安装版 smoke 50 工具并复测 Join/标记/标签滚动槽。


## 审阅原版 2026-12-27 两个提交（均不适用 Windows，无代码/包变更）

- `5c13b41 Stop the timeline flickering when a new tab opens`（Swift `TimelineCanvas.setFrameSize` + `EditorModel.timelineSized/takeTimelineSize` + `Workspace.select`）：macOS 问题是新建标签页的 `NSView` 先用猜测 frame 画第一遍，异步 `setFrameSize` 量到真实尺寸后才 `fitRows()`/`zoomToFit()`，把轨道挪到中间造成闪烁；修法是切标签时从上一个 `EditorModel` 复制 `viewWidth/viewHeight`，在首次绘制前完成布局。
  - Windows 无对应路径可移植：`TimelinePanel` 在所有标签页间复用同一个 DOM 组件（App 不按 tab key 重挂载），轨道高固定 `TRACK_H=54` 且从顶部排、没有 `fitRows` 垂直居中或 `ResizeObserver` 驱动的首帧二次布局；`timelineWidth = max(900, ceil(max(20, duration+10)*pxPerSec))` 同步算出，`pxPerSec` 全局共享；面板高度由 App 既有 state 同步传入。CDP 实测：在有 30s 片段的 2560px 时间线上点顶部「新建工程标签页」按钮，60 次 16ms 采样只在切换当次看到宽度 2560→1280、子节点 6→7 的一次内容更新，后续所有帧 `x=148,y=675,h=242` 不变，无轨道位移/二次重排。强行加尺寸缓存/首帧布局状态反而引入多余状态，故不修改 app 代码。
- `9780fd4 Convert optional Magic overlay rectangles directly (#92)`（`Editroom/Magic/MagicThinking.swift`）：仅修复 macOS 优化构建中 `Optional.map(toOverlay)` 闭包读弱引用窗口尺寸时的 Swift 运行时崩溃；Windows 没有 `MagicThinking`、没有 Magic 窗口叠加矩形代码（Magic = Hermes 经 MCP），无等价路径。
- 结论：这两个提交均为 macOS 专属/架构不适用，Windows 版功能不变，**不需要重新打包或更新安装包**（现发布仍为 `780909a` / `aed5282e…31379`）。本地 dev 复测后已恢复安装版空白工程。


## 同步原版 v1.7 / v1.7.1（2026-12-28）

- **上游提交**：`cc4aea5`（同一文件多条录音可选）、`3b4e01a`（双击标题栏缩放窗口）、`16d7ade`（媒体面板内容随宽度收缩）、`9d83b61`（窄窗口播放条不重叠）、`cb943db`（View 菜单播放速度 0.5–2×）、`89b43e6`（首帧损坏/流中途开始的视频空白缩略图与卡住导出修复）；`5749f1c` / `82b4e89` / `31c3b3b` / `0437bff` 为版本号与更新 feed，不移植；`5c13b41` / `9780fd4` 已于 12-27 审阅为 macOS 专属不适用。
- **Windows 实现**：
  - **多录音**：`types.ts` 新增 `AudioRecording`（index/codec/channels/title/proxyPath/waveform）与 `MediaAsset.audioRecordings`、`Clip.recording`；`src/shared/recordings.ts` 提供 `clampRecordingIndex/recordingIndexForClip/recordingOrdinal`；`probeMedia` 扩展 ffprobe 查询并跳过 ordinal>0 的 APAC 重复轨；`ensureAudioRecordingProxies` 为第 2+ 条录音生成 `cache/rec_<hash>.m4a` 与波形；`WebGLCompositor` 音频槽键改为 `assetId#a<recording>`（视频素材的链接音频使用独立 audio 元素，不再共用 muted video），倒放槽键随录音；`editorStore.setClipsRecording` 写 `clip.recording`（0 时删除字段）；`InspectorView` 多录音时显示「录音来源」下拉（标题唯一用标题，否则录音 N）；`TimelinePanel` 波形按所选录音取峰值；FFmpeg 导出音频过滤标签使用 `[idx:a:ordinal]`。`main.ts` 导入顺序：probe → `ensureBrokenStartRepair` → `ensurePlayableProxy` → 缩略图/胶片条/原文件波形 → `ensureAudioRecordingProxies`。
  - **标题栏双击**：`TitleBar.tsx` 根拖拽区 `onDoubleClick` 调 `windowControl('maximize')`，命中 `button,input,select,.er-no-drag` 时忽略。
  - **播放条自适应**：新增 `src/shared/transportFit.ts`（`TRANSPORT_PARTS` 顺序 `total,scopes,meters,edits,loop,zoom,frames,speed`、`transportNeeded`、`transportHidden`）；`PreviewView.tsx` 用 `ResizeObserver` 更新宽度；折叠总时长、示波器、变速徽标、首尾跳转、循环、分辨率/帧率、逐帧、速度；`EditorState.playbackSpeed` 为每标签页独立字段（`WorkspaceTab.playbackSpeed`），`setPlaying(false)` 不清速度，新标签/载入/新工程重置 1；有效播放速率 = `playbackRate × playbackSpeed`；`shortcuts.ts` 新增 `loop = Shift+L`，`App.tsx` 接 `toggleLoop`；`i18n.ts` 新增 `prev.speed`、`ins.recording`、`ins.recordingN`。
  - **媒体面板收缩**：`LibraryView` 根/列表/卡片 `minWidth:0,maxWidth:'100%',overflow:'hidden'`，底部操作行可换行。
  - **坏起点修复**：`ensureBrokenStartRepair` 读 `ffprobe packet=pts_time,flags`（前 30s），首包无 `K` 且找到后续关键帧时 `gap=keyPts-firstPts`，用 `setpts=PTS-STARTPTS,tpad=start_duration=gap:start_mode=clone,trim=duration=duration` 生成 `cache/repair_<hash>.mp4`（`-an` libx264）；`MediaAsset.videoRepairPath` 记录；`main.ts` 修复后若 `playablePath` 缺失则设为修复代理，并给第 1 条录音 `proxyPath=原文件` 保证预览音频不走无音轨的视频代理；缩略图、胶片条、接触印样、导出（视频输入与倒放）改用 `videoRepairPath ?? path`；无音频的 `broken.ts` 不添加音频 clip。
- **验证**：`typecheck` 通过；`vitest` **15 文件 / 46 测试通过**（新增 `tests/upstream1228.test.ts` 5 测试）。dev 实测：导入 `dual.mp4`（双 AAC 录音 Camera/Lapel）检查器下拉显示两项；选 Lapel 后预览音频元素 src 为 `rec_6150d0609627da9a.m4a`、选 Camera 为 `dual.mp4`，两者均创建独立未静音 audio 元素；通过 UI 选中后 MCP export 分别导出：Camera 版 max_volume **-17.2 dB**、Lapel 版 **-91.0 dB**（静音第二录取音），总时长 3.467s 包含坏起点视频段；坏起点 `broken.ts` 导入后缓存生成 `repair_0685429cfcafce18.mp4`，库缩略图 dataURL 长 11055（另一素材 10667），seek 0.05 预览 WebGL 画布平均亮度 124.4（非黑），正向导出时长 1.967s，倒放导出测试通过。CDP 实测：标题栏双击 1480×900→1920×1050→1480×900；1080 窗口播放条宽 528px 时隐藏 `total,scopes,meters,edits`，剩余控件区间无重叠且速度选择可见；速度 2× 播完约 3.45s、0.5× 墙钟 1.2s 推进 0.826s，新标签页速度回 1、切回旧标签恢复 0.5；媒体面板拖到 190px 时列表 `scrollWidth=clientWidth=182`、卡片 166px 无溢出；安装版（D:\Editroom）启动 smoke 50 工具，导入 `dual.mp4` 后检查器出现 `Camera · 1ch / Lapel · 1ch`。
- **打包**：`npm run package:win` 首次 makensis 报 `Can't open output file`（旧安装包/杀软瞬时占用），等待 5s 删除旧 exe 与 `dist/win-unpacked` 重跑成功。产物 `windows/dist/Editroom-Windows-Setup-1.0.0.exe` **94,145,321 B**，sha256 `bd7550dd96036e803f57e335ef81b833ea979f6aa36ce7e992157bcecba3dad9`；静默安装 `D:\Editroom` 成功；安装版 smoke 50 工具。

## 同步原版 v1.7.2（2026-12-31）

- **上游提交**：`37034d4`（重新装配合成：按解码帧实际尺寸判断铺满，未铺满时露出的行/列必须显示下层轨道或黑底，避免复用缓冲区露出旧帧；`8801c94` / `34eefa7` 仅为版本号与更新 feed，不移植）。
- **Windows 对应实现**：
  - 新增 `windows/src/shared/canvasCoverage.ts`：`layerCoversCanvas(scaleX, scaleY, offsetX, offsetY)` 按顶点着色器的四边形覆盖范围判断是否铺满（`scaleX >= 1 + 2*|offsetX|` 且 Y 同理），不再按素材宽高比的 0.5% 容差猜测；解码帧实际尺寸用于 aspectScale（视频取 `videoWidth/videoHeight`，图片取 natural 尺寸）。
  - `windows/src/engine/WebGLCompositor.ts`：`drawVisualClip` 增加 `baseFbo` 参数；`coversCanvas=false` 时在绘制前用 `blitFramebuffer` 把 base FBO（下层合成结果，或每帧清黑后的 scene0）复制到目标 ping-pong FBO，再绘制当前层。修复了 Windows 预览原有的等价缺陷：两轨时接近满幅的片段露出区域是清屏黑而非下层，三轨以上时目标 FBO 保留的是上上层的旧内容。完全铺满的层仍走原快速路径。
  - 无导出改动（FFmpeg 输出天然带底层/黑底）。
- **验证**：`typecheck` 通过；`vitest` **16 文件 / 49 测试通过**（新增 `tests/upstreamV172.test.ts` 3 测试）。
  - CDP 实测（dev）：1280×720 工程，V1 蓝底 + V2 1282×718 白片，seek 0.2s，修复前 top/bot 边缘 `[0,0,0,255]`，修复后 `[0,15,255,255]`；开启循环（Shift+L）播放 4.7s 采样 118 帧（约 40ms 间隔），白片出现 21 帧、跨过 4s 循环点，所有采样边缘均为蓝色、无黑边/旧帧（`black/non-blue edge samples: 0`）。
  - 安装版实测（`D:\Editroom`，启动 smoke 50 工具）：1276×720 白片叠蓝底时左右边缘为蓝 `[0,15,255,255]`；三轨蓝(V1)→红(V2)→1276×720 白(V3) 时露出列为红色 `[255,24,0,255]`；隐藏下层后露出列为黑色 `[0,0,0,255]`。
- **打包**：`npm run package:win` 成功（构建日志末尾临时目录清理 EBUSY 警告不影响产物）。产物 `windows/dist/Editroom-Windows-Setup-1.0.0.exe` **94,145,954 B**，sha256 `f1857d8783fbb6d16603dc666658c2815ec29f3319d5ee22d33cbd542035a0fc`；静默安装 `D:\Editroom` 成功。
