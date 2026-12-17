# 产品展示片 · AI 自动剪辑（2026-12-17）

素材：MiniMax-H3（tela 引擎，`G:\tela\output`）生成的武侠/仙侠测试片段（1280×736@24，自带 AAC 音轨）。
剪辑：**没有手工拖时间线** —— 全部由 AI 助手通过 Editroom 内置 MCP 服务器（`http://127.0.0.1:47920/mcp`，44 工具）下发指令，在已安装的 `D:\Editroom\Editroom.exe` 里完成并导出。

## 成片

| 文件 | 时长 | 大小 | 说明 |
| --- | ---: | ---: | --- |
| `showcase_all.mp4`（母版） | 19.21s | 53.3MB | 15 Mbps 级高码率母版 |
| `showcase_all_web.mp4` | 19.21s | 12.2MB | H.264 CRF24 + AAC128k + faststart |
| `showcase_spell.mp4` / `_web.mp4` | 10.125s | 26.4 / 5.1MB | 竹林仙侠单段 |
| `showcase_fight.mp4` / `_web.mp4` | 14.375s | 40.7 / 11.7MB | 武侠三连剪 |
| `poster_all.jpg` / `poster_spell.jpg` / `poster_fight.jpg` | — | ~0.1MB | 1280 宽海报帧 |

## 时间线（MCP 指令原文）

### showcase_spell
1. `set_sequence {width:1280,height:736,fps:24}`
2. `import_media` → `spell_v14_10s_2shot_dasiwa_3ref.mp4`
3. `add_clip {asset, start:0, duration:10.125, track:"V1"}`（自动带入同轨音频 `A1 0–10.125`）
4. `add_title {text:"Editroom 自动剪辑 · 竹林仙侠", start:0.6, duration:3.2}`
5. `set_grade {clip_ids:[…], contrast:8, saturation:10}`
6. `even_audio_levels {target_lufs:-16}` → 测得 −27.3 LUFS → gain +11.3 dB
7. `export {output_path:"…/showcase_spell.mp4", loudness_target:-16}` → 成品 −17.4 LUFS

### showcase_fight
素材 `fight_v56…` / `fight_v46…` / `fight_v42…`（各 5.167s）
- V1: v56 `0–5.167`
- V2: v46 `4.583–9.75`，`set_transition {kind:"wipe", duration:0.6}`
- V3（先 `add_track video` 再 `add_clip track:"V3"`）: v42 `9.208–14.375`，`set_transition {kind:"dissolve", duration:0.6}`
- `add_title "Editroom 自动剪辑 · 武侠对决" 0.5–3.5`、`add_title "H3 生成 · Editroom 剪辑" 12.42–14.21`
- `even_audio_levels -16` → v56 −14.9→−1.1dB、v46 −16.9→+0.9dB、v42 −14.9→−1.1dB
- `export … loudness_target:-16` → 成品 −16.0 LUFS

### showcase_all（综合）
- V1 `spell_v14 0–10.125`
- V2 `fight_v56 9.5–14.667`，wipe 0.6（重叠 0.625s 做转场）
- V3 `fight_v46 14.042–19.208`，dissolve 0.5
- `add_title "Editroom Windows · AI 自动剪辑" 0.6–4.0`
- `add_title "开源免费 · 一句话自动成片" 16.6–19.0`
- `even_audio_levels -16` → spell −27.3→+11.3dB；fight_v56 −14.9→−1.1dB；fight_v46 −16.9→+0.9dB
- `export … loudness_target:-16` → 成品 −16.6 LUFS

## 踩坑备注（下次直接避开）
- `add_clip` 的 `track` 必须已存在：V3 等新轨要先 `add_track {kind:"video"}`，否则 clip 会静默落到 V1。
- 同轨 add_clip 会覆盖已有 clip；做转场重叠必须把后一段放到上层轨道（V1→V2→V3）。
- 有音轨的视频 add_clip 会在下一空闲音频轨自动建对应 audio clip；重叠转场时音频各自落不同轨道并用 `even_audio_levels` 平衡。
- `export` 默认码率较高（1280×736@24 ≈ 20–23 Mbps），发网/给主页的版本用 ffmpeg 二次压：`-c:v libx264 -preset medium -crf 24 -c:a aac -b:a 128k -movflags +faststart`。

> 注：`showcase_*.mp4` 母版（20–23 Mbps，26–53MB）不入库，只保留在本机 `magic-demo/showcase/`；仓库与网页用 `*_web.mp4`（CRF24）。

## 过程实录（AI 自动控制软件剪辑的屏幕录像）

- 文件：`showcase_process.mp4`（1280×890，56.9s，3.4MB，30fps，h264；无声）+ `poster_process.jpg`
- 录制方式：CDP `Page.startScreencast` 抓取安装版 Editroom 的渲染画面（1480×900），按步骤实时下发 MCP 指令（`set_sequence → import_media → add_clip → add_track → set_transition(wipe/dissolve) → add_title → set_grade/set_eq/even_audio_levels → playback → export`），再用 ASS 字幕条把每一步的工具名/参数烧录到底部说明条。
- 本次录制的导出产物（母版）：`showcase_process_export.mp4`（19.17s，53MB，不入 git）。
- 脚本：`D:\Hermes\cache\scratch\proc_record.py`（录屏+驱动）、`proc_build.py`（按帧时间戳合成+字幕）。
