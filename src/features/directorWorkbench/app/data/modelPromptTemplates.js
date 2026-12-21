/**
 * 模型专属 Prompt 模板（Model-specific Prompt Templates）
 *
 * 纯数据+逻辑，不依赖 LLM。每个视频模型有专属的 Prompt 结构、关键词偏好、
 * 负面提示词和组装函数。
 *
 * 用途：根据选中的视频模型，自动生成该模型最优格式的 Prompt。
 */

import { getShotSize, getFocalLength, getCameraMovement, getLighting, getComposition } from "./cinemaGrammar";

// ==================== 模型定义 ====================

export const modelPromptTemplates = {
  // ==================== Seedance 2.0 ====================
  seedance: {
    id: "seedance",
    name: "Seedance 2.0",
    languagePreference: "中英双语，中文友好",
    maxPromptLength: 1024,
    promptStructure: [
      "scene",
      "subject",
      "appearance",
      "action",
      "camera",
      "lighting",
      "environment",
      "style",
      "consistency",
    ],
    preferredKeywords: [
      "电影质感",
      "人物一致性",
      "动态镜头",
      "自然光",
      "细节丰富",
      "流畅运动",
      "cinematic",
      "high detail",
    ],
    negativePrompt:
      "低质量, 模糊, 变形, 畸形, 多余肢体, 文字, 水印, logo, 静态, 冻结, 抖动, 闪烁, 面部崩坏",
    tips: [
      "Seedance 对中文语义理解好，可以用中文描述",
      "人物描述要详细（外貌、服装、标志物），有助于一致性",
      "支持首尾帧，Prompt 描述过渡过程",
      "动态镜头描述要明确（推/拉/摇/移/跟）",
    ],
  },
};

// ==================== Prompt 组装函数 ====================

/**
 * 根据镜头数据和模型模板组装 Prompt
 * @param {Object} shot - 镜头数据 { size, lens, movement, description, lighting, composition, ... }
 * @param {string} modelId - 模型 ID
 * @param {Object} options - { consistencyText, directorStyle, extraParams }
 * @returns {Object} { text, negative, model }
 */
export function buildPromptForModel(shot, modelId, options = {}) {
  const template = modelPromptTemplates[modelId] || modelPromptTemplates.seedance;
  const { consistencyText = "", directorStyle = "", extraParams = {} } = options;

  // 获取镜头语法的英文关键词
  const shotSize = getShotSize(shot.size);
  const focalLength = getFocalLength(shot.lens);
  const movement = getCameraMovement(shot.movement);
  const lighting = getLighting(shot.lighting);
  const composition = getComposition(shot.composition);

  // 按模型结构组装各部分
  const parts = {};

  parts.shot_type = `${shotSize.promptKeyword}, ${focalLength.promptKeyword}`;
  parts.subject = shot.subject || extractSubject(shot.description);
  parts.action = shot.action || extractAction(shot.description);
  parts.camera = `${movement.promptKeyword}, ${composition.promptKeyword}`;
  parts.lighting = lighting.promptKeyword;
  parts.environment = shot.environment || extractEnvironment(shot.description);
  parts.style = [directorStyle, ...template.preferredKeywords.slice(0, 3)].filter(Boolean).join(", ");
  parts.quality = template.preferredKeywords.slice(3).join(", ");

  // Seedance 2.0 专属字段
  parts.scene = shot.description || "";
  parts.appearance = shot.appearance || "";
  parts.consistency = consistencyText;

  // 按模板结构顺序拼接
  const orderedParts = template.promptStructure
    .map((key) => parts[key])
    .filter(Boolean)
    .join(". ");

  let promptText = orderedParts;

  // 追加导演风格
  if (directorStyle) {
    promptText += `. ${directorStyle}`;
  }

  // 截断到模型最大长度
  if (promptText.length > template.maxPromptLength) {
    promptText = promptText.slice(0, template.maxPromptLength - 3) + "...";
  }

  return {
    text: promptText,
    negative: template.negativePrompt,
    model: template.name,
    modelId: template.id,
  };
}

/**
 * 批量为所有镜头生成 Prompt
 */
export function buildPromptsForShots(shots, modelId, options = {}) {
  return shots.map((shot) => {
    const prompt = buildPromptForModel(shot, modelId, options);
    return {
      shot: shot.code,
      text: prompt.text,
      negative: prompt.negative,
      model: prompt.modelId,
    };
  });
}

/**
 * 获取模型模板
 */
export function getModelTemplate(modelId) {
  return modelPromptTemplates[modelId] || modelPromptTemplates.seedance;
}

// ==================== 辅助函数 ====================

function extractSubject(description) {
  if (!description) return "subject";
  // 简单提取：取描述中的第一个名词短语
  const match = description.match(/^(一个|一位|一名|the |a )[^,，。.]+/);
  return match ? match[0] : "subject in scene";
}

function extractAction(description) {
  if (!description) return "performing action";
  const verbs = ["站", "坐", "走", "跑", "看", "吃", "喝", "说话", "转身", "抬头", "低头", "微笑", "哭泣", "standing", "sitting", "walking", "running", "looking", "eating", "talking"];
  const found = verbs.find((v) => description.includes(v));
  return found ? `${found} naturally` : "moving naturally in the scene";
}

function extractEnvironment(description) {
  if (!description) return "detailed environment";
  const envWords = ["房间", "街道", "森林", "海边", "城市", "室内", "室外", "夜晚", "白天", "room", "street", "forest", "city", "indoor", "outdoor", "night", "day"];
  const found = envWords.filter((w) => description.includes(w));
  return found.length ? found.join(", ") : "atmospheric environment";
}
