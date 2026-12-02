# 剧本 Copilot（设定器 / 改编 / 执导）

> 状态：已实现并通过实机验证　｜　最后更新：2026-12-02
> 数据来源：`LibTV-设定器-实机走查.md`（登录态浏览器逐项实测，非推测）

本文件记录画布右下角智能体的三个剧本能力：**它们的真实数据契约、实现分层、以及与 libtv.tv 的对应关系与差异**。
凡是站点没采集到的内容，这里都显式标为「未采集」，代码里对应位置也只做占位，不做推断。

---

## 助手浮窗与对话

- 从画布右下角打开助手。按住左侧标题区拖动窗口，用左下角或右下角的手柄调整大小。手柄获得键盘焦点后也可用方向键缩放。窗口位置和大小在关闭后重新打开时保留，界面尺寸变化时会自动限制在可见范围内。
- 点击「新建对话」开始空白会话。通过标题栏的对话下拉框切回旧会话。每段会话独立保留消息、输入草稿和附件引用，「清空当前对话」只作用于当前会话。
- 当前会话运行助手、上传素材或登录命令行工具期间，新建和切换入口暂时停用。节点上的「添加到 Agent」把素材送到当前会话。切换画布或重新加载应用会重置会话列表。

---

## 1. 为什么会有这份文档

最初实现是把设定拼成一行中文塞进用户消息（`【剧本设定】题材：玄幻修仙｜集数：20｜…`）。
问题是字段语义全靠模型猜：换模型、调 prompt、加校验都无处下手，等于把产品逻辑写死在一次字符串拼接里。

现在的分层把「结构化数据」和「自然语言指令」分开：

```
用户操作（三个弹层）
     ↓  结构化 payload（只含 key）
POST /api/script/compose        ← 后端编译，语义表在这里
     ↓  prompt_block（自然语言指令）
拼进 system message
     ↓
POST /api/proxy/agent           ← 纯传输，不关心剧本
     ↓
模型
```

**为什么编译放后端而不是前端**：语义表可版本化（`schema_version`）、可测试、可在不改前端的情况下换实现（换成真正的 agent 引擎时只替换 `scriptCopilot.js`）。

**为什么不做一个 `/api/script/generate` 直接发模型请求**：画布快照（节点/连线/选中态）只有前端拿得到，把它搬到后端会重复一套画布协议。所以拆成「编译」+「传输」两段，传输继续复用现有 agent 代理。

---

## 2. 数据契约

### 2.1 站点实测的原始契约（libtv.tv）

从埋点 `libtv.canvas.screenplay.setting.confirm.click` 的 payload 抓到的完整结构：

```json
{
  "agent_name": "libtv_agent_script_copilot",
  "script_mode": "create",
  "preset_source": "manual",
  "genre_key": "fantasy_xianxia",
  "has_custom_genre": 0,
  "episode_count": 20,
  "setting_list": [
    { "field_key": "characters", "option_key_list": ["strong_heroine"] },
    { "field_key": "era", "option_key_list": ["ancient"] },
    { "field_key": "highlights", "option_key_list": ["rebirth_revenge", "group_pet"] }
  ]
}
```

关键点：**`setting_list` 是稀疏表** —— 空的字段不进数组，全不选时是 `[]`。这一点前后端实现都照做。

### 2.2 本项目的契约（`POST /api/script/compose`）

沿用同一套 key 命名，`script_mode` 改叫 `mode`，并扩出 `adapt` / `direct` 两段。
`agent_name` 用本项目自己的名字，**不冒充** LibTV 的 agent。

```jsonc
{
  "preset": {
    "genre_key": "fantasy_xianxia",
    "fusion_genre_key": null,
    "structure_key": "three_act",
    "episode_count": 20,
    "setting_list": [{ "field_key": "era", "option_key_list": ["ancient"] }]
  },
  "adapt": { "direction_key": "hook", "episode_count": 24 },
  "direct": { "role_key": "director_3", "action_key": "storyboard_from_line" }
}
```

三段都可选，但至少要有一段，否则返回 400。

响应：

```jsonc
{
  "success": true,
  "agent_name": "canvas_agent_script_copilot",
  "schema_version": 1,
  "modes": ["create"],          // 实际参与的段
  "summary": "玄幻修仙 · 20 集", // 与 UI chip 一致
  "prompt_block": "【剧本创作指令】…",
  "unknown_keys": []            // 语义表未收录的 key，非空即说明前后端漂移
}
```

`episode_count` 会被 clamp 到 `[1, 100]`；传 999 得到 100，并在 prompt 里写入 100，不静默接受非法值。

### 2.3 语义表

`backend/src/prompts/scriptPresetSemantics.js` 持有 key → 中文名 + 给模型的语义解释。

前端 `src/data/*.ts` 也有一份 key（带 UI 专用字段：渐变 tint、封面 URL、maxSelect）。
**两份表存在受控重复**，理由：

- 前端表混着 UI 数据，强行合并反而更乱；
- 后端是独立 commonjs 包，让前端反向依赖 `backend/` 会打乱构建边界。

防漂移措施（不是口头约定，是会自动失败的测试）：
- `tests/scriptPresetSemantics.test.ts` 交叉校验题材 / 结构 / 字段 / 选项 / 改编方向 / 执导动作 / 执导角色的 key **和中文名**完全一致，共 8 项；
- 运行期后端对未知 key 记入 `unknown_keys`，前端 `console.warn` 出来。

---

## 3. 三个能力

### 3.1 剧本设定器

- 入口：面板底部「剧本设定器」→ 弹窗
- 数据：`src/data/scriptPreset.ts`（题材 15 / 爆款预设 8 / 六字段 / 结构 8）
- 字段上限：目标受众 2、角色设定 5、时代背景 2、核心看点 3、画风 1（唯一单选）
- 确认产物：chip 显示 `题材 · N 集`（有融合时 `题材A + 题材B · N 集`），
  把固定文案「基于我的设定，帮我写个剧本」填进输入框
- 送模型时：完整结构化 payload → `preset` 段

#### 布局（按 2026-11-03 用户提供的站点截图重做）

