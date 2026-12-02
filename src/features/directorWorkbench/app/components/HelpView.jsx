import {
  AlertTriangle,
  BookOpen,
  Check,
  Clapperboard,
  Cog,
  Cpu,
  Film,
  FolderKanban,
  Info,
  KeyRound,
  Layers,
  LogIn,
  MessageSquareText,
  Palette,
  Settings,
  Sparkles,
  Wand2,
} from "lucide-react";

const QUICK_STEPS = [
  {
    num: 1,
    title: "填创意",
    desc: "在「创意策划」输入项目名与创意描述，选择视频类型与创作模式。",
  },
  {
    num: 2,
    title: "一键生成",
    desc: "点击「从创意生成剧本」，AI 产出策划、剧本、角色/场景/道具与分镜。",
  },
  {
    num: 3,
    title: "推进到画布",
    desc: "按流程做完提取、Prompt、分镜，再导入画布进入生产生成。",
  },
];

const WORKFLOW_STEPS = [
  {
    index: "01",
    view: "创意策划",
    icon: Sparkles,
    desc: "项目起点：把想法、剧本素材或广告目标交给创意导演 Agent。",
    actions: [
      "填写「项目名称」与「创意描述」。",
      "选择「视频类型」，自动匹配对应 Skill（超级编剧大师 / TVC 广告导演）。",
      "选择创作模式：「快速生成」一键出全包，或「步骤式创作」分步精写。",
      "点「从创意生成剧本」一键生成导演工程，或「导入已有剧本」从本地文件导入。",
    ],
    tips: "创意描述越具体，AI 生成的剧本、分镜与 Prompt 越精准。",
  },
  {
    index: "02",
    view: "剧本开发",
    icon: BookOpen,
    desc: "生成或导入完整剧本，并按场次整理、编辑与检查。",
    actions: [
      "生成/导入剧本后，可在场次卡片上编辑标题、地点、时间、内/外景、剧情与备注。",
      "可拆分场次；用搜索与筛选（地点 / 时间 / 角色）快速定位。",
      "运行「剧本一致性检查」，处理前后矛盾与遗漏。",
      "时间线可点击跳转到对应场次；完成剧本后进入资产提取。",
    ],
    tips: "剧本是后续资产与 Prompt 的依据；修改后需重新提取资产。",
  },
  {
    index: "03",
    view: "角色与场景提取",
    icon: Layers,
    desc: "从剧本提取角色、场景与道具资产，保证后续画面一致性。",
    actions: [
      "点击提取，Seedance Script Director 3 并发精提取场次、角色、场景、道具；快速扫描可先用。",
      "可上传本地参考图（角色 / 场景 / 道具）作为导入资产。",
      "可替换某个资产的图片；选定生图平台与模型后「一键生成所有资产图片」。",
      "这些资产会自动匹配到 Prompt、Prompt 优化与分镜。",
    ],
    tips: "资产一致性影响后续生图；用参考图固定角色造型可大幅提升稳定性。",
  },
  {
    index: "04",
    view: "Prompt 生成",
    icon: MessageSquareText,
    desc: "生成 Seedance Prompt 组，并同步产出分镜数据。",
    actions: [
      "先在上一步提取好资产；选择「固定时长」或「Auto 时长」。",
      "点「生成 Prompt / 重新生成」，内置 Seedance Script Director 快速模式生成 00-15 秒 Prompt。",
      "生成中可「终止生成」；每条 Prompt 可复制、可直接编辑（修改后标记「已编辑」）。",
      "顶部显示「导演视觉参考」状态，若变更后需重新生成才生效。",
    ],
    tips: "长剧本在 Auto 时长下会自动按场次分块顺序生成，避免单次超大调用过慢。",
  },
  {
    index: "05",
    view: "Prompt 优化",
    icon: Wand2,
    desc: "对话式精修已生成的 Prompt。",
    actions: [
      "进入对话优化，逐条精修情绪、镜头、画面与对白。",
      "应用后回到分镜查看结果，再进入下一步。",
    ],
    tips: "优化只改摄影语言，不改剧情事实与原始对白。",
  },
  {
    index: "06",
    view: "分镜设计",
    icon: Clapperboard,
    desc: "把每组 Prompt 落成可识别、可编辑的分镜。",
    actions: [
      "镜头列表可查看、新增、删除镜头；选择镜头查看详情。",
      "编辑景别、焦段、运镜、时长、状态与描述。",
      "用分镜网格控制器调整布局。",
    ],
    tips: "分镜与 Prompt 是按 00-15 秒组同步生成的。",
  },
  {
    index: "07",
    view: "导入画布",
    icon: Cog,
    desc: "把分镜/镜头/资源导入制作画布，进入生产式生成。",
    actions: [
      "选择要处理的镜头与目标画布。",
      "将分镜与相关资源导入画布，进行素材生成。",
    ],
    tips: "导入前先确认画布类型与模型设置。",
  },
  {
    index: "08",
    view: "进入画布",
    icon: LogIn,
    desc: "进入最近使用的制作画布继续制作。",
    actions: ["点击「进入画布」加载最近使用的画布，或在画布中手动创建。"],
    tips: "这里的画布是真正的节点式生成工作区。",
  },
];

