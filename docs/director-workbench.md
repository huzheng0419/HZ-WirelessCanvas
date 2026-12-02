# 导演台（Director Workbench）功能文档

> 代码位置：`src/features/directorWorkbench/`
> 最后同步：2026-09-05（分镜生图资产自动匹配统一；移除「智能参考」开关）

---

## 1. 模块概览

导演台是一条从创意到画布的 AI 短片生产流水线，工作流步骤：

| 序号 | 步骤 ID | 名称 | 产出 |
|---|---|---|---|
| 01 | `idea` | 创意策划 | 项目名、创意生成剧本或导入已有剧本 |
| 02 | `script` | 剧本开发 | 结构化场次卡片 |
| 03 | `assets` | 角色与场景提取 | 角色/场景资产卡 |
| 04 | `prompt` | Prompt 生成 | 每镜头视频 Prompt |
| 05 | `promptOptimize` | Prompt 优化 | Seedance Script Director 3 对话优化后的 Prompt |
| 06 | `storyboard` | 分镜设计 | 分镜列表 |
| 07 | `model` | 导入画布 | 画布节点 |
| 08 | `director-comparison` | 大师对比 | 原版与大师版镜头/Prompt 对比 |

导演项目以本地后端为正式主副本，并保留 localStorage 离线副本（见第 5 节）。每个项目按独立 `projectId` 保存，切换项目不会丢弃旧项目的剧本、资产、Prompt、优化会话、分镜或画布映射。

### 1.1 新手操作与画布导入约束

- 第 05 步同时提供“引导式一键操作”和自由对话。引导按钮按“整体润色 → 情绪/氛围 → 镜头与运镜 → 人物查漏 → 声音/台词 → 生成最终版 → 应用结果”工作；每次点击会向**同一段**对话写入预设导演指令，熟手可随时继续输入文字或附图。
- 第 06 步可逐镜生成，也可自动生成多宫格：4 镜为 2×2 四宫格，5–6 镜为 3×2 六宫格，7–9 镜为 3×3 九宫格。多宫格 Prompt 会继承每格的优化后 Prompt、镜头语言及已匹配资产参考图。
- 分镜生图会自动匹配项目资产库（见 1.2「分镜资产自动匹配」）：把提示词里命中的角色/场景/道具同时写进提示词文字，并把资产图片作为生图参考图传入，无需手动开启任何开关。
- 第 01 步必须先输入项目名。用户可以从创意生成剧本，也可以直接导入已有剧本；两条路径都会进入同一个后续流程。
- 顶部项目切换器读取正式导演项目列表。切换前会先保存当前项目，再加载目标项目，保证每个项目独立恢复到上次进度。
- 第 03 步资产提取采用“两阶段”：先做本地快速扫描，立即生成可用的角色/场景/道具雏形；随后后台用 Seedance Script Director 3 Skill 做 3 路有限并发精提取，完成后自动替换为更完整的资产卡。剧本页和资产页都会显示当前片段进度。
- 第 07 步默认使用当前项目画布：如果该项目已有绑定画布，会回到之前项目画布；如果是新项目首次导入，会创建一张以项目名命名的项目画布。用户也可以选择已有画布，或主动新建一张画布并绑定当前项目。
- 导入时会在目标画布内创建或更新该镜头专属的一组受管理节点：最终 Prompt 文本节点、Seedance 节点、最多 9 张角色/场景/道具参考图上传节点，并自动连接“文本/参考图 → Seedance”。
- 同一镜头再次导入时按 `directorProjectId + directorShotId + directorAssetId` 定位并更新原节点，避免重复；不同镜头会作为独立节点组放置在当前项目画布中。
- 第 08 步的大师对比支持以大师版 Prompt 重新生成当前镜头分镜图；也可回到第 06 步重新生成自动多宫格，后者会继承当前大师模式的摄影语言。

### 1.2 分镜资产自动匹配

分镜生图（单镜头与自动多宫格）会根据提示词自动匹配项目资产库里的角色、场景与道具，无需手动选择资产，也不需要开启任何开关。

- **匹配规则**：资产名称（≥2 字）出现在镜头描述/标题/意图/节拍，或其所属 Seedance Prompt 文本中即命中；场景额外支持按「地点 `location`」命中。只认项目资产库（`characters` / `scenes` / `props` / `assets`）中已有的资产。
- **两种带入方式（同时生效）**：
  - 文字层：把命中的角色/场景/道具名称、身份/地点、一致性描述、对应参考图 URL 标注写进生图提示词，约束模型复用该资产的身份与外观。
  - 参考图层：把命中资产的真实图片作为 `images` 参考传给生图 API（图到图参考），两者来自同一份匹配结果，保证一致。
