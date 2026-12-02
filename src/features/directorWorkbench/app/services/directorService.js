/**
 * Director Master Service
 *
 * 核心逻辑：将导演的创作方法转译为 AI 视频可执行的导演语言。
 *
 * 原则：
 * 1. 不改变原故事基本内容（角色、剧情逻辑、核心信息）
 * 2. 重新判断"如果这位导演来完成当前镜头，他会如何设计"
 * 3. 升级：创意/场景/镜头/摄影/构图/调度/光线/色彩/剪辑/Prompt
 * 4. Prompt 必须包含真实摄影指令，不是简单加 "XXX style"
 */

import { getDirectorById, createCustomDirector, directorDimensions } from "../data/directors";
import { canvasChatCompletion, ensureCanvasLlmAvailable } from "./canvasLlmService";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 将导演语言应用到整个项目的所有镜头
 * 保留原始故事/角色/逻辑，重新设计每个镜头的摄影语言
 */
export async function applyDirectorToProject(project, directorId, customName = null, customDirector = null) {
  const director = customDirector
    ? customDirector
    : (customName ? createCustomDirector(customName) : getDirectorById(directorId));

  if (!director) {
    throw new Error("未找到指定导演");
  }

  if (!project.shots || project.shots.length === 0) {
    throw new Error("请先生成分镜，再应用导演模式");
  }

  // 模拟 AI 逐镜头重译过程
  const reinterpretedShots = [];
  for (let i = 0; i < project.shots.length; i++) {
    await wait(200 + Math.random() * 150);
    const shot = project.shots[i];
    reinterpretedShots.push({
      ...shot,
      directorInterpretation: reinterpretShot(shot, director, i, project),
    });
  }

  // 生成导演模式下的 Prompt
  const directorPrompts = reinterpretedShots.map((shot) => ({
    id: `director-prompt-${shot.id}`,
    target: "Seedance 2.0",
    shot: shot.code,
    director: director.name,
    text: buildDirectorPrompt(shot, director, project),
    edited: false,
  }));

  return {
    director: {
      id: director.id,
      name: director.name,
      nameEn: director.nameEn,
      isCustom: director.isCustom || false,
    },
    reinterpretedShots,
    directorPrompts,
    appliedAt: new Date().toISOString(),
  };
}

/**
 * 重新解读单个镜头
 * 保留：原故事、角色、核心动作
 * 重设：构图、机位、前景/背景、光线来源、环境运动、主体运动、时间感、剪辑点
 */
