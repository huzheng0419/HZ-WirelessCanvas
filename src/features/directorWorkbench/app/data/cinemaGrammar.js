/**
 * 电影镜头语法规则库（Cinema Grammar）
 *
 * 纯数据，不依赖 LLM。包含：
 * - 景别 (Shot Sizes)
 * - 焦段 (Focal Lengths)
 * - 摄影机运动 (Camera Movements)
 * - 光线类型 (Lighting Types)
 * - 构图法则 (Composition Rules)
 * - 组合推荐 (Combination Rules)
 *
 * 用途：分镜生成、Prompt 构建、导演参数推荐、镜头语法校验
 */

// ==================== 景别 ====================
export const shotSizes = [
  {
    id: "ecu",
    name: "大特写",
    nameEn: "Extreme Close-Up",
    description: "聚焦面部局部（眼睛、嘴唇、手指）或物体细节，制造强烈情绪冲击和紧张感。",
    recommendedLens: ["85mm", "100mm", "135mm"],
    emotionalEffect: "压迫、亲密、焦虑、强调",
    typicalUse: "情绪高潮、关键细节、悬念揭示",
    promptKeyword: "extreme close-up, macro shot, tight framing",
  },
  {
    id: "cu",
    name: "特写",
    nameEn: "Close-Up",
    description: "人物面部充满画面，排除环境，让观众直接读取情绪和表情。",
    recommendedLens: ["50mm", "85mm"],
    emotionalEffect: "亲密、情感聚焦、共情",
    typicalUse: "人物反应、对话重点、情感时刻",
    promptKeyword: "close-up, face filling frame, emotional close-up",
  },
  {
    id: "ms",
    name: "近景",
    nameEn: "Medium Close-Up",
    description: "从胸部以上取景，兼顾表情和部分肢体语言，是对话场景的标准景别。",
    recommendedLens: ["35mm", "50mm"],
    emotionalEffect: "自然、参与感、对话感",
    typicalUse: "对话场景、访谈、人物介绍",
    promptKeyword: "medium close-up, chest-up shot, conversational framing",
  },
  {
    id: "mws",
    name: "中景",
    nameEn: "Medium Shot",
    description: "从腰部以上取景，展示人物动作和环境关系，是最常用的叙事景别。",
    recommendedLens: ["35mm", "50mm"],
    emotionalEffect: "中立、客观、叙事",
    typicalUse: "日常对话、动作展示、场景叙事",
    promptKeyword: "medium shot, waist-up, natural framing",
  },
  {
    id: "mls",
    name: "中全景",
    nameEn: "Medium Long Shot",
    description: "从膝盖以上取景，人物和环境各占一半，展示人物在空间中的位置。",
    recommendedLens: ["24mm", "35mm"],
    emotionalEffect: "观察、距离感、空间关系",
    typicalUse: "人物入场、空间展示、多人场景",
    promptKeyword: "medium long shot, knee-up, character in environment",
  },
  {
    id: "ls",
    name: "全景",
    nameEn: "Long Shot / Full Shot",
    description: "人物全身入画，环境成为重要叙事元素，展示人物与空间的关系。",
    recommendedLens: ["24mm", "35mm"],
    emotionalEffect: "孤独、渺小、宏大、自由",
    typicalUse: "建立镜头、环境展示、人物处境",
    promptKeyword: "full shot, entire figure, wide framing",
  },
  {
    id: "ws",
    name: "远景",
    nameEn: "Wide Shot / Extreme Long Shot",
    description: "人物在画面中很小，环境主导，强调空间的宏大和人物的渺小。",
    recommendedLens: ["14mm", "24mm"],
    emotionalEffect: "渺小、孤独、崇高、命运感",
    typicalUse: "场景建立、自然风光、史诗感",
    promptKeyword: "wide shot, extreme long shot, landscape dominant, tiny figure",
  },
];

