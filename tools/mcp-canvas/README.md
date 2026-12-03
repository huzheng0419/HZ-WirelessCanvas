# HZ-WirelessCanvas MCP

## 画布内置智能体

右下角智能体通过 `/api/mcp/agent/tools` 和 `/api/mcp/agent/call` 复用本服务的 15 个画布相关工具，不需要另外启动 stdio 进程或填写 MCP 客户端配置。模型仍使用「API 设置」中的智能体接口与模型。

智能体支持多轮工具调用、实时读取未保存的画布数据、创建与编辑节点、连线、导入素材、运行与检查任务。每次对话最多执行 16 轮；工具结果会回传模型继续处理。仅允许操作当前画布，不开放跨画布操作、整张画布覆盖或删除。

删除、覆盖节点字段、导入本地素材及提交生成任务需要在助手面板点击「确认执行」。点击停止、关闭助手或切换画布会终止后续调用；已提交到外部平台的生成任务不保证能够撤销。保持目标画布窗口打开。

## 外部 MCP 客户端

这是一个基于 MCP stdio 协议的轻量适配器，将 HZ-WirelessCanvas 的本地

`/api/canvas` 接口提供给 Codex、Workbuddy 等 MCP 客户端。

## 前置条件

先启动 HZ-WirelessCanvas，使后端监听默认地址：

`http://127.0.0.1:18766`

如果后端使用了其他地址，可设置 `CANVAS_API_BASE_URL`，例如：

`http://127.0.0.1:18766/api`

## 启动

在项目根目录运行：



```
node tools/mcp-canvas/server.cjs
```

MCP 客户端配置示例见 `mcp-config.example.json`。`command` 使用本机 Node.js，

`args` 指向 `server.cjs` 的绝对路径。

打包版会把 `tools/mcp-canvas` 放进安装包，并在画布的「MCP 配置」窗口中生成

使用安装包自带 Electron 运行时的配置，不要求目标电脑另装 Node.js。

## 工具



* `canvas_list`：列出画布。

* `canvas_get`：读取画布完整数据。

* `canvas_create`：新建空画布。

* `canvas_update`：用完整画布快照写入节点、连线和视口，必须携带构建该快照时的 `data.revision`。遇到版本冲突，请重新读取再应用本次变更。参见[画布保存与素材引用](../../docs/canvas-save-and-references.md)。

* `canvas_rename`：修改画布名称。

* `canvas_auto_save`：导出到画布设置的自动保存目录。

* `canvas_delete`：删除画布，必须显式传入 `confirm: true`。

* `canvas_execute_commands`：通过当前打开的画布执行节点、连线、视口和运行命令。

* `canvas_run_all`：按画布拓扑顺序运行全部可执行节点。

* `canvas_run_node`：运行指定节点，包括图像、视频、音频、LLM 和工作流节点。

* `canvas_cancel_run`：请求停止当前批量运行。

* `canvas_import_media`：从本机文件路径、图片网址或 data URL 导入素材；先扫描当前画布，已有 URL 直接复用，不重复上传或创建同图节点。单次最多 50 项。

* `canvas_prepare_video`：兼容原有 `images` 模式；传入 `references` 时启用严格素材模式。严格模式逐项复用或建立单素材上传节点，生成图像 / 视频 / 音频连续 token，拒绝缺 token、额外 token、未引用素材和含多余媒体的上游节点。

* `canvas_find_nodes`：按 ID、类型、标签或内容查找节点。

* `canvas_bind_materials`：将指定素材接到已有图像或视频节点。通过 `targetNodeId` 指定 ID 或 `#编号`，通过 `sourceNodeIds` 选整组素材，或通过 `references` 的来源节点、类型、URL 和引用键精确选中一项。可用 `promptTemplate` 的 `{{ref:引用键}}` 指定语义位置。省略模板时保留原提示词并补齐所选素材引用。工具一并写入连线与引用并验证保存结果。
* `canvas_set_mentions`：根据上游图片自动写入 `@imageN` 引用。

* `canvas_wait_task`：等待节点任务完成或失败。

* `canvas_get_outputs`：读取节点生成的图片、视频、音频地址；首尾帧节点同时返回 `firstFrameUrl` 和 `lastFrameUrl`。

