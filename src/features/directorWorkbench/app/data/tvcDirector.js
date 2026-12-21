/**
 * TVC 广告导演 Skill（内嵌版）
 *
 * 基于 tvc-director skill 的核心方法论，内嵌为网页应用的内置数据和逻辑。
 * 当视频类型选择"广告片"时，自动启用本 Skill。
 *
 * 包含：
 * - 5 种画风方向（A-E）
 * - 3 种产品植入策略
 * - 12 种 TVC 场景类型
 * - 6 层 Prompt 结构
 * - TVC 分镜模板（产品世界/品牌世界交替 + End Frame）
 * - Multi-Phase 视频提示词格式
 * - 产品出镜率验证
 * - End Frame 系统
 */

// ==================== 5 种画风方向 ====================

export const tvcArtStyles = [
  {
    id: "A",
    name: "真人实拍/摄影级",
    description: "像真实摄影照片，类似产品摄影、苹果广告",
    qualityAnchor: "真人实拍，电影级摄影，8K超清分辨率",
    styleAnchor: "真实皮肤毛孔质感，自然光照，电影胶片色彩",
    keywords: ["真人实拍", "电影级摄影", "真实皮肤", "自然光照", "产品摄影"],
    bestFor: ["产品特写", "生活方式", "情感场景", "高端品牌"],
  },
  {
    id: "B",
    name: "真人电影剧照",
    description: "介于真人和CG之间，类似漫威电影、权力的游戏",
    qualityAnchor: "真人电影剧照质感，8K超清分辨率",
    styleAnchor: "真实皮肤纹理和毛发细节，电影级调色",
    keywords: ["电影剧照", "影视级", "真实纹理", "电影调色", "叙事感"],
    bestFor: ["品牌故事", "剧情广告", "史诗感", "人物驱动"],
  },
  {
    id: "C",
    name: "3A游戏CG",
    description: "高品质游戏CG渲染，类似最终幻想CG、原神过场",
    qualityAnchor: "大师级CG渲染，8K超清分辨率",
    styleAnchor: "3A大作3D游戏风格，电影级调色",
    keywords: ["3A游戏", "CG渲染", "游戏过场", "精致CG", "理想化美感"],
    bestFor: ["科技产品", "游戏周边", "未来感", "年轻化品牌"],
  },
  {
    id: "D",
    name: "高精CG引擎级",
    description: "全CG但追求接近真实的顶级质感，类似头号玩家、虚幻引擎5",
    qualityAnchor: "虚幻引擎5渲染，8K超清分辨率",
    styleAnchor: "次表面散射皮肤，PBR材质，全局光照，电影级CG视效",
    keywords: ["虚幻引擎5", "光线追踪", "PBR材质", "超写实CG", "以假乱真"],
    bestFor: ["产品电影化拆解", "科技感", "未来产品", "视觉奇观"],
  },
  {
    id: "E",
    name: "特定美学风格",
    description: "水墨、赛博朋克、动漫等特定风格",
    qualityAnchor: "电影级画质，8K超清分辨率",
    styleAnchor: "写意光影，极简构图",
    keywords: ["特定美学", "风格化", "艺术感"],
    subStyles: [
      { name: "中国水墨美学", anchor: "中国水墨美学，写意光影" },
      { name: "赛博朋克", anchor: "赛博朋克美学，霓虹雨夜" },
      { name: "日系动漫", anchor: "日系动漫风格，赛璐璐着色" },
      { name: "吉卜力风格", anchor: "Studio Ghibli风格，手绘质感" },
      { name: "暗黑写实", anchor: "低调摄影，高对比度，颗粒感" },
      { name: "治愈系", anchor: "Golden Hour暖光，梦幻散景" },
    ],
    bestFor: ["品牌调性强烈", "艺术化表达", "文化主题"],
  },
];

// ==================== 3 种产品植入策略 ====================