// ==================== 焦段 ====================
export const focalLengths = [
  {
    id: "14mm",
    name: "14mm 超广角",
    perspective: "极度夸张透视，近大远小强烈，空间被拉伸，边缘畸变明显。",
    emotionalEffect: "迷失、不安、超现实、压迫",
    typicalUse: "狭小空间、主观视角、夸张表达",
    promptKeyword: "14mm ultra-wide lens, exaggerated perspective, distorted edges",
  },
  {
    id: "24mm",
    name: "24mm 广角",
    perspective: "明显透视，空间感强，环境信息丰富，人物与环境关系清晰。",
    emotionalEffect: "开放、自由、环境压迫、纪实感",
    typicalUse: "建立镜头、室内场景、运动跟拍",
    promptKeyword: "24mm wide-angle lens, strong spatial sense, environmental context",
  },
  {
    id: "35mm",
    name: "35mm 标准广角",
    perspective: "轻微透视，接近人眼但略广，兼顾人物和环境，是最自然的叙事焦段。",
    emotionalEffect: "自然、真实、参与感、纪实",
    typicalUse: "对话、中景、日常叙事、手持跟拍",
    promptKeyword: "35mm lens, natural perspective, eye-level field of view",
  },
  {
    id: "50mm",
    name: "50mm 标准",
    perspective: "最接近人眼视角，无明显透视变形，画面真实客观。",
    emotionalEffect: "中立、真实、亲密、客观",
    typicalUse: "特写、对话、人物肖像、标准叙事",
    promptKeyword: "50mm prime lens, natural human perspective, no distortion",
  },
  {
    id: "85mm",
    name: "85mm 中长焦",
    perspective: "压缩空间，背景虚化，人物从环境中剥离，面部透视自然。",
    emotionalEffect: "亲密、聚焦、唯美、疏离",
    typicalUse: "特写、肖像、浅景深、情感时刻",
    promptKeyword: "85mm telephoto lens, compressed space, creamy bokeh, subject isolation",
  },
  {
    id: "135mm",
    name: "135mm 长焦",
    perspective: "强烈空间压缩，极浅景深，背景完全虚化，偷窥感和距离感。",
    emotionalEffect: "偷窥、距离、压抑、聚焦",
    typicalUse: "远距离拍摄、大特写、浅景深、主观观察",
    promptKeyword: "135mm telephoto lens, extreme compression, ultra-shallow DOF, voyeuristic",
  },
];