- **参考图规则**：优先级 `referenceImage > image > generatedImage`；过滤 `/assets/` 占位图与空值/无效链接；按类型上限 角色 ≤ 4、场景 ≤ 2、道具 ≤ 2。
- **匹配粒度**：单镜头按本镜头文本匹配；多宫格对每个镜头分别匹配、按资产 `id` 去重合并后再取参考图，避免把其他镜头的资产带进来。
- **智能参考开关已移除**：生图始终无条件自动带入匹配到的资产参考图，无手动开关。
- **相关实现**：`app/services/promptAssetContext.js`（`matchPromptAssets` / `matchReferenceAssets` / `assetReferenceUrl`）、`app/services/directorImageService.js`（`storyboardShotContext` / `storyboardGridImageGeneration`）。

> 示例：镜头描述「林墨走进废弃影院，拿起旧胶片盒」，且资产库有角色「林墨」、场景「废弃影院」、道具「旧胶片盒」，则该镜头生图会自动带入这三者的文字约束与参考图。

---

## 2. 视频模型配置

**当前只保留 Seedance 2.0，单镜头最长 15s。**

- 模型清单数据源：`app/data/initialProject.js` 的 `videoModels`（单元素数组）
- 右侧「导演参数 → 生成模型」下拉、「设置 → 视频模型 API」卡片、
  「视频模型适配」页全部从 `videoModels` 渲染，增删模型只需改这一个数组
- API 默认配置（`app/hooks/useSettings.js`）：
  - Endpoint：`https://ark.cn-beijing.volces.com/api/v3`（火山引擎 Ark）
  - 模型名：`doubao-seedance-1-0-pro-250528`
- Prompt 模板：`app/data/modelPromptTemplates.js` 仅含 seedance 模板
  （结构：scene → subject → appearance → action → camera → lighting →
  environment → style → consistency，最大 1024 字符）

### 旧数据迁移

| 位置 | 迁移逻辑 |
|---|---|
| `usePersistentProject.js` `normalizeModelId()` | localStorage 旧项目若保存 runway/veo/kling，加载时强制改为 `seedance` |
| `useSettings.js` `loadSettings()` | 旧设置中 `defaultModel` 非 seedance 时强制改为 `seedance` |

恢复多模型的方式：把模型对象加回 `videoModels` 数组即可，迁移逻辑自动兼容。

---

## 3. 剧本开发

### 3.1 导入

- 支持格式：TXT / Markdown / JSON / Fountain / FDX / SRT / Word（.docx/.docx 容器），单文件 ≤ 5MB
- 入口：第 01「创意策划」页的“导入已有剧本”，底层调用 `app/services/scriptImportService.js` 的 `readScriptFile()`
- JSON 格式会尝试读取 `script` / `script.scenes` / `scenes` / 根数组
- FDX 先做 XML 标签剥离再走文本解析
- 导入后原文显示在「剧本原文（可编辑）」文本框，失焦自动重新解析
  （**重新解析会覆盖手动编辑的卡片内容**，UI 有明确提示）

### 3.2 场次拆解逻辑

核心函数：`parseScriptText()`。分三步：

**第一步：场景标题识别（主规则）**

以下任一格式的行视为新场次起点（`HEADING_PATTERNS`）：

| 类型 | 示例 |
|---|---|
| 中文场次号 | `第1场` / `第 1 场` / `第一场` / `第1幕` / `第一集` |
| 中文场景 | `场景1` / `场景 一` |
| 中文简称 | `场1` / `场 1` / `场一` |
| 英文场景 | `SCENE 1` / `scene01` |
| 标准剧本格式 | `INT.` / `EXT.` / `INT./EXT.` / `EST.` |
| 中文景别 | `内景` / `外景` / `内外景` |
| 括号场景 | `【场景1】` / `（场景一）` |
| 转场标记 | `淡入` / `切至` / `转场` / `FADE IN` / `CUT TO` / `DISSOLVE TO` |

**第二步：元信息提取（`extractSceneMeta()`）**

按固定顺序处理标题行：

1. 剥掉场次号/场景/转场前缀
2. 识别时间（优先行尾，兼容 `- 夜`、`—夜`；词表含 日/夜/黄昏/DAWN/NIGHT 等 24 个）
3. 识别内/外景（`int` / `ext` / `int/ext`）
4. 剩余部分作为地点；为空则回退到原标题

