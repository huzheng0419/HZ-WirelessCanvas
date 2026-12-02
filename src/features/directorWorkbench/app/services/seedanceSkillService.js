import { cinemaMasterDetails } from "../data/initialProject";
import { createCustomDirector, getDirectorById } from "../data/directors";
import { computeSceneStats, extractCharacters } from "./sceneExportService";
import { canvasChatCompletion, ensureCanvasLlmAvailable } from "./canvasLlmService";
import { applyPromptOutputSettings, isAutoProjectDuration, promptGroupDurations } from "./promptOutputSettings";
import { injectMatchedAssetsIntoPrompt, matchPromptAssets } from "./promptAssetContext";

export { applyPromptOutputSettings, isAutoProjectDuration, normalizeProjectDuration, promptGroupDurations } from "./promptOutputSettings";

// 资产、分镜 Prompt 生成和 Prompt 优化统一使用同一套导演 Skill。
const ASSET_SKILL_ID = "seedance-script-director3";
const PROMPT_SKILL_ID = "seedance-script-director3";

// Prompt 快速生成/分镜所需的完整参考库（对齐 seedance-script-director3 SKILL.md 的路由）
const PROMPT_REFERENCES = [
  "references/storyboard-format.md",
  "references/style-core-reference.md",
  "references/video-tone-reference.md",
  "references/color-tone-reference.md",
  "references/revision-polish.md",
  "references/emotion-action-library.md",
  "references/dialogue-tone-reference.md",
  "references/camera-language-reference.md",
  "references/positioning-reference.md",
  "references/combat-choreography-reference.md",
  "references/self-check.md",
];
const FALLBACK_IMAGES = [
  "/assets/frame-city-room.jpg",
  "/assets/frame-close-face.jpg",
  "/assets/frame-city-wide.jpg",
  "/assets/frame-hands.jpg",
];
const skillCache = new Map();

async function readSkillFile(skillId, path) {
  const cacheKey = `${skillId}:${path}`;
  if (skillCache.has(cacheKey)) return skillCache.get(cacheKey);
  const request = fetch(`/skills/${skillId}/${path}`).then(async (response) => {
    if (!response.ok) throw new Error(`内置 Skill 资源读取失败：${path}`);
    return response.text();
  });
  skillCache.set(cacheKey, request);
  return request;
}