export const tvcPlacementStrategies = [
  {
    id: "cinematic-breakdown",
    name: "产品电影化拆解",
    description: "产品是唯一主角，纯影棚，多Phase的产品微电影。零件悬浮拆解、材质微距、精确运镜、光影叙事。",
    bestFor: ["科技产品", "精密仪器", "奢侈品", "新品发布"],
    worldType: "纯产品世界",
    shotPattern: "产品从黑暗中觉醒 → Phase-by-Phase功能拆解 → 组装回弹 → 爆发旋转 → 材质微距高潮 → 定格End Frame",
  },
  {
    id: "brand-world-crosscut",
    name: "品牌世界穿梭",
    description: "品牌世界和产品世界轮流出场，用Match Cut衔接。运动相机的世界=跳伞/潜水/滑雪，产品世界=特写拆解。",
    bestFor: ["运动品牌", "户外装备", "汽车", "手表"],
    worldType: "产品世界 ↔ 品牌世界交替",
    shotPattern: "品牌世界Hook(0-5s) → 交叉交替(5-10s) → 产品世界拆解(10-20s) → 品牌世界回归(20-25s) → 产品Hero+End Frame(25-30s)",
  },
  {
    id: "lifestyle-film",
    name: "生活方式短片",
    description: "产品始终待在品牌世界中，不跳出去做影棚特写。跑鞋穿在脚上、手表戴在手腕，通过运镜自然突出产品。",
    bestFor: ["穿戴设备", "快消品", "美妆", "日常用品"],
    worldType: "纯品牌世界",
    shotPattern: "生活场景建立 → 产品自然融入 → 运镜突出产品(低角度/慢动作/景深) → 情感时刻 → 片尾Hero Shot收束",
  },
];

// ==================== 12 种 TVC 场景类型 ====================

export const tvcSceneTypes = [
  // 产品世界镜头
  { id: "hero-shot", name: "产品 Hero Shot", category: "产品世界", description: "主视觉定调，产品居中，双光源，材质精写" },
  { id: "breakdown", name: "产品电影化拆解帧", category: "产品世界", description: "零件悬浮拆解，传感器发光，3-5个组件层级" },
  { id: "feature-viz", name: "功能可视化帧", category: "产品世界", description: "屏幕/UI展示，屏幕光溢出，暗环境" },
  { id: "material-macro", name: "材质微距帧", category: "产品世界", description: "极近材质质感，低角度侧光刻画纹理" },
  { id: "pack-shot", name: "Pack Shot", category: "产品世界", description: "包装+产品同框，微侧15-30度，柔光" },
  { id: "end-frame", name: "End Frame", category: "产品世界", description: "收束定格，产品+Logo空间+Slogan空间" },
  // 品牌世界镜头
  { id: "extreme-sport", name: "极限运动场景", category: "品牌世界", description: "极端环境说服力，冻结最具张力瞬间" },
  { id: "lifestyle", name: "生活方式场景", category: "品牌世界", description: "日常使用共鸣，不经意感，自然光暖调" },
  { id: "emotional", name: "情感场景", category: "品牌世界", description: "人物与产品情感连接，多通道情绪传递" },
  { id: "environment-empty", name: "环境氛围空镜", category: "品牌世界", description: "无人物，光影即情绪，可用作转场" },
  // 交叉衔接帧
  { id: "match-cut", name: "匹配剪辑过渡帧", category: "交叉衔接", description: "产品世界↔品牌世界的视觉桥梁" },
  { id: "product-reveal", name: "产品 Reveal 过渡", category: "交叉衔接", description: "使用场景→产品特写的揭示转场，三阶段" },
];

// ==================== 6 层 Prompt 结构 ====================

export const tvcPromptLayers = [
  { id: "quality", name: "画质锚定", position: "前置", description: "决定整体生成品质，放在最前面。根据画风方向选择。" },
  { id: "subject", name: "主体描述", position: "第二层", description: "人物：身份+体态+面部+服装+姿态+表情。物件：类型+材质+尺寸+效果+状态。" },
  { id: "environment", name: "环境/空间", position: "第三层", description: "空间类型+规模+材质表面+大气效果+环境细节。" },
  { id: "lighting", name: "光影", position: "第四层", description: "整体明暗+主光源位置和类型+光影效果+色温颜色。" },
  { id: "composition", name: "构图/镜头", position: "第五层", description: "用自然语言指定构图意图和镜头参数。" },
  { id: "style", name: "画风锚定", position: "收尾", description: "整体风格兜底，必须与已确认的画风方向一致。" },
];