```
┌────────────────┬──────────────────────────────────────────────┐
│ 爆款预设 Top 8  │ 剧本设定器                                 × │
│ (1)…(8)        │  题材15项  ╭─────────╮                        │
│  54px 卡片      │  (竖排滚动) │  题材大圆  │ ⟳ 融合题材        │
│                │            ╰─────────╯  ← 叠在圆右下 31% 处    │
│                │            ─────────────────────────           │
│                │  [受众][角色][时代][看点][画风][结构]           │
├────────────────┴──────────────────────────────────────────────┤
│ ○ 展示爆款预设                              [取消]  [确认]      │
└───────────────────────────────────────────────────────────────┘
```

四条硬约束（都踩过）：

1. **右侧面板容器始终预留 236px**（未展开时留空）。之前是 `{activeTab && …}`，
   展开时把圆挤小、位置跳动；站点实测是圆偏左、右侧恒定留白。
   注意：这一栏**只放融合题材的候选列表**，不放设定项面板（见下面的「浮层」一节）。
2. **底部胶囊必须带图标**（左线性图标 + 右上角展开箭头），未填字段的值是「自动」。
3. **「展示爆款预设」开关在 footer 左侧**，不在左栏底部。
4. 左栏卡片 `h-[54px]` + `gap-8`：卡太高会把第 8 张挤到边线。

#### 设定项改成「胶囊上方浮层」（2026-11-04 用户两次纠正）

用户指出：LibTV 里点胶囊是**弹窗**，不是占右侧那一栏。原来的实现是右栏一个位置两用途
（`pickingFusion ? 融合列表 : 设定项面板`），结果是「点着融合列表再点胶囊，两块内容抢同一块地方」。

现在的分工：

- **右栏**：只放融合题材的候选列表，其余时候空着（预留宽度不变，理由同上第 1 条）。
- **浮层**：点胶囊在胶囊**上方**弹出，`bottom-full` + `left-4 right-4`，
  **横跨整条胶囊行**（与行的左右边缘逐像素对齐，实测 449–1223 = 行宽 774）。
  - 位置**不跟被点的胶囊走**。第一版是「对齐胶囊 `offsetLeft` 的 360px 小窗」，
    靠右的胶囊（「剧本结构」「画风」）会把小窗推到 871–1231，正好压在右栏
    （1016–1227）上方，用户看到的就是「弹窗跑到右边、被融合题材挡住」。
    固定成整行宽之后，无论点哪一枚胶囊，面板都在同一处，横向位移为零。
  - 内容用**等宽网格**（`repeat(auto-fill, minmax(104px, 1fr))`）而不是自适应的 chip：
    面板变宽后 chip 会流成参差的一条，格子才扫得动。标题行是「字段名 + 单选/至多 N 项 + 已选 N」。
  - `maxHeight: min(340px, 52vh)`。实测最大的是「核心看点」（316px），刚好不触发滚动；
    再小就得滚，再大就会顶到题材大圆上。
- **两者仍然互斥**：打开浮层会收起融合列表，反之亦然。整行宽的浮层在纵向仍然压在右栏区间上，
  并存一定会叠在一起。
- **Esc 分层**：浮层开着时 Esc 只收浮层，再按才关整个设定器 —— 否则会把用户刚填的选项一起丢掉。
- **点浮层和胶囊以外的地方收起浮层**，但要用捕获阶段的 `pointerdown` 并放行胶囊区域，
  否则点胶囊会「先被外部点击关掉、再被 onClick 打开」，表现为点不中。

#### 融合题材（2026-11-03 已采集到站点真实形态）

之前这块是猜的：以为融合就是「把大圆的图换掉」，结果点完几乎看不出变化，
用户直接说「融合不了设定」。**实机走查拿到的真实行为完全不同** ——
点「融合题材」后站点做的是：

1. 第二枚**同尺寸的圆**从主圆右侧滑出，**与主圆交叠约 1/5**
   （DOM 量测：主圆 200px、第二圆 200px，第二圆顶边比主圆高约 28px）；
2. 第二圆**右上角外侧**出现一枚 × 用于移除；
3. 右侧那一栏**整栏换成「带缩略图的候选题材列表」**
   （这一栏平时是空的，设定项面板已改成胶囊上方的浮层，见上一节）：
   行高 48px，文字在左、32px 圆形缩略图在右，当前项前面带 `▸`；
4. 在右侧列表里选完后**列表不收起**，可以继续换；收起靠再点一次第二枚圆。

摘要也随之确认。站点 chip 的 `title` 属性原文是：

```
玄幻修仙 + 悬疑推理 · 20 集
```

**两个题材之间是「空格 + 空格」，不是 ×。** 前后端两处 summary 都已改成 `+`：
`src/data/scriptPreset.ts` 的 `buildSummaryLabel` 与
`backend/src/prompts/scriptCopilot.js` 的 summary（后者显示在「落成画布节点」按钮上）。
`tests/scriptPresetSummary.test.ts` 钉住这个格式。

左栏的 `▸` 始终标主题材；被选作融合伙伴的题材在左栏用青色 `+` 标出 ——
两栏都亮 ▸ 会分不清谁是主谁是副。


### 3.2 剧本改编

- 入口：面板底部「剧本改编」→ **进入改编态**（站点实测：不是弹窗，是面板内的模式切换）
- 数据：`src/data/scriptAdapt.ts`（4 条指令行，标题取自站点 `button[title]` 原值）
- 改编态下欢迎区换成：logo 40px（渐变图 + svg mask）+「让 TV Director 辅助你改编剧本」+ 4 条指令行
- 点指令行 → **直接把模板灌进输入框**：`往 <方向词> 方向改编，一共 100 集`
- **没有方向选择器、没有集数控件、没有确认按钮**
  （实测：点方向 tag 后 DOM 零新增，站点就是没有这层交互）
- 方向词 ≠ 指令行标题，最容易写错的一处是 `浓缩剧本 → 剧本浓缩`，其余三条同名
- 输入框内 chip 显示「剧本改编 ×」，点 × 退出改编态并清空模板（与站点一致）
- 输入框占位变为「输入你的改编想法...」（站点编辑器的 `aria-label` 原值）
- 送模型时 → `adapt` 段；prompt 里显式要求：**取不到原剧本就说明缺原文，不许凭空编一份**

四条指令行 → 模板的完整实测映射：

| 指令行标题（`button[title]`） | 灌入模板 |
|---|---|
| 强化剧本里情节冲突 | `往 强化冲突 方向改编，一共 100 集` |
| 浓缩剧本 | `往 剧本浓缩 方向改编，一共 100 集` |
| 基于我的设定扩写剧本 | `往 故事扩写 方向改编，一共 100 集` |
| 强化剧本里每集开头钩子 | `往 强化钩子 方向改编，一共 100 集` |