function readMarkdownSection(markdown, heading) {
  const normalized = String(markdown || "").replace(/^\uFEFF/, "");
  const marker = `## ${heading}`;
  const start = normalized.indexOf(marker);
  if (start < 0) throw new Error(`内置 Skill 缺少章节：${heading}`);
  const remainder = normalized.slice(start + marker.length);
  const nextHeading = remainder.search(/\n##\s+/);
  return `${marker}${nextHeading >= 0 ? remainder.slice(0, nextHeading) : remainder}`.trim();
}

export async function loadSeedanceSkillContext(mode) {
  const skillId = mode === "assets" || mode === "stats" ? ASSET_SKILL_ID : PROMPT_SKILL_ID;
  const references = mode === "assets"
    ? ["references/character-card-template.md", "references/scene-asset-template.md", "references/prop-asset-template.md"]
    : mode === "stats"
      ? []
      : PROMPT_REFERENCES;
  const [skill, ...contents] = await Promise.all([
    readSkillFile(skillId, "SKILL.md"),
    ...references.map((path) => readSkillFile(skillId, path)),
  ]);
  const routedSkill = mode === "assets"
    ? readMarkdownSection(skill, "资产硬规则")
    : skill;
  const modeInstruction = mode === "assets"
    ? "当前仅执行角色、场景与道具资产提取。只遵守下方资产硬规则和已加载的资产模板，不执行分镜、对白、镜头、声音或 Prompt 润色规则。"
    : "必须严格遵守以下 Skill 和已加载 reference，不得改写或省略用户剧本中的对白。";
  return [
    `【内置 Skill：${skillId}】`,
    modeInstruction,
    `\n===== SKILL.md / ${mode === "assets" ? "资产硬规则" : "完整规则"} =====\n${routedSkill}`,
    ...contents.map((content, index) => `\n===== ${references[index]} =====\n${content}`),
  ].join("\n");
}

function scriptText(project) {
  if (project.scriptSource?.text) return project.scriptSource.text;
  return (project.script || []).map((scene) => scene.rawText || `${scene.title}\n${scene.beat}`).join("\n\n");
}

function unique(items) {
  return [...new Set(items.filter(Boolean))];
}

const DIRECTOR_PROMPT_DIMENSIONS = [
  "composition",
  "lens",
  "depthOfField",
  "cameraHeight",
  "cameraMovement",
  "blocking",
  "lighting",
  "color",
  "productionDesign",
  "editingRhythm",
  "emotionalRhythm",
];

export function resolveDirectorStyleContext(project) {
  // 「参考导演风格/大师模式」开关关闭时不解析任何导演风格（返回 null）。
  if (project.parameters?.directorRef === false) return null;
  const mode = project.directorMode;
  if (mode?.enabled) {
    const director = mode.customDirector
      ? mode.customDirector
      : (mode.customName ? createCustomDirector(mode.customName) : getDirectorById(mode.directorId || mode.id));
    if (director) {
      const methods = DIRECTOR_PROMPT_DIMENSIONS
        .map((dimension) => director.language?.[dimension])
        .filter(Boolean)
        .map((item) => `${item.label}：${item.prompt}`)
        .join("；");
      return {
        source: "director-mode",
        name: director.name,
        reference: `director-mode:${mode.customName || director.id}`,
        instruction: `当前大师模式：${director.name}${director.nameEn && director.nameEn !== director.name ? `（${director.nameEn}）` : ""}；把以下方法转译为可执行摄影语言：${methods}。只允许影响摄影机、焦段、景深、构图、光影、色彩、美术、剪辑节奏与场面调度；绝不增加、删除或修改剧情事实、对白原文、人物关系、行为动机、关键动作和事件顺序。`,
      };
    }
  }

  const name = project.parameters?.master;
  const detail = cinemaMasterDetails[name];
  if (!name || !detail) return null;
  return {
    source: "master-parameter",
    name,
    reference: `master-parameter:${name}`,
    instruction: `导演视觉参考：${name}；风格方法：${detail.style}；镜头方法：${detail.camera}；色彩倾向：${detail.palette}；视觉特征：${detail.signature}。只允许影响摄影机、镜头、构图、光影、色彩、节奏与场面调度，绝不修改剧情事实、对白原文、人物关系、行为动机和事件顺序。`,
  };
}

export function directorStyleReference(project) {
  return resolveDirectorStyleContext(project)?.reference || null;
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 清洗 LLM 输出中常见的 JSON 瑕疵：仅在充当 JSON 字符串分隔符时把弯/全角引号转回半角，
 * 内容里的中文引号保留；并去掉对象/数组结尾多余的逗号。
 */
function sanitizeJsonText(text) {
  if (!text) return "";
  let s = String(text);
  s = s.replace(/[\u201D\uFF02](?=\s*[,}\]])/g, '"');
  s = s.replace(/([{\[,:\s])[\u201C\uFF02]/g, '$1"');
  s = s.replace(/,\s*([}\]])/g, "$1");
  return s;
}

function replacePlaceholder(text, prefix, replacement) {
  const regex = new RegExp(`\\[${escapeRegExp(prefix)}[^\\]]*\\]`, "g");
  return text.replace(regex, replacement);
}

async function loadAssetTemplate(kind) {
  const path = kind === "character"
    ? "references/character-card-template.md"
    : "references/scene-asset-template.md";
  const text = await readSkillFile(ASSET_SKILL_ID, path);
  const match = text.match(/```text\s*([\s\S]*?)```/);
  return match ? match[1].trim() : text;
}

export async function loadAssetPromptTemplates() {
  const [character, scene, prop] = await Promise.all([
    loadAssetTemplate("character"),
    loadAssetTemplate("scene"),
    readSkillFile(ASSET_SKILL_ID, "references/prop-asset-template.md").then((text) => {
      const match = text.match(/```text\s*([\s\S]*?)```/);
      return match ? match[1].trim() : text;
    }),
  ]);
  return { character, scene, prop };
}

function buildCharacterPrompt(character, template) {
  let text = template;
  text = text.replace("[角色名或代称]", character.name);
  text = replacePlaceholder(text, "一句话总结角色身份", character.description || `${character.name}，剧本主要角色，出场${character.sceneCount || 1}场，保持跨镜头身份与服装一致。`);
  text = replacePlaceholder(text, "约 280-360 个中文字符。写清年龄段", `${character.name}，单人写实角色，脸型与骨相清晰，眉眼、鼻梁、嘴唇、下颌轮廓明确，肤色自然，真实皮肤纹理、毛孔细腻、细腻微纹理，加强皮肤纹理，强化面部轮廓，完整保留原生皮肤瑕疵感，毛孔轻微泛红，拒绝过度磨皮和美化，表情克制中性，不做剧情动作。`);
  text = replacePlaceholder(text, "约 280-360 个中文字符。写清发型轮廓", `发型轮廓稳定，发型、妆容与服装按剧本身份保持一致，服装层次、领口、肩部、袖口、腰部以上可见结构清楚，材质、纹样、颜色明确，非手持配饰稳定，不使用手持道具。`);
  return text;
}

