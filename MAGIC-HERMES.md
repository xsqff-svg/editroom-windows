# Magic（Windows 版）：Hermes 驱动 Editroom 时间线

Mac 原版的 "Magic" 是应用内输入一句话 → 由 Claude / ChatGPT / Apple 本地模型剪时间线。
Windows 版没有这个 UI 入口；等价能力 = **Hermes 作为大脑 + Editroom 内置的 40 个 MCP 工具作为手脚**。

## 接线（一次性，已完成）

- Editroom 启动时在 `http://127.0.0.1:47920/mcp` 开 MCP 服务器（HTTP JSON-RPC，127.0.0.1-only，无鉴权）。
- Hermes 侧已注册纯 MCP 服务器 `editroom` → 40 个工具以 `mcp__editroom__*` 名字出现在延迟工具目录里（`tool_search` / `tool_describe` / `tool_call` 使用）。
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