站点模板首位还有一个 `上传剧本` tag（点开是文件选择器，`accept` 含 `.pdf/.docx`）。
实测它**不在欢迎区，而是输入区里的一枚 inline tag**，所以本项目的实现也落在输入区：
`AdaptScriptUpload` 与「剧本改编 ×」chip 同一行并排（`ScriptAdaptWelcome` 只保留
标题与 4 条指令行）。

- 接 `.txt / .md / .markdown / .docx`，解析统一在 `src/utils/scriptFileText.ts`：  - 纯文本走 `file.text()`
  - `.docx` 走 `fflate`（前端已有依赖，零新增）：`unzipSync` 取出 `word/document.xml`，
    一个正则同时匹配 `<w:t>` 内容与 `<w:br/>` / `<w:cr/>` / `<w:tab/>`，
    再按 `</w:p>` 切段、解 XML 实体
  - **不能「先 replace 掉 br/tab 再抽 `<w:t>`」**：Word 的软换行常写在两个 run 之间
    （`<w:t>上一行</w:t><w:br/><w:t>下一行</w:t>`），替换出来的 `\n` 落在标签外，
    抽 `<w:t>` 时会被整段丢弃 —— 台词粘成一行且毫无报错。测试里有一条专门盯这个。
  - 空段落 Word 写成自闭合的 `<w:p/>`，要先补成成对标签，否则场景之间的空行会被吞掉
  - 表格退化成「一行一段」，对剧本够用
  - 其他格式给明确原因，不静默失败：`.doc` 是老版二进制格式（提示另存为 `.docx`）
- 原文把 CRLF 归一成 LF，上限 20 万字（超出截断并提示）；文件体上限 20MB
- 上传后显示「文件名 · N 字 ×」，正文**不进输入框**（几万字放编辑器里既难看又容易误删），
  而是发送时单独拼成 `\n\n【剧本原文：<文件名>】\n<正文>` 追加在用户消息末尾；
  发出去后随即清空，避免下一条消息重复携带
- **退出改编态会连原文一起清掉**。站点那边它是消息内容里的 inline tag，删掉 tag 就等于
  丢掉原文；不清的后果是 chip 已经看不见了，原文却被拼进下一条消息 —— 切到「导演执导」
  时最容易踩（一条无关指令白带几万字）。发送处另有一道 `adaptMode && adaptScript` 的闸。
  验证：`tools/np-v-7.mjs`（改编态传 docx → 切执导 → 断言 chip 消失）。
- `.pdf` 用 pdfjs 按坐标重建行（`cMapUrl` + `cMapPacked`，`public/pdfjs/cmaps/` 由
  `scripts/sync-pdfjs-assets.cjs` 同步），三条硬约束见 12.8

### 3.3 导演执导

- 入口：「导演执导」→ **进入执导态**（与改编同构：模式切换，不是浮层）
- 数据：`src/data/scriptDirector.ts`（7 角色 / 2 动作：优化镜头语言、一句话生成分镜）
- 执导态欢迎区自上而下（2026-11-03 登录态实机重采后重写）：
  1. `选择导演角色 或 [自定义角色 ⌄]` 一行（站点实测文案）
  2. 头像横条：`‹` + 7 枚圆形头像（**选中的 90px、其余压到 20px**）+ `›`
  3. 选中头像**右上角**弹出对话气泡，内容是角色口头禅（如「批量优化镜头，交给我！」）
  4. `导演角色 · 名字`
  5. 两个药丸动作按钮（优化镜头语言、一句话生成分镜）
- 点动作**即生效**，没有「确认」按钮；输入框被填入动作名
- 输入框内 chip 显示「导演执导 ×」，点 × 退出执导态并清空
- 输入框占位变为「选择视频节点或直接输入你的想法...」（站点原值）
- 送模型时 → `direct` 段

第一版做错过：用「头像右下角一个刷新按钮 + 点开展开角色条」代替左右箭头 + 缩略头像条，
那是自拟的。现在的结构照实测来，气泡的定位约束见 12.5。

「自定义角色」下拉的展开内容**未采集**（点击后 DOM 零新增），
所以那个按钮只做视觉占位、不接交互，见第 11 节待办。
口头禅也只有「自动」这一句采到了，其余角色没有数据就不画气泡，不现编。

---

## 4. 与 libtv.tv 的差异（诚实清单）

| 项 | libtv.tv | 本项目 | 原因 |
|---|---|---|---|
| Agent 入口 | 独立 agent `libtv_agent_script_copilot` | 复用画布 agent，剧本指令作为 system 附加块 | 本项目没有 agent 引擎，硬造一套只有壳 |
| 提交方式 | 服务端结构化参数 | 前端 → 后端编译 → system prompt | 同上；但契约已对齐，将来可替换 |
| 改编输入 | `contenteditable` 富文本：`上传剧本` / 方向 / 集数三个 `node-chatInlineTag` | chip 行置于输入框上方 + 纯文本模板 | 富文本 tag 需要引入编辑器内核，收益不抵成本 |
| 改编交互 | 模式切换 + 点指令行即灌模板 | 已对齐（无弹窗、无选择器、无确认） | — |
| 执导交互 | 模式切换 + chip + 专属占位文案 | 已对齐（原先是浮层，已改为模式切换） | — |
| 导演角色名 | 7 个真实名称（含在 `aria-label` 里） | 已补齐同一套名字 | — |
| 预设完整设定 | 点击预设会带出一整套字段（payload 未采集） | 点预设只切题材，不伪造其余字段 | 未采集 |
| 画风自定义入口 | 面板顶部有「自定义」入口 | 未实现 | 未采集其交互与提交形态 |

---

## 5. UI 复刻对照（2026-11-02 二次走查后）

首次实现只按「结构猜」做，二次走查拿到真实渲染后修正了几处**方向性错误**：