function buildScenePrompt(scene, template) {
  let text = template;
  text = text.replace("[场景名称]", scene.name);
  text = replacePlaceholder(text, "一句话总结时代", scene.description || `${scene.name}，剧本主要场景，出现${scene.sceneCount || 1}场${scene.intExtLabel ? "，" + scene.intExtLabel : ""}${scene.time ? "，" + scene.time : ""}。`);
  text = text.replace("[时代/风格]的[具体地点]，[室内/室外]，[时间与天气]，[核心功能]", `${scene.name}，${scene.intExtLabel || "室内外按剧本"}，${scene.time || "时间按剧本"}，场景功能清楚可见，画面保留可供后续人物合成的中心调度空间。`);
  text = replacePlaceholder(text, "核心主体陈设", `核心陈设形成清晰前景、中景、背景层次，主要通道可供人物站立、行走和进入，空间层次明确。`);
  text = replacePlaceholder(text, "描述远处/背景", `建筑延伸、门窗和空间出口清楚，前景、中景、背景都要清楚，不使用景深虚化、散景或背景模糊。`);
  text = replacePlaceholder(text, "描述木、石", `墙面、地面、门窗和器物材质真实，保留合理磨损与使用痕迹。`);
  text = replacePlaceholder(text, "用天气、光线", `用真实光源、陈设状态和空间留白表达剧本氛围。`);
  text = replacePlaceholder(text, "描述主光源", `光线符合剧本时间天气，主色与辅助色关系清楚。`);
  return text;
}