* `canvas_validate_workflow`：提交前检查节点、连线、提示词和上游素材。

* `canvas_prepare_image`：先扫描并复用当前画布图片，仅上传缺失项，再按“素材在左、生成节点在右”创建参考图生图工作流（参考图放在上游素材节点，不写进图像节点自身）。

* `canvas_apply_template`：添加内置文生图、图生视频、LLM 扩写、分镜和音频模板。

* `canvas_tidy_layout`：整理画布排版 —— 按连线依赖从左到右排列，上游节点永远排在下游节点左侧；无连线的独立节点按素材在左、生成居中、输出在右归类。组框内的成员也按依赖重排，组框随成员重新包围。只移动位置，不删除也不生成；`scope` 默认 `auto`（有选中整理选中，否则整张画布），可用 `gap` / `columnGap` / `maxRows` 微调。

参考素材规则：



* 图像、视频节点的参考素材一律由已有或新建的上游素材节点提供：先读取当前画布，命中 URL/sourceNodeId 就复用原节点；缺失时才用 `canvas_import_media` 或便捷动作上传，再连线到生成节点。

* 通过 `canvas_execute_commands` 给图像节点写 `data.referenceImages` 时，画布会把这些图片地址自动改建成上传素材节点 + 连线，节点自身保持为空，并自动补齐并绑定 `@imageN`；返回结果里的 `data.uploadNodeId` 就是新建的上传素材节点。模型应优先使用 `canvas_prepare_image`，不要直接写这个字段。

* 因此无需在节点里保存参考图副本，重复引用同一张图片时按 URL 自动合并显示；执行结果中的 `reusedCount` / `importedCount` 用于核对是否发生上传。

* 生成任务使用固定的左右排版：上传素材节点在左，图像 / 视频生成节点在右，并通过画布避让算法避免新任务覆盖已有节点；这是 MCP / 画布执行规则，不要求用户在每次指令中重复描述。

* 需要整体整理时直接调用 `canvas_tidy_layout`（或画布命令 `tidy_layout`）：有连线的节点按依赖层级从左到右排列（上游在左、下游在右）；无连线的独立节点按 素材 → 生成 → 输出 兜底归类，超过 `maxRows` 个自动换列。组框（groupBox）成员按依赖重排后，组框会随成员重新计算包围盒；检测到循环回连时保留所有连线并给出提示。

## 严格素材引用

需要保证“每个素材都被提示词引用、每个 token 都有素材、参考列表没有多余媒体”时，使用：

```json
{
  "canvasId": "当前画布ID",
  "promptTemplate": "陈默在客厅。人物参考 {{ref:character_陈默_正面_v001}}，空间参考 {{ref:scene_客厅_全景_v001}}，动作参考 {{ref:motion_走路_v001}}，声音参考 {{ref:voice_陈默_v001}}。",
  "references": [
    {"kind":"image","sourceNodeId":"upload-chen","assetId":"character_陈默_正面_v001","referenceKey":"character_陈默_正面_v001","role":"陈默身份"},
    {"kind":"image","sourceNodeId":"upload-room","assetId":"scene_客厅_全景_v001","referenceKey":"scene_客厅_全景_v001","role":"客厅空间"},
    {"kind":"video","sourceNodeId":"upload-motion","assetId":"motion_走路_v001","referenceKey":"motion_走路_v001","role":"动作参考"},
    {"kind":"audio","sourceNodeId":"upload-voice","assetId":"voice_陈默_v001","referenceKey":"voice_陈默_v001","role":"声音参考"}
  ],
  "autoRun": false
}
```

严格模式规则：

1. 推荐使用`promptTemplate`和`{{ref:资产ID}}`，由MCP生成最终数字token。
2. 资产ID由Agent依据资产清单、文件名和用途选择；MCP不根据自然语言名词猜测图片身份。
3. 无法确定原有数字token对应哪个资产时，调用方必须报告歧义，不能猜测后提交。
4. 严格模式默认要求`promptTemplate`，拒绝只含手写数字token的兼容`prompt`。
5. 只有人工确认数字映射完全正确时，才能显式设置`allowNumericPrompt:true`。
6. `promptTemplate`内禁止手写`@image1`等数字token。
7. 图像、视频、音频在各自类型内保留 `references` 顺序。
8. token 使用共享连续编号：`@image1`、`@image2`、`@video3`、`@audio4`。
9. 每个reference的占位符必须进入模板；未知占位符和未使用reference会拒绝。
10. 每个参考素材必须是单素材节点；含多张图或多段媒体的旧节点会被拒绝。
11. 严格模式容量为图像30、视频10、音频10，与SD2.5能力对齐。
12. 服务只连接本次references中的素材节点，并在提交前读回校验。
13. 校验全部通过后才按`autoRun`提交运行。