| 位置 | 首次实现（错） | 站点实际 | 现状 |
|---|---|---|---|
| 导演执导 | 4 列渐变卡片网格，7 张占位卡 | 左箭头 + 一排头像（选中 90px、其余 20px）+ 右箭头 + 选中头像右上角口头禅气泡 + 「导演角色 · 名字」+ 两个药丸动作按钮；点动作即生效，无「确认」 | 已按真实布局重写（2026-11-03 登录态重采） |
| 导演角色名 | 判断为「未采集，用序号占位」 | 名字在头像按钮 `aria-label` 上：自动 / TVC广告 / 悬疑短剧 / 口播带货 / 动画剧情 / 纪录片 / 卡点MV | 已补齐 7 个真名 |
| 题材列表 | 用文字首字做圆形占位 | 32px 圆形插画 + 选中蓝点，行高 48px | 已接真图 |
| 爆款预设 | 纯渐变底色 + 序号 | 缩略图铺满 + `(1)~(8)` 序号 + 文字压图，左重右轻的暗色遮罩 | 已接真图 |
| 预设缩略图 | 以为要单独抓 8 张 | **复用对应题材那张图**（实测预设 1 与题材「玄幻修仙」指向同一 webp） | 一个 `genreIcon(genreKey)` 搞定 |
| 剧本改编 | 全屏遮罩 + 340px 弹窗：4 个方向 chip + 集数 slider/number + 预览条 + 取消/确认 | **面板内模式切换**：无弹窗、无方向选择器、无集数控件、无确认按钮；点指令行直接把模板灌进输入框 | 已按真实形态重写 |
| 改编入口 | 「剧本改编」按钮打开弹窗 | 进入改编态后欢迎区整块换掉（logo + 标题 + 4 条指令行） | 已重写 |
| 改编 chip | 输入框**外部**的摘要 chip（含方向与集数） | 输入框**内部上方**一行，只写「剧本改编」+ `×`，aria-label 为「退出剧本改编」 | 已移到框内 |
| 改编占位 | 未变 | 「输入你的改编想法...」（站点编辑器 `aria-label`） | 已联动 |
| 改编方向词 | `condense` 写作「浓缩剧本」 | 站点灌进去的是「**剧本浓缩**」 | 前后端语义表已同步修正 |
| 导演执导 | 全屏遮罩 + 392px 浮层弹窗 | **面板内模式切换**：欢迎区换成「选择导演角色 或 自定义角色」+ 90px 头像 + 两个药丸；输入框内 chip「导演执导 ×」；占位变「选择视频节点或直接输入你的想法...」 | 已按真实形态重写 |
| 执导角色条 | 站点是 7 个 `size-[90px] scale(0.444)` 按钮并列，中间那个 scale 归 1 | 已按实测重做为 `‹` + 7 枚头像（选中 90px、其余 20px）+ `›`，不再溢出面板 | 已对齐 |
| 执导「自定义角色」 | 无 | 头像上方有下拉入口，展开内容未采集 | 已占位，未接交互 |

仍未对齐的部分：

- 站点「自定义角色」下拉内容未采集，本项目只占位
- 站点「剧本结构」页签在已设定时是浅色高亮；本项目改用**不依赖按钮皮肤的标记**
  （2026-11-04）：每枚胶囊在 `data-filled="true"` 时，左侧 1px 处出一条 2×20px 的
  青色竖条，值文字从 `text-zinc-500` 提到 `text-white`。
- 「剧本结构」胶囊的值从 `20 集` 改成 **`20 集 · 五幕式`**（2026-11-04，用户要求）：
  只报集数看不出选了哪种结构。胶囊内宽 102px，三字结构（三幕式/五幕式）单行放得下，
  四字结构（非线性结构等）会折成两行 —— 靠 `line-clamp-2` + `break-keep`
  （中文只在空格处断，否则「非线性结构」会被拆成「非线性 / 结构」）+
  把「· 」换成不换行空格，实现 `20 集` / `· 非线性结构` 的断法。
  两行 18+30=48 < 58，胶囊高度锁死不变。**只有这一格放宽到两行**：
  其余字段的多选值（「小人物、打工人、…」）在 `break-keep` 下长词组不可断，
  两行只放得下两项，比单行截断更差。
- 值文字默认 `text-white`（设定器卡片是固定深色）。但 `neumorphism` / `do-u-love-mi` /
  `romantic-comic` 会把胶囊刷成浅底，白字在上面只有 1.1:1 —— 这三套皮肤各自补了
  `[data-tab-value="set"] { color: var(--t8-text-main) !important }`，
  组件只负责把 `data-tab-value="set" | "auto"` 暴露出来。
  不要改成继承 button 的 `color`：`fluent` 浅色模式给按钮设了深字却没换背景，会反过来坏掉。
  规则与验证脚本写在 `theme-design-guide.md`。
  为什么不用站点的「页签整体浅色」：主题会给按钮上 `!important` 皮肤
  （见 `theme-design-guide.md`），改 button 自身的底色/边框有一半会被吃掉；
  竖条是内部 `span`，7 套皮肤下都一样可见。
- 站点的方向 / 集数是**富文本节点**，可整体删除、可拖拽；本项目是纯文本，只能整体改写
- 站点改编态模板首位有 `上传剧本` 文件槽位（输入区里的 inline tag）；本项目在同一位置放
  「上传剧本」chip，接 `.txt/.md/.docx/.pdf`（PDF 按坐标重建行，见 12.8）
- 执导态口头禅只有「自动」这一句采到了，其余角色没有数据就不画气泡
- 模式态下本项目会收起顶部 4 张快捷卡片**以及技能行与成本提示**（见 12.5），
  否则 308px 的内容区放不下 4 条指令行 / 头像条

## 6. 视觉素材

题材图（14 张 256×256 webp）、导演头像（7 张 512×512 webp）、
改编态欢迎区素材（`welcome/pencil-ai-gradient.png` 4.5KB + `pencil-ai-filled.svg` 1.4KB + `arrow.svg` 0.7KB）
已本地化到 `public/libtv-assets/`，**来源、体积、原始 URL、使用边界见该目录的 `README.md`**。

改编态 logo 用的是站点的 CSS mask 技巧：`background-image` 铺渐变图，
再用 `mask: url(pencil-ai-filled.svg)` 挖出铅笔轮廓——比直接切图更清晰且可换色。

指令行的 4 个图标（魔法棒 / 内收 / 外扩 / 钩子）没有下载成文件，
而是把站点 iconify `libtv` 图标集里的 `<path d>` 原值内联在 `ScriptAdaptWelcome.tsx` 的 `ICON_PATHS` 里。

⚠️ 这些都是 LibTV 平台用 AI 生成的原创素材，不是通用素材。本地自用可以，对外发布前必须替换。
替换点：`src/data/scriptPreset.ts` 的 `GENRE_WITH_ICON`、
`src/data/scriptDirector.ts` 的 `coverUrl`、
`src/components/ScriptAdaptWelcome.tsx` 里三处 `/libtv-assets/welcome/*` 与 `ICON_PATHS`。

