# Editroom for Windows

[English](#english-summary) | [中文说明](#项目简介与初衷)

面向 Windows 平台的轻量级开源非线性视频剪辑软件，基于 [robbietilton/Editroom](https://github.com/robbietilton/Editroom)（MIT 开源协议）复刻实现。

> **代码来处与许可（Provenance & License）**  
> 本仓库是 **AINeil 维护的增强分支（fork）**，采用 **MIT** 协议，并完整保留上游版权声明：  
> 1. 原版 macOS：[robbietilton/Editroom](https://github.com/robbietilton/Editroom) — MIT，© 2026 Wonder Assembly LLC  
> 2. Windows 复刻：[liyujinyu/Editroom-Windows](https://github.com/liyujinyu/Editroom-Windows) — MIT，© 2026 liyujinyu & Contributors  
> 3. 本仓库（fork 自 2）：[GitHub](https://github.com/xsqff-svg/editroom-windows) · [Gitee](https://gitee.com/aineil/editroom-windows) — MIT，© 2026 AINeil contributors
>
> 在 2 的基础上新增「AI 自动剪辑」全链路：MCP 工具 40 → **50**（`tag_media` 画面内容打标、`search_media` 按内容检索、`set_eq` 三段 EQ、`even_audio_levels` EBU R128 响度均衡、`separate_vocals` Demucs 人声分离、`list_fonts` 字体列表 / 标题样式支持系统字体、斜体、描边、阴影、字间距与自定义 `.ttf/.otf` 字体导入、`set_effects` 胶片颗粒 Grain 与 18 种 Blend 混合模式、`remove_range` 删除并闭合一段区间），并同步原版 1.3.7–1.3.12 的多选倒放/整组倒放、按节复制粘贴单个效果、悬停一键移除效果、标签拖拽排序、缺文件同路径重导入就地刷新、缺失媒体离线红标与「重新定位」（重连后自动重连同目录其它缺失文件）、倒放预览时间映射与倒放音频预览修复、裁剪播放稳定性与播放头交接、29.97/23.976 等分数帧率切点防黑帧、标题编辑光标修复、时间线胶片条缩略图（沿片段平铺不同时间点静帧）、均衡器完整预设与字幕字体/字间距/对齐/阴影。、MCP 项目管理（`new_project` / `open_project` / `save_project`）、标签页切换保护与覆盖片段报告、带声音视频自动避让已占用音轨、预览器旁可开关的 **Video Scopes（波形图 / RGB 分量图 / 矢量示波器）**、预览声音错误自动重试与声轨重建、Join Clips 合并片段、全轨 Ripple Delete / `insert_gap` / 带 `ripple` 的 `trim_clip`、标记名自适应截断与拖动着色时间读数、媒体库稳定滚动条槽位、设置页依赖自检、原版 v1.7/v1.7.1 的多录音来源切换（同一文件多条麦克风录音可在检查器选择，预览/导出/波形同步）、双击标题栏最大化/还原、窄窗口播放条自适应折叠、0.5×–2× 播放速度、坏起点视频的缩略图/预览/导出修复、原版 v1.7.2 的适配画幅边缘合成修复（接近铺满的片段露出的行/列显示下层轨道或黑底，循环与多轨叠加不再露出旧帧），并产出演示片。详细改动见 [`FORK-NOTES.md`](./FORK-NOTES.md)，MCP 用法见 [`MAGIC-HERMES.md`](./MAGIC-HERMES.md)。

---

## 项目简介与初衷

原版 **[robbietilton/Editroom](https://github.com/robbietilton/Editroom)** 是由 Robbie Tilton 开发的极简、高性能视频剪辑软件，但原版约 94% 代码使用 Swift 编写并深度绑定 macOS 专属框架（`SwiftUI`、`AVFoundation`、`Metal`、`Apple Intelligence`），仅支持 Apple Silicon Mac，官方暂无 Windows 移植计划。

为了让 Windows 用户也能免费、低开销地使用 Editroom 的极简交互、实时调色以及 **AI Agent MCP 时间轴操控**能力，本项目参照原版界面规范、色彩数学（`LookMath`）、快捷键体系和 MCP 工具协议，使用 **Electron + React/TypeScript + WebGL2 + FFmpeg** 从零构建了 **Windows 版 Editroom**，并在本仓库同时保留：

- [`macos/`](./macos) —— 上游原版 macOS 参考源码（保留完整 MIT 参考结构，便于算法和协议对照）
- [`windows/`](./windows) —— 本项目完整实现的 Windows 版源码、测试与打包工程

---

## 快速安装与使用

### 1. 下载安装（推荐）

下载安装程序 **`Editroom-Windows-Setup-1.0.0.exe`**（约 94 MB，标准 Windows 安装向导，支持自定义安装目录，自动创建桌面与开始菜单快捷方式）：

| 渠道 | 地址 |
| :--- | :--- |
| 官网直链（免费） | <https://aineil.top/downloads/Editroom-Windows-Setup-1.0.0.exe> |
| GitHub Releases | <https://github.com/xsqff-svg/editroom-windows/releases/latest> |
| 源码 | GitHub <https://github.com/xsqff-svg/editroom-windows> · Gitee <https://gitee.com/aineil/editroom-windows> |

SHA-256（`Editroom-Windows-Setup-1.0.0.exe`，2026-12-31 同步原版 v1.7.2 的适配画幅边缘合成修复（含 v1.7/v1.7.1 的多录音选择、标题栏双击缩放、窄窗口播放条、0.5×–2× 播放速度与坏起点视频修复）+ 2026-12-24 及之前全部功能后的重新打包版）：f1857d8783fbb6d16603dc666658c2815ec29f3319d5ee22d33cbd542035a0fc

> **前置依赖提示**：软件通过系统调用本机 `FFmpeg` / `ffprobe` 进行宽格式解码、波形提取与视频导出。请确保已安装 FFmpeg 并加入系统 `PATH`（或在软件内 **设置 › 通用设置** 手动指定 `ffmpeg.exe` 路径）。
> Windows 可快速通过命令安装：`winget install Gyan.FFmpeg`

### 2. 界面语言与外观

- Windows 版默认启用**简体中文界面**。
- 点击右上角齿轮按钮打开 **设置 › 通用设置**，即可在 **界面语言（简体中文 / English）**、4 套原版主题（极暗黑 / 炭灰 / 琥珀终端 / 浅色）以及时间码显示格式之间实时切换并自动保存。

---

## 使用说明：转场、特效与文字样式

选中时间线上的片段后，所有效果都在右侧 **Inspector** 里调整；时间线轨道 `V1` 在最底层，`V2` 及以上会盖住下层。下面每项同时给出界面操作和 MCP 调用方式（MCP 客户端脚本示例：`node scripts/mcp_call.mjs <tool> '<json>'`）。

### 1. 转场与淡入淡出

选中片段 → Inspector 最下方 **「淡入淡出与转场」**：

| 项目 | 说明 |
| :--- | :--- |
| **入场转场** | `无` / `dissolve`（叠化）/ `dipToBlack`（过渡到黑场）/ `wipe`（硬边划像），时长 0.1–2.0s，只作用于该片段入点起的头 X 秒 |
| **淡入 / 淡出** | 单段自身的透明度淡入淡出（秒） |
| **淡化曲线** | `linear` / `easeIn` / `easeOut` / `smooth`，同时用于该段淡入淡出 |

- **两段之间做叠化/划像**：把后一段放到上层轨，并让它的开头盖住前一段的尾部，重叠时长 ≥ 转场时长。例如 V1 放 A（0–10s），V2 放 B（`start=9.5s`），选 B → 入场转场 `wipe`、0.6s，B 开头 9.5–10.1s 会逐步盖住仍在播放的 A。
- **dipToBlack** 可直接放在任意片段（包括首段）上，从黑场淡入，不依赖下层画面。
- 如果片段在 V1 直接首尾相接、没有重叠，入场转场只会和黑底混合（等于淡入），要做真正的叠化/划像需按上面叠到上层轨。
- MCP：

```bash
node scripts/mcp_call.mjs add_track '{"kind":"video"}'
node scripts/mcp_call.mjs add_clip '{"asset_id":"<B素材id>","track":"V2","start":9.5,"duration":4.5}'
node scripts/mcp_call.mjs set_transition '{"clip_id":"<B的clip_id>","kind":"wipe","duration":0.6}'
node scripts/mcp_call.mjs set_transition '{"clip_id":"<clip_id>","kind":"none"}'
```

### 2. 视觉特效（调色、变换、变速）

选中视频片段后，在 Inspector 中使用以下各区：

- **调色与 LUT**
  - 内置 8 款预设 Look：`Warm film`、`Golden hour`、`Film print`、`Teal and orange`、`Pastel`、`Bleach bypass`、`Mono`、`Cool night`，可调「强度」。
  - **导入 LUT**：支持 `.cube` 3D LUT 文件；预设与 LUT 统一烘焙为 `32³` 3D LUT，预览与导出一致。
  - 基础滑块：曝光（-2..2）、对比度（-50..50）、饱和度（-100..100）、色温（-50..50）、色调（-50..50）。
  - 三路色轮（暗部/中间调/高光）与对应色阶；`Ctrl+Shift+C` 复制调色、`Ctrl+Shift+V` 粘贴调色。
- **画面变换（Transform）**：缩放（10%–400%）、水平偏移、垂直偏移（画面宽/高的比例，-1..1）；每段是静态参数，没有关键帧动画。
- **变速与重定时**：速度 0.1×–8×、定格画面（Freeze）、倒放（Reverse）、慢动作坡度（Speed Ramp）；预览与导出使用同一时间积分。
- **纯色块**：工具栏「纯色」添加色块，可在 Inspector 改颜色，常用来做黑底、闪白或转场垫底。
- MCP：

```bash
node scripts/mcp_call.mjs set_grade '{"clip_ids":["<clip_id>"],"look":"Teal and orange","look_intensity":0.8,"contrast":8,"saturation":10}'
node scripts/mcp_call.mjs set_grade '{"clip_ids":["<clip_id>"],"look":"D:/path/to/look.cube"}'
node scripts/mcp_call.mjs set_transform '{"clip_id":"<clip_id>","scale":1.15,"x":0.05,"y":-0.02}'
node scripts/mcp_call.mjs set_speed '{"clip_id":"<clip_id>","speed":0.5}'
node scripts/mcp_call.mjs set_speed_ramp '{"clip_id":"<clip_id>","speed":0.3,"from":1.0,"to":3.0}'
```

### 3. 文字标题与自定义字体

用工具栏 **「T 标题」**（或 `add_title`）在时间线上加文字 clip，选中后在 Inspector **「文字标题」** 区域编辑：

- **文字内容 / 字号**（相对 1080p 的字号 20–260）/ **X、Y 位置** / **加粗** / **斜体** / **文字颜色**。
- **字体**：下拉框分「系统字体」（自动扫描 Windows 已安装字体，常用中文字体排前）和「导入字体」两组。
- **导入字体**：点「导入字体」选择 `.ttf` / `.otf` 文件，文件会复制到 `%APPDATA%\editroom-windows\fonts\` 并自动加入下拉框；预览用 `FontFace` 加载，导出时 ASS 滤镜自动附带 `fontsdir`，libass 会使用该字体，不需要安装到系统。
- **描边**：开关、颜色、描边粗细（1–24，相对 1080p）。
- **阴影**：开关、颜色、不透明度（0–100%）、模糊（0–60）、距离（0–40）。
- 文字片段同样有淡入淡出与入场转场（可用于标题淡入/划像出现）。
- MCP 字体/样式参数：

```bash
node scripts/mcp_call.mjs list_fonts '{}'
node scripts/mcp_call.mjs add_title '{"text":"标题文字","start":0,"duration":3,"font":"Microsoft YaHei","italic":true}'
node scripts/mcp_call.mjs set_title_style '{"clip_id":"<title_id>","text":"新标题","font":"FZXiaoZhuanTi-S13T","size":140,"color":"#FFFFFF","italic":true,"bold":false,"outline_on":true,"outline_color":"#FF3B30","outline_width":8,"shadow_on":true,"shadow_color":"#0044FF","shadow_opacity":0.8,"shadow_blur":16,"shadow_distance":8}'
```

> `set_title_style` 也支持嵌套写法：`"outline":{"on":true,"color":"#FF3B30","width":8}`、`"shadow":{"on":true,"color":"#0044FF","opacity":0.8,"blur":16,"distance":8}`。`add_title` 未指定字体时默认 `Segoe UI`。

### 4. 胶片颗粒、混合模式、多选倒放与移除区间（同步原版 1.3.7–1.3.10）

- **胶片颗粒 Grain**：选中视频/图片/纯色 clip，在 Inspector **「胶片颗粒 Grain」** 点「+ 添加颗粒」，可调 强度 / 颗粒大小 / 粗糙度 / 彩噪，并可用眼睛按钮旁通。预览逐帧随机、中灰最明显、深暗部和高光更轻；导出在调色前加 `noise` 滤镜。
- **混合模式 Blend**：选中上层轨道的 clip，在 Inspector **「混合模式 Blend」** 点「+ 添加混合模式」，从分组菜单里选模式（悬停可实时在预览里偷看效果，移开恢复）；支持 **18 种 Photoshop 混合模式**：Normal, Darken, Multiply, Color Burn, Linear Burn, Lighten, Screen, Color Dodge, Add, Overlay, Soft Light, Hard Light, Difference, Exclusion, Hue, Saturation, Color, Luminosity，可调混合不透明度。V1 在最底，V2+ 与下方轨道混合。
- **按节复制/粘贴单个效果 & 悬停移除**：Inspector 每个效果区块标题右侧，鼠标悬停出现三个小按钮——复制本节设置、粘贴最近复制的设置（一次应用到所有选中的兼容 clip，支持 Ctrl/Shift 多选）、垃圾桶移除该效果。标题/变换/速度/颗粒/混合/淡入淡出/均衡器/标题样式都可按节复制；调色仍保留 `Ctrl+Shift+C/V`。
- **多选倒放 & 整组倒放**：时间线 Ctrl/Shift 点击多选 clip；Inspector 速度区出现「倒放所选」和「整组倒放并逆序」（整组会把选中片段在时间上镜像重排，类似反转一段影片；Transition 会清掉以免重叠）。
- **删除区间 `remove_range`**：MCP `remove_range {start, end, tracks?}` 把 [start, end) 从整条序列（或指定解锁轨道）拿走并在所有解锁轨道闭合空隙；跨边界片段被裁剪，跨越整段的片段拆成左右两段，之后的内容整体左移保持同步；锁定轨道不受影响。

```bash
node scripts/mcp_call.mjs set_effects '{"clip_id":"<video_clip_id>","grain":{"amount":55,"size":30,"roughness":10,"chroma":12}}'
node scripts/mcp_call.mjs set_effects '{"clip_id":"<upper_clip_id>","blend":{"mode":"screen","opacity":80}}'
node scripts/mcp_call.mjs set_effects '{"clip_id":"<clip_id>","blend":{"remove":true}}'
node scripts/mcp_call.mjs reverse_clip '{"clip_ids":["<a>","<b>"],"as_group":true}'
node scripts/mcp_call.mjs remove_range '{"start":1.5,"end":2.5}'
```

> `add_title` / `set_title_style` 另新增 `tracking`（字间距，字号百分比 -50..100）与 `shadow_angle`（阴影角度，0=上、90=右、180=下，默认 180）；轨道名可双击时间线轨道头重命名（`set_track {name}`）。

### 4.1 裁剪播放稳定性、分数帧率切点与标题光标（同步原版 1.3.11–1.3.12）

- **裁剪播放**：播放中拖动 clip 左右边缘时按工程帧对齐裁剪；鼠标移到 clip 左右 7px 显示 `ew-resize` 光标，播放中重绘也不会被重置。播放头被裁掉的区域立即从预览消失，不残留裁剪前旧帧；裁剪后重新进入 clip 时强制同步解码位置。
- **避免裁剪闪黑**：视频元素 seek 解码期间沿用上一帧纹理，不再返回空帧导致预览短黑或裁剪结束时闪烁。
- **分数帧率切点（29.97 / 23.976 等）**：导出时把 clip 入出点对齐到输出帧时钟，overlay 提前 0.1ms 启动并在切点前精确停用，且以 `eof_action=repeat` 防止最后一帧提前结束；成片按输出时钟精确截到总帧数。预览选 clip 使用 0.1ms 容差，切点帧不漏画面。验收：29.97fps 3 段（暗4帧 / 亮4帧 / 1帧黑缝 / 暗1帧）共 281 帧，271–274 暗、275–278 亮、279 黑、280 暗，预览与导出一致。
- **标题编辑光标**：标题文本框按 clip id 重建并从当前工程实时取值，在文本中间输入时光标留在插入处，不再跳到末尾。

### 4.2 时间线胶片条缩略图（沿片段平铺静帧）

- 视频片段在时间线上不再只显示首帧小图标，而是像剪映一样沿片段宽度平铺**均匀分布的多张静帧缩略图**；片段越宽显示的帧越多，每个缩略图保持素材原始宽高比，带暗色渐变保证左上角文件名可读。
- 缩略图按片段当前时间映射到源素材时间：**裁剪片段 / 改入点 / 倒放 / 改速度 / 定格**后，胶片条会自动跟随新的源时间窗口与反向顺序更新，不是简单重复同一帧。
- 图片片段用同一张图片沿轨道平铺；媒体库卡片仍保持单张封面。
- 后端导入视频时自动生成横向精灵图（`filmstripDataUrl` + `filmstripFrames`）：60 秒内素材用一次 ffmpeg `fps + tile` 解码抽取（16.8 秒 1080p 约 1 秒），更长素材用 4 并发精确 seek 拼接；不会因为只取关键帧而出现重复旧画面。导入时间比原来多约 1 秒左右。
- 旧工程里没有胶片条的素材会退回复用已有封面缩略图平铺，不会变黑或报错。

### 4.3 AI 项目管理、标签切换保护与覆盖提示（同步原版 main 2026-12-21）

- **MCP 项目操作**：新增 `new_project {path?}`（新建项目，可同时指定保存路径）与 `open_project {path}`（打开 `.editroom.json` 工程；若已打开则切到原标签页并返回 `was_open:true`，缺失素材在 `missing_media` 列出）；`save_project` 支持 `{path?, overwrite?}` 另存/覆盖，未保存过且不给路径会报错。`get_project` 返回 `path`；MCP 工具总数 47 → **49**（12-24 后续同步增至 **50**，新增 `insert_gap`）。
- **标签页保护**：每个项目独立标签页；空标签页会被 `new_project` 复用，其余项目保持打开。AI 的编辑归属到具体项目实例：若用户切换到别的标签页，后续编辑工具会被拒绝并提示两个项目名称与回到原项目的方法；`get_project` 会附带切换提示，确认后 AI 才跟随新标签页继续；只读 `list_looks` 不受限。
- **覆盖片段报告**：`add_clip`、`add_title`、`add_solid`、`move_clip`、`trim_clip`、`duplicate_clip` 结果新增 `overwrote`（片段名、轨道、被裁剪/分割/移除与前后时间范围）和 `note`；`duplicate_clip` 支持 `start` 指定副本位置。
- **声音轨避让**：带声音的视频添加时优先放到该时段空闲的音轨；若所有音轨都忙则自动新建音轨，不再覆盖已有音频；视频本身无声音时返回 `note` 说明未添加音频 clip。
- **不适用提交**：`f4c78d0`（macOS AVAssetReader 导出兜底）与 `16773e9`（Swift SelfTest 重构）属于 macOS 私有实现/测试，不移植。
- **打包修复**：electron-builder 26.18.0 在 Windows 上运行刚生成的卸载器后，杀毒实时扫描可能短暂锁住 `__uninstaller.exe` 导致最终 `makensis` 报 `failed opening file`；已在 `package:win` 前置 `scripts/patch-electron-builder-nsis.mjs` 等待卸载器文件可读写（最多 30 秒）再继续。

### 4.4 视频示波器与播放声音容错（同步原版 v1.4–v1.5.1）

- **视频示波器**：预览器传输栏「循环」旁新增示波器按钮（默认关闭）。开启后预览画面右侧显示 240px 竖列面板：**波形图 / RGB 分量图 / 矢量示波器**三项，配合查看亮度分布、三通道色偏与色相/饱和度。示波器读取的是完成调色/混合/字幕后的合成画面，以约 15 帧/秒采样 256×144 像素，不开启时不采样、不绘制；关闭即从界面移除。
- **显示细节**：SDR 使用 Rec.709 亮度权重（HDR 权重也按原版 67/15 保留在纯函数内，但 Windows 预览/导出为 SDR）；分量图对红/绿/蓝三列使用对应染色；矢量示波器带圆形刻度、十字线、肤色参考线与 R/M/B/C/G/Y 75% 目标点；迹线亮度随命中次数增强。
- **播放声音容错（v1.5）**：预览音频元素加载/解码出错时不再当作音轨结束，按 50ms（首次）→ 250ms → 500ms → 1s → 2s → 最长 4s 的退避重试并记录日志；已播放到结尾的音频在循环/继续播放时显式重置 `currentTime`；被代理文件替换掉的旧媒体元素会断开旧 WebAudio 节点并重建连接，声音与电平表不再静默；倒放音频缓存槽同样支持错误重试。
- **平台差异**：原版 v1.5.1 的暂停/跳转崩溃来自 AVFoundation 双 AVPlayerItem 交接，Windows 使用 HTMLMediaElement，不存在该崩溃路径；本版以音频错误重试、结束重置与音源重连提供等价的「播放中不丢声音」保障。原版 v1.4 的 Intel Mac HDR half-float 解码与版本/更新 feed 提交不适用；演示中预览与导出仍为 SDR。
- 验证：`vitest` 新增 `tests/videoScopes.test.ts`（权重、定位、三迹线像素、重试退避）；CDP 真点示波器按钮，彩条测试片下三个 canvas 均有非零迹线、切到黑场后迹线随之变化、再次点击关闭后面板移除；预览音频播放时电平表非零，强制制造加载错误后 52ms 内重新加载并恢复播放与电平表。

### 4.5 同步原版 2026-12-24（Join Clips / 全轨波纹 / insert_gap / 标记改进）

- **Join Clips**：时间线工具栏 `Split at Playhead` 旁新增「合并片段 / Join Clips」按钮（默认在所选片段不能合并时禁用）。只有分割后两侧仍完全一致（源起点、速度、淡入淡出、调色、变换、特效、EQ、文字、链接关系等全部相同；右侧开头没有转场）才把切点接回去，多段连续分割可一次全部还原；任一侧被裁剪、调色、移动、加转场、改速度、解除链接、改音量或轨道被锁定都会拒绝。分割片段时右侧不再复制 `transitionIn`（此前已生效并新增回归断言）。
- **Ripple Delete 全轨闭合**：删除片段/音频时，除了自身轨道，还在所有未锁定且该时段空闲的轨道上闭合空隙——后面的标题、音效跟着镜头一起左移；该时段已有内容（如贯穿的音乐）的轨道保持不动；压在被删镜头上的标题只影响标题轨；视频与链接音频必须一起动或一起不动；锁定轨道不参与。MCP `delete_clips {ripple:true}` 与 UI「波纹删」都走这套规则。
- **`insert_gap`（MCP 第 50 个工具）**：`insert_gap {at, duration, tracks?}` 在所有未锁定轨道（或指定轨道）的时间点开一段空白，跨过该点的片段被切开、之后内容整体右移并保持同步；返回 `gap{start,end}, tracks, cut[]`。指定轨道全部锁定时报错 `Those tracks are locked.`，全部轨道锁定报错 `Every track is locked.`；`remove_range` 同样走统一的轨道解析，MCP 入参先按帧对齐后再做波纹运算。
- **`trim_clip` 支持 `ripple: true`**：拖动片段开头/结尾时，后续所有未锁定轨道跟着让位或回收，而不是覆盖；片段拉长时已跨越该点的音乐不被切断；目标轨道锁定时按原版报错。`remove_range` 的纯函数按原版使用未取整的起止时间计算，MCP 层负责帧对齐。
- **标记改进**：
  - 标记名显示在旗标右侧，按到下一个标记的可用宽度自动截断（最大 150px；不足 30px 只显示旗标），悬停显示完整名称；点击名称按标尺位置移动播放头，只有旗标可拖动/右键删除。
  - 拖动标记时在旗标旁显示时间码读数，背景使用标记自身颜色（黄 `#F2B33D` / 红 `#F0503C` / 蓝 `#5B9BF0` / 绿 `#6CC08B` / 紫 `#B07CF0`），文字深色；播放头读数保持橙色。
- **媒体库**：资源列表设置 `scrollbar-gutter: stable` 为滚动条固定预留空间（对应原版修复滚动条出现/消失与缩略图互相挤压导致的 SwiftUI 布局循环崩溃；Windows 的 flex 列表本身无该循环）。
- **验证**：`typecheck` 通过；`vitest` **14 文件 / 41 测试通过**（新增 `tests/upstream1224.test.ts` 6 个测试：全轨 insert_gap/remove_range、ripple trim 拉长/缩短/改起点、ripple delete 各分支、Join Clips 还原与 8 种拒绝、split 清转场；`mcpServer.test.ts` 断言 50 工具含 `insert_gap`）。dev 与安装版实测：MCP 50 工具；insert_gap 在 4 条轨道开洞并切分跨界片段、remove_range 还原；`delete_clips ripple` 把后续标题从 9s 带到 5s 而音乐不动；`trim_clip {end:6,ripple:true}` 把标题 5–6 推到 7–8；Split→选中→Join 还原 0–6；标记名长文本截断（scrollWidth 451→视宽 46）而短名称完整、点击名称只动播放头、真实拖动旗标 1s→1.933s 且读数背景为 `rgb(240,80,60)`、松开即消失；安装版 smoke 50 工具、Join 与标记复测通过。

### 4.6 同步原版 v1.7 / v1.7.1（2026-12-28）

- **多录音来源（`cc4aea5`）**：导入时 `ffprobe` 读取文件内全部音频流，`MediaAsset.audioRecordings` 记录流序号、编码、声道与标题（跳过 iPhone 空间音频的重复 APAC 轨）；第 2 条及之后的录音在导入时生成音频预览代理（`rec_*.m4a`）与独立波形。选中音频 clip 后检查器出现「录音来源」下拉框（标题互不重复时显示如 `Camera` / `Lapel`，否则显示「录音 1 / 录音 2」），切换即改 `clip.recording`：预览使用对应录音代理（每素材+录音独立音频槽，解决带声音视频的链接音频此前共用静音 video 槽的问题）、时间线显示该录音波形、FFmpeg 导出用 `0:a:N` 映射所选录音。设置随工程 JSON 保存。
- **双击标题栏缩放（`3b4e01a`）**：双击标题栏空白区域切换最大化/还原；双击按钮、输入框、标签页等控件不触发。CDP 实测窗口 1480×900 → 1920×1050 → 1480×900。
- **窄窗口播放条不再重叠（`9d83b61`）**：播放条用 `ResizeObserver` 取实际宽度，按「总时长 → 示波器 → 变速徽标 → 首尾跳转 → 循环 → 分辨率/帧率 → 逐帧按钮 → 速度」顺序依次折叠（`src/shared/transportFit.ts` 纯函数），时间码、播放、全屏始终保留；循环新增 `Shift+L` 快捷键。实测窗口缩到 1080 宽（播放条 528px）剩余控件不重叠，速度选择仍可见。
- **播放速度（`cb943db`）**：传输栏新增 `0.5× / 1× / 1.25× / 1.5× / 2×` 选择，与 JKL 穿梭相乘；暂停后速度保留，每个标签页独立记忆，新标签/新工程回到 1×。实测 2× 与 0.5× 播放推进及新标签页重置/切回恢复。
- **媒体面板内容随宽度收缩（`16d7ade`）**：媒体列表与卡片补 `min-width:0`、`max-width:100%`、`overflow:hidden`，文件行可收缩换行；拖窄到 190px 时列表无横向溢出（scrollWidth=clientWidth=182，卡片 166px）。
- **坏起点视频修复（`89b43e6`）**：对首包不是关键帧的文件（行车记录仪/分段录制首帧损坏或流中途开始），`ffprobe` 找首个关键帧与文件起点的时间差，生成视频修复代理：用该首个可解码画面冻结填满开头缺口、保持原时长与时间基准；缩略图、胶片条、预览、导出（含倒放）统一使用修复代理，音频仍走原文件/录音代理。对正常文件不触发。实测首帧+导出时长完整、倒放导出成功，修复后缩略图 10KB+ 且预览首帧平均亮度 124（非黑）。
- **验证**：`typecheck` 通过；`vitest` **15 文件 / 46 测试通过**（新增 `tests/upstream1228.test.ts`：速度标签、播放条折叠序列、录音索引、双录音探测/代理/波形、录音 0 与 1 导出响度对比（-17.2 dB vs -91 dB）、坏起点缩略图/正向与倒放导出）；dev 与安装版实测多录音下拉（Camera/Lapel）、切换后预览音频 src 指向 `rec_*.m4a` / 原文件、导出录音 1 静音而录音 0 有声音、坏起点预览与缩略图非黑、安装版 smoke 50 工具。

### 4.7 同步原版 v1.7.2（2026-12-31）

- **适配画幅边缘闪烁（`37034d4`）**：原版修掉了「按素材宽高比近似判断铺满画布」的遮挡剔除与缓冲复用——宽度比画布大 0.4% 左右的片段虽然被当成满幅，实际缩放后仍会露出 1–2 像素行/列，循环播放时会看到缓冲区里的上一帧。Windows 预览合成器本身不裁剪下层轨道，但 ping-pong FBO 在目标缓冲上只绘制片段覆盖区域，露出区域此前是清屏黑（两轨）或上一轮 FBO 内容（三轨以上），并非下层画面。
  - 新增 `src/shared/canvasCoverage.ts` 的 `layerCoversCanvas()`：用解码帧的实际尺寸算出行列缩放，只有四边形在 X/Y 两侧都达到 `1 + 2*|offset|` 才算铺满；不再按比例容差猜测。
  - `WebGLCompositor.drawVisualClip()` 对未铺满的层先用 `blitFramebuffer` 把底层（或已清空的黑底）复制到目标 FBO 再绘制片段，露出的行/列显示下层轨道或黑底；铺满的层仍直接整幅覆盖。
- **验证**：`typecheck` 通过；`vitest` **16 文件 / 49 测试通过**（新增 `tests/upstreamV172.test.ts` 3 测试：完全匹配覆盖、1282×718 / 1276×720 近似匹配不覆盖、缩放+位移覆盖判定）。CDP 实测：1282×718 白片叠 1280×720 蓝底，修复前上下各 1–2 行像素为黑 `[0,0,0,255]`，修复后为蓝 `[0,15,255,255]`；1276×720 白片叠蓝底时左右列显示蓝底；开启循环（`Shift+L`）播放并跨循环采样 118 帧（40ms 间隔），白片出现 21 帧，露边区域全部为底层蓝色，无旧帧/黑边；三轨（蓝→红→窄白）露出区域显示中间层红色 `[255,24,0,255]`；隐藏下层后露出区域回到黑色。安装版 smoke 50 工具，安装包 SHA-256 `f1857d8783fbb6d16603dc666658c2815ec29f3319d5ee22d33cbd542035a0fc`（94,145,954 B）。

### 5. 音频效果

选中音频 clip（或带音轨的视频 clip 的音频部分）：

- **三段 EQ**（`set_eq`，预览与导出同一组频段）：预设 `clearerVoice`（人声清晰）、`backgroundMusic`（背景乐增强）；也可自定义低频 110Hz / 中频 1kHz / 高频 8kHz（-15..15 dB）。
- **响度均衡**（`even_audio_levels`）：按 EBU R128 测每条音频响度并调到同一目标（默认 -16 LUFS，可设 -14 / -23）。
- **人声分离**（`separate_vocals`）：调用本地 Demucs `htdemucs` 拆出 `vocals` / `accompaniment` 两条 wav 并自动导入素材库（需在设置里配置 Demucs Python 环境，详见 `MAGIC-HERMES.md`）。
- **三段均衡器 UI**：选中音频 clip，Inspector **「均衡器 EQ」** 可选预设 `Clearer Voice` / `Background Music` / `Fuller` / `Crisper` / `Phone Call` 或自定义，低/中/高（110Hz / 1kHz / 8kHz）±15 dB，另有 80Hz 以下隆隆声切除开关；与导出和预览同频段。
- **淡入/淡出**：音频 clip 同样支持淡入淡出与淡化曲线。
- **字幕样式**：不选中 clip 时，右侧字幕区块可为整条字幕轨选字体、调字间距、左/中/右对齐、开阴影（强度/模糊/距离）；一键生成或导入 SRT/VTT。

```bash
node scripts/mcp_call.mjs set_eq '{"clip_id":"<audio_clip_id>","preset":"clearerVoice"}'
node scripts/mcp_call.mjs set_eq '{"clip_id":"<audio_clip_id>","preset":"custom","low":2,"mid":-3,"high":-4}'
node scripts/mcp_call.mjs even_audio_levels '{"target_lufs":-16}'
node scripts/mcp_call.mjs separate_vocals '{"asset_id":"<asset_id>"}'
```

### 6. 当前不支持的效果与已知限制（避免误解）

- 没有内置的**动态特效包**：震屏、闪白、故障 glitch、缩放弹跳、老电影颗粒、粒子等目前都没有。
- 没有关键帧动画（缩放/位移是每段静态值）。
- 没有旋转、裁切、遮罩、绿幕抠像；这些在 Roadmap 中。
- **Blend 已知限制**：Hue / Saturation / Color / Luminosity 四种色相类模式在预览全部精确，但 FFmpeg 没有对应 HSL 混合滤镜，导出时按 Normal 处理；Blend 与入场 `wipe` 转场同时使用时导出按普通 wipe 叠加（预览正常）。其余 14 种模式导出与预览同公式（color burn / linear burn 用 0–255 采样表达式实现）。
- **倒放联动音频**：导出用 `areverse` 正确倒放；预览也会播放，首次使用时会用 ffmpeg 把整段音频反转缓存为 WAV（`userData/cache/reversed/`），按倒放片段的时间窗口同步播放并走同一套音量/EQ/电平表。
- **缺失媒体**：媒体库文件消失后会显示红色「媒体离线」标记和「重新定位」按钮，选择新文件后 clip 引用保持、素材 ID 不变，并自动重连同一目录下同名的其它缺失文件。
- **胶片颗粒** 预览用 WebGL 逐帧噪声、导出用 FFmpeg `noise` 滤镜近似；观感对应但像素不逐点一致。
- 需要动态特效的话，可以在本仓库继续开发并接入 MCP（见 `FORK-NOTES.md` 与 `MAGIC-HERMES.md`）。

---

## 功能对照表（Mac 原版 vs Windows 版）

| 模块 | 功能特性 | Mac 原版 (`macos/`) | Windows 版 (`windows/`) | 说明 |
| :--- | :--- | :---: | :---: | :--- |
| **时间轴核心** | 多轨视频/音频（V1..Vn / A1..An）、拖拽覆盖、边缘裁剪 | ✅ | ✅ | 音画联动、轨道隐藏/静音/独奏/锁定 |
| **剪辑工具** | 选择(`V`)、剃刀(`C`)、分割(`Ctrl+K`)、波纹删除(`Shift+Del`)、合缝、音画分离 | ✅ | ✅ | 完整撤销/重做栈、多标签工程、`.editroom.json` |
| **变速与效果** | 恒定变速、分段平滑变速曲线 (`SpeedRamp`)、定格帧、倒放、多选/整组倒放 | ✅ | ✅ | 预览与导出时间积分公式一致；整组倒放镜像重排 |
| **转场与叠加** | `Dissolve` / `Dip to Black` / `Wipe`、文字标题、纯色块、标记与出入点、胶片颗粒、18 种 Blend 混合模式 | ✅ | ✅ | 标题支持系统/导入字体、字间距、斜体、描边、阴影角度；颗粒/混合支持按节复制粘贴与悬停移除 |
| **调色与 LUT** | 8 款内置 Look、`.cube` 3D LUT 导入、5 项基础滑块、3 路色轮 | ✅ | ✅ | 统一烘焙为 `32³` 3D LUT，WebGL2 预览与 FFmpeg 导出像素对齐 |
| **音频与导出** | 立体声 VU 电平表、波形图、多画幅(`16:9`/`9:16`/`1:1`/`4:5`)、`-14/-16/-23 LUFS` | ✅ | ✅ | 自动探测 `NVENC` / `AMF` / `QSV` 硬件加速或 `libx264` |
| **节拍与字幕** | Spectral-flux 节拍/BPM 网格吸附、Whisper 本地转字幕 + `.srt/.vtt` | ✅ | ✅ | 字幕支持字体/字间距/对齐/阴影；支持 `faster-whisper`/`openai-whisper` 或 `whisper-cli.exe` |
| **AI MCP 控轨** | 内置本地 MCP Server（`127.0.0.1:47920/mcp` + Stdio 桥接） | ✅ | ✅ | 提供 **50** 个工具（含画面打标、EQ、响度均衡、人声分离、字体/标题样式、`set_effects`、`remove_range`），支持 HTTP 直连与 `ELECTRON_RUN_AS_NODE` Stdio 桥接 |
| **多语言 UI** | 简体中文 / English 实时切换 | ❌（仅英文） | ✅ | 默认简体中文，针对 Windows 交互优化 |
| **打包分发** | Windows 安装向导与便携目录构建 | DMG (Mac) | ✅ | NSIS 安装包 (`electron-builder`) |
| **Roadmap** | 本地 Apple Intelligence Magic 浮窗、FCPXML 导出、遮罩/绿幕抠像、关键帧推拉镜头 | ✅ | ⏳ 规划中 | 人声分离已在 AINeil 增强分支落地（Demucs）；其余逐步补齐 |

---

## AI Agent 接入 MCP 指南

启动 Editroom 后，本地 MCP Server 默认在后台开启（监听 `http://127.0.0.1:47920/mcp`）。点击顶部栏 **MCP 已就绪** 或 **设置 › AI 与 MCP** 即可一键复制配置。

### 方式一：Streamable HTTP 直连（推荐）

适用于 **Antigravity、Claude Code** 及支持 HTTP MCP 的 Agent（需先打开 Editroom 软件）：

```json
{
  "mcpServers": {
    "editroom": {
      "url": "http://127.0.0.1:47920/mcp"
    }
  }
}
```

### 方式二：命令行 Stdio 桥接

适用于 **Claude Desktop、Codex** 等仅支持 `command` 启动的客户端（未启动软件时调用工具会自动拉起 GUI）：

```json
{
  "mcpServers": {
    "editroom": {
      "command": "C:\\Program Files\\Editroom\\Editroom.exe",
      "args": [
        "C:\\Program Files\\Editroom\\resources\\app.asar\\dist-electron\\electron\\mcpBridge.js"
      ],
      "env": {
        "ELECTRON_RUN_AS_NODE": "1"
      }
    }
  }
}
```
> 若以绿色免安装版或源码目录运行，可在软件内 **设置 › AI 与 MCP** 中直接复制当前运行路径自动填充后的配置。

---

## 源码开发、测试与打包

### 环境要求
- Windows 10 / 11 (x64)
- Node.js 20+
- FFmpeg & ffprobe（在系统 `PATH` 中）

### 常用命令

```powershell
cd windows
npm install

# 启动 Vite 热重载 + Electron 开发模式
npm run dev

# 类型检查与生产构建
npm run typecheck
npm run build

# 运行 Vitest 单元测试与 FFmpeg / MCP 集成测试
npm test

# 打包 Windows NSIS 安装程序（输出至 windows/dist/）
npm run package:win
```

---

## 仓库目录结构

```text
Editroom-Windows/
├── .github/workflows/          # GitHub Actions CI 自动构建与发版工作流
├── macos/                      # 上游 robbietilton/Editroom macOS 原版参考源码
├── windows/                    # Windows 版完整源码
│   ├── electron/               # Electron 主进程、FFmpeg 管线、节拍检测、Whisper、MCP Server & Bridge
│   ├── src/
│   │   ├── shared/             # 工程数据模型、LookMath 色彩引擎、时间轴纯函数、快捷键、i18n 词典
│   │   ├── engine/             # WebGL2 3D LUT 实时合成器与音频电平分析
│   │   ├── store/              # Zustand 状态与撤销/重做栈、MCP 指令桥接
│   │   └── components/         # TitleBar、LibraryView、PreviewView、InspectorView、TimelinePanel 等
│   ├── tests/                  # Vitest 单元测试与 FFmpeg / MCP 端到端集成测试
│   └── package.json
├── CONTRIBUTING.md             # 仓库协作、目录与发版规范
├── LICENSE                     # MIT 开源许可证
└── README.md
```

---

## 引用与致谢

- 原版 macOS 项目：Robbie Tilton — [robbietilton/Editroom](https://github.com/robbietilton/Editroom)（MIT License，© 2026 Wonder Assembly LLC）
- Windows 版上游：liyujinyu — [liyujinyu/Editroom-Windows](https://github.com/liyujinyu/Editroom-Windows)（MIT License，© 2026 liyujinyu & Contributors）—— 本仓库 fork 自该项目
- 本分支：AINeil contributors（MIT License）— [Gitee](https://gitee.com/aineil/editroom-windows) / [GitHub](https://github.com/xsqff-svg/editroom-windows)
- 媒体处理底层：[FFmpeg](https://ffmpeg.org/)（LGPL 2.1+ / GPL，**外部系统依赖，不随安装包分发**）
- 音频分离：[Demucs](https://github.com/facebookresearch/demucs)（MIT，外部 Python 环境调用，不随安装包分发）
- 其余 npm 依赖（Electron / React / TypeScript / FFmpeg-free 等）遵循各自 LICENSE，见 `windows/node_modules/*/LICENSE`

如果你在项目、文章、视频或二次开发中使用、引用或派生了本仓库，请按以下格式保留致谢与来源链接：

```bibtex
@software{editroom_windows_2026,
  title  = {Editroom for Windows},
  author = {liyujinyu and Contributors},
  url    = {https://github.com/liyujinyu/Editroom-Windows},
  note   = {Windows port based on robbietilton/Editroom (MIT License)},
  year   = {2026}
}
```

本分支引用：

```bibtex
@software{editroom_windows_ai_2026,
  title  = {Editroom for Windows (AI 自动剪辑增强分支)},
  author = {AINeil contributors},
  url    = {https://gitee.com/aineil/editroom-windows},
  note   = {Fork of liyujinyu/Editroom-Windows, Windows port of robbietilton/Editroom; MIT License},
  year   = {2026}
}
```

或在文字说明中标注（逐级保留来源）：
> 基于开源项目 [Editroom-Windows](https://github.com/liyujinyu/Editroom-Windows)（复刻自 [robbietilton/Editroom](https://github.com/robbietilton/Editroom)，MIT 协议）的 AINeil 增强分支，MIT 协议。

---

## English Summary

**Editroom for Windows** is an open-source Windows port of [robbietilton/Editroom](https://github.com/robbietilton/Editroom) (MIT), built with **Electron, React, TypeScript, WebGL2, and FFmpeg**.

- Both the original macOS reference (`macos/`) and the full Windows implementation (`windows/`) are included in this repository.
- Features multi-track timeline editing, real-time 32³ 3D LUT color grading (`.cube` + 8 built-in looks), speed ramps, beat detection & beat-snap, Whisper / SRT captions, loudness-normalized FFmpeg export (`-14` / `-16` / `-23` LUFS), bilingual UI (`简体中文` default / `English`), and a built-in **45-tool MCP Server** (`http://127.0.0.1:47920/mcp` and `ELECTRON_RUN_AS_NODE=1` stdio bridge).
- AINeil fork additions: vision content tagging (`tag_media`), content search, 3-band clip EQ (`set_eq`), EBU R128 loudness balancing (`even_audio_levels`), Demucs vocal separation (`separate_vocals`), dependency doctor, and AI-edited demo reels.
- Provenance: original macOS [robbietilton/Editroom](https://github.com/robbietilton/Editroom) (MIT) → Windows port [liyujinyu/Editroom-Windows](https://github.com/liyujinyu/Editroom-Windows) (MIT) → this fork (MIT).
- Download the installer from [aineil.top](https://aineil.top/downloads/Editroom-Windows-Setup-1.0.0.exe) / [Gitee Releases](https://gitee.com/aineil/editroom-windows/releases) or build from source in `windows/`.

---

## 演示片（AI 自动剪辑，全部由 Editroom MCP 驱动）

素材为 MiniMax-H3 生成的测试片段（`G:	ela\output`），剪辑指令由 AI 通过 Editroom 内置 MCP 下发——时间线、转场、标题、EQ、响度均衡、导出全部自动完成，没有手工拖时间线。

| 片子 | 时长 | 内容 | 文件 |
| :--- | :---: | :--- | :--- |
| 综合演示 | 19.2s | 竹林仙侠开场 → wipe 转场 → 武侠对决 → dissolve → 片尾 | [`magic-demo/showcase/showcase_all_web.mp4`](./magic-demo/showcase/showcase_all_web.mp4) |
| 竹林仙侠 | 10.1s | 单段素材 + 轻微对比/饱和 + 标题 + 响度均衡 | [`magic-demo/showcase/showcase_spell_web.mp4`](./magic-demo/showcase/showcase_spell_web.mp4) |
| 武侠对决 | 14.4s | 三段素材、wipe + dissolve 转场、首尾双标题 | [`magic-demo/showcase/showcase_fight_web.mp4`](./magic-demo/showcase/showcase_fight_web.mp4) |
| 过程实录（屏幕录像） | 56.9s | Hermes 通过 MCP 自动控制 Editroom 剪辑的全过程（含每一步工具调用字幕） | [`magic-demo/showcase/showcase_process.mp4`](./magic-demo/showcase/showcase_process.mp4) |

![综合演示海报](./magic-demo/showcase/poster_all.jpg)

### 本分支新增 MCP 工具速查

| 工具 | 作用 | 例子 |
| :--- | :--- | :--- |
| `tag_media` | 用视觉模型（本地 llama-server 或任意 OpenAI 兼容端点）给图片/视频打 15–30 个中英内容标签，写入素材 `contentTags` | `tag_media {"force":true}` |
| `search_media` | 按文件名 + 备注 + **画面内容标签**搜索素材 | `search_media {"shows":"竹林"}` |
| `set_eq` | clip 级 3 段 EQ（110Hz / 1kHz / 8kHz，含 `clearerVoice` / `backgroundMusic` 预设），预览与导出一致 | `set_eq {"clip_id":"…","preset":"clearerVoice"}` |
| `even_audio_levels` | 逐音频 clip 测 EBU R128 LUFS 并补 gain 到目标值 | `even_audio_levels {"target_lufs":-16}` |
| `separate_vocals` | Demucs (`htdemucs`) 人声/伴奏分离，产物自动入库 | `separate_vocals {"asset_id":"…"}` |

完整 50 工具与调用示例见 [`MAGIC-HERMES.md`](./MAGIC-HERMES.md)；里程碑与验证记录见 [`FORK-NOTES.md`](./FORK-NOTES.md)。