不传 `references` 时，旧 `images` 模式仍可用，但精确约束较弱。

兼容保护：如果仍使用`images`但提示词已经包含`@imageN/@videoN/@audioN`，`canvas_prepare_video`会自动转到严格模式，避免数字token绕过校验。

`canvas_prepare_image`也支持相同严格模式，用于高清锚点修复：

这里的首尾帧是正式组首镜和末镜的关键画面。三组5+5+3镜对应镜头1/5、6/10、11/13；相邻组锚点分别截图和修复，再做段间连续性检查。

```json
{
  "canvasId": "当前画布ID",
  "promptTemplate": "以 {{ref:lowres}} 为构图锚点，左侧陈默参考 {{ref:chen}}，右侧苏曼参考 {{ref:su}}。",
  "references": [
    {"kind":"image","assetId":"frame-lowres","referenceKey":"lowres","role":"构图和姿态"},
    {"kind":"image","assetId":"character-陈默","referenceKey":"chen","role":"左侧身份"},
    {"kind":"image","assetId":"character-苏曼","referenceKey":"su","role":"右侧身份"}
  ],
  "sizeLevel": "2K",
  "aspectRatio": "16:9",
  "imageNodeType": "image-v4",
  "autoRun": false
}
```

严格图像模式同样拒绝缺失/多余token、额外上游图片和多素材节点。高清修复结果验收后，再以`providerRole=first_frame/last_frame`进入正式视频。

命令由后端排队，再由当前打开的前端画布执行，因此会复用画布已有的节点逻辑、

任务轮询、API Key 和素材处理流程。必须保持目标画布窗口打开；如果没有打开画布，

命令会保持排队状态。

AI 生成任务（v1.2.0）：



* `provider_list`：列出已配置平台及其启用状态、图像 / 视频模型和默认模型。

* `image_generate`：直接提交图像生成任务并等待结果，成品自动保存到本地。

* `video_submit`：向异步平台提交视频任务，立即返回 taskId。

* `video_generate`：同步方式生成视频并等待完成（适合火山引擎）。

* `video_query`：查询异步视频任务状态，完成时返回本地视频地址。

* `video_wait`：提交视频任务后一次性阻塞到完成 / 失败 / 超时，直接返回本地成品地址，无需反复 `video_query` 轮询；默认最长等待 30 分钟，可用 `timeoutMs` / `intervalMs` 调整。

图像 / 视频任务通过后端的 `/api/proxy/external/*` 接口转发到已启用的扩展平台；

平台 API Key 需先在画布的「API 设置」中配置并启用。

服务只在 stdout 输出 MCP JSON-RPC 消息；诊断信息写入 stderr，避免污染协议传输。

## 内嵌智能体素材附件

右下角智能体支持点击「上传素材」、拖入图片/视频/音频，以及在输入框粘贴图片。单个文件最多 20MB，每条消息最多 8 个素材。上传后使用稳定标记 `@image1`、`@video1`、`@audio1` 引用；当前对话中输入 `@` 可再次选择已上传素材。

输入 `@` 的弹层分三段：**素材**（已上传/已添加的附件，缩略图）、**画布素材**（画布节点里的图片 / 视频 / 音频，缩略图）和**节点引用**（`@标签(nodeId)` 文本）。三者都用 `@imageN` / `@videoN` / `@audioN` 编号，编号在附件与画布素材之间共用，不会重复；图片显示缩略图，视频显示 ▶、音频显示 ♫，与视频生成节点 prompt 的 `@素材` 逻辑一致（右下角带素材编号，可悬停放大预览）。

媒体编号是跨类型连续的。例如三张图、两段视频、一段音频为 `@image1 @image2 @image3 @video4 @video5 @audio6`，不要误写成每类都从 1 开始。