export async function extractAssetsWithSkill(project, options = {}) {
  const scenes = project.script?.length ? project.script : [];
  const rawText = scriptText(project);
  if (!scenes.length && !rawText.trim()) {
    throw new Error("请先生成或导入剧本，再提取角色、场景与道具");
  }

  const shouldBuildPrompts = options.assetPrompts !== false;
  const [characterTemplate, sceneTemplate] = shouldBuildPrompts
    ? await Promise.all([
        loadAssetTemplate("character"),
        loadAssetTemplate("scene"),
      ])
    : ["", ""];

  const stamp = Date.now();

  // 人物：优先使用剧本解析出的「人物出场」（computeSceneStats.characterTop），
  // 剧本未解析为场次时回退到从原始文本正则提取。
  let characterNames = [];
  if (scenes.length) {
    const stats = computeSceneStats(scenes, project.scriptAnalysis);
    characterNames = stats.characterTop.map((item) => ({ name: item.name, sceneCount: item.count }));
  }
  if (!characterNames.length) {
    const dialogueNames = [...rawText.matchAll(/^\s*([\p{Script=Han}A-Za-z][\p{Script=Han}A-Za-z0-9_·]{0,11}?)\s*(?:[（(][^）)]*[）)])?\s*(?:说(?:道)?|道|问|喊|答|低语|呢喃)?\s*[：:]/gmu)]
      .map((match) => match[1])
      .filter((name) => !/^(内景|外景|场景|时间|地点|镜头|旁白|画外音)$/.test(name));
    const explicitCharacters = [...rawText.matchAll(/(?:角色|人物)[：:]\s*([\p{Script=Han}A-Za-z0-9_·]{1,12})/gu)].map((match) => match[1]);
    characterNames = unique([...dialogueNames, ...explicitCharacters]).slice(0, 12).map((name) => ({ name, sceneCount: 1 }));
  }
  if (!characterNames.length) characterNames.push({ name: "核心角色", sceneCount: 1 });

  const propStopWords = new Set(["镜头", "画面", "场景", "人物", "台词", "声音", "空气", "目光", "脚步", "情绪", "一个", "一只", "一把", "一件"]);
  const propNames = unique([
    ...[...rawText.matchAll(/(?:道具|物件|关键物)[：:]\s*([\p{Script=Han}A-Za-z0-9_·]{1,12})/gu)].map((match) => match[1]),
    ...[...rawText.matchAll(/(?:拿着|握着|递给|放下|捡起|掏出|举起|端着|打开|推开|抱着)\s*(?:一[个只把件张块支])?\s*([\p{Script=Han}A-Za-z0-9_·]{1,12})/gu)].map((match) => match[1]),
  ]).filter((name) => !propStopWords.has(name)).slice(0, 12);

  const extractedCharacters = characterNames.map((item, index) => {
    const appearingScenes = scenes.filter((scene) => extractCharacters(scene.beat || scene.rawText).includes(item.name));
    const context = appearingScenes.slice(0, 2).map((scene) => scene.beat || scene.rawText).join(" ").slice(0, 200);
    const character = {
      id: `character-skill-${stamp}-${index + 1}`,
      name: item.name,
      role: index === 0 ? "主要角色" : "剧情角色",
      description: context ? `从剧本人物出场中提取：${item.name}，出场${item.sceneCount}场，涉及剧情：${context}` : `从剧本人物出场中提取：${item.name}，出场${item.sceneCount}场`,
      origin: "skill-extracted",
      skillId: ASSET_SKILL_ID,
      consistencyKey: item.name,
      sceneCount: item.sceneCount,
    };
    return shouldBuildPrompts ? { ...character, assetPrompt: buildCharacterPrompt(character, characterTemplate) } : character;
  });

  // 场景：优先使用剧本解析出的「主要地点」（computeSceneStats.locationTop），
  // 剧本未解析为场次时回退到从原始文本构造主场景。
  let locationItems = [];
  if (scenes.length) {
    const stats = computeSceneStats(scenes, project.scriptAnalysis);
    locationItems = stats.locationTop.map((item) => ({ name: item.name, sceneCount: item.count }));
  }
  if (!locationItems.length) {
    locationItems = scenes.slice(0, 16).map((scene, index) => ({ name: scene.location || scene.title || `场景 ${index + 1}`, sceneCount: 1 }));
  }
  if (!locationItems.length) locationItems.push({ name: "主场景", sceneCount: 1 });

  const extractedScenes = locationItems.slice(0, 16).map((item, index) => {
    const matchingScene = scenes.find((scene) => scene.location === item.name) || scenes[index] || {};
    const intExtLabel = matchingScene.intExt === "int" ? "内景" : matchingScene.intExt === "ext" ? "外景" : matchingScene.intExt || "";
    const scene = {
      id: `scene-skill-${stamp}-${index + 1}`,
      name: item.name,
      location: item.name,
      description: matchingScene.beat || matchingScene.rawText || `从剧本主要地点中提取：${item.name}，出现${item.sceneCount}场`,
      intExt: matchingScene.intExt || "",
      time: matchingScene.time || "",
      intExtLabel,
      origin: "skill-extracted",
      skillId: ASSET_SKILL_ID,
      sceneCount: item.sceneCount,
    };
    return shouldBuildPrompts ? { ...scene, assetPrompt: buildScenePrompt(scene, sceneTemplate) } : scene;
  });

  const extractedProps = propNames.map((name, index) => ({
    id: `prop-skill-${stamp}-${index + 1}`,
    name,
    category: "剧情道具",
    function: `从剧本动作中快速扫描：${name}`,
    description: `${name}，按剧本中的持握、摆放或使用状态保持连续。`,
    origin: "skill-extracted",
    skillId: ASSET_SKILL_ID,
    sceneCount: 1,
    kind: "prop",
  }));

  return { characters: extractedCharacters, scenes: extractedScenes, props: extractedProps };
}

/**
 * 用 LLM + Seedance Script Director 3 Skill 从剧本中提取人物出场和主要地点。
 * 替代简单正则提取，避免把"站位："、"招牌写着："等非人物词误判为角色。
 *
 * @param {Object} project
 * @returns {Promise<{characters: Array<{name:string,count:number}>, locations: Array<{name:string,count:number}>}>}
 */