// ==================== 摄影机运动 ====================
export const cameraMovements = [
  {
    id: "static",
    name: "固定机位",
    nameEn: "Static / Locked-off",
    description: "摄影机完全不动，画面稳定，让观众专注于内容和表演。",
    emotionalEffect: "冷静、客观、克制、仪式感",
    typicalUse: "对话、室内场景、正式感、是枝裕和/库布里克风格",
    promptKeyword: "static camera, locked-off shot, stable framing",
  },
  {
    id: "push-in",
    name: "缓慢推进",
    nameEn: "Slow Push-in / Dolly In",
    description: "摄影机匀速向主体靠近，从远景逐渐到特写，制造紧张和聚焦感。",
    emotionalEffect: "紧张、聚焦、揭示、压迫",
    typicalUse: "重要时刻、情绪 buildup、关键对话、诺兰风格",
    promptKeyword: "slow dolly push-in, gradual zoom toward subject, increasing tension",
  },
  {
    id: "pull-out",
    name: "缓慢拉远",
    nameEn: "Slow Pull-out / Dolly Out",
    description: "摄影机匀速远离主体，揭示更大的环境，制造孤独感或反转。",
    emotionalEffect: "孤独、失落、揭示、释然",
    typicalUse: "场景结尾、情绪收尾、环境揭示",
    promptKeyword: "slow dolly pull-out, revealing wider environment, sense of isolation",
  },
  {
    id: "pan",
    name: "摇镜",
    nameEn: "Pan",
    description: "摄影机水平旋转，跟随横向运动或展示环境全景。",
    emotionalEffect: "观察、跟随、空间展示",
    typicalUse: "跟随横向运动、展示宽广环境、人物入场",
    promptKeyword: "smooth pan, horizontal camera rotation, following action",
  },
  {
    id: "tilt",
    name: "俯仰",
    nameEn: "Tilt",
    description: "摄影机垂直旋转，从下往上或从上往下，展示高度或落差。",
    emotionalEffect: "崇高、渺小、权力、压迫",
    typicalUse: "展示建筑高度、人物出场、权力关系",
    promptKeyword: "tilt up/down, vertical camera movement, revealing scale",
  },
  {
    id: "tracking",
    name: "推轨跟拍",
    nameEn: "Tracking / Dolly Shot",
    description: "摄影机沿轨道平行移动，与主体保持固定距离，画面流畅稳定。",
    emotionalEffect: "流畅、沉浸、陪伴、优雅",
    typicalUse: "跟随人物行走、对话移动、长镜头",
    promptKeyword: "smooth tracking shot, dolly following subject, steady lateral movement",
  },
  {
    id: "handheld",
    name: "手持",
    nameEn: "Handheld",
    description: "摄影机手持，有自然的微颤和呼吸感，制造真实和紧张。",
    emotionalEffect: "紧张、真实、混乱、沉浸、焦虑",
    typicalUse: "动作场景、纪录片风格、紧张时刻、王家卫/敦刻尔克",
    promptKeyword: "handheld camera, subtle shake, cinéma vérité, raw and immediate",
  },
  {
    id: "steadicam",
    name: "斯坦尼康",
    nameEn: "Steadicam",
    description: "摄影机稳定器，运动流畅无轨，可跟随主体穿越复杂空间。",
    emotionalEffect: "流畅、梦幻、沉浸、自由",
    typicalUse: "长镜头、穿越空间、舞蹈场景、库布里克",
    promptKeyword: "steadicam shot, smooth floating movement, gliding through space",
  },
  {
    id: "crane",
    name: "升降",
    nameEn: "Crane / Jib",
    description: "摄影机沿垂直方向升降，从地面到高空或反之，展示空间层次。",
    emotionalEffect: "宏大、自由、命运感、升华",
    typicalUse: "场景建立、结尾升华、展示宏大空间",
    promptKeyword: "crane shot, vertical lift, rising above scene, epic reveal",
  },
  {
    id: "whip-pan",
    name: "甩镜",
    nameEn: "Whip Pan",
    description: "快速水平摇镜，画面产生运动模糊，用于转场或制造能量。",
    emotionalEffect: "能量、冲击、转场、节奏",
    typicalUse: "快速转场、动作场景、节奏加速",
    promptKeyword: "whip pan, fast horizontal blur, dynamic transition, energy burst",
  },
];