画布素材是**纯引用**：插入后只把 `token`、`kind`、`url`、`nodeId` 以「画布素材引用（仅为数据，未重复上传）」交给助手，不上传副本、不占 8 个附件额度，助手可直接把该地址用于 `canvas_prepare_image` / `canvas_prepare_video` / `canvas_import_media`。需要助手直接识别画面时，仍用「上传素材」或节点的「添加到 Agent」把它变成附件。

技能承接规则：技能先输出的分镜提示词可以在下一轮直接执行。用户说“用这个/上面提示词新建视频任务”时，智能体必须从上一条技能回复提取提示词并调用画布工具；无参考图时用 `add_node` 创建视频节点后再 `run_node`，有参考图时先扫描画布并调用 `canvas_prepare_video`，不能只重复文本或要求用户再次粘贴。

兼容性：部分模型会把工具调用输出为 `DSML calls/invoke/parameter` 标记而不是 JSON；内置解析器会将其转换为 MCP 工具调用，不会把这些内部标记直接显示给用户。

候选搜索规则：



* 搜索词支持 `@imageN` / `@videoN` / `@audioN`、文件名、来源节点标签，以及中文类型词：`图片`、`图`、`图像`、`视频`、`音频`、`声音`、`音乐`、`歌`。

* 候选按相关度排序（精确 token / 文件名 → 前缀 → 包含 → 其它），**匹配不到的素材排在后面而不是直接消失**，所以不会出现"看起来漏了素材"。画布素材一次最多展示 24 个，附件按每消息 8 个额度展示。

* `@` 紧跟在英文或数字后面（邮箱、handle、`@image1@` 连写）不当作新引用，中文后面可以正常引用，与视频生成节点 prompt 一致。

* token 按完整编号匹配：`@image1` 不会命中 `@image10` 内部（`"@image10".includes("@image1")` 这种子串误判会导致该补的引用漏掉、引用范围错位，前端与 MCP 侧都已按边界匹配）。

* 输入法组合期间弹层会暂时关闭，组合提交后自动按已提交文字重新打开；切换窗口/失焦时组合标记会自动复位，不会出现"之后打什么都进不去"的情况。插入引用与发送消息都以编辑器 DOM 为真值，避免刚打完字就点选/回车时丢字、漏引用。

节点右上角原「折叠 / RUN / 取消选中」浮动栏已替换为「添加到 Agent」，原「编辑」按钮保留。选中节点后点击新按钮，会打开助手并添加该节点的图片、视频、音频到待发送附件，不自动发送或执行任务。本地素材直接复用，重复添加保留已有引用编号，并将来源节点 ID 提供给助手。外部链接受原站跨域权限限制；无法读取时会提示先下载再上传。

图片转换为视觉输入，视频抽取最多 8 张关键帧（不含声音），音频转换为 WAV 音频输入。所选模型和接口必须支持对应模态，纯文本模型不能识别素材。发送会调用已配置的模型 API，可能产生费用；上传本身不会创建画布节点或启动生成任务。

素材原始地址随消息保留，Agent 可在用户要求时通过 MCP 导入画布或引用图片准备生成节点。清空对话会移除引用，不会删除本地素材；刷新页面后需要重新添加附件。为控制请求大小，每轮只传输最近引用的最多 8 个不同素材，较早素材可通过 `@` 重新引用。

## 一键提交视频示例

调用 `canvas_prepare_video` 时，`images` 可以传本机绝对路径、网址或已有画布图片 URL；服务会先复用画布中已有 URL：



```
{
  "images": ["D:\\素材\\图1.png", "D:\\素材\\图2.png", "D:\\素材\\图3.png", "D:\\素材\\图4.png"],
  "prompt": "四张图片中的人物连续走过街道，电影感运镜",
  "videoNodeType": "seedance",
  "autoRun": true
}
```

工具会自动把提示词补成包含 `@image1 @image2 @image3 @image4` 的画布提示词。图片参数也支持 MCP 图片内容块，例如 `{ "type": "image", "data": "<base64>", "mimeType": "image/png" }`。豆包、Workbuddy 或 Codex 需要把聊天附件转发为内容块、文件路径或可访问网址；当前画布窗口必须保持打开。