function reinterpretShot(shot, director, index, project) {
  const lang = director.language;
  const isChineseModel = project.parameters.model === "seedance";

  // 从导演语言中提取关键参数
  const composition = extractKeyPhrase(lang.composition.prompt);
  const lens = extractKeyPhrase(lang.lens.prompt);
  const dof = extractKeyPhrase(lang.depthOfField.prompt);
  const cameraHeight = extractKeyPhrase(lang.cameraHeight.prompt);
  const movement = extractKeyPhrase(lang.cameraMovement.prompt);
  const blocking = extractKeyPhrase(lang.blocking.prompt);
  const lighting = extractKeyPhrase(lang.lighting.prompt);
  const color = extractKeyPhrase(lang.color.prompt);
  const editing = extractKeyPhrase(lang.editingRhythm.prompt);

  // 根据镜头在序列中的位置调整情绪节奏
  const isOpening = index === 0;
  const isClimax = index === Math.floor(project.shots.length / 2);
  const isEnding = index === project.shots.length - 1;

  let emotionalNote = "";
  if (isOpening) emotionalNote = "建立空间感和人物状态，节奏缓慢，让观众进入世界";
  else if (isClimax) emotionalNote = "情绪累积到顶点，通过构图和光线制造张力";
  else if (isEnding) emotionalNote = "情绪回落，留白，让余韵持续";
  else emotionalNote = "延续情绪线，通过细节累积张力";

  return {
    directorId: director.id,
    directorName: director.name,

    // 保留的原始信息
    originalDescription: shot.description,
    originalSize: shot.size,
    originalLens: shot.lens,
    originalMovement: shot.movement,

    // 重新设计的摄影语言
    composition: isChineseModel
      ? `构图：${composition}。人物位置表达心理状态，画面留白制造呼吸感。`
      : `Composition: ${composition}. Subject position expresses psychological state, negative space creates breathing room.`,

    cameraPosition: isChineseModel
      ? `摄影机位置：${cameraHeight}。${lens}。摄影机与人物的距离和角度表达权力关系。`
      : `Camera position: ${cameraHeight}. ${lens}. Camera-to-subject distance and angle express power relationship.`,

    foreground: isChineseModel
      ? `前景：${dof}。利用门框、玻璃、路过的人物或物体形成前景遮挡，增加空间层次和窥视感。`
      : `Foreground: ${dof}. Use doorways, glass, passersby or objects for foreground occlusion, adding spatial layers and voyeuristic quality.`,

    background: isChineseModel
      ? `背景：环境在运动或变化中——城市灯光闪烁、车流经过、烟雾流动。背景不是静止的，而是人物心理的外化。`
      : `Background: environment in motion or flux — flickering city lights, passing traffic, drifting smoke. Background not static but externalization of character psychology.`,

    lightSource: isChineseModel
      ? `光线来源：${lighting}。光源方向和性质表达情绪，阴影遮蔽或揭示信息。`
      : `Light source: ${lighting}. Light direction and quality express emotion, shadows conceal or reveal information.`,

    subjectMovement: isChineseModel
      ? `主体运动：${blocking}。人物运动方向、速度和停顿表达内心状态，运动与环境形成反差或共鸣。`
      : `Subject movement: ${blocking}. Character movement direction, speed and pauses express inner state, movement contrasts or resonates with environment.`,

    cameraMotion: isChineseModel
      ? `摄影机运动：${movement}。运动是静止还是跟随，由情绪决定，不是由动作决定。`
      : `Camera motion: ${movement}. Whether static or following, determined by emotion not action.`,

    timeSense: isChineseModel
      ? `时间感：${editing}。通过镜头时长、重复、跳切或慢镜头表达主观时间，不是物理时间。`
      : `Time sense: ${editing}. Subjective time expressed through shot duration, repetition, jump cuts or slow motion, not physical time.`,

    colorNote: isChineseModel
      ? `色彩：${color}。色彩不是装饰，而是情绪的直接表达。`
      : `Color: ${color}. Color not decoration but direct expression of emotion.`,

    emotionalNote,

    // 重新描述的镜头（融合原始内容 + 导演语言）
    reDescription: isChineseModel
      ? `【${director.name} 模式】${shot.description} 摄影语言：${composition}，${cameraHeight}，${lens}。光线：${lighting}。色彩：${color}。`
      : `[${director.name} mode] ${shot.description} Photographic language: ${composition}, ${cameraHeight}, ${lens}. Light: ${lighting}. Color: ${color}.`,

    // 具体修改了哪些地方（用于对比功能）
    changes: [
      { field: "构图", original: shot.size, director: composition },
      { field: "焦段", original: shot.lens, director: lens },
      { field: "摄影机运动", original: shot.movement, director: movement },
      { field: "光线", original: "默认布光", director: lighting },
      { field: "色彩", original: "默认色调", director: color },
      { field: "景深", original: "标准景深", director: dof },
    ],
  };
}

/**
 * 构建导演模式的 Prompt
 * 必须包含真实摄影指令，不是简单加 "XXX style"
 */
function buildDirectorPrompt(shot, director, project) {
  const lang = director.language;
  const isChinese = project.parameters.model === "seedance";
  const interp = shot.directorInterpretation || reinterpretShot(shot, director, 0, project);

  if (isChinese) {
    return [
      `【${director.name} 导演语言】`,
      `场景：${shot.description}`,
      ``,
      `【摄影指令】`,
      `构图：${extractKeyPhrase(lang.composition.prompt)}`,
      `焦段：${extractKeyPhrase(lang.lens.prompt)}`,
      `景深：${extractKeyPhrase(lang.depthOfField.prompt)}`,
      `机位高度：${extractKeyPhrase(lang.cameraHeight.prompt)}`,
      `摄影机运动：${extractKeyPhrase(lang.cameraMovement.prompt)}`,
      ``,
      `【场面调度】`,
      `人物调度：${extractKeyPhrase(lang.blocking.prompt)}`,
      `前景：利用门框/玻璃/路过人物形成遮挡和空间层次`,
      `背景：环境在运动中——城市灯光/车流/烟雾，外化人物心理`,
      ``,
      `【光线与色彩】`,
      `光线：${extractKeyPhrase(lang.lighting.prompt)}`,
      `色彩：${extractKeyPhrase(lang.color.prompt)}`,
      ``,
      `【节奏与情绪】`,
      `剪辑节奏：${extractKeyPhrase(lang.editingRhythm.prompt)}`,
      `情绪：${interp.emotionalNote}`,
      ``,
      `保持角色一致性和故事逻辑，用摄影语言而非表面滤镜表达导演风格。`,
    ].join("\n");
  }

  return [
    `[${director.name} directorial language]`,
    `Scene: ${shot.description}`,
    ``,
    `[CINEMATOGRAPHY]`,
    `Composition: ${extractKeyPhrase(lang.composition.prompt)}`,
    `Lens: ${extractKeyPhrase(lang.lens.prompt)}`,
    `Depth of field: ${extractKeyPhrase(lang.depthOfField.prompt)}`,
    `Camera height: ${extractKeyPhrase(lang.cameraHeight.prompt)}`,
    `Camera movement: ${extractKeyPhrase(lang.cameraMovement.prompt)}`,
    ``,
    `[BLOCKING]`,
    `Character blocking: ${extractKeyPhrase(lang.blocking.prompt)}`,
    `Foreground: use doorways/glass/passersby for occlusion and spatial layers`,
    `Background: environment in motion — city lights/traffic/smoke externalizing character psychology`,
    ``,
    `[LIGHT & COLOR]`,
    `Lighting: ${extractKeyPhrase(lang.lighting.prompt)}`,
    `Color: ${extractKeyPhrase(lang.color.prompt)}`,
    ``,
    `[RHYTHM & EMOTION]`,
    `Editing rhythm: ${extractKeyPhrase(lang.editingRhythm.prompt)}`,
    `Emotion: ${interp.emotionalNote}`,
    ``,
    `Maintain character consistency and story logic. Express directorial style through photographic language, not surface filters.`,
  ].join("\n");
}