## 7. 未采集项（要补齐先补采集）

1. 8 个爆款预设点击时提交的完整 `setting_list`（目前只切 `genre_key`）
2. 导演角色的差异化**行为**（只知道名字，不知道选不同角色时 prompt 有何不同）
3. 画风「自定义」入口的输入形态与提交字段
4. **改编的剧本上传**：站点模板首位是 `上传剧本` tag，`<input type=file>` 的 `accept`
   为 `.pdf,.txt,.md,.markdown,.doc,.docx`，上传后走什么接口、返回什么结构均未采集
5. 确认后站点实际发给模型的完整请求体（未提交生成，避免消耗账号积分）
6. 题材「其他」没有独立配图（15 个题材只抓到 14 张）

> 已结案：原第 4 项「改编方向菜单与集数弹层的完整选项」——二次走查确认**站点没有这层交互**，
> 方向与集数只是模板里的富文本节点，点它 DOM 零新增。所以不是「没采集到」，是「不存在」。

---

## 8. 验证方式

```bash
# 1. 类型
npx tsc --noEmit

# 2. 前后端语义表一致性 + 改编文案防回归（9 项）
npx tsx --test tests/scriptPresetSemantics.test.ts

# 3. 编译器输出（含未知 key、集数截断等边界）
node C:/Users/Windows/WorkBuddy/rea/tools/smoke-compose.js

# 4. 接口
curl -X POST http://127.0.0.1:18766/api/script/compose \
  -H "Content-Type: application/json" \
  -d '{"adapt":{"direction_key":"hook","episode_count":24}}'

# 5. 改编态 UI 实机验收（需 11422 跑着）
node C:/Users/Windows/WorkBuddy/rea/tools/proj-verify-adapt.mjs
node C:/Users/Windows/WorkBuddy/rea/tools/proj-verify-adapt-exit.mjs
```

实机走查（CDP，不消耗积分）：`tools/verify-compose2.mjs` 验证 UI → payload，
`tools/verify-compose3.mjs` 验证 payload → system message（拦截 `/api/proxy/agent` 并 abort）。
`tools/verify-commit-node2.mjs` 用 `Fetch.fulfillRequest` 伪造模型响应，验证「回复 → 落成节点」全链路
（上游模型不可用时也能验，零开销）。

---

## 9. 产物的归宿：落成画布节点

模型把剧本写在 `reply` 里，聊天里能看，但那是"聊完就没了"。所以剧本回复额外挂一个
**「落成画布节点 · 题材 · N 集」** 按钮，点一下把正文落成画布节点。

设计取舍：

- **用 `idea` 节点**：`add_node` 的可用类型来自 `NODE_REGISTRY`（`validTypes`），
  而 `text` / `text-v2` 只在 `NodeType` 联合类型里存在、**没有注册进 registry**，
  所以传 `text` 会被静默丢弃（`if (!validTypes.has(...)) break;`）。
  `idea` 是当前唯一可创建、能承载长文本（`data.title` + `data.content`）且向下游输出 `prompt` 的节点。
- **做成按钮而不是自动建**：站点没有这方面的实测证据；且自动往用户画布塞节点属于侵入行为，
  编辑器里"多出一个我没要的节点"比"多点一下"更烦人。
- 落成后 `idea` 节点可编辑，其 `prompt` 会向下游输出，可直接接「一键拆解剧本」「导演分镜」等节点。

---

## 10. 设定 chip 的消费策略

站点上设定 chip 是**消息内容的一部分**，发出即消失。本项目照做：
- 编译成功 → 清空三个 chip
- 编译失败 → **保留** chip（用户可直接重试，不用重新点一遍）

---

## 11. 已知待办

- [ ] **模型可用性（当前整条链路唯一的硬阻塞）**。2026-11-03 逐个探测 `data/settings.json`
      里配置的网关（只打 `/v1/models` 与最小 `chat/completions`，8 token）：

      | 配置项 | baseUrl | key | 结果 |
      |---|---|---|---|
      | `agentApiKey` / `llmApiKey` | `api.deepseek.com` | `sk-0f5…9587` | **401**，`Authentication Fails` |
      | `advancedProviders[7]` | `xixiapi.com` | `sk-GaP…UC21` | key 有效（74 个模型），但账户 **额度为负** `-$0.0076`，403 `insufficient_user_quota` |
      | `advancedProviders[2]` | `ark.cn-beijing.volces.com` | `ark-89…6217` | 401，`API key status is not active` |
      | `advancedProviders[3]` | `ai.ctaigw.cn` | `a071…55a5` | 200，但只有 2 个媒体模型，无对话模型 |
      | `advancedProviders[4]` | `zhenze-huhehaote.cmecloud.cn` | `SW_cs…AiZ4` | 路径 404，非 OpenAI 兼容对话入口 |

      另外 `agentModels` 里是 `deepseek-flash` / `deepseek-v4-pro`，而 xixiapi 上实际叫
      `deepseek-v4.1-flash` / `deepseek-v4.1-flash-hc` —— **就算换了 key 和 baseUrl 也得改模型名**，
      否则报的是模型不存在。可在 xixiapi 后台补充账户余额，再把
      `agentBaseUrl` / `agentApiKey` / `agentModels` 三件套一起改成一致的值。
- [ ] 剧本节点目前是单张 `idea` 卡片；若要做成站点那种分集结构（每集一张卡 / 一张卡分集段落），
      需要后端解析结构化剧本再批量建节点。
- [ ] `unknown_keys` 目前只 `console.warn`，可考虑在开发模式下直接断言失败。
- [x] **改编态的「上传剧本」槽位**（2026-11-03 完成，2026-11-04 补 `.pdf`）。
      已支持：纯文本（`file.text()`）、`.docx`（`fflate` 解 `word/document.xml`）、
      `.pdf`（pdfjs 按坐标重建行，见 12.8）→ chip 展示 → 发送时拼成 `【剧本原文：…】` 段
      → 发后清空。站点上传后到底走附件还是抽文本进 prompt 仍未采集。
- [x] **模式态收起顶部 4 张快捷卡片**（`TOOL_CARDS`，改编/执导都收起）。
      当时留下的「内容区不够高」问题已在 12.5 解决：再叠加「技能行 + 成本提示」一起隐藏，
      内容区从 220px 提到 308px，4 条指令行与头像条都能完整显示。