export async function extractScriptStatsWithSkill(project) {
  if (!await ensureCanvasLlmAvailable()) {
    throw new Error("请先在画布设置中配置「LLM 独立 API Key」，并在 AI 助手中选择模型");
  }
  const scenes = project.script?.length ? project.script : [];
  const scriptContent = scenes.length
    ? scenes.map((scene, index) => `【第${index + 1}场】${scene.title || ""}\n地点：${scene.location || ""}\n时间：${scene.time || ""}\n${scene.beat || scene.rawText || ""}`).join("\n\n")
    : scriptText(project);
  if (!scriptContent.trim()) throw new Error("剧本为空，请先导入或生成剧本");

  // 统计只加载 Skill 主规则，不加载长篇角色卡/场景模板；统计结果仍由同一 Skill
  // 约束，但不会让模板挤占模型留给 JSON 的输出额度。
  const skillContext = await loadSeedanceSkillContext("stats");
  const systemPrompt = `${skillContext}

【当前任务：剧本资产统计】
你是 Seedance Script Director 3 的剧本解析模块，负责从剧本中精确提取人物出场和主要地点。

【人物提取规则】
1. 只提取真实出现的人物角色名——必须是有对白（角色名：台词格式）或被其他角色明确称呼的人。
2. 严格排除非人物词：场景描述标签（如"站位："、"招牌写着："、"小字标注："、"玩家员工："、"头顶统一行会名称："、"虎卫忠诚度："）、旁白、画外音、场景标题、物品名、动作描述、情绪词、地点名。
3. 统计每个人物在多少场中出现。

【地点提取规则】
1. 只提取真实的场景地点——必须是空间位置。
2. 优先从场景标题和地点字段中提取。
3. 严格排除非地点词：动作描述（如"战斗"、"分头行动"、"虎卫最后一战"、"光头现在很忙"、"老BUG还在"）、物品名（如"沃玛号角"）、人物名、情绪描述、事件名。
4. 统计每个地点在多少场中出现。

这一步只做统计，不生成角色卡或场景 Prompt。只输出 JSON，不要输出 Markdown、不要输出解释文字、不要输出代码块标记：
{"characters":[{"name":"角色名","count":出场次数}],"locations":[{"name":"地点名","count":出现次数}]}`;

  let result;
  try {
    result = await canvasChatCompletion({
      systemPrompt,
      userPrompt: scriptContent,
      temperature: 0.1,
      maxTokens: 8000,
    });
    // 推理模型可能把第一次额度全部用于 reasoning，导致 content 为空。
    // 仅在明确因长度截断时自动以更大额度重试一次。
    if (!result.content?.trim() && result.finishReason === "length") {
      console.warn("[Skill 提取] 首次输出被截断，正在以更大额度自动重试");
      result = await canvasChatCompletion({
        systemPrompt,
        userPrompt: scriptContent,
        temperature: 0.1,
        maxTokens: 16000,
      });
    }
  } catch (apiError) {
    console.error("[Skill 提取] LLM 调用失败:", apiError);
    throw new Error(`LLM 调用失败：${apiError.message || "未知错误"}`);
  }

  const content = result.content || "";
  if (!content.trim()) {
    console.error("[Skill 提取] LLM 返回为空。模型:", result.model, "finishReason:", result.finishReason, "原始响应:", JSON.stringify(result.raw).slice(0, 1000));
    const hint = result.finishReason === "length"
      ? "（自动重试后仍被截断，请切换输出额度更大的模型或减少剧本长度）"
      : "（模型可能未正确响应，请尝试切换模型或检查 API Key 权限）";
    throw new Error(`LLM 返回内容为空 ${hint}`);
  }

  const jsonMatch = content.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    console.error("[Skill 提取] 无法解析 JSON，原始返回:", content.slice(0, 500));
    throw new Error("LLM 返回内容无法解析为 JSON");
  }

  let parsed;
  try {
    parsed = JSON.parse(jsonMatch[0]);
  } catch (parseError) {
    // LLM 常把 JSON 引号打成弯/全角引号（内容里的中文引号保留、分隔符误用导致解析失败），
    // 清洗分隔符位置的引号 + 结尾多余逗号后再试一次。
    try {
      parsed = JSON.parse(sanitizeJsonText(jsonMatch[0]));
    } catch (parseError2) {
      console.error("[Skill 提取] JSON 解析失败:", parseError2, "原始内容:", jsonMatch[0].slice(0, 500));
      throw new Error("LLM 返回的 JSON 格式无效");
    }
  }

  const characters = Array.isArray(parsed.characters)
    ? parsed.characters
        .filter((item) => item && typeof item.name === "string" && item.name.trim())
        .map((item) => ({ name: String(item.name).trim(), count: Number(item.count) || 1 }))
        .sort((a, b) => b.count - a.count)
    : [];
  const locations = Array.isArray(parsed.locations)
    ? parsed.locations
        .filter((item) => item && typeof item.name === "string" && item.name.trim())
        .map((item) => ({ name: String(item.name).trim(), count: Number(item.count) || 1 }))
        .sort((a, b) => b.count - a.count)
    : [];

  if (!characters.length && !locations.length) {
    console.error("[Skill 提取] 未提取到任何人物或地点，解析结果:", parsed);
    throw new Error("LLM 未提取到任何人物或地点，请检查剧本内容");
  }

  return { characters, locations };
}