/**
 * 从导演语言 prompt 中提取关键短语（用于简洁显示）
 */
function extractKeyPhrase(prompt) {
  // 取第一个逗号或句号前的内容，如果太短则取前 80 字符
  const firstComma = prompt.indexOf(",");
  const firstPeriod = prompt.indexOf(".");
  let cut = Math.min(
    firstComma > 0 ? firstComma : Infinity,
    firstPeriod > 0 ? firstPeriod : Infinity,
  );
  if (cut === Infinity || cut < 10) cut = Math.min(prompt.length, 80);
  let phrase = prompt.slice(0, cut).trim();
  if (phrase.length > 100) phrase = phrase.slice(0, 100) + "…";
  return phrase;
}

/**
 * 生成单个镜头的对比数据（Original VS Director Master）
 */
export function generateShotComparison(shot, director, project) {
  const interp = reinterpretShot(shot, director, 0, project);
  const directorPrompt = buildDirectorPrompt(shot, director, project);

  return {
    shotCode: shot.code,
    original: {
      description: shot.description,
      size: shot.size,
      lens: shot.lens,
      movement: shot.movement,
      duration: shot.duration,
      prompt: `Cinematic shot, ${shot.size}, ${shot.lens}, ${shot.movement}. ${shot.description}. Character consistent, film grain, production-ready AI video prompt.`,
    },
    director: {
      name: director.name,
      reDescription: interp.reDescription,
      composition: interp.composition,
      cameraPosition: interp.cameraPosition,
      foreground: interp.foreground,
      background: interp.background,
      lightSource: interp.lightSource,
      subjectMovement: interp.subjectMovement,
      cameraMotion: interp.cameraMotion,
      timeSense: interp.timeSense,
      colorNote: interp.colorNote,
      emotionalNote: interp.emotionalNote,
      prompt: directorPrompt,
    },
    changes: interp.changes,
  };
}

/**
 * 获取导演的 12 维度语言（用于风格卡片展示）
 */
export function getDirectorLanguage(directorId) {
  const director = getDirectorById(directorId);
  if (!director) return null;
  return directorDimensions.map((dim) => ({
    ...dim,
    description: director.language[dim.id]?.description || "",
    prompt: director.language[dim.id]?.prompt || "",
  }));
}

function tryParseJson(text) {
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}

/**
 * 清洗 LLM 输出中常见的 JSON 瑕疵：
 * - 弯/全角引号（“ ” ＂）在「充当 JSON 字符串分隔符」时被误用 → 仅在分隔符位置转回半角双引号；
 *   内容里用作标点的中文引号（如「“后备箱视角”」）保留原样，避免破坏合法内容。
 * - 对象/数组结尾多余的逗号（模型常见的 `,}` `,]`）去除。
 */
function sanitizeDirectorJsonText(text) {
  if (!text) return "";
  let s = String(text);
  // 右弯/全角引号紧跟在 , } ] 之前 → 是字符串结束分隔符
  s = s.replace(/[\u201D\uFF02](?=\s*[,}\]])/g, '"');
  // 左弯/全角引号紧跟在 { [ , : 或空白之后 → 是字符串开始分隔符
  s = s.replace(/([{\[,:\s])[\u201C\uFF02]/g, '$1"');
  // 去掉对象/数组结尾多余逗号
  s = s.replace(/,\s*([}\]])/g, "$1");
  return s;
}