**第三步：回退与清洗**

- 全文无标题时按双空行（段落）切分，首行作标题，仍无信息则命名 `场景 01`
- 只有转场标记、无实际内容的空场次被过滤
- 每场提取 `人名（情绪）：台词` / `人名：台词` 格式的对白存入 `dialogue`

### 3.3 场次数据模型

```js
{
  id: "scene-…",        // 唯一 ID
  title: "第1场 废弃影院 内景 夜",
  beat: "场次正文（≤600 字符）",
  intent: "来源说明",
  rawText: "原始文本（标题+正文）",
  dialogue: "对白行汇总",
  order: 1,
  source: "import" | "editor",
  intExt: "int" | "ext" | "int/ext" | "",
  location: "废弃影院",
  time: "夜",
  notes: "导演备注（机位/情绪/特殊要求）",
}
```

`location` / `time` / `intExt` 会流入下游：资产提取的地点字段、
场景资产 Prompt 的 `[内景/地点/时间]` 前缀、LLM Prompt 的元信息注入。

### 3.4 卡片操作与撤销/重做

每张卡片右上角操作组：编辑、拆分、合并、上移、下移、删除（删除有确认框）。

| 操作 | action | 说明 |
|---|---|---|
| 编辑 | `updateScene(id, patch)` | 标题/地点/时间/内外景/正文/备注，保存同步 `rawText` |
| 拆分 | `splitScene(id, splitAt)` | 按字符位置拆为「（上）/（下）」两场，带实时预览 |
| 合并 | `mergeSceneWithNext(id)` | 与下一场合并，元信息取非空值 |
| 移动 | `moveScene(id, ±1)` | 上移/下移，首尾自动禁用 |
| 删除 | `deleteScene(id)` | 删除并重新编号 |

**所有结构操作都会清空 `prompts` 和 `shots`**，避免旧分镜与新场次不匹配。

撤销/重做（`usePersistentProject.js`）：

- 快照式历史：`commit(mutator)` 包裹上述 7 个操作 + `importScript` +
  `updateScriptSourceText`，每次操作前把整份项目压入 past 栈（上限 50），
  同时清空 future 栈
- 快照为整份项目对象（结构性共享，内存可控）；撤销可同时恢复被清空的
  prompts/shots
- `createProject` / `clearAll` 会清空历史
- UI：导入面板的「撤销/重做」按钮，无历史时禁用

### 3.5 搜索与筛选

筛选栏（`.scene-filter-bar`）：

- 关键词：匹配标题/正文/导演备注/地点/时间，不区分大小写
- 下拉：地点、时间、人物（选项从当前场次动态提取，人物复用
  `extractCharacters`，去重保持出现顺序）
- 筛选中显示「匹配 X / Y 场」+ 清除按钮；无结果有空态提示

两条不变式（改代码时不要破坏）：

1. 卡片场号永远显示在完整列表中的真实序号（`indexOf`），不是筛选后序号
2. 合并/移动/删除的禁用与定位逻辑基于真实索引，不是筛选后索引

### 3.6 场次时间线

`SceneTimeline` 组件：横向滚动条，每场一块（场号/地点/时间图标）。

- 时间图标映射：夜/午夜/凌晨 → 🌙；黄昏/傍晚 → 🌇；清晨/黎明 → 🌅；
  日/白天 → ☀️；未识别 → 🕐
- 左侧色条：内景 `#6ed6d6`、外景 `#e0a458`、内外景 `#b48cf2`、未知灰
- 点击块 → 平滑滚动到对应卡片（`id="scene-card-{id}"` 锚点）并闪烁 1.2s
- 时间线始终渲染全部场次；筛选时未匹配的块变暗（opacity .32），
  点击被滤掉的块会先自动清除筛选再跳转

### 3.7 统计面板

`computeSceneStats(scenes)`（`sceneExportService.js`）：

- 总场次、内景/外景/内外景/未识别数量与占比
- 地点分布 Top 8、时间分布 Top 8、人物出场 Top 12

### 3.8 一致性检查

规则引擎：`app/services/sceneCheckService.js` 的 `checkSceneConsistency(scenes)`，
纯前端规则、不依赖 LLM，返回按「错误 > 警告 > 提示、同级按场号」排序的问题列表。

| 级别 | 规则（ruleId） |
|---|---|
| error | `empty-beat` 正文为空 |
| warning | `no-location` / `no-time` / `no-intext` 元信息缺失；`similar-location` 近似地点名（互相包含或编辑距离 ≤1）；`character-first-no-location` 角色首次出场无地点 |
| info | `single-scene-character` 角色仅单场出现；`day-night-flip` 日夜三场内反复（黄昏/傍晚不算反转，避免误报）；`split-marker` 标题含（上）/（下）拆分残留 |