function splitSentences(text) {
  const result = [];
  let buffer = "";
  let dialogueDepth = 0;
  for (const character of String(text || "")) {
    buffer += character;
    if (character === "{") dialogueDepth += 1;
    if (character === "}") dialogueDepth = Math.max(0, dialogueDepth - 1);
    if (dialogueDepth === 0 && (/[。！？!?]/.test(character) || character === "\n" || character === "}")) {
      const sentence = buffer.trim();
      if (sentence) result.push(sentence);
      buffer = "";
    }
  }
  if (buffer.trim()) result.push(buffer.trim());
  return result.length ? result : ["人物在场景中完成本段核心动作，镜头记录可见反应与环境声音。"];
}

function buildTimedStoryGroups(project, groupDurations) {
  const sourceScenes = project.script?.length
    ? project.script
    : [{ id: "scene-1", title: "主场景", beat: scriptText(project), rawText: scriptText(project) }];
  const storyUnits = sourceScenes.flatMap((scene) => (
    splitSentences(scene.beat || scene.rawText).map((sentence) => ({ scene, sentence }))
  ));

  return groupDurations.map((groupDuration, groupIndex) => {
    const start = Math.floor((storyUnits.length * groupIndex) / groupDurations.length);
    const rawEnd = Math.floor((storyUnits.length * (groupIndex + 1)) / groupDurations.length);
    const end = Math.max(start + 1, rawEnd);
    const units = storyUnits.slice(start, end);
    const selectedUnits = units.length ? units : [storyUnits[groupIndex % storyUnits.length]];
    const scenes = selectedUnits
      .map((unit) => unit.scene)
      .filter((scene, index, items) => items.findIndex((item) => item.id === scene.id) === index);
    const names = unique(scenes.map((scene) => scene.location || scene.title));
    return {
      id: `timed-group-${groupIndex + 1}`,
      title: names.join(" / ") || `场景 ${groupIndex + 1}`,
      location: names.join(" / ") || `场景 ${groupIndex + 1}`,
      beat: selectedUnits.map((unit) => unit.sentence).join(""),
      rawText: selectedUnits.map((unit) => unit.sentence).join(""),
      dialogue: unique(scenes.map((scene) => scene.dialogue)).join("\n"),
      groupDuration,
    };
  });
}

function shotDescription(sentence, characterName, sceneName, index) {
  const positions = ["画面左侧前景", "画面中央中景", "画面右侧中景", "画面中央前景"];
  const emotions = ["视线短暂停住，嘴唇轻抿，呼吸保持克制", "目光从环境移向动作焦点，手指轻微收紧", "肩颈稍微下沉，眼神稳定，呼吸逐渐放缓", "下颌轻收，视线固定，动作在声音落点处停住"];
  return `${positions[index % positions.length]}的${characterName}面向${sceneName}主要通道，${sentence}；${emotions[index % emotions.length]}；环境与道具产生可见反馈，同期动作声、呼吸声和环境声清楚。`;
}

/**
 * 由「导演参数 + 大师模式」推导每个镜头的景别/焦段/运镜/镜头数，让初始分镜真正被导演。
 * 无导演信号时返回默认中性配置（不改变原有输出，避免回归）。
 */
