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
| M5 | 打包（NSIS）、依赖检测、装到 D 盘、端到端验收 | 进行中 | 见文末 |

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
