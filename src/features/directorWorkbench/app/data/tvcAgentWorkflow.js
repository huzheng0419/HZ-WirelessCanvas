/**
 * TVC 广告导演 Skill「创意策划」多步工作流定义
 *
 * 由创意策划 Agent 在视频类型为"广告片 / TVC / 产品展示"时调用，
 * 围绕产品分步产出 TVC 创意方案、画风、分镜、Multi-Phase 脚本与 End Frame。
 */

export const TVC_STEPS = [
  {
    id: "brief",
    index: 1,
    title: "简报与策略",
    outputLabel: "简报",
    task: "确认 3 个不可假设项：产品、产品参考图、时长（15s/30s/60s）。若缺失则明确询问并给出建议默认值；选择合适的产品植入策略（产品电影化拆解 / 品牌世界穿梭 / 生活方式短片），并说明理由。",
    optionGroups: [
      { label: "产品植入策略", options: ["产品电影化拆解", "品牌世界穿梭", "生活方式短片"] },
      { label: "时长", options: ["15 秒", "30 秒", "60 秒"] },
    ],
    selfCheck: [
      "是否明确了产品、产品参考图与时长？",
      "产品植入策略是否与产品特性匹配？",
    ],
  },
  {
    id: "artStyle",
    index: 2,
    title: "画风与创意方向",
    outputLabel: "画风方向",
    task: "从 5 种画风方向中选定一种（A 真人实拍/摄影级 / B 真人电影剧照 / C 3A 游戏CG / D 高精CG引擎级 / E 特定美学），给出该画风的画质锚定、风格锚定、关键词与最佳适配类型，并说明选择的理由。",
    optionGroups: [
      { label: "画风方向", options: ["A 真人实拍·摄影级", "B 真人电影剧照", "C 3A 游戏CG", "D 高精CG引擎级", "E 特定美学"] },
    ],
    selfCheck: [
      "是否选定了明确的画风方向（A-E）并给出理由？",
      "画风是否与产品调性及品牌目标匹配？",
    ],
  },
  {
    id: "shots",
    index: 3,
    title: "分镜与 Phase 脚本",
    outputLabel: "分镜 + Multi-Phase",
    task: "按时长生成 TVC 分镜（30s 品牌世界穿梭型 / 15s 型等），每镜给出 code、beat、world（产品世界/品牌世界/交叉）、sceneType、duration、景别、焦段、运镜、光影、构图、productVisible。并生成 Multi-Phase 视频提示词：每个 Phase 独立编号、秒数从 0 开始，写清 Phase 序号、时间范围、标题、所属世界、镜头内容（景别+运镜+描述+光影），以及贯穿全片的光影系统。",
    optionGroups: [
      { label: "结构类型", options: ["品牌世界穿梭型", "产品世界型", "生活方式型"] },
      { label: "节奏", options: ["快切高能", "舒缓高级"] },
    ],
    selfCheck: [
      "分镜是否覆盖完整时长？是否包含 Hook、核心卖点、Hero 与 End Frame？",
      "Multi-Phase 是否按 World 交替并有清晰的光影系统？",
      "是否遵守 6 层 Prompt 结构写【基础设定】【氛围与画质】【声音】【画面内容】？",
    ],
  },
  {
    id: "validate",
    index: 4,
    title: "产品出镜率验证",
    outputLabel: "验证报告",
    task: "按铁律校验分镜：全片产品可见格占比是否 ≥70%；单张 Grid 无产品格是否 ≤2；是否禁止连续 3 格以上无产品。校验不通过时，给出具体需增加 / 调整的镜头，并修订分镜直至通过。",
    optionGroups: [
      { label: "校验策略", options: ["自动修订至通过", "仅报告不修改"] },
    ],
    selfCheck: [
      "产品出镜率是否 ≥ 70%？",
      "是否无连续 3 格以上无产品？单张无产品格是否 ≤ 2？",
      "若未通过，是否给出了可执行、可落地的调整方案？",
    ],
  },
  {
    id: "endframe",
    index: 5,
    title: "End Frame 与输出",
    outputLabel: "End Frame + 产出",
    task: "生成 End Frame：产品居中或偏置占画面 20%-40%，预留 Logo 空间与 Slogan 空间、背景简洁不分散注意力；满足 3 秒规则与 3 元素规则。最后整理本项目的完整产出清单（创意方案 / 画风 / 分镜 / Multi-Phase 脚本 / End Frame / 出镜率验证），并可给出写入项目所需的镜头与 Prompt 数据。",
    optionGroups: [
      { label: "End Frame 构图", options: ["产品居中", "产品偏置（三分法）"] },
      { label: "背景", options: ["纯净简洁", "品牌氛围场景"] },
    ],
    selfCheck: [
      "End Frame 是否满足构图、Logo/Slogan 空间、3 秒与 3 元素规则？",
      "是否给出了完整、可落地的最终产出清单？",
    ],
  },
];

export const TVC_STEP_BY_ID = Object.fromEntries(
  TVC_STEPS.map((step) => [step.id, step]),
);

export function getTvcStep(stepId) {
  return TVC_STEP_BY_ID[stepId] || null;
}