function buildDirectorShotProfile(project) {
  const parameters = project.parameters || {};
  const mode = project.directorMode;
  const director = mode?.enabled
    ? (mode.customDirector || (mode.customName ? createCustomDirector(mode.customName) : getDirectorById(mode.directorId || mode.id)))
    : null;
  const lang = director?.language || {};
  const master = cinemaMasterDetails[parameters.master];
  const lensText = [lang.lens?.prompt, master?.camera, master?.style].filter(Boolean).join(" ").toLowerCase();
  const moveText = [lang.cameraMovement?.prompt, master?.camera, master?.style].filter(Boolean).join(" ").toLowerCase();
  const compText = [lang.composition?.prompt, master?.signature, master?.style].filter(Boolean).join(" ").toLowerCase();

  const motion = Number(parameters.motion) || 0.5;
  const shotDensity = Number(parameters.shotDensity) || 0.5;

  // 景别倾向：-2 大景 … +2 近景/特写
  let sizeLean = 0;
  if (/close-ups?|close.?up|特写|macro|85mm|长焦|压缩/.test(lensText + compText)) sizeLean += 1;
  if (/extreme close|macro|大特写/.test(lensText)) sizeLean += 1;
  if (/wide|广角|24mm|全景|远景|establishing|大景|imax/.test(lensText + compText)) sizeLean -= 1;
  sizeLean = Math.max(-2, Math.min(2, sizeLean));

  const motionLevel = motion < 0.35 ? "low" : motion > 0.65 ? "high" : "mid";

  const sizePools = {
    wide: ["全景", "中景", "全景", "近景", "中景", "全景"],
    neutral: ["全景", "中景", "近景", "特写", "中景", "近景"],
    close: ["中景", "近景", "特写", "近景", "特写", "中景"],
    macro: ["特写", "中景", "近景", "特写", "特写", "近景"],
  };
  const sizes = sizeLean >= 2 ? sizePools.macro : sizeLean === 1 ? sizePools.close : sizeLean === -2 ? sizePools.wide : sizeLean === -1 ? sizePools.wide : sizePools.neutral;

  const lensBySize = { "全景": "24mm", "中景": "35mm", "近景": "50mm", "特写": "85mm" };
  const lenses = sizes.map((s) => lensBySize[s] || "35mm");

  const movePools = {
    low: ["固定机位", "稳定缓推", "固定机位", "缓慢拉远", "稳定缓推", "固定机位"],
    mid: ["斯坦尼康跟随", "稳定缓推", "固定机位", "轻微推进", "侧向跟拍", "稳定缓推"],
    high: ["手持跟拍", "快速摇镜", "斯坦尼康跟随", "手持晃动", "快速推近", "手持跟拍"],
  };
  const moves = movePools[motionLevel];

  const shotCount = Math.max(4, Math.min(6, Math.round(4 + shotDensity * 2)));

  return { sizes, lenses, moves, shotCount, sizeLean, motionLevel };
}