const EXTRAS = [
  {
    label: "大师对比",
    icon: Film,
    desc: "用不同导演大师的创作方法，一键重读并重写分镜/镜头。",
    actions: ["选择一位导演大师（诺兰、维伦纽瓦、王家卫等）。", "应用后系统按该大师的方法重读镜头并重写分镜/镜头。"],
  },
  {
    label: "剪辑建议",
    icon: Wand2,
    desc: "对分镜与内容给出节奏、声音、转场的后期建议。",
    actions: ["查看 AI 给出的剪辑点建议（节奏 / 声音 / 转场）。", "确认后期方案后标记完成。"],
  },
  {
    label: "导出",
    icon: Check,
    desc: "导出项目资产包。",
    actions: ["在顶部工具栏点「导出项目」下载完整 JSON（含策划、剧本、资产、分镜、Prompt）。"],
  },
];

const PROJECT_LINKS = [
  { label: "项目概览", desc: "回到创意策划，总览项目与 AI 状态。" },
  { label: "素材管理", desc: "查看与整理角色、场景、道具等素材资产。" },
  { label: "批注审阅", desc: "对分镜/内容做审阅与批注。" },
  { label: "使用说明", desc: "本文档：导演台整体用法。" },
  { label: "设置中心", desc: "配置中转站（LLM + 生图）与各视频模型 API。" },
];