- [ ] 「自定义角色」下拉：点击后 DOM 零新增，展开内容未采集（与「改编方向 tag」同一现象）。
      要么是 Radix popper 渲染在 shadow 里，要么需要 hover 触发，未验证。


---

## 12. 迁移到「软件更新版本」项目的接入点（2026-11-03）

目标项目：`D:\软件更新版本`（v2.1.34）。它与原项目最大的不同是**右下角面板被重写过**，
所以这次不是覆盖文件，而是把剧本能力嫁接到新版面板上。

### 12.1 面板差异与适配

| 维度 | 原项目 | 新项目 | 本次处理 |
|---|---|---|---|
| 输入区 | `textarea` + `value/onChange` | `contenteditable` + `applyEditorState` 反读 DOM | 所有灌模板统一走 `applyEditorState(text, [], caret)` |
| 发送链路 | 单次请求 | `runAgentToolLoop` 多轮 MCP 工具循环 | 编译只做一次，结果用闭包变量 `scriptBlock` 复用到每轮 `request` |
| system 拼接 | 直接拼 | `buildSystemPrompt(...) + skillContext` | 编译块追加在**最后**：`${base}\n\n${scriptBlock}` |
| 面板容器 | 普通 fixed 浮层 | 带 `backdrop-blur-xl` | 见 12.2 |
| 面板宽度 | 420px | 512px（2026-11-03 按用户要求加宽） | 剧本 chip 与改编原文 chip 在 420 里太挤 |
| 面板高度 | 较小 | `top:114` + `bottom:1.5rem`，900px 窗口下可用 **808px**，内容区仅 **308px** | 见 12.5：模式态必须让出垂直空间 |
| 节点类型 | `idea` | 同 | 一致，`add_node` 可用 |

### 12.2 两个必须记住的坑

**坑一：`backdrop-blur` 会把 `position: fixed` 后代困住。**
面板根节点带 `backdrop-blur-xl`，CSS 上它会为 fixed 子元素创建包含块，
于是 1040px 的设定器弹窗被压进面板框里（面板越宽越明显）。
修法：设定器用 `createPortal(..., document.body)` 挂到 body。

**坑二：模式 chip 不能放进编辑器的定位容器。**
占位文案是 `absolute left-3 top-2`，参照的是编辑器包裹层。
把 chip 塞进同一个包裹层会让占位文案顶到 chip 上。
修法：`relative flex-1` 改成 `flex flex-1 flex-col`，编辑框与占位文案再单独包一层 `relative`。

### 12.3 验证方式（新项目）

```bash
# 类型（含项目引用）
npx tsc -b

# 前后端语义表一致性（9 项）
node --experimental-strip-types --test tests/scriptPresetSemantics.test.ts

# .docx / 纯文本 / 部首归一解析（21 项，夹具在测试里用 fflate 现造，不存二进制）
node --experimental-strip-types --test tests/scriptFileText.test.ts

# 报错文案映射（8 项，用例取自真实上游原文）
node --experimental-strip-types --test tests/agentErrorHint.test.ts

# 摘要行与融合题材（4 项）
node --experimental-strip-types --test tests/scriptPresetSummary.test.ts

# 编译器（改完 backend/src/prompts 后要重启后端，它没有热重载）
curl -X POST http://127.0.0.1:18766/api/script/compose \
  -H "Content-Type: application/json" \
  -d '{"preset":{"genre_key":"fantasy_xianxia","fusion_genre_key":"suspense_mystery","structure_key":"three_act","episode_count":20,"setting_list":[]}}'
# 期望 summary: 玄幻修仙 + 悬疑推理 · 20 集
# 期望 prompt_block 含「→ 融合题材（与主题材混合，不并列成两个故事）」
```

真实浏览器验证（CDP）确认的完整链路：

```
点「剧本设定器」→ 选题材/结构 → 确认
  → 编辑器回填「基于我的设定，帮我写个剧本」+ chip
  → 点发送
      POST /api/script/compose   {preset:{genre_key, structure_key, episode_count, setting_list}}
      POST /api/proxy/agent      system 末尾追加【剧本创作指令】块
```

实测 system message 长度 27875 字符，剧本块起始偏移 27462（即最末尾）。

改编态上传 `.docx` 的实测记录（2026-11-03）：

```
塞 5 字节伪 .docx → 提示「这个 .docx 打不开，可能文件损坏或不是 Word 文档」
塞 42970 字节真实 .docx → chip「sample.docx · 3,063 字」
点「强化剧本里情节冲突」→ 编辑器「往 强化冲突 方向改编，一共 100 集」
点发送（伪造模型响应，零额度）：
  user content 总长 3104
    「往 强化冲突 方向改编，一共 100 集\n\n【剧本原文：sample.docx】\n合肥庐江矾山文旅宣传短视频矩阵方案…」
  原文段首尾与 docx 正文完全一致，发送后 chip 自动清空
```

**验证时必须开新标签页**：长开的老画布页里 `Blob.arrayBuffer()` 会永不 settle
（表现为上传后既没有 chip 也没有报错）。关掉旧页、`Target.createTarget` 开新页即可。

设定器 UI 重做后的实测（2026-11-03，视口 2552×1308）：

```
弹窗 1040×600     左栏 232      题材列表 172
题材大圆 72%（未融合）/ 56%（融合态，实测 214px）
融合入口 120px 圆，压在主圆右侧；融合后变成第二枚同尺寸圆，交叠约 1/5
底部胶囊 6 个，每个 124×58，图标 + 两行文字 + 右上角展开箭头
图片 23 张全部加载，0 破图

点融合圆 → 右侧整栏换成 14 行候选题材（48px 行高 + 32px 缩略图 + ▸）
选「悬疑推理」→ 第二枚圆出现并与主圆交叠，× 在其右上角，左栏该题材标青色 +
点确认 → 弹窗关闭，编辑器回填「基于我的设定，帮我写个剧本」
        chip「玄幻修仙 + 悬疑推理 · 20 集」（与站点 chip 的 title 原文逐字一致）
```

融合的语义由后端保证（改完 `backend/src/prompts/` 必须重启后端，它没有热重载）：