/**
 * 按 6 层结构组装 TVC Prompt
 */
export function buildTvcPrompt({ artStyle, subject, environment, lighting, composition, extra = "" }) {
  const style = tvcArtStyles.find((s) => s.id === artStyle) || tvcArtStyles[0];
  const layers = [
    style.qualityAnchor,
    subject,
    environment,
    lighting,
    composition,
    style.styleAnchor,
  ].filter(Boolean);
  if (extra) layers.push(extra);
  return layers.join("，");
}

// ==================== TVC 分镜模板 ====================

/**
 * 30s TVC 标准分镜模板（品牌世界穿梭型）
 */
export const tvcShotTemplate30s = [
  { code: "01", beat: "Hook", world: "品牌世界", sceneType: "extreme-sport", duration: 5, size: "ws", lens: "24mm", movement: "handheld", lighting: "hard-light", composition: "leading-lines", productVisible: true, description: "品牌世界开场，极限场景或生活瞬间，制造肾上腺素或共鸣。" },
  { code: "02", beat: "交叉1", world: "交叉", sceneType: "match-cut", duration: 2.5, size: "cu", lens: "85mm", movement: "push-in", lighting: "side-light", composition: "symmetry", productVisible: true, description: "品牌世界↔产品特写交替，匹配剪辑衔接。" },
  { code: "03", beat: "交叉2", world: "交叉", sceneType: "product-reveal", duration: 2.5, size: "ms", lens: "50mm", movement: "tracking", lighting: "practical", composition: "frame-within-frame", productVisible: true, description: "产品从使用场景中reveal，过渡到产品世界。" },
  { code: "04", beat: "拆解1", world: "产品世界", sceneType: "breakdown", duration: 3, size: "cu", lens: "100mm", movement: "push-in", lighting: "side-light", composition: "symmetry", productVisible: true, description: "产品电影化拆解，零件悬浮，传感器发光。" },
  { code: "05", beat: "拆解2", world: "产品世界", sceneType: "feature-viz", duration: 3, size: "cu", lens: "85mm", movement: "static", lighting: "practical", composition: "rule-of-thirds", productVisible: true, description: "功能可视化，屏幕内容，屏幕光溢出。" },
  { code: "06", beat: "拆解3", world: "产品世界", sceneType: "material-macro", duration: 2, size: "ecu", lens: "135mm", movement: "push-in", lighting: "side-light", composition: "off-center", productVisible: true, description: "材质微距高潮，极近材质质感。" },
  { code: "07", beat: "回归", world: "品牌世界", sceneType: "lifestyle", duration: 3, size: "mws", lens: "35mm", movement: "tracking", lighting: "soft-light", composition: "rule-of-thirds", productVisible: true, description: "回到使用场景，产品融入其中，向往/认同。" },
  { code: "08", beat: "Hero", world: "产品世界", sceneType: "hero-shot", duration: 2, size: "ls", lens: "50mm", movement: "pull-out", lighting: "rembrandt", composition: "symmetry", productVisible: true, description: "产品 Hero Shot，完美构图展示全貌。" },
  { code: "09", beat: "End Frame", world: "产品世界", sceneType: "end-frame", duration: 2, size: "ls", lens: "35mm", movement: "static", lighting: "soft-light", composition: "negative-space", productVisible: true, description: "End Frame，产品+Logo空间+Slogan空间，收束定格。" },
];

/**
 * 15s TVC 标准分镜模板
 */