export function HelpView() {
  return (
    <div className="settings-view help-view">
      <div className="settings-header">
        <div>
          <span className="eyebrow">Guide</span>
          <h2>导演台使用说明</h2>
          <p className="settings-subtitle">
            这是一个从创意到制作画布的一站式 AI 导演工作台。左侧「制作流程」按顺序推进各环节，顶部标签用于切换到具体视图，左下「项目导航」提供快捷入口。本文详细说明整个导演台的用法。
          </p>
        </div>
      </div>

      {/* 快速上手 */}
      <section className="settings-section">
        <div className="section-title-row">
          <h3><Sparkles size={16} /> 快速上手（三步）</h3>
          <span className="section-hint">最快的完整链路</span>
        </div>
        <div className="help-quick">
          {QUICK_STEPS.map((step) => (
            <div className="help-quick-step" key={step.num}>
              <span className="help-quick-num">{step.num}</span>
              <div>
                <strong>{step.title}</strong>
                <p>{step.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 界面总览 */}
      <section className="settings-section">
        <div className="section-title-row">
          <h3><FolderKanban size={16} /> 界面总览</h3>
          <span className="section-hint">先认识四个区域</span>
        </div>
        <div className="help-list">
          <div className="help-list-item">
            <strong>顶部工具栏</strong>
            <span>项目名（点击可重命名）、保存状态、项目切换 / 新建 / 刷新、导出项目。</span>
          </div>
          <div className="help-list-item">
            <strong>左侧导航</strong>
            <span>「制作流程」8 步（有未开始 / 进行中 / 已完成状态）+「项目导航」快捷入口。</span>
          </div>
          <div className="help-list-item">
            <strong>状态面板</strong>
            <span>AI 状态（进行中 / 完成 / 出错）、思考步骤、AI 建议（可接受 / 忽略）、清除错误。</span>
          </div>
          <div className="help-list-item">
            <strong>中央工作区</strong>
            <span>顶部标签切换视图，下方是当前步骤的具体操作区。</span>
          </div>
        </div>
      </section>

      {/* 制作流程详解 */}
      <section className="settings-section">
        <div className="section-title-row">
          <h3><BookOpen size={16} /> 制作流程详解（08 步）</h3>
          <span className="section-hint">每步的用途与关键操作</span>
        </div>
        <div className="help-step-list">
          {WORKFLOW_STEPS.map((step) => {
            const Icon = step.icon;
            return (
              <div className="help-step-block" key={step.index}>
                <div className="help-step-head">
                  <span className="help-step-index">{step.index}</span>
                  <Icon size={16} />
                  <strong>{step.view}</strong>
                </div>
                <p className="help-step-desc">{step.desc}</p>
                <ul className="help-step-actions">
                  {step.actions.map((action) => (
                    <li key={action}>{action}</li>
                  ))}
                </ul>
                {step.tips && <p className="help-step-tips"><Info size={12} /> {step.tips}</p>}
              </div>
            );
          })}
        </div>
      </section>

      {/* 补充视图 */}
      <section className="settings-section">
        <div className="section-title-row">
          <h3><Film size={16} /> 补充视图</h3>
          <span className="section-hint">顶部标签可额外访问</span>
        </div>
        <div className="help-list">
          {EXTRAS.map((extra) => {
            const Icon = extra.icon;
            return (
              <div className="help-list-item help-list-item--nested" key={extra.label}>
                <strong><Icon size={14} /> {extra.label}</strong>
                <span>{extra.desc}</span>
                <ul className="help-step-actions">
                  {extra.actions.map((action) => (
                    <li key={action}>{action}</li>
                  ))}
                </ul>
              </div>
            );
          })}
          <div className="help-list-item help-list-item--nested">
            <strong><Settings size={14} /> 设置</strong>
            <span>中转站、视频模型 API、通用设置与连接测试，见下文。</span>
          </div>
        </div>
      </section>

      {/* 项目导航 */}
      <section className="settings-section">
        <div className="section-title-row">
          <h3><FolderKanban size={16} /> 项目导航</h3>
          <span className="section-hint">左下快捷入口</span>
        </div>
        <div className="help-list">
          {PROJECT_LINKS.map((link) => (
            <div className="help-list-item" key={link.label}>
              <strong>{link.label}</strong>
              <span>{link.desc}</span>
            </div>
          ))}
        </div>
      </section>

      {/* 设置中心 */}
      <section className="settings-section">
        <div className="section-title-row">
          <h3><Settings size={16} /> 设置中心（生成前请确认）</h3>
          <span className="section-hint">中转站 & 视频模型 API</span>
        </div>
        <div className="help-list">
          <div className="help-list-item">
            <strong><KeyRound size={14} /> 中转站（LLM + 生图）</strong>
            <span>统一管理文本与图片生成：选预设、填 Base URL 与 API Key、选模型，可「测试连接」。开关键才生效；一个 Key 即可同时跑文本与生图。</span>
          </div>
          <div className="help-list-item">
            <strong><Cpu size={14} /> 视频模型 API</strong>
            <span>Seedance / Seedream 等模型独立配置，逐个启用并填 Key、Endpoint 与模型名；生成视频时优先走真实 API，未配置则回退 Mock。</span>
          </div>
          <div className="help-list-item">
            <strong><Palette size={14} /> 通用设置</strong>
            <span>设置默认模型、Mock 回退等行为。所有 Key 仅保存在本地浏览器，不会上传到任何服务器。</span>
          </div>
        </div>
      </section>

      {/* Prompt 生成说明 */}
      <section className="settings-section">
        <div className="section-title-row">
          <h3><MessageSquareText size={16} /> Prompt 生成说明</h3>
          <span className="section-hint">固定时长 vs Auto 时长</span>
        </div>
        <div className="help-list">
          <div className="help-list-item">
            <strong>固定时长</strong>
            <span>按项目总时长固定切分 00-15 秒组，最后一组可用余数；组数与总时长严格匹配，若不符会报错。</span>
          </div>
          <div className="help-list-item">
            <strong>Auto 时长</strong>
            <span>不固定组数，由剧情节奏自然决定；每组不超过 15 秒。长剧本会自动按场次分块顺序生成，避免单次超大调用过慢。</span>
          </div>
        </div>
      </section>

      {/* 常见问题 */}
      <section className="settings-section">
        <div className="section-title-row">
          <h3><AlertTriangle size={16} /> 常见问题</h3>
          <span className="section-hint">报错时先对照排查</span>
        </div>
        <div className="help-list">
          <div className="help-list-item">
            <strong>需要先配置 LLM 吗？</strong>
            <span>一键生成、Prompt 生成需要中转站 LLM（或「LLM 独立 API Key」）已配置，并在 AI 助手中选中模型；未配置会明确报错，不会静默回退。</span>
          </div>
          <div className="help-list-item">
            <strong>inference tpm exhausted</strong>
            <span>所用模型的每分钟 token 配额（限流）耗尽。应用会自动等待后重试；仍失败请等 1~2 分钟、换更高额度模型或提升 API 额度。</span>
          </div>
          <div className="help-list-item">
            <strong>LLM 请求超时</strong>
            <span>单次生成时间过长，已把默认超时放宽（4 分钟，Seedance 这条 5 分钟）；仍超时说明模型对当前内容过慢，可缩短内容或换更快模型。</span>
          </div>
          <div className="help-list-item">
            <strong>资产没有图片？</strong>
            <span>先在 AI 助手中选择生图平台与模型，再到「素材管理」点「一键生成所有资产图片」，或直接上传本地参考图。</span>
          </div>
        </div>
      </section>

      <div className="help-footer">
        <span><Info size={14} /> 本说明为导演台整体用法摘要，界面顶部与左侧均为入口；具体以各视图内提示为准。</span>
      </div>
    </div>
  );
}