```
POST /api/script/compose  {preset:{genre_key:"fantasy_xianxia", fusion_genre_key:"suspense_mystery", …}}
  → summary: 玄幻修仙 + 悬疑推理 · 20 集
  → prompt_block:
      - fantasy_xianxia=玄幻修仙 → 题材：修真体系、境界升级、宗门门派
      - suspense_mystery=悬疑推理 → 融合题材（与主题材混合，不并列成两个故事）：案件、谜题、反转
```

### 12.4 报错文案：只加解释，不改原文

`src/utils/agentErrorHint.ts` 把网关的英文报错映射成一句「下一步该做什么」，
在 `AgentPanel` 的 catch 里追加在原始报错之后：

```
请求失败: Authentication Fails, Your api key: ****9587 is invalid (request_id: 3f2a…)

智能体 API Key 无效。去「设置中心 → 智能体」换成可用的 Key；注意 Base URL 与 Key
必须属于同一家服务商，混搭会报这个错。
```

三条纪律：

1. **原文一个字都不改** —— `request_id` 是找服务商工单的唯一凭据。
2. **认不出来的错误不加猜测**（`agentErrorHint` 返回空串），宁可什么都不说。
3. **必须区分 key 错 / 额度空 / 模型名不存在** —— 这三类在上游都是 4xx，
   UI 上原本长得一模一样，但修法完全不同，混为一谈会让人白折腾。
   测试里专门有一条「额度不足不能被当成 key 无效」。

### 12.5 模式态的垂直空间预算（2026-11-03 补）

面板在 900px 窗口下的账：可用总高 808px，头部 + 统计条吃掉约 233px，
内容区只剩 **308px**；底部输入区固定占约 267px。改编欢迎区实测需要 **272px**
（logo 40 + 标题 24 + 12 间距 + 4×39 指令行 + 16 内边距），执导欢迎区 **258px**。
也就是说：**308px 里塞得下，但一点富余都没有**，任何一行多余的控件都会把
第 3、4 条指令行挤出可视区（实机截图里就是被切一半）。

为此定了三条规则：

1. **模式态隐藏「技能」行与成本提示**（`!(adaptMode || directorMode)`）。
   技能在改编/执导下已被钉死，再摆下拉既误导又占 32px；成本提示是给素材识别写的，
   改编态进来的是剧本原文，占 57px。合计让出 **89px**，内容区从 220 → 308。
   「模型」行保留：模式内换模型是真实需求。
2. **欢迎区外层不要加 `py-*`**。`min-h-full` 是相对滚动容器的 content box 算的，
   再加 16px 垂直内边距会让 308px 的容器永远多出 16px 滚动量，右侧凭空冒一根滚动条。
3. **口头禅气泡挂在头像外层的 `div` 上，不能挂在 `button` 上** ——
   头像按钮有 `overflow-hidden rounded-full`，气泡会被裁成月牙。
   同时头像条 `mt-10` 是给气泡留的垂直余量：气泡高度 28 + `mb-2` 8 = 36px，
   余量不够就压到上面「选择导演角色 或 自定义角色」那一行（第一版就是这样翻的）。

验收口径（`tools/np-v-5.mjs` 那套断言可直接复用）：
`body.scrollHeight === body.clientHeight`（不可滚动）、
4 条指令行全部 `bottom <= body.bottom`、气泡 `left >= 头像中心` 且不出面板右边界。

### 12.6 主题的 `button:hover` 会吃掉 Tailwind 的居中（2026-11-04 修）

**现象**：鼠标移到设定器中央的「融合题材」虚线圆上，按钮向右下横跳 60px。

**根因不在组件，在主题 CSS。** `theme-neumorphism.css` 里有：

```css
html[data-theme-visual="neumorphism"] button:not(...):hover { transform: translateY(-1px); }
```

`transform` 是整条覆盖的属性。这个选择器特异性（属性 + 元素 + 伪类）远高于
Tailwind 的 `.-translate-x-1/2`，于是 hover 时 `translate(-50%,-50%)` 被整条替换成
`translateY(-1px)` —— 按钮丢掉居中，正好位移半个自身宽度（120px 的按钮就是 60px）。
`theme-do-u-love-mi.css` / `theme-romantic-comic.css` 的 `transform: scale(1.03)`、
以及它们 `prefers-reduced-motion` 分支里的 `transform: none !important` 是同一个病，
只是位移量不同。当前项目里另有 5 个组件用 `-translate-x-1/2` 做居中，同样中招。

**修法**：主题里的 hover 位移/放大改用**独立属性** `translate` / `scale`。
按 CSS Transforms L2，`translate`/`rotate`/`scale` 与 `transform` 是**相乘**关系，
不再互相覆盖：`translate: 0 -1px` 在原 `translate(-50%,-50%)` 之上再抬 1px。
`transform: none` 一律改成 `scale: 1`（意图只是「不要放大」）。
同时把 `translate`/`scale` 加进这些主题的 `transition` 列表，否则位移会瞬跳。

**不要**在组件里给这个按钮单独打补丁（比如换成 `calc()` 定位）—— 那只是绕开症状，
同仓库里其它居中按钮照跳。改主题是唯一的根治点。

**验收**（`tools/np-fuse-hover-5.mjs`）：依次把 `data-theme-visual` 切成
`neumorphism / do-u-love-mi / romantic-comic / rh / tech`，hover 前后比较**中心点**，
位移必须 ≤3px（neumorphism 应恰好 -1px，另两个是 3% 放大带来的 1.8px），
且 `getComputedStyle(btn).transform` 始终是 `matrix(1,0,0,1,-60,-60)`。
修之前实测是 60px 的来回跳（每帧在 (831,299) 与 (891,358) 之间反复）。

### 12.7 主题把「选中态」整条压掉，表现为「按钮点了没反应」（2026-11-04 修）

**现象**：点「剧本结构」里的三幕式、五幕式等按钮，没有任何视觉变化，用户判断为点击无效。

**实际状态是对的**。CDP 逐帧验证：点击后 `onClick` 正常触发，`structureKey` 正常写入，
按钮的 `className` 也确实从 `border-white/[0.09]` 换成了
`border-cyan-400/70 bg-cyan-400/10 text-cyan-100`。**坏的只是视觉**。

**根因仍是主题 CSS**，与 12.6 同源：

```css
html[data-theme-visual="neumorphism"] button:not(...) {
  background: … !important;
  border: 1px solid … !important;
  color: … !important;
}
```