// ==================== 光线类型 ====================
export const lightingTypes = [
  {
    id: "rembrandt",
    name: "伦勃朗光",
    nameEn: "Rembrandt Lighting",
    description: "侧上方 45 度主光，在人物脸颊另一侧形成三角形光斑，经典肖像布光。",
    effect: "立体感、经典、戏剧、深度",
    typicalUse: "人物肖像、对话、正式感",
    promptKeyword: "Rembrandt lighting, triangle highlight on cheek, 45-degree key light, classic portrait",
  },
  {
    id: "butterfly",
    name: "蝴蝶光",
    nameEn: "Butterfly / Paramount Lighting",
    description: "正上方主光，在鼻子下方形成蝴蝶形阴影，美化面部，好莱坞经典。",
    effect: "唯美、优雅、 glamour、扁平化",
    typicalUse: "美女特写、广告、时尚",
    promptKeyword: "butterfly lighting, overhead key light, shadow under nose, glamorous portrait",
  },
  {
    id: "side-light",
    name: "侧光",
    nameEn: "Side Lighting",
    description: "光源从侧面打来，人物一半亮一半暗，制造强烈明暗对比和戏剧感。",
    effect: "戏剧、冲突、神秘、硬朗",
    typicalUse: "紧张场景、人物内心冲突、黑色电影",
    promptKeyword: "side lighting, half-lit face, strong chiaroscuro, dramatic contrast",
  },
  {
    id: "backlight",
    name: "逆光",
    nameEn: "Backlight / Rim Light",
    description: "光源从主体后方打来，勾勒轮廓，主体偏暗，制造剪影和氛围感。",
    effect: "神秘、剪影、氛围、轮廓美",
    typicalUse: "氛围镜头、剪影、人物出场、日落",
    promptKeyword: "backlight, rim lighting, silhouette, glowing outline, atmospheric",
  },
  {
    id: "top-light",
    name: "顶光",
    nameEn: "Top Lighting",
    description: "光源从正上方打来，眼窝和鼻下形成深阴影，制造恐怖或神圣感。",
    effect: "恐怖、神圣、压迫、诡异",
    typicalUse: "恐怖场景、审讯室、宗教感、监狱",
    promptKeyword: "top lighting, overhead harsh light, deep eye sockets, interrogation room",
  },
  {
    id: "under-light",
    name: "底光",
    nameEn: "Under Lighting",
    description: "光源从下方打来，面部阴影倒置，制造恐怖、诡异或非现实感。",
    effect: "恐怖、诡异、非现实、威胁",
    typicalUse: "恐怖场景、篝火、手电筒、非现实",
    promptKeyword: "under lighting, uplight, inverted shadows, eerie, horror lighting",
  },
  {
    id: "soft-light",
    name: "柔光",
    nameEn: "Soft / Diffused Light",
    description: "光线经过散射，阴影边缘柔和，明暗对比低，画面温暖自然。",
    effect: "温柔、自然、真实、包容",
    typicalUse: "日常场景、室内、温情、是枝裕和",
    promptKeyword: "soft diffused light, gentle shadows, low contrast, warm natural lighting",
  },
  {
    id: "hard-light",
    name: "硬光",
    nameEn: "Hard Light",
    description: "直射光，阴影锐利，明暗对比强烈，画面硬朗有力量。",
    effect: "硬朗、力量、戏剧、冷峻",
    typicalUse: "动作场景、户外阳光、冷峻风格、诺兰",
    promptKeyword: "hard direct light, sharp shadows, high contrast, harsh sunlight",
  },
  {
    id: "practical",
    name: "实用光",
    nameEn: "Practical Lighting",
    description: "使用场景中真实存在的光源（台灯、路灯、霓虹、电视），光线自然有生活感。",
    effect: "真实、生活感、氛围、沉浸",
    typicalUse: "夜景、室内、氛围镜头、王家卫",
    promptKeyword: "practical lighting, lamps and neon in frame, natural ambient light, lived-in",
  },
  {
    id: "neon",
    name: "霓虹光",
    nameEn: "Neon Lighting",
    description: "彩色霓虹光源，高饱和色彩，制造都市感、赛博朋克或夜生活氛围。",
    effect: "都市、迷幻、孤独、欲望",
    typicalUse: "夜景、都市、赛博朋克、王家卫",
    promptKeyword: "neon lighting, saturated color casts, pink and teal, urban night, cyberpunk",
  },
];