export const tvcShotTemplate15s = [
  { code: "01", beat: "Hook", world: "品牌世界", sceneType: "lifestyle", duration: 3, size: "mws", lens: "35mm", movement: "handheld", lighting: "practical", composition: "rule-of-thirds", productVisible: true, description: "开场Hook，品牌世界一闪或产品爆发登场。" },
  { code: "02", beat: "卖点1", world: "产品世界", sceneType: "breakdown", duration: 3, size: "cu", lens: "85mm", movement: "push-in", lighting: "side-light", composition: "symmetry", productVisible: true, description: "核心卖点1电影化呈现。" },
  { code: "03", beat: "卖点2", world: "产品世界", sceneType: "feature-viz", duration: 3, size: "cu", lens: "50mm", movement: "static", lighting: "practical", composition: "rule-of-thirds", productVisible: true, description: "核心卖点2功能可视化。" },
  { code: "04", beat: "Hero", world: "产品世界", sceneType: "hero-shot", duration: 3, size: "ls", lens: "50mm", movement: "pull-out", lighting: "rembrandt", composition: "symmetry", productVisible: true, description: "产品 Hero Shot。" },
  { code: "05", beat: "End Frame", world: "产品世界", sceneType: "end-frame", duration: 3, size: "ls", lens: "35mm", movement: "static", lighting: "soft-light", composition: "negative-space", productVisible: true, description: "End Frame 收束。" },
];

// ==================== Multi-Phase 视频提示词 ====================

/**
 * 生成 Multi-Phase 格式的视频提示词（Seedance/即梦兼容）
 */
export function buildMultiPhaseVideoPrompt({ shots, artStyle, productDescription, placementStrategy }) {
  const style = tvcArtStyles.find((s) => s.id === artStyle) || tvcArtStyles[0];
  const strategy = tvcPlacementStrategies.find((s) => s.id === placementStrategy) || tvcPlacementStrategies[0];

  const phases = shots.map((shot, index) => {
    const startTime = shots.slice(0, index).reduce((sum, s) => sum + (s.duration || 3), 0);
    const endTime = startTime + (shot.duration || 3);
    const sceneType = tvcSceneTypes.find((t) => t.id === shot.sceneType);
    return {
      phase: index + 1,
      timeRange: `${startTime.toFixed(1)}-${endTime.toFixed(1)}s`,
      title: shot.beat || sceneType?.name || `Phase ${index + 1}`,
      world: shot.world || "产品世界",
      content: `${shot.size || "中景"} ${shot.movement || "固定机位"}。${shot.description || ""}。${shot.lighting || "柔光"}。`,
    };
  });

  const styleLine = `风格：${style.name} / ${style.keywords.slice(0, 3).join("、")} / 电影级调色 / 无背景音乐 产品@产品多视图图片 的广告`;

  const phasesText = phases
    .map((p) => `Phase ${p.phase} (${p.timeRange}): ${p.title}\n${p.content}`)
    .join("\n\n");

  const lightingLine = `光影要求：贯穿全片的光影系统——${style.id === "A" ? "自然光为主，侧光勾勒轮廓" : style.id === "D" ? "全局光照，PBR材质反射" : "电影级布光，主光+轮廓光双光源"}。`;

  return `${styleLine}\n\n${phasesText}\n\n${lightingLine}\n\n每段视频独立编号：Phase 从 1 开始，秒数从 0 开始，不延续上一段。`;
}

// ==================== 产品出镜率验证 ====================

/**
 * 验证产品出镜率铁律
 * - 全片产品可见格占比 ≥ 70%
 * - 单张 Grid 无产品格 ≤ 2
 * - 禁止连续 3 格以上无产品
 */
export function validateProductAppearance(shots) {
  const issues = [];
  const total = shots.length;
  const visibleCount = shots.filter((s) => s.productVisible !== false).length;
  const visibleRate = total > 0 ? (visibleCount / total) * 100 : 0;

  if (visibleRate < 70) {
    issues.push({
      type: "appearance_rate",
      severity: "error",
      message: `产品出镜率 ${visibleRate.toFixed(0)}%，低于 70% 铁律。需要增加 ${Math.ceil(total * 0.7) - visibleCount} 个产品可见镜头。`,
    });
  }

  // 检查连续无产品
  let consecutive = 0;
  let maxConsecutive = 0;
  shots.forEach((shot) => {
    if (shot.productVisible === false) {
      consecutive++;
      maxConsecutive = Math.max(maxConsecutive, consecutive);
    } else {
      consecutive = 0;
    }
  });

  if (maxConsecutive >= 3) {
    issues.push({
      type: "consecutive_gap",
      severity: "error",
      message: `存在连续 ${maxConsecutive} 个镜头无产品，违反"禁止连续 3 格以上无产品"铁律。`,
    });
  }

  return {
    totalShots: total,
    visibleShots: visibleCount,
    visibleRate: visibleRate.toFixed(1),
    maxConsecutiveGap: maxConsecutive,
    passed: issues.length === 0,
    issues,
  };
}