这条规则把**每个** button 的背景、边框、文字色都用 `!important` 接管了。
组件靠 Tailwind 类表达的选中外观在 `!important` 面前一律无效 ——
实测 `neumorphism` / `do-u-love-mi` / `romantic-comic` 三个主题下，
选中与未选中的 `getComputedStyle` **完全一致**，截图像素逐字节相同。
另外四个主题（`rh` / `fluent` / `tech-cosmic` / `core`）不覆盖按钮底色，
所以它们的选中态一直是正常的 —— 这也解释了「换个主题就好了」这种反馈。

**修法**：把「选中」升级成组件与主题之间的契约，而不是继续堆 Tailwind 颜色类。

1. 组件侧给有选中语义的控件加 `data-active={选中 || undefined}`：
   底部 6 个胶囊、各设定项选项、剧本结构的 8 种结构、AgentPanel 的「剧本改编 / 导演执导」chip。
   `data-active` 是本仓库既有的约定（`ApiSettings`、`ScriptDirectorWelcome` 都在用），没有新造词汇。
2. 主题侧在通用按钮规则后面补 `[data-active="true"]` 的样式，用该主题自己的强调色。
   两条硬约束：
   - 选择器必须**与通用规则同构**（连排除项一起照抄），否则特异性压不过它；
   - 必须写在 **`:hover` 之后**。`hover` 通常把 `color` 改成强调色，与选中填充同色系，
     特异性相同时由顺序决定 —— 写在前面会出现「鼠标一停在选中项上文字就消失」
     （实测过：按钮变成一块没有文字的蓝方块）。
3. 不要在组件里写 `!border-cyan-400` 这类带 `!` 的 Tailwind 类来硬顶：
   那是把颜色焊死进组件，正好违反「组件只引用语义 token」的约定。

**验收**（`tools/probe-selected-hover.mjs`、`tools/probe-structure-theme.mjs`）：
逐主题比对点击前后的截图与计算样式；再检查「选中 + hover」时
`color` 与 `background-image` 必须与静止时**完全一致**，且文字可见。

### 12.8 PDF 提取的两个字体陷阱（2026-11-04 补）

正文解析在 `src/utils/scriptFileText.ts` 的 `extractPdfText`。下面两个坑都不是
「代码写错了」，而是 PDF / 运行环境本身的特性，**都不会报错**，只能靠事后检测。

#### 坑一：部首字形冒充正字

宋体一类字体把 页/小/门/风 的偏旁单独做了字形。PDF 里缺 ToUnicode 表时，
pdfjs 取出来的是部首而不是正字：

| 提取到 | 码点 | 应该是 | NFKC 能还原吗 |
|---|---|---|---|
| `⻚` | U+2EDA（部首补充段） | 页 | **不能**（原样返回） |
| `⻔` | U+2ED4（部首补充段） | 门 | **不能** |
| `⻛` | U+2EDB（部首补充段） | 风 | **不能** |
| `⼩` | U+2F29（康熙部首段） | 小 | 能 |
| `⼀` | U+2F00（康熙部首段） | 一 | 能 |
| `⽼` | U+2F7C（康熙部首段） | 老 | 能 |

这些字符**全是合法的 Unicode**，原有的乱码检测（U+FFFD、私用区 U+E000–F8FF）
一个都抓不到 —— 正文就这么带着错字被送去改编。

处理分两层：

1. `normalizeCjkRadicals()` 只对 `U+2E80–U+2FDF` 里的字符逐个调 NFKC，
   并且只在结果落在 CJK 统一表意文字（`U+3400–4DBF` / `4E00–9FFF` / `F900–FAFF`）时才采纳。
   **不能对整篇套 NFKC**：实测它会把全角冒号 `：`(U+FF1A) 压成 ASCII `:`(U+3A)，
   台词标点会被悄悄改掉。所以是按字符判断，不是按整串。
2. 归一之后还在的（实际全是部首补充段），**不猜、不拦**，只统计数量走 `warning`：
   「PDF 里有 N 个部首字形（如 ⻚ ⻔ ⻛），字体缺字符映射，正文可能有错字；
   用 Word 另存为 .docx 再上传更稳妥」。
   猜一个形近字糊进去等于往正文注入错字，而且用户肉眼看不出来 —— 比留着部首更糟。

#### 坑二：`import.meta.env` 在 node 里不存在，整个测试文件导不进来

`PDF_CMAP_URL` 原本写在模块顶层：`` `${import.meta.env.BASE_URL}pdfjs/cmaps/` ``。
浏览器里没问题，但 `node --experimental-strip-types --test` 里 `import.meta.env` 是
`undefined`，模块**加载阶段**就抛 TypeError —— 不是某条用例失败，是整个文件一条都不跑。
这个状态持续了一段时间没人发现：输出里只有一行 `✖ tests\scriptFileText.test.ts`，
底下 12 条 docx 用例其实一直没执行，「测试是绿的」是错觉。

现在改成 `import.meta.env?.BASE_URL ?? '/'`（`nodePlacement` / `nodeRegistry`
早就这么写，是对的做法）。同一处还顺手删掉了一条过期断言：
`.pdf 暂不支持` —— PDF 上线后没人改，它断言的是一个已经不存在的行为了。

#### 提示语落在哪里

`readScriptFile` 的 `warning` 由 `AgentPanel` 塞进 `ScriptAdaptWelcome` 的 `error` 槽位
（琥珀色 `text-amber-300/85`，与真正的报错同色，视觉上说得通）。
那里原本是 `shrink-0`：短提示（「已截断」）没事，部首那条长一倍多，
会把模式 chip 那一行顶出面板右边缘，已改成 `min-w-0` 让它自己收缩换行。
实测 438px 的行宽下折成 2 行，`row.scrollWidth === row.clientWidth`，页面无横向溢出。

#### 验收

```bash
node --experimental-strip-types --test tests/scriptFileText.test.ts
# 21 项全绿（含 5 条部首归一）

node tools/pdf-parse-probe.mjs http://127.0.0.1:11422/ D:/tmp/multi-page.pdf
# 把字节 base64 注入页面后调真 readScriptFile。为什么不走 fetch：
# dev 下 Vite 对 public/ 里的 .pdf 返回 204（同目录 png 正常 200），拿不到字节。
# 期望：⼩/⼀/⽼ → 小/一/老；⻚/⻔/⻛ 保留 + warning 报 6 个

node tools/np-verify-pdf-warning.mjs
# 真实面板上传（DOM.setFileInputFiles），断言提示出现 + 那一行没撑破
```