// ==================== 构图法则 ====================
export const compositionRules = [
  {
    id: "rule-of-thirds",
    name: "三分法",
    nameEn: "Rule of Thirds",
    description: "将画面分为九宫格，主体放在交叉点或线上，避免正中，画面自然有活力。",
    effect: "自然、平衡、有活力",
    typicalUse: "通用构图、对话、风景",
    promptKeyword: "rule of thirds composition, subject at intersection points, balanced framing",
  },
  {
    id: "symmetry",
    name: "对称构图",
    nameEn: "Symmetry",
    description: "画面左右或上下完全对称，制造仪式感、秩序感和压迫感。",
    effect: "仪式、秩序、压迫、崇高",
    typicalUse: "建筑、正式场景、库布里克/韦斯·安德森/诺兰",
    promptKeyword: "symmetrical composition, perfect mirror symmetry, centered subject, formal",
  },
  {
    id: "frame-within-frame",
    name: "框架构图",
    nameEn: "Frame within Frame",
    description: "利用门框、窗户、走廊、镜子等在画面中形成画框，聚焦主体并增加空间层次。",
    effect: "聚焦、层次、窥视、隔离",
    typicalUse: "室内场景、人物隔离、王家卫",
    promptKeyword: "frame within frame, doorway/window framing, layered composition, voyeuristic",
  },
  {
    id: "leading-lines",
    name: "引导线",
    nameEn: "Leading Lines",
    description: "利用道路、走廊、栏杆、光线等线条引导观众视线到主体，增加深度感。",
    effect: "聚焦、深度、方向感",
    typicalUse: "走廊、道路、建筑、全景",
    promptKeyword: "leading lines, converging lines guiding eye, strong perspective, depth",
  },
  {
    id: "negative-space",
    name: "负空间",
    nameEn: "Negative Space",
    description: "主体占据画面很小一部分，大量留白，制造孤独、渺小或呼吸感。",
    effect: "孤独、渺小、呼吸、克制",
    typicalUse: "远景、情感镜头、极简风格",
    promptKeyword: "negative space, minimal composition, subject small in frame, sense of isolation",
  },
  {
    id: "foreground-occlusion",
    name: "前景遮挡",
    nameEn: "Foreground Occlusion",
    description: "利用虚焦的前景物体（玻璃、人物、植物）遮挡部分画面，增加空间层次和窥视感。",
    effect: "层次、窥视、沉浸、氛围",
    typicalUse: "室内、跟拍、氛围镜头、王家卫",
    promptKeyword: "foreground occlusion, out-of-focus foreground elements, shallow DOF, layered depth",
  },
  {
    id: "golden-ratio",
    name: "黄金比例",
    nameEn: "Golden Ratio / Fibonacci",
    description: "按照黄金螺旋或黄金比例安排主体位置，画面自然和谐有美感。",
    effect: "和谐、美感、自然",
    typicalUse: "肖像、风景、艺术化构图",
    promptKeyword: "golden ratio composition, Fibonacci spiral, harmonious framing, aesthetic",
  },
  {
    id: "off-center",
    name: "边缘化构图",
    nameEn: "Off-Center Composition",
    description: "主体被挤到画面边缘或角落，非常规构图，制造不安、疏离或压迫感。",
    effect: "不安、疏离、压迫、孤独",
    typicalUse: "情感镜头、都市孤独、王家卫",
    promptKeyword: "off-center composition, subject pushed to edge, unconventional framing, unease",
  },
];