export function generatePromptsWithSkill(project) {
  const text = scriptText(project);
  if (!text.trim()) throw new Error("请先生成或导入剧本，再生成 Prompt");
  const autoDuration = isAutoProjectDuration(project.parameters?.duration);
  const sourceSceneCount = project.script?.length || 1;
  const groupDurations = autoDuration ? Array.from({ length: sourceSceneCount }, () => 15) : promptGroupDurations(project);
  const scenes = buildTimedStoryGroups(project, groupDurations);
  const prompts = [];
  const shots = [];
  const directorStyle = resolveDirectorStyleContext(project);
  const shotProfile = buildDirectorShotProfile(project);

  scenes.forEach((scene, groupIndex) => {
    const groupDuration = scene.groupDuration || groupDurations[groupIndex] || 15;
    const sceneName = scene.location || scene.title || `场景 ${groupIndex + 1}`;
    const matchedAssets = matchPromptAssets(project, [scene.title, scene.location, scene.beat, scene.rawText, scene.dialogue].filter(Boolean).join("\n"), [scene]);
    const characterNames = unique(matchedAssets.characters.map((character) => character.name).filter(Boolean));
    if (!characterNames.length) characterNames.push("核心角色");
    const characterName = characterNames.join("、");
    const sentences = splitSentences(scene.beat || scene.rawText).slice(0, 6);
    const desiredShotCount = shotProfile.shotCount;
    const shotCount = Math.max(1, Math.min(desiredShotCount, groupDuration));
    const groupShots = Array.from({ length: shotCount }, (_, shotIndex) => {
      const start = Math.round((groupDuration / shotCount) * shotIndex);
      const end = shotIndex === shotCount - 1 ? groupDuration : Math.round((groupDuration / shotCount) * (shotIndex + 1));
      const sentence = sentences[shotIndex % sentences.length];
      const activeCharacter = characterNames.find((name) => sentence.includes(name)) || characterNames[shotIndex % characterNames.length];
      const description = shotDescription(sentence, activeCharacter, sceneName, shotIndex);
      const shot = {
        id: `shot-skill-${groupIndex + 1}-${shotIndex + 1}`,
        code: `${String(groupIndex + 1).padStart(2, "0")}-${String(shotIndex + 1).padStart(2, "0")}`,
        group: groupIndex + 1,
        sceneId: scene.id,
        size: shotProfile.sizes[shotIndex % shotProfile.sizes.length],
        lens: shotProfile.lenses[shotIndex % shotProfile.lenses.length],
        movement: shotProfile.moves[shotIndex % shotProfile.moves.length],
        duration: Math.max(1, end - start),
        timeRange: `${String(start).padStart(2, "0")}-${String(end).padStart(2, "0")}秒`,
        description,
        image: FALLBACK_IMAGES[(groupIndex + shotIndex) % FALLBACK_IMAGES.length],
        status: "已生成",
        skillId: PROMPT_SKILL_ID,
      };
      shots.push(shot);
      return shot;
    });

    const dialogue = scene.dialogue || "";
    const pictureContent = groupShots.map((shot, shotIndex) => (
      `镜头${shotIndex + 1}丨${shot.timeRange}丨${shot.size}+${shot.movement}：${shot.description}${shotIndex === 1 && dialogue ? `；保留原始对白：${dialogue}` : ""}`
    )).join("\n");
    const promptText = `第${groupIndex + 1}集_场次${groupIndex + 1}_组1：【${sceneName}核心剧情】（00-${groupDuration}秒）\n\n【基础设定】\n人物：\n${characterName}：剧本主要角色，保持导入角色资产中的外形、服装和身份一致。\n道具：\n关键道具：保留剧本中出现的材质、状态和使用方式。\n场景：${sceneName}，${scene.beat || "按剧本建立空间、陈设和真实光源"}\n\n【氛围与画质】\n风格核心：主风格：现代都市剧情；世界观：遵循导入剧本；质感定义：写实、克制、可拍摄；禁止项：无廉价 CG、无浮夸表演、无字幕；情绪节奏：由铺垫到动作落点；力量关键词：真实、连续、克制、反应。\n视频基调：胶片格式/画幅：数字电影，${project.parameters?.aspectRatio || "16:9"}；摄影机与镜头：ARRI Alexa Mini LF，Zeiss Supreme Prime；运镜方式：稳定推进、固定机位与跟随；影调色彩：${project.parameters?.colorStyle || "自然肤色与低饱和环境色"}；光影设计：遵循场景真实光源；质感处理：皮肤、服装和环境材质清楚。\n色彩与影调：美学定位：剧情电影；色相对比：冷暖关系服务叙事；饱和度：中低饱和；滤镜/胶片：干净数字电影质感；光源：场景真实光源；明暗控制：保留暗部细节；过渡：自然；整体质感：真实可生成。\n\n【声音】\n声音规则：禁止添加未指定配乐，保留同期声、动作声、呼吸声、环境声；保留原有台词、旁白、画外音、内心独白；禁止生成字幕。\n\n【画面内容】\n${pictureContent}`;
    const p = project.parameters || {};
    const paramsNote = `导演参数：镜头密度 ${Math.round(Number(p.shotDensity ?? 0.5) * 100)}%；运动幅度 ${Math.round(Number(p.motion ?? 0.5) * 100)}%；角色一致性 ${Math.round(Number(p.characterConsistency ?? 0.9) * 100)}%；场景一致性 ${Math.round(Number(p.sceneConsistency ?? 0.84) * 100)}%。`;
    const styleNotes = [directorStyle?.instruction, paramsNote].filter(Boolean).join("\n");
    const styledPromptText = styleNotes
      ? promptText.replace("【氛围与画质】", `【氛围与画质】\n${styleNotes}`)
      : promptText;
    prompts.push({
      id: `prompt-skill-${groupIndex + 1}`,
      target: "Seedance 2.0",
      shot: `组${groupIndex + 1}`,
      text: applyPromptOutputSettings(injectMatchedAssetsIntoPrompt(styledPromptText, project, [scene]), project, groupIndex),
      negative: "无字幕，无水印，无畸形人物，无动作断裂，无空间跳变，无塑料皮肤，无廉价CG感",
      model: "seedance",
      edited: false,
      skillId: PROMPT_SKILL_ID,
      groupIndex: groupIndex + 1,
      shotIds: groupShots.map((shot) => shot.id),
    });
  });

  return { prompts, shots, skillId: PROMPT_SKILL_ID };
}

export function normalizeSkillAssetPayload(payload, project) {
  const importedCharacters = (project.characters || []).filter((item) => item.origin === "import");
  const importedScenes = (project.scenes || []).filter((item) => item.origin === "import");
  const importedProps = (project.props || []).filter((item) => item.origin === "import");
  return {
    characters: [...importedCharacters, ...(payload.characters || [])],
    scenes: [...importedScenes, ...(payload.scenes || [])],
    props: [...importedProps, ...(payload.props || [])],
  };
}

export const seedanceSkillMetadata = {
  id: PROMPT_SKILL_ID,
  label: "Seedance Script Director",
  version: "embedded",
  publicPath: `/skills/${PROMPT_SKILL_ID}`,
};