function extractDirectorJson(text) {
  if (!text) return null;
  // 1) 原始文本直接解析
  let parsed = tryParseJson(text);
  if (parsed && typeof parsed === "object") return parsed;
  // 2) 清洗后重试（弯引号/结尾多余逗号）
  parsed = tryParseJson(sanitizeDirectorJsonText(text));
  if (parsed && typeof parsed === "object") return parsed;
  // 3) ```json``` 代码块
  const jsonBlock = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (jsonBlock) {
    parsed = tryParseJson(jsonBlock[1].trim());
    if (parsed && typeof parsed === "object") return parsed;
    parsed = tryParseJson(sanitizeDirectorJsonText(jsonBlock[1].trim()));
    if (parsed && typeof parsed === "object") return parsed;
  }
  // 4) 截取花括号区间
  const firstBrace = text.indexOf("{");
  const lastBrace = text.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const slice = text.slice(firstBrace, lastBrace + 1);
    parsed = tryParseJson(slice);
    if (parsed && typeof parsed === "object") return parsed;
    parsed = tryParseJson(sanitizeDirectorJsonText(slice));
    if (parsed && typeof parsed === "object") return parsed;
  }
  return null;
}

/**
 * 通过 LLM（联网）生成一位导演的真实风格语言：AI 分析该导演并输出 12 维可执行摄影语言。
 * @returns {Promise<Object>} 完整的自定义导演对象（含 language）。
 */
export async function generateDirectorLanguage(name, signal) {
  const trimmed = String(name || "").trim();
  if (!trimmed) throw new Error("请输入导演名字");
  if (!await ensureCanvasLlmAvailable()) {
    throw new Error("画布 LLM 未配置，请先在画布设置配置 LLM API Key 并选择模型");
  }
  const dimsSpec = directorDimensions
    .map((d) => `"${d.id}":{"label":"${d.label}","description":"2-3句中文分析","prompt":"英文可执行prompt"}`)
    .join(", ");

  const userPrompt = `请分析导演「${trimmed}」的影视创作风格，并按 12 个维度生成"可执行的摄影语言"（构图、焦段、景深、机位高度、运镜、调度、光线、色彩、美术、剪辑节奏、情绪节奏、叙事）。每个维度的 prompt 必须是可以直接写进 AI 视频提示词的英文（要具体到构图方式/焦段范围/运动方式/光质色彩等），description 用中文。\n严格只输出 JSON（不要 Markdown、不要额外解释）：\n{\n  "name":"导演名",\n  "nameEn":"英文名",\n  "era":"活跃年代/地区",\n  "intro":"一句话风格概述",\n  "keywords":["3-5个关键词"],\n  "characteristics":["3-5条代表性创作特点"],\n  "language": {\n    ${dimsSpec}\n  }\n}`;

  const result = await canvasChatCompletion({
    messages: [
      { role: "system", content: "你是资深电影摄影与导演语言分析师。能把导演风格转译为 AI 视频可执行的构图/焦段/运镜/光线/色彩等英文 prompt。必须只输出 JSON。所有 JSON 请使用半角双引号和标准 ASCII 标点，不要使用中文引号、弯引号或全角标点。" },
      { role: "user", content: userPrompt },
    ],
    temperature: 0.6,
    // 需要同时容纳推理 token + 12 维度的中文 description + 英文 prompt，4000 会在中途截断
    // 导致 finish_reason=length、JSON 不完整，进而「AI 返回的导演风格无法解析」。放宽到 8000。
    maxTokens: 8000,
    signal,
  });
  const parsed = extractDirectorJson(result.content);
  if (!parsed || typeof parsed !== "object") {
    throw new Error("AI 返回的导演风格无法解析，请重试或换个模型");
  }
  const base = createCustomDirector(trimmed);
  const language = {};
  for (const dim of directorDimensions) {
    const item = parsed.language?.[dim.id];
    language[dim.id] = {
      label: item?.label || dim.label,
      description: item?.description || base.language[dim.id]?.description || "",
      prompt: item?.prompt || base.language[dim.id]?.prompt || "",
    };
  }
  return {
    id: `custom-${Date.now()}`,
    name: parsed.name || trimmed,
    nameEn: parsed.nameEn || trimmed,
    era: parsed.era || "自定义",
    intro: parsed.intro || base.intro,
    keywords: Array.isArray(parsed.keywords) ? parsed.keywords : base.keywords,
    characteristics: Array.isArray(parsed.characteristics) ? parsed.characteristics : base.characteristics,
    visualRefs: base.visualRefs,
    isCustom: true,
    language,
  };
}

export default {
  applyDirectorToProject,
  generateShotComparison,
  getDirectorLanguage,
  generateDirectorLanguage,
};
