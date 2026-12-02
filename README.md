# 网站：[https://ai.t8star.org](https://ai.t8star.org/register?aff=dP7j)
# 致谢企鹅-企鹅的在线画布：[https://art.pebbling.cn](https://art.pebbling.cn/?invite=T8STAR)
# Online workflow overseas：
https://www.runninghub.ai/?inviteCode=rh-v1121
# 在线工作流国内版：
https://www.runninghub.cn/?inviteCode=rh-v1121
# 👋🏻 Welcome to Zhenzhen

<img src="https://github.com/T8mars/Comfyui-zhenzhen/blob/main/pic/1.png" width="30%" alt="My favorite girl">
My favorite girl Go YounJung
# 争争的无限画布 · HZ-WirelessCanvas

> AI 节点画布工作流工具 · Web + Electron 桌面端｜v2.1.49
>
> GitHub：<https://github.com/huzheng0419/HZ-WirelessCanvas>

一个面向 AI 创作的 **节点式画布**：拖拽节点、连线编排、生成图像 / 视频 / 音频、调用 LLM、串接 RunningHub 工作流，叠加批量执行、智能对齐、打组、主题模板与终端日志。Web 浏览器和桌面端均可使用。

![status](https://img.shields.io/badge/version-v2.1.49-brightgreen) ![node](https://img.shields.io/badge/node-%E2%89%A518-blue) ![react](https://img.shields.io/badge/react-19-61dafb) ![electron](https://img.shields.io/badge/electron-33-47848f) ![license](https://img.shields.io/badge/license-MIT-yellow)

---

## 🧑‍💼 维护者 & 版本

| 项 | 值 |
|---|---|
| 项目 | HZ-WirelessCanvas（争争的无限画布） |
| 当前版本 | `v2.1.49` |
| 维护者 | `HZ`（GitHub [huzheng0419](https://github.com/huzheng0419)）· 主作者署名 [T8mars](https://github.com/T8mars) |
| 授权 | MIT |

## 📝 版本与迭代日志（Changelog）

> 完整逐版说明见 [`release-notes/`](./release-notes/)；版本号以 [`package.json`](./package.json) 为准。

| 版本 | 摘要 |
|---|---|
| **v2.1.49**（当前） | Agent 面板支持切换 Codex、豆包和 WorkBuddy CLI 账号 |
| **v2.1.48** | 修复豆包二维码在 Windows 临时目录时无法显示、智能体多图发送和截帧节点拖动问题 |
| **v2.1.47**（本地构建） | 修复智能体附带图片或视频时消息无法发送的问题 |
| **v2.1.46** | 修复 Windows 临时目录配置不一致时无法显示豆包登录二维码的问题 |
| **v2.1.45** | 修复视频输出节点的播放按钮偏移，加入 Windows 豆包和 WorkBuddy 一键登录 |
| **v2.1.43** | 浏览器模式的本地服务窗口支持检查、下载和安装更新 |
| v2.1.42 | 修复 Fluent 主题下画布遮住桌面更新面板的问题 |
| v2.1.41 | 改善 Prompt 编辑、空白行处理和 `@` 素材引用 |
| v2.1.40 | 顶栏「检查更新」点击后直接检查并显示结果 |
| v2.1.39 | 聊天智能体内置 SD2.5V5，多素材上传预览显示各文件名 |
| v2.1.38 | 修复「输出素材」节点的单视频轻量预览 |
| v2.1.37 | 同步版本号，使用当前代码重新构建 Windows 安装程序 |
| v2.1.36 | 同步版本号，使用当前代码重新构建 Windows 安装程序 |
| v2.1.35 | 同步版本号，使用当前代码重新构建 Windows 安装程序 |
| v2.1.34 | 更新版本号并重新打包 Windows 安装程序 |
| v2.1.33 | Electron 安装包、加密后端和运行时归档同步 |
| v2.1.30 | 更新版本并重新打包 Windows 安装程序 |
| **v2.1.26** | 电影感生成在 LLM 余额或额度不足时自动切换已启用的备用 LLM |
| **v2.1.25** | 天翼云 OBS 私域素材链路与验证；电影感 Skill 集成；LLM 空响应和节点渲染稳定性修复；主题持久化与 API 设置交互修复 |
| v2.1.19 | xixiapi 视频 payload 统一与 Seedance 修复；Volcengine TOS 素材上传；自定义 LLM / Agent 模型；ImageV3 节点尺寸锁定；新增 xixiapi / volcengine / prompt / 视频等测试 |
| v2.1.13 | 导演台分镜生图按提示词自动匹配项目资产（角色/场景/道具），命中的资产作为参考图自动带入生图 |
| v2.1.12 | 发布版本号提升与打包状态同步 |
| v2.1.11 | SD2.0 / SD2.5 高级来源默认火山引擎，可切换通用 / 火山 / xixiapi；修复 xixiapi 视频结果取回 |
| v2.1.10 | 顶部常驻「检查更新」入口；不支持应用内更新时提示下载完整安装包 |
| v2.1.9 | SD2.0 / SD2.5 默认显示 xixiapi 中转站；修正 Seedance 2.0/2.5 分组避免 HTTP 503；通用 / LLM / 智能体 BaseUrl 可留空 |
| v2.1.8 | SD2.0 / SD2.5 移除随机种子输入；修复侧边栏改名收缩；确认安装包创建桌面快捷方式与一机一码本地激活 |
| v2.1.7 | 默认画布打磨 |
| v2.1.6 | 本版本线起点（内部初始发布） |
| v2.1.0 | 提示词模板媒体套件 + Remote ComfyUI 高危开关 + Web / 后端 Docker 部署（source-only 发布） |

> 更早的 v1.9.x / v2.0.x 明细见 [`release-notes/`](./release-notes/)。

---

## 📺 基础功能教程

从 0 到 1 上手，推荐初次使用者先过一遍视频教程了解整体节点拖拽、连线、API Key 配置、批量运行、组合与终端日志等核心能力：

| 平台 | 链接 |
|---|---|
| 🅱️ B 站教程 | <https://www.bilibili.com/video/BV18sG76AE9Y/> |
| ▶️ Youtube 教程 | <https://www.youtube.com/watch?v=V8oCBhemmCQ> |

> 如果你是首次上手，建议先跳转视频看一遍再动手，可避免在 API Key / 节点连线语义 / 模型选择上走弯路。

---

## ✨ 功能亮点

- 🎨 **50 个节点**，覆盖文本 / 图像 / 视频 / 音频 / LLM / RunningHub / ComfyUI / 3D / 工具 / 辅助 / 工具箱 / 输出预览 / 上传素材 / 素材集
- 🧺 **画布级批量导入 + 素材合集打散**：上传节点支持一次选择多张图 / 多个视频 / 多段音频；也可直接把剪贴板或文件拖到画布，同类型多素材自动形成合集，上传和输出合集都可一键打散为多个独立素材节点
- 👁️ **上传 / 输出图像原图悬停预览**（v1.8.7）：上传素材与输出素材的图像卡片在 hover 时显示小眼睛按钮，鼠标停在按钮上可按 100% 原尺寸预览，超出视口时自动等比收进可见区域，输出素材入口位于图像对比按钮下方
- 🧾 **提示词模板库媒体套件**（v2.1.0）：图像 / 视频 / 音频 / 文本素材可从节点右键直接保存到提示词模板库，连同原 Prompt、标题、标签和配套媒体一起沉淀；模板库预览采用懒加载，图像缩略图 hover 可点小眼睛 100% 查看，避免大量模板一次性加载卡顿
- 🧹 **生成节点上游素材单项排除**（v1.8.8）：图像 / 视频 / SD2.0 / 音频 / LLM / RunningHub / RH 工具节点的上游素材缩略图右下角可点 X，从当前节点排除单个传入素材但不切断连线，并可用“恢复N”一键恢复
- 🗂️ **素材集节点 + 资源库整套复用**：可把同类型文本 / 图像 / 视频 / 音频合并为素材集，支持拖拽排序、反转 / 文件名 / 随机排序、导入素材集 / 导出素材集、保存到资源库、从资源库整套插入画布；未选中节点时按 `R` 可快速打开 / 关闭资源库
- 🚚 **跨画布节点 / 素材发送 + Eagle 本地入库**：框选多个带连线节点可用“节点片段”发送到其他画布并保留内部连线；上传素材、输出素材或素材集仍支持智能保持 / 合并素材集 / 上传素材 / 拆分上传 / 输出素材，发送弹窗提供最近画布、发送历史和重复素材提示，发送后可自动切换并定位到新内容，资源库素材也可一键发送，Eagle 入库仅允许本机 localhost 接口
- 🔢 **画布 NodeID 快速连线 / 查找**（v1.8.9）：每个画布内节点都会显示独立递增的 `NodeID`，删除不回退；角标按真实可见节点卡片右上角锚定，避免因节点外层测量框变化漂离节点；拖线菜单顶部可用“发送到ID”输入编号自动连线，顶部工具栏可按 ID 查找并居中定位节点，复制 / 发送 / 导入到其他画布时按目标画布继续编号
- ⌨️ **自定义快捷键设置**（v1.9.1）：顶部工具栏 `?` 打开快捷键设置，可录制组合键、清空单项、单项 / 全部恢复默认；撤销、重做、复制粘贴、打组、画布定位、资源库和连线导航都走统一配置并本地持久化，冲突与浏览器保留键会即时提示
- 🔔 **任务完成提示音**：顶部工具条可独立开关，默认开启；图像 / 视频 / SD2.0 / 音频 / LLM 任务成功完成后播放轻提示音，5 秒内最多响一次，和主题音乐通道分开，主题音乐静音时仍可提示
- 📁 **跨平台本地路径默认值**：Windows 继续默认 `D:\zhenzhen`，macOS / Linux 默认 `~/zhenzhen`；旧版非 Windows 配置若仍是硬编码默认值会自动迁移，自定义路径不会被覆盖
- 🏷️ **生成提示词 @ 素材提及 + 大编辑器**：图像 / 视频 / SD2.0 / 音频 / LLM / RunningHub / RH 钱包应用 / RH 超市文本参数可输入 `@` 选择当前上游素材，输入框内显示统一对齐的小预览 chip。图像、视频、音频共用连续媒体编号，例如三张图、两段视频、一段音频为 `@image1 @image2 @image3 @video4 @video5 @audio6`；聚焦提示词框按 `Alt+Enter` 或点击放大按钮可打开全局大编辑器，`Ctrl+Enter` 完成、`Esc` 取消。
- 🏅 **主题成就与有效时长**：按主题记录有效使用时长、特色节点事件、资源保存与工作流保存，解锁勋章和影片馆占位奖励；奖励影片素材未提供前会显示“待解锁 / 影片素材待提供”，不写入提示词、短链、Cookie 或资源 URL 等敏感内容。
- 🧰 **ComfyUI / RH 工具箱 / 云上传增强**：ComfyUI 内置基础文生图样例和导入检查清单，后端把缺模型、缺节点、未启动、workflow 校验失败等错误转成可执行提示；默认只允许本机 ComfyUI，可信远端可通过单实例高危开关或 `T8_COMFYUI_ALLOW_REMOTE=1` 开启；RH 工具箱生成图像 / 视频 / 文本 / 音频快捷接入位；COS / OSS 上传失败会返回签名、权限、Bucket / Region、网络等结构化排查建议。
- 📝 **文本节点自由缩放**：文本节点四角拖拽可独立调整宽高，输出端口固定贴合右侧中点，并在尺寸变化后刷新 ReactFlow internals，避免连线和端口脱离
- 🔗 **RH 文本 NodeID 绑定**（v1.9.0）：文本节点可填写 RH 节点序号，RunningHub / RH 钱包应用 / RH 超市会按应用参数里的 RH nodeId 自动匹配上游文本；节点内也能手动选择绑定文本，冲突和错误序号会保留清晰状态提示
- 🧩 **xyflow 12** 画布引擎：缩放、平移、连线、迷你地图、控制条、SPA 兜底
- 📐 **对齐 / 整理防堆叠**（v1.9.6）：框选多个节点后使用左 / 中 / 右 / 上 / 中 / 下对齐时，会在节点原本同排或同列重叠严重的情况下自动沿垂直或水平轴排开；等距分布在空间不足时会扩展排布，混选组框时只整理普通节点，避免节点直接叠成一摞
- 🧭 **一键整理画布**：按连线依赖从左到右自动排版，上游节点永远在下游节点左侧；无连线的独立节点按素材在左、生成居中、输出在右归类，组框成员随依赖重排、组框自动重新包围。可通过智能体对话或 MCP `canvas_tidy_layout` 触发，只移动位置、不删除不生成，规则见 [`docs/canvas-tidy-layout.md`](docs/canvas-tidy-layout.md)
- 🔑 **四套独立 API Key 隔离**：贞贞工坊 / RunningHub / RH 钱包应用 / LLM —— 全部经后端代理脱敏，前端永远拿不到明文
- 📈 **一键批量运行**：Kahn 拓扑排序串行触发可执行节点，进度可视化，支持中断
- 🖼️ **图像编辑模态·五模式**：裁剪 / 蒙版 / 笔刷 / 网格 / 组合；非组合模式会按弹窗舞台真实可视尺寸完整显示原图，避免双击上传 / 输出素材编辑时上下被工具栏遮住；组合模式支持多图层拖拽 / 4 角同比缩放 + Shift 自由比例 + Alt 中心缩放 + 旋转 15° 吸附 + 50 深独立撤销栈
- ✂️ **宫格剪裁去缝预览**：独立宫格剪裁节点支持 gap 去缝、常用宫格预设、指定序号导出、输出顺序和上游合集批量拆分；批量拆分兼容上传多图与资源库素材集，并在节点内直接预览切线与被裁掉的缝隙区域
- 🧱 **宫格编辑拼版节点**（v1.9.2）：工具节点新增宫格编辑，可接收上游图像或本地上传，按 2×2 / 3×3 / 3×4 / 4×3 / 1×4 / 4×1 与自定义宽高生成分镜拼版图；支持 adaptive 完整显示、拖拽排序、单格删除、序号叠加、字幕条、单格字幕输入、拆分输出和 `/api/image/grid-compose` 生成 PNG
- 🎬 **电影感组合器**：电影感节点支持成片风格、镜头、光影、调色、质感各 50 项，带中英文 prompt、强度控制、收藏复用、JSON 导入/导出和一键运行输出
- 🎥 **视频运镜组合器**：视频运镜节点支持成片场景、运镜动作、路径、节奏、稳定和主体约束各 50 项，带可响应 50 项动作 / 50 项路径的路线示意、中英文 prompt、收藏复用、JSON 导入/导出和一键运行输出
- 🌐 **3D 全景节点**：新增 3D 分类与全景预览节点，使用项目依赖按需加载 Three.js，支持全景贴图拖拽旋转、FOV、缩放、比例控制和当前视角导出；图片预览采用 lazy loading 与 async decoding，降低大画布首屏压力
- 🔗 **聚合解析节点**：工具箱新增聚合解析，基于 ParseHub bridge 支持 17+ 社媒分享短链 / 分享码解析，前端强制合规确认，后端同样校验 `acceptedCompliance`；默认保存到本地输出目录，远端地址解析作为高级模式保留，避免平台临时 CDN 链接直接打开 403
- 🧍‍♂️ **姿势大师**：支持 100 种常用姿势、多人骨架、MediaPipe 识别、手部控制、A/B 关键帧、姿势库、批量分镜，并可在节点内切换线稿 / OpenPose / COCO 预览与运行输出；OpenPose/COCO keypoints JSON 可单独导出给 ComfyUI / ControlNet 复用
- 🧪 **Grok Image / Sora2 FAL / Grok Video FAL / 即梦 CLI Seedance**：图像节点新增 Grok Image TAB；视频节点模型类型默认 `Grok Video → Veo → Sora2`，Veo 分类默认 `veo-omni-10s`，Grok Video TAB 默认 `Grok Video 1.5 (FAL)`，图像传入默认 base64，最多 1 张参考图且不发送比例参数；选择即梦 CLI Seedance 时支持 9 张图像、3 个视频、3 段音频参考，旧版 Grok FAL / Sora2 FAL 仍保留兼容入口
- 🧾 **文本分割二版**：文本分割节点支持段落 / 行 / 自定义分隔 / Markdown / 序号 / 智能分镜 / 正则高级 / 字数切块；按段落严格以至少一个空行切段，按行才逐行切分，内置模式说明、中文输入稳定编辑、双列预览布局、分段收藏、JSON 导入导出，并一键创建前置文本循环器链路；循环器执行完成后可自动打散为多个文本节点
- 🖌️ **图层画板节点**（v1.9.0 增强）：工具分类开放画板节点，支持 16:9 / 9:16 等画布比例、空白图层、图层组折叠、可见 / 锁定状态、载入上游或本地图片、手绘 / 文字 / 图形 / 箭头、缩放旋转、套索 / 钢笔非破坏式抠图、放大编辑窗口、导入导出画板 JSON 与运行输出 PNG；放大窗口复用完整图层面板并按设备像素比重绘，避免图片被低清预览二次放大
- 🔑 **分类独立 API Key 可选 · 默认折叠**（v1.2.6）：gpt-image / nano-banana / mj / veo / grok / seedance / suno 七个分类 Key 未填自动 fallback 贞贞通用 Key，新手默认折叠不被干扰
- 🧭 **扩展 API 平台高级入口**（v1.9.5 强化）：API 设置页默认折叠的「扩展 API 平台【高级/可选】」可配置 OpenAI 兼容、ModelScope、火山引擎、ComfyUI、即梦 CLI；ModelScope 图像生成新增 LoRA 管理与节点内多选，默认带 Infinite-Canvas 同步的 LoRA 列表，LLM 继续走稳定 `/v1/chat/completions`，火山 / ModelScope 会自动合并默认模型列表，即梦 CLI 支持只返回 submit_id 后继续查询下载图像 / 视频；ComfyUI 字段映射会清理非 fixed 的旧 value，保证 Prompt、上游图片、宽高等运行时输入真正生效
- 🧽 **去AI水印辅助节点**（已适配上游 0.8.9）：桥接 `wiltodelta/remove-ai-watermarks`，支持 Gemini / 豆包 / 即梦等可见水印识别去除、框选擦除（cv2 / LaMA）、来源自适应隐形水印、ControlNet 结构保留、可选 GFPGAN 脸部修复、AI 元数据检查 / 清理和来源鉴别
- 🧲 **智能对齐辅助线 + snap-to-grid**：拖动时检测同列 / 同行 / 居中对齐并弱吸附
- 📦 **GroupBox 打组**：框选 ≥2 节点一键套色框容器，可拖拽联动、整体执行、12 色调色板
- 🖱️ **右键画布快速添加节点**：菜单列出 7 个高频节点（upload / text / image / video / seedance / audio / llm）
- 🎯 **框选自动菜单**：≥2 节点框选后自动弹出操作面板（组执行 / 复制 / 快复制 / 删除 / 打组）
- ⏪ **Undo / Redo / 复制粘贴 / 导入导出 / 工作流模板** 完整画布交互
- 🌗 **主题模板系统**：科技风 / 像素糖果风 / OP 风格 / RH 风格 / 火影忍者风格 / EVA 风格 / 幽游白书风格 / 灌篮高手风格 / 足球小将风格 / 七龙珠风格十套内置模板，支持浅色 / 深色、导入导出、编辑保存、自定义路径与默认静音主题音乐；灌篮高手风格提供木地板球场、计分牌节点、传球弧线和战术板 MiniMap，足球小将风格提供绿茵球场与传球连线，七龙珠风格提供胶囊设备面板、神龙雷达画布与气功波连线
- 🧭 **主题悬浮控件统一**：小图标按钮使用固定语义类，避免 OP / 像素等强风格按钮膨胀；火影小地图、控制条和音乐按钮对齐到与 RH 一致的底部悬浮体验
- 🎭 **公开主题设计规范**：见 [`docs/theme-design-guide.md`](docs/theme-design-guide.md)，用户可按规范制作、导入和分享更好看的主题画布
- 🖥️ **终端日志面板**：底部抽屉式实时日志，对齐主项目 logBus 协议
- 🛡️ **防空数据覆盖**：双层防护（前端 + 后端）保护已保存画布数据
---

## 🧷 MCP 严格素材引用

Agent 需要保证参考素材、提示词 token 和画布上游节点一一对应时，使用 `canvas_prepare_video.references`，不要使用模糊的整批自动追加。

```json
{
  "canvasId": "当前画布ID",
  "promptTemplate": "陈默在客厅。人物参考 {{ref:character_陈默_正面_v001}}，空间参考 {{ref:scene_客厅_全景_v001}}，动作参考 {{ref:motion_走路_v001}}，声音参考 {{ref:voice_陈默_v001}}。",
  "references": [
    {"kind": "image", "sourceNodeId": "upload-chen", "assetId": "character_陈默_正面_v001", "referenceKey": "character_陈默_正面_v001", "role": "陈默身份"},
    {"kind": "image", "sourceNodeId": "upload-room", "assetId": "scene_客厅_全景_v001", "referenceKey": "scene_客厅_全景_v001", "role": "客厅空间"},
    {"kind": "video", "sourceNodeId": "upload-motion", "assetId": "motion_走路_v001", "referenceKey": "motion_走路_v001", "role": "动作参考"},
    {"kind": "audio", "sourceNodeId": "upload-voice", "assetId": "voice_陈默_v001", "referenceKey": "voice_陈默_v001", "role": "声音参考"}
  ],
  "autoRun": false
}
```

严格模式会执行以下检查：

- 推荐使用`promptTemplate`和`{{ref:资产ID}}`，MCP按references顺序生成最终数字token。
- `{{ref:资产ID}}`由Agent根据资产清单中的角色、文件名和用途选择；MCP负责校验和生成token，不猜测自然语言中的“陈默”应该对应哪张图。
- 无法确定用户原有`@image1`具体指哪个资产时，Agent必须报告歧义，不能猜一个素材继续执行。
- 严格模式默认拒绝只含手写数字token的`prompt`。只有人工确认映射完全正确时，才能显式设置`allowNumericPrompt: true`。
- `promptTemplate`内出现手写`@image1/@video1/@audio1`会拒绝，避免沿用错误的旧数字。
- 每个reference的稳定占位符必须进入模板；未知占位符和未使用reference会被拒绝。
- 媒体编号跨类型连续。三张图、两段视频、一段音频必须是 `@image1 @image2 @image3 @video4 @video5 @audio6`。
- 提示词缺少 token、存在额外 token 或 token 类型不符时，任务被拒绝。
- references 中的每个素材都必须出现在提示词中。
- 视频节点的上游只能连接本次 references 指定的素材。
- 每个上游素材节点只能包含一个图像或一段视频/音频；含多素材的节点不能用于严格模式。
- 严格模式容量与 SD2.5 对齐：图像 30、视频 10、音频 10。
- 创建后会读回 `promptMentions`、上游媒体和连线，校验一致后才允许运行。

每个可复用资产建议使用独立上传节点，并在节点 data 中保存稳定字段：

```text
label       素材｜character_陈默_正面_v001
assetId     character_陈默_正面_v001
assetRole   陈默身份、发型和深蓝西装
assetSha256 图片内容指纹
```

文件夹不能作为一个参数直接导入。调用方先扫描目录和资产清单，再逐个导入缺失资产；已有资产通过 `assetId`、`sourceNodeId` 或素材 URL 复用。

已有画布、素材集或需求不确定时，先调用 `canvas_validate_workflow`。严格视频节点存在未引用素材、悬空 token 或多素材上游节点时，校验返回错误。

`canvas_get_outputs` 现在会返回首尾帧节点的 `firstFrameUrl`、`lastFrameUrl`。需要指定第 5 秒等精确时间截图时，可使用画布自带 FFmpeg，或等待后续 MCP 原生截帧工具。

兼容保护：即使用户仍传旧`images`参数，只要提示词包含数字媒体token，MCP也会自动进入严格校验流程，不能绕过素材一一对应检查。

### 高清锚点修复

这里的首尾帧指每个正式组首镜和末镜的关键画面。三组5+5+3镜分别使用镜头1/5、6/10、11/13作为组首尾锚点。相邻组使用两张不同锚点图，再做连续性校验。

低分辨率小样截图不能直接作为720p或1080p正式视频的首尾帧。先使用严格图像生成修复成2K：

```json
{
  "canvasId": "当前画布ID",
  "promptTemplate": "以 {{ref:frame_S15_start_lowres}} 为构图和姿态锚点。左侧人物陈默参考 {{ref:character_陈默_正面_西装_v001}}，右侧人物苏曼参考 {{ref:character_苏曼_正面_开衫_v001}}，场景参考 {{ref:scene_客厅_夜晚全景_v001}}。不得新增人物，不得交换左右位置，保持服装、动作和道具归属。",
  "references": [
    {"kind":"image","assetId":"frame_S15_start_lowres","referenceKey":"frame_S15_start_lowres"},
    {"kind":"image","assetId":"character_陈默_正面_西装_v001","referenceKey":"character_陈默_正面_西装_v001"},
    {"kind":"image","assetId":"character_苏曼_正面_开衫_v001","referenceKey":"character_苏曼_正面_开衫_v001"},
    {"kind":"image","assetId":"scene_客厅_夜晚全景_v001","referenceKey":"scene_客厅_夜晚全景_v001"}
  ],
  "sizeLevel": "2K",
  "aspectRatio": "16:9",
  "imageNodeType": "image-v4",
  "autoRun": false
}
```

调用工具为`canvas_prepare_image`。修复结果必须先核对人物数量、左右位置、脸、发型、服装、动作、场景、道具和构图。通过后才能作为正式视频的`first_frame`或`last_frame`。

正式视频references使用：

```text
providerRole=first_frame  高清首帧
providerRole=last_frame   高清尾帧
providerRole=reference    其他角色/场景/道具
```

低清截图只控制构图和姿态，角色资产负责身份。生成2K后确定性缩放到1280×720或1920×1080。

---

## 🚀 快速开始

### 环境要求

- **Node.js ≥ 18**
- Windows / macOS / Linux 浏览器（推荐 Chromium 内核）

### 安装

```bash
git clone https://github.com/huzheng0419/HZ-WirelessCanvas.git
cd HZ-WirelessCanvas
npm install
cd backend && npm install && cd ..
```

### 启动开发模式

```bash
npm run dev
```

`concurrently` 会同时拉起：

- 后端：<http://127.0.0.1:18766>
- 前端：<http://127.0.0.1:11422>

浏览器自动打开前端地址即可使用。Windows 下也可以双击 `start-dev.bat` 一键启动。

### 配置 API Key

首次进入点击右上角 ⚙️ 打开设置弹窗，按需填入：

| Key | 用途 | 默认 BaseUrl |
|---|---|---|
| 贞贞工坊 API Key | image / video / audio | `https://ai.t8star.org` |
| LLM 独立 API Key | llm / vision（额度隔离） | OpenAI 兼容协议任意上游 |
| RunningHub API Key | RunningHub 个人工作流 | `https://www.runninghub.cn` |
| RH 钱包应用 APIKEY | RH 企业级共享 APIKEY（钱包应用专用） | `https://www.runninghub.cn` |
| 扩展平台 API Key / Token | OpenAI 兼容、ModelScope、火山引擎、即梦 CLI 等高级来源 | 在「扩展 API 平台【高级/可选】」里按平台填写 Base URL / Token / AK/SK / CLI 路径 |
| ComfyUI | ComfyUI 工作流、ComfyUI 超市、ComfyUI 应用制作工具 | 默认 `http://127.0.0.1:8188`，需先启动 ComfyUI |

传统 Key、扩展平台密钥和 ComfyUI 配置都会保存到 `data/settings.json`；前端 GET 接口仅返回 `****xxxx` 脱敏值或可用状态，明文仅供后端代理本地使用，永不泄露。ComfyUI 默认只允许连接本机 `localhost / 127.0.0.1` 服务；如需接入其他可信地址，可以在 API 设置里为该 ComfyUI 配置开启“允许远端地址”高危开关，也可以在后端运行环境中设置 `T8_COMFYUI_ALLOW_REMOTE=1`。随附的 Docker Compose 部署已启用该变量，便于容器后端连接其他主机或容器中的 ComfyUI。

> **不需要全部配置**：只填需要使用的那一类即可，其它节点会在运行时友好提示「未配置 XXX API Key」。

---

## 🐳 Docker 部署（Web + 后端）

Docker 部署只运行 Web 前端和 Express 后端，不包含 Electron 桌面端。默认对外暴露 `18766` 端口，数据保存在挂载的 `userdata` 目录。

```bash
docker compose up -d --build
```

启动后访问：

- Web：<http://127.0.0.1:18766>
- 健康检查：<http://127.0.0.1:18766/api/status>

随附的 `docker-compose.yml` 已启用远端 ComfyUI 访问，便于容器内后端连接其他主机或容器中的 ComfyUI：

```yml
T8_COMFYUI_ALLOW_REMOTE: "1"
```

注意：Docker 容器里的 `localhost` 指容器自身，不是宿主机。ComfyUI 地址必须从容器网络视角可访问；如需连接宿主机或其他网络中的 ComfyUI，请填写容器能访问到的地址，并只在可信网络中开启远端访问。不需要全局远端 ComfyUI 时，可移除或设为 `T8_COMFYUI_ALLOW_REMOTE: "0"`，再在 API 设置里按单个 ComfyUI 配置手动开启高危开关。

致谢：感谢 [@fm9394](https://github.com/fm9394) 在 [PR #11](https://github.com/T8mars/T8-penguin-canvas/pull/11) 中提供 Remote ComfyUI 与 Docker 部署方向。本版在保留默认本机安全策略的基础上，将远端访问收口为显式高危开关，并补齐 Web + 后端 Docker 部署说明。

---

## 🧱 技术栈

| 层 | 技术 |
|---|---|
| 前端框架 | React 19 · TypeScript 5 · Vite 6 |
| 样式 | Tailwind CSS 3 · CSS Modules · 主题模板（科技风 / 像素糖果风 / OP 风格 / RH 风格 / 火影忍者风格 / EVA 风格 / 幽游白书风格 / 灌篮高手风格 / 足球小将风格 / 七龙珠风格） |
| 画布引擎 | @xyflow/react 12 · zustand 5 · lucide-react |
| 后端 | Node.js · Express · sharp（图像处理） · multer（上传） |
| 桌面端 | Electron 33 |
| AI 上游 | 贞贞工坊（图像/视频/Suno）· RunningHub · 任意 OpenAI 兼容 LLM |

---

## 📁 目录结构

```
T8-penguin-canvas/
├── backend/                 # Express 后端（端口 18766）
│   └── src/
│       ├── server.js        # 入口，挂载 5 类路由 + SPA 兜底
│       ├── config.js        # 端口 / 目录 / 上游 baseUrl
│       └── routes/          # canvas / settings / files / imageOps / proxy
├── src/                     # 前端
│   ├── App.tsx              # 三栏布局 + 状态栏
│   ├── components/
│   │   ├── Canvas.tsx       # 画布主体 + 批量运行 + 对齐辅助 + GroupBox
│   │   ├── CanvasToolbar.tsx
│   │   ├── TerminalPanel.tsx
│   │   ├── CanvasManager.tsx
│   │   ├── Sidebar.tsx
│   │   ├── ApiSettings.tsx
│   │   └── nodes/           # 节点组件
│   ├── stores/              # canvas / apiKeys / theme / runBus / logs
│   ├── hooks/               # useCanvasHistory / useRunTrigger
│   ├── services/            # api / generation / imageOps
│   ├── config/              # nodeRegistry / canvasTemplates / portTypes
│   ├── providers/           # 模型注册表
│   ├── utils/               # topologicalSort / wheelBlock
│   └── types/canvas.ts
├── electron/                # 桌面端主进程与 preload
│   ├── main.cjs             # 主进程 + 后端拉起 + IPC
│   └── preload.cjs          # IPC 桥接
├── features.json            # 节点防丢失锁 + 接口快照
├── skill.md                 # 本地私有手册（不提交 GitHub）
├── vite.config.ts           # 前端 11422 + /api → 18766 代理
├── start-dev.bat            # Windows 一键启动
└── package.json
```

详细字段见本地私有 `skill.md`。

---

## 🎛️ 画布快捷键

默认快捷键如下；可在顶部工具栏 `?` →「快捷键设置」里自定义、清空单项或恢复默认，配置会保存在本机浏览器 / Electron 用户数据中。

| 快捷键 | 作用 |
|---|---|
| `Ctrl + Z` | 撤销 |
| `Ctrl + Shift + Z` / `Ctrl + Y` | 重做 |
| `Ctrl + C` / `Ctrl + V` / `Ctrl + D` | 复制 / 粘贴 / 快速复制 |
| `Delete` / `Backspace` | 删除选中节点或连线 |
| `Ctrl + A` | 全选节点 |
| `Z` | 画布空白处缩放到全貌 |
| `G` | 画布空白处定位当前视野最近节点 |
| 拖线中 `Space` | 开启 / 关闭连线导航模式，远距离连线时可松开鼠标拖动画布后再点目标接口 |
| `空格 + 拖拽` | 平移画布 |
| `滚轮 / 触控板` | 缩放画布 |

工具栏图标：▶ 批量运行 · 🧲 网格吸附 · ↶↷ 历史 · ⧉ 复制 · 📋 粘贴 · 🗑️ 删除 · ⬆️ 导入 · ⬇️ 导出 · ✨ 模板 · ❓ 快捷键设置

---

## ⚙️ 批量执行（拓扑串行）

工具栏 ▶ 按钮一键运行画布上所有 **可执行节点**：

1. `topologicalSort()` 在「仅含可执行节点」的子图上做 Kahn 排序
2. 串行 `triggerRun(id)` → 等待运行总线 `lastDone.id === id` 推进
3. 进度徽标 `done/total` 实时显示，再次点击（■）中断

可执行节点包含：image / edit / multi-angle-3d / panorama-720 / penguin-portrait / video / seedance / audio / llm / runninghub / runninghub-wallet / rh-tools / resize / upscale / grid-crop / remove-bg / combine / image-compare / frame-extractor / frame-pair / upload / loop / pick-from-set / drawing-board / cinematic / video-motion / multi-angle-visual。

---

## 🧲 节点对齐辅助

- **snap-to-grid**：xyflow 原生 20×20 网格吸附
- **智能辅助线**：拖动时检测每对节点的 6 条边（左/中/右、上/中/下），距离 < 6px 触发：
  - SVG 橙色虚线在世界坐标系（随视口缩放）渲染
  - 自动取差值最小者做弱吸附

工具栏「磁铁」按钮统一控制开关。

---

## 🛠️ 后端接口速览

完整接口表见本地私有 `skill.md` 的后端接口章节。

| 分组 | 主要路径 |
|---|---|
| 健康 | `GET /api/status` |
| 画布 | `GET/POST /api/canvas`、`GET/PUT/DELETE /api/canvas/:id`、`PATCH /api/canvas/:id/name` |
| 设置 | `GET/POST /api/settings`、`GET /api/settings/raw`（内部） |
| 文件 | `POST /api/files/upload`、`GET /api/files/list`、`POST /api/files/upload-base64` |
| 图像处理 | `/api/image/{resize,upscale,grid-crop,combine,remove-bg}` |
| 上游代理 | `/api/proxy/image`、`/api/proxy/llm`、`/api/proxy/video/{submit,query}`、`/api/proxy/audio/{submit,query}`、`/api/proxy/runninghub/{submit,query,app-info}` |

代理层会 **自动转存** 上游图像 / 视频 / 音频到 `output/`，前端永远拿到稳定的本地 `/files/output/*` URL。

扩展平台的视频结果当前只持久化返回列表中的第一个视频。每镜一条视频的工作流不受影响；一次返回多视频时需要调用方按需拆分或另行保存。

---

## 📦 构建 / 部署

```powershell
npm run type-check    # tsc --noEmit
npm run lint          # ESLint 语法和正确性检查（使用 Node.js 24）
npm test              # Node.js 24 运行测试
npm run build         # tsc -b && vite build
npm run preview       # 本地预览构建产物
```

后端为纯 Node 服务，部署时直接 `node backend/src/server.js` 即可，注意：

- `data/` 持久化设置和画布
- `input/ output/ thumbnails/` 持久化用户素材与生成产物（首次自动创建）

---

## 📋 节点清单（39 个，可见 + 隐藏）

| 分组 | 节点 |
|---|---|
| 素材资源 (3) | upload（上传素材） · material-set（素材集） · output（输出素材终端预览） |
| 核心 (6) | text · image · video · seedance · audio · llm |
| RunningHub (4) | runninghub · runninghub-wallet（RH 钱包应用） · rh-config（隐藏） · rh-tools（RH 超市） |
| 特殊 (5, 隐藏) | multi-angle-3d · panorama-720 · penguin-portrait · portrait-metadata · storyboard-grid |
| 工具 (13) | drawing-board · browser · image-compare · frame-extractor · frame-pair · loop · pick-from-set · text-split · resize · combine · remove-bg · upscale · grid-crop |
| 辅助 (5) | edit（隐藏） · idea · bp · relay · video-output（隐藏） |
| 工具箱 (3) | cinematic · video-motion · multi-angle-visual |

> 任何节点的删减都需在 [features.json](./features.json) 中说明，并同步本地私有 `skill.md`。

---

## 🤝 贡献

欢迎 Issue / PR ！

- 提交 Issue 前请先搜索是否已存在；附上复现步骤、期望与实际行为、截图（如有）
- 提交 PR 前请保证：
  - `npm run type-check` 通过
  - `npm run build` 通过
  - 涉及节点变动需同步 [features.json](./features.json) 与本地私有 `skill.md`
  - Commit 信息使用 [Conventional Commits](https://www.conventionalcommits.org/) 风格（`feat:` `fix:` `chore:` `docs:` 等）

---

## 📜 License

MIT License © T8mars

本项目以 MIT 协议开源。允许在保留版权与许可声明的前提下自由使用、复制、修改、合并、出版、分发、再授权及销售本软件副本。详见 [LICENSE](./LICENSE)（如未单独提供，请参考 [MIT 协议全文](https://opensource.org/licenses/MIT)）。

---

## 🐧 Credits

- 主作者：[T8mars](https://github.com/T8mars)
- 灵感来源：PenguinPravite · Infinite Canvas · zhenzhen-web
- 致谢上游服务：贞贞工坊（T8star）· RunningHub · OpenAI 兼容生态
- 去AI水印辅助节点桥接 [wiltodelta/remove-ai-watermarks](https://github.com/wiltodelta/remove-ai-watermarks)（MIT License），算法能力由上游 Python 包 / CLI 提供

如果这个项目对你有帮助，欢迎给一个 ⭐ Star！
