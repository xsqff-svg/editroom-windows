# Fork notes — Windows 版复刻/增强台账

底座：`liyujinyu/Editroom-Windows`（MIT，复刻自 `robbietilton/Editroom`，Mac 原版仅作功能参照，不能直接编译到 Windows）。
工作目录：`D:\ai-projects\editroom-windows\windows`（Electron 35 + React 19 + TS + WebGL2 + FFmpeg 8.1，本机 node v25 / npm 11）。

## 五个里程碑（按 Neil 2026-12-17 指令顺序执行，每块做完停下验收）

| # | 内容 | 状态 | 验收 |
|---|---|---|---|
| M1 | 预览与导出一致：wipe 真滤镜、转场统一 | 完成（2026-12-17） | `npx vitest run tests/transitionExport.test.ts`（2 项像素断言通过）+ `npm run typecheck` + 全量 11 项测试通过 |
| M2 | Magic：把 40 个 MCP 工具接到 Hermes，自然语言剪一条试片 | 完成（2026-12-17） | Hermes 经 MCP 驱动 8s 试片导出（`magic-demo/out/m2_demo.mp4`）；`node scripts/mcp_smoke.mjs` → tools: 40 |
| M3 | 按画面内容打标（本地/豆包看图 → media notes → `search_media`） | 待做 | 待定 |
| M4 | 音频：人声分离 Demucs + EQ / 响度均衡 | 待做 | 待定 |
| M5 | 打包（NSIS）、FFmpeg 依赖检测、装到 D 盘、端到端验收 | 待做 | 待定 |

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