UI：`SceneCheckPanel` 渲染在统计面板下方，默认折叠，标题显示各级数量；
每条问题带「定位」按钮，复用时间线的卡片跳转逻辑。

设计原则：宁可少报也不错报（过场角色、时间过渡均为低级别提示）。
新增规则时在 `sceneCheckService.js` 的对应分组内追加，并补测试用例。

### 3.9 分场表导出

`exportScenes(scenes, format)`，文件名 `分场表_YYYY-MM-DD.{ext}`：

| 格式 | 内容 |
|---|---|
| CSV | 表头：场次号、场景标题、内/外景、地点、时间、人物、正文、导演备注（UTF-8，转义逗号/换行/引号） |
| TXT | 中文分场表文本 |
| Markdown | 带标题层级的分场表文档 |
| JSON | 结构化数组（sceneNo/title/location/time/intExt/characters/beat/intent/notes） |

人物提取规则：识别 `人名（情绪）说：`、`人名：` 等对白格式，去重，最多 12 个。

**筛选联动**：筛选生效时导出只包含筛选结果，UI 显示
「导出范围：当前筛选结果 X 场」。

---

## 4. 关键文件索引

| 文件 | 职责 |
|---|---|
| `app/data/initialProject.js` | `videoModels`、工作流步骤、默认项目 |
| `app/data/modelPromptTemplates.js` | Seedance 2.0 Prompt 模板与组装 |
| `app/services/scriptImportService.js` | 剧本导入与场次拆解 |
| `app/services/scriptAssetExtractionService.js` | 长剧本资产分片、3 路并发精提取、结果合并 |
| `app/services/promptAssetContext.js` | 资产收集、按文本匹配（`matchPromptAssets`）、参考图提取与类型上限、占位图过滤（`matchReferenceAssets`） |
| `app/services/directorImageService.js` | 分镜生图提示词与参考图统一产物（`storyboardShotContext` / `storyboardGridImageGeneration`）、生图调用 |
| `app/services/sceneExportService.js` | 导出、人物提取、统计 |
| `app/services/sceneCheckService.js` | 一致性检查规则引擎 |
| `app/hooks/usePersistentProject.js` | 项目状态、全部 actions、撤销/重做、模型迁移 |
| `app/hooks/useSettings.js` | API/中转站配置、默认模型迁移 |
| `app/components/StudioViews.jsx` | 各步骤视图（ScriptView 在本文件） |
| `app/styles.css` | 样式（暗色主题，CSS 变量） |

## 5. 持久化

### 5.1 正式导演项目（B 方案）

导演台项目不再只依赖浏览器缓存。后端会将每个项目保存为
`data/director-projects/{projectId}.json`，记录 `schemaVersion`、递增 `revision`、创建/更新时间、最近 20 条修订索引和完整项目数据。

- 首次打开时：优先恢复同 ID 的后端项目；若后端不存在，自动把现有 localStorage 项目迁移为正式项目。
- 编辑时：前端在 650ms 防抖后保存到后端，避免每次键入都落盘；localStorage 继续即时保存，作为后端暂不可用时的离线副本。
- 画布映射：每次镜头导入画布时，`canvasRuns` 会同时写入正式项目，保存目标画布、状态和更新时间。新项目首次导入可创建项目画布；旧项目优先复用已绑定画布；用户主动选择已有画布或新建画布时会更新当前项目绑定。
- 清空导演项目时：同时删除其后端正式项目与本地缓存。

| localStorage Key | 内容 |
|---|---|
| `ai-director-project-v2` | 当前项目离线副本（含 script/shots/prompts 等全量） |
| `ai-director-settings` | API 配置、中转站、通用偏好 |

## 6. 测试与验证

- `tests/scriptImportService.test.js`：8 组拆解用例
  （中文场次号、英文标准格式、段落回退、行首景别、简写、编号、括号、转场）
- `tests/sceneExportService.test.js`：JSON/TXT/Markdown/CSV 导出 + 统计
- `tests/sceneCheckService.test.js`：16 项一致性检查断言（含误报防护用例）
- 运行：`node tests/<file>`（纯 Node，无框架）
- 注意：服务文件内的相对 import 必须带 `.js` 扩展名，否则 Node 直接跑测试会报 `ERR_MODULE_NOT_FOUND`
- 编译验证：`npx vite build`