// ==================== End Frame 系统 ====================

export const tvcEndFrameRules = {
  composition: "产品居中或偏置，占画面20%-40%",
  logoSpace: "产品上方或下方，预留30%-40%干净区域",
  sloganSpace: "Logo上方或产品下方",
  background: "品牌色或简洁渐变，不分散注意力",
  threeSecondRule: "所有信息必须在3秒内被观众读取完毕",
  threeElementRule: "产品+Logo+Slogan最多三个信息层级",
  threeLayerRule: "明确的主-次-辅视觉优先级",
  textNote: "Nano Banana Pro不擅长精确文字，Logo和Slogan在后期叠加",
};

/**
 * 生成 End Frame Prompt
 */
export function buildEndFramePrompt({ artStyle, productDescription, background = "深空灰渐变背景", composition = "偏左下方三分之一" }) {
  const style = tvcArtStyles.find((s) => s.id === artStyle) || tvcArtStyles[0];
  return `${style.qualityAnchor}，${productDescription}以正面朝向镜头的姿态稳定静置于${background}中，${composition}。柔和侧光照亮产品，在另一侧形成自然过渡的阴影。产品右上方留出画面40%的干净空间，背景渐变均匀无杂物。整体调性沉稳、高级、克制。${style.styleAnchor}。`;
}

// ==================== TVC 创意简报维度 ====================

export const tvcBriefDimensions = {
  nonAssumable: [
    { key: "product", label: "产品", required: true, hint: "什么产品？产品是整条TVC的核心主体" },
    { key: "productReference", label: "产品参考图", required: true, hint: "官方产品图/实物照片/电商图（任何角度都行）" },
    { key: "duration", label: "时长", required: true, hint: "15s/30s/60s，时长决定叙事结构和分镜数量" },
  ],
  assumable: [
    { key: "artStyle", label: "画风方向", default: "A", hint: "A真人实拍/B电影剧照/C3A游戏CG/D高精CG引擎/E特定美学" },
    { key: "placementStrategy", label: "产品植入策略", default: "brand-world-crosscut", hint: "产品电影化拆解/品牌世界穿梭/生活方式短片" },
    { key: "styleReference", label: "风格参考", default: "无", hint: "参考的广告/电影风格" },
  ],
};

// ==================== 工具函数 ====================

/**
 * 根据时长获取 TVC 分镜模板
 */
export function getTvcShotTemplate(duration) {
  if (duration <= 15) return tvcShotTemplate15s;
  return tvcShotTemplate30s;
}

/**
 * 判断是否为 TVC 广告片类型
 */
export function isTvcType(type) {
  if (!type) return false;
  return type.includes("广告") || type.includes("TVC") || type.includes("tvc") || type.includes("产品");
}

/**
 * 从普通分镜转换为 TVC 分镜（注入 TVC 字段）
 */
export function convertShotsToTvc(shots, { duration = 30, artStyle = "A", placementStrategy = "brand-world-crosscut" } = {}) {
  const template = getTvcShotTemplate(duration);
  return shots.map((shot, index) => {
    const templateShot = template[index % template.length];
    return {
      ...shot,
      world: templateShot?.world || "产品世界",
      sceneType: templateShot?.sceneType || "hero-shot",
      productVisible: shot.productVisible !== false,
      beat: templateShot?.beat || shot.beat || `镜头 ${index + 1}`,
      tvcArtStyle: artStyle,
      tvcStrategy: placementStrategy,
    };
  });
}

export default {
  tvcArtStyles,
  tvcPlacementStrategies,
  tvcSceneTypes,
  tvcPromptLayers,
  tvcShotTemplate30s,
  tvcShotTemplate15s,
  tvcEndFrameRules,
  tvcBriefDimensions,
  buildTvcPrompt,
  buildMultiPhaseVideoPrompt,
  validateProductAppearance,
  buildEndFramePrompt,
  getTvcShotTemplate,
  isTvcType,
  convertShotsToTvc,
};