// ==================== 组合推荐规则 ====================
export const combinationRules = {
  // 景别 × 焦段推荐
  shotLensPairs: [
    { shot: "ecu", lenses: ["85mm", "100mm", "135mm"], reason: "长焦压缩空间，极浅景深聚焦细节" },
    { shot: "cu", lenses: ["50mm", "85mm"], reason: "中长焦面部透视自然，背景虚化突出情绪" },
    { shot: "ms", lenses: ["35mm", "50mm"], reason: "标准焦段接近人眼，对话场景自然" },
    { shot: "mws", lenses: ["24mm", "35mm"], reason: "广角展示人物与环境关系" },
    { shot: "ls", lenses: ["24mm", "35mm"], reason: "广角容纳全身和环境" },
    { shot: "ws", lenses: ["14mm", "24mm"], reason: "超广角强调空间宏大和人物渺小" },
  ],

  // 情绪 × 镜头语言推荐
  emotionToGrammar: {
    "紧张": { shot: "cu", lens: "85mm", movement: "push-in", lighting: "side-light", composition: "off-center" },
    "孤独": { shot: "ws", lens: "24mm", movement: "static", lighting: "backlight", composition: "negative-space" },
    "亲密": { shot: "cu", lens: "50mm", movement: "static", lighting: "soft-light", composition: "rule-of-thirds" },
    "宏大": { shot: "ws", lens: "14mm", movement: "crane", lighting: "hard-light", composition: "symmetry" },
    "混乱": { shot: "ms", lens: "35mm", movement: "handheld", lighting: "practical", composition: "off-center" },
    "温柔": { shot: "ms", lens: "50mm", movement: "static", lighting: "soft-light", composition: "rule-of-thirds" },
    "神秘": { shot: "mws", lens: "85mm", movement: "slow-push-in", lighting: "backlight", composition: "frame-within-frame" },
    "能量": { shot: "ms", lens: "24mm", movement: "whip-pan", lighting: "hard-light", composition: "leading-lines" },
  },

  // 导演风格 × 镜头语言偏好
  directorGrammar: {
    "王家卫": {
      preferredShots: ["cu", "ms", "ecu"],
      preferredLenses: ["35mm", "50mm", "85mm"],
      preferredMovements: ["handheld", "push-in", "static"],
      preferredLighting: ["practical", "neon", "side-light"],
      preferredComposition: ["off-center", "frame-within-frame", "foreground-occlusion"],
    },
    "Stanley Kubrick": {
      preferredShots: ["ws", "ls", "cu"],
      preferredLenses: ["14mm", "24mm", "50mm"],
      preferredMovements: ["steadicam", "static", "tracking"],
      preferredLighting: ["practical", "hard-light", "top-light"],
      preferredComposition: ["symmetry", "one-point-perspective", "frame-within-frame"],
    },
    "Christopher Nolan": {
      preferredShots: ["ws", "ls", "cu"],
      preferredLenses: ["24mm", "35mm", "50mm"],
      preferredMovements: ["push-in", "tracking", "handheld"],
      preferredLighting: ["hard-light", "practical", "side-light"],
      preferredComposition: ["symmetry", "leading-lines", "negative-space"],
    },
  },
};

// ==================== 工具函数 ====================

/** 根据 ID 获取景别 */
export function getShotSize(id) {
  return shotSizes.find((s) => s.id === id) || shotSizes.find((s) => s.id === "ms");
}

/** 根据 ID 获取焦段 */
export function getFocalLength(id) {
  return focalLengths.find((f) => f.id === id) || focalLengths.find((f) => f.id === "35mm");
}

/** 根据 ID 获取运动 */
export function getCameraMovement(id) {
  return cameraMovements.find((m) => m.id === id) || cameraMovements.find((m) => m.id === "static");
}

/** 根据 ID 获取光线 */
export function getLighting(id) {
  return lightingTypes.find((l) => l.id === id) || lightingTypes.find((l) => l.id === "soft-light");
}

/** 根据 ID 获取构图 */
export function getComposition(id) {
  return compositionRules.find((c) => c.id === id) || compositionRules.find((c) => c.id === "rule-of-thirds");
}

/** 根据情绪推荐完整镜头语言 */
export function recommendGrammarForEmotion(emotion) {
  const key = Object.keys(combinationRules.emotionToGrammar).find((k) => emotion.includes(k));
  if (!key) return combinationRules.emotionToGrammar["温柔"];
  return combinationRules.emotionToGrammar[key];
}

/** 为景别推荐焦段 */
export function recommendLensForShot(shotId) {
  const pair = combinationRules.shotLensPairs.find((p) => p.shot === shotId);
  return pair ? pair.lenses : ["35mm", "50mm"];
}
