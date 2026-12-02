/**
 * Seedance Script Director 完整模式对话服务（05 Prompt 优化）
 *
 * 使用项目内嵌的 /skills/seedance-script-director3
 * （与 C:\Users\Administrator\.codex\skills\seedance-script-director3 同源），
 * 按 SKILL.md 的“完整模式”路由加载完整参考集合。
 *
 * 对话通过 canvasLlmService.canvasChatCompletion（画布 LLM 独立 API Key）的 messages 数组实现多轮上下文。
 */

import { canvasChatCompletion as chatCompletion, isCanvasLlmAvailable as isRelayAvailable } from "./canvasLlmService";
import { cinemaMasterDetails, videoModels } from "../data/initialProject";
import { resolveDirectorStyleContext } from "./seedanceSkillService";
import { formatMatchedAssetContext, matchPromptAssets } from "./promptAssetContext";

const SEEDANCE_SKILL_ID = "seedance-script-director3";
const SEEDANCE_SKILL_BASE = `/skills/${SEEDANCE_SKILL_ID}`;
const SKILL_FILES = [
  "SKILL.md",
  "references/storyboard-format.md",
  "references/style-core-reference.md",
  "references/video-tone-reference.md",
  "references/color-tone-reference.md",
  "references/revision-polish.md",
  "references/camera-language-reference.md",
  "references/emotion-action-library.md",
  "references/dialogue-tone-reference.md",
  "references/self-check.md",
];

const skillCache = new Map();

function stripBom(text) {
  return String(text || "").replace(/^\uFEFF/, "");
}

async function readSkillFile(path) {
  if (skillCache.has(path)) return skillCache.get(path);
  const request = fetch(`${SEEDANCE_SKILL_BASE}/${path}`).then(async (response) => {
    if (!response.ok) throw new Error(`Seedance Script Director Skill 资源读取失败：${path}`);
    return response.text();
  });
  skillCache.set(path, request);
  return request;
}

/**
 * 加载 Seedance Script Director 完整模式上下文。
 * @returns {Promise<string>} 拼接后的 system prompt 片段
 */
export async function loadSeedanceDirectorFullContext() {
  const contents = await Promise.all(SKILL_FILES.map(readSkillFile));
  return [
    `【已启用 Skill：${SEEDANCE_SKILL_ID}｜完整模式】`,
    "你现在是 Seedance Script Director 3 完整模式 Agent，必须严格遵守以下 SKILL 与完整参考库。资产、分镜和 Prompt 优化统一使用本 Skill。",
    ...SKILL_FILES.map((file, index) => `\n===== ${file} =====\n${stripBom(contents[index])}`),
  ].join("\n");
}

/**
 * 对话式 Prompt 优化的附加规则（约束输出形态，保证「应用」可解析）
 */
const OPTIMIZE_MODE_INSTRUCTION = `

【对话式 Prompt 优化模式】
当前任务：与用户多轮对话，优化用户提供的 Seedance 2.0 视频 Prompt。请遵守：
1. 完整遵守上方 SKILL 的全部硬规则：每组 00-15 秒、四段结构（【基础设定】【氛围与画质】【声音】【画面内容】）、台词完整保留、空间连续、分镜写镜头与运镜、情绪落到可见身体细节。
2. 先理解用户的优化诉求，必要时反问澄清；再给出修改说明与修改后的完整 Prompt。
3. 每次给出「修改后的完整 Prompt」时，必须完整放在 \`\`\`prompt 代码块中；代码块之外只写简短修改说明，不写额外 Prompt 正文。
4. 除非用户明确要求，不要删除、合并或改写原始台词，不要减少分镜条目。
5. 这是多轮对话：用户可能继续追加要求，每次都基于上一版结果迭代。
6. 优化前先做人物查漏：以当前 Prompt 的【基础设定】、对白、动作和人物关系为准建立本组应出现人物清单；逐一确认剧情必需人物是否在正确叙事节点出现。项目及匹配场次的人物候选清单只用于辅助核对，不代表全剧人物都必须进入本组。修改说明中用一句话报告人物核对结果。
7. “人物没有丢失”不等于每个镜头都要出现所有人物。近景、特写、主观镜头、插入镜头和反应镜头只保留本镜核心信息；其他人物可以合理地完全画外，或在空间关系确有需要时仅以失焦前景肩膀、头部边缘、背影、倒影、影子、手部等局部建立关系。不得为了丰富画面机械添加这些形式，也不得把未出镜人物误判为遗漏。
8. 武器和道具只在原剧本、本组 Prompt 或动作连续性明确需要时出现。允许用武器/道具特写承接视线、动作或关键信息，但不得凭空给人物添加武器，也不得让已经收起、放下、遗失或不在场的道具无理由重复出现。
9. 镜头语言必须丰富但服务叙事：根据环境、关系、动作、情绪、关键信息选择远景/全景/中景/近景/特写，以及正反打、过肩、主观视角、反应镜头、局部插入、遮挡构图、焦点转换或动作匹配；每次切镜都要有信息、情绪或视角变化，避免同景别同角度重复，也不要把全部镜头手法当清单硬塞进一组。
10. 所有局部、虚影、前景遮挡和画外人物都必须保持身份、左右位置、视线、轴线、动作与声音连续；只有真正可见的人物才写可见表情和身体细节。
11. 一次只能优化用户当前选中的一个 00-15 秒 Prompt 组。输出必须且只能包含该组的一套【基础设定】【氛围与画质】【声音】【画面内容】，严禁补写上一组、下一组或从当前组扩展出组2、组3等其他时间组。即使参考场次还有后续剧情，也只能用于核对人物身份，不能把后续事件写入当前结果。`;

function percent(value) {
  return Number.isFinite(Number(value)) ? `${Math.round(Number(value) * 100)}%` : "未设置";
}

/**
 * 把当前导演参数和大师模式转换为 seedance-script-director3 可执行的附加指令。
 * 这段上下文只调节导演表达，不替代 Skill，也不能改写剧本事实和对白。
 */
export function buildDirectorOptimizationContext(project = {}, selectedPrompt = null) {
  const parameters = project.parameters || {};
  const referenceDirector = parameters.directorRef !== false;
  const directorStyle = referenceDirector ? resolveDirectorStyleContext(project) : null;
  const cinemaMasterName = parameters.master;
  const cinemaMaster = cinemaMasterDetails[cinemaMasterName];
  const videoModel = videoModels.find((item) => item.id === parameters.model);
  const directorModeActive = project.directorMode?.enabled && directorStyle?.source === "director-mode";
  const characterCandidates = (project.characters || [])
    .map((character) => character?.name)
    .filter(Boolean);
  const promptText = String(selectedPrompt?.text || "");
  const scriptScenes = project.script || [];
  const normalizeForMatch = (value) => String(value || "")
    .replace(/[\s，。！？、；：“”‘’（）()《》【】]/g, "")
    .toLowerCase();
  const normalizedPrompt = normalizeForMatch(promptText);
  const dialogueCues = [...promptText.matchAll(/\{([^{}]{2,120})\}/g)]
    .map((match) => normalizeForMatch(match[1]))
    .filter((value) => value.length >= 2);
  const rankedScenes = scriptScenes
    .map((scene) => {
      const sourceText = normalizeForMatch([scene?.title, scene?.location, scene?.rawText, scene?.beat, scene?.dialogue].filter(Boolean).join("\n"));
      const title = normalizeForMatch(scene?.title);
      const location = normalizeForMatch(scene?.location);
      const titleScore = title.length >= 3 && normalizedPrompt.includes(title) ? 8 : 0;
      const locationScore = location.length >= 2 && normalizedPrompt.includes(location) ? 2 : 0;
      const dialogueScore = dialogueCues.reduce((score, cue) => score + (sourceText.includes(cue) ? 12 : 0), 0);
      return { scene, score: titleScore + locationScore + dialogueScore, dialogueScore };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);
  const bestScene = rankedScenes[0];
  const hasUniqueBestMatch = bestScene && (
    bestScene.dialogueScore > 0
    || !rankedScenes[1]
    || bestScene.score > rankedScenes[1].score
  );
  // 绝不按组序号映射场次：一个剧本场次可能拆成多个 15 秒组。
  // 只有标题/地点形成唯一命中，或对白原文命中时，才提交对应剧本依据。
  const sourceScenes = hasUniqueBestMatch ? [bestScene.scene] : [];
  const sourceSceneText = sourceScenes
    .flatMap((scene) => [scene.title, scene.rawText || scene.beat, scene.dialogue])
    .filter(Boolean)
    .filter((item, index, items) => items.indexOf(item) === index)
    .join("\n\n");
  const matchedSceneCharacters = characterCandidates.filter((name) => sourceSceneText.includes(name));
  const matchedAssets = matchPromptAssets(project, promptText, sourceScenes);

  const context = [
    "【当前导演参数与大师模式｜每轮必须执行】",
    "以下内容是提交给 seedance-script-director3 完整模式 Agent 的导演附加提示词，不是另一套 Skill。",
    `本次唯一优化目标：${selectedPrompt?.shot || selectedPrompt?.id || "当前 Prompt 组"}（ID：${selectedPrompt?.id || "未提供"}）。只能优化该组的 00-15 秒内容；输出中只能有一套四段结构，严禁输出组2、组3或任何相邻组。`,
    `目标视频模型：${videoModel?.name || parameters.model || "Seedance 2.0"}`,
    `输出规格：每组不超过 15 秒；项目总时长 ${parameters.duration || "未设置"} 秒；画幅 ${parameters.aspectRatio || "未设置"}。必须把时长与画幅写入优化后的 Prompt。`,
    `导演参数：风格强度 ${percent(parameters.rhythm)}；剧情强度 ${percent(parameters.drama)}；镜头密度 ${percent(parameters.shotDensity)}；运动幅度 ${percent(parameters.motion)}；角色一致性 ${percent(parameters.characterConsistency)}；场景一致性 ${percent(parameters.sceneConsistency)}；智能参考：开启（自动匹配资产）。`,
    `项目视觉倾向：情绪 ${parameters.mood || "按原 Prompt"}；色彩 ${parameters.colorStyle || "按原 Prompt"}；光线 ${parameters.lightStyle || "按原 Prompt"}。`,
    `项目人物候选清单（仅用于查漏，不要求全部出镜）：${characterCandidates.length ? characterCandidates.join("、") : "未提供，以本组剧本和 Prompt 为准"}。`,
    formatMatchedAssetContext(matchedAssets, "当前 Prompt 自动匹配资产"),
    "资产执行规则：自动匹配结果已由应用直接提交。优化后的【基础设定】必须使用匹配角色的身份/外形一致性、匹配场景的空间描述，以及本组命中道具的造型、材质、状态和使用连续性；未命中的道具不得添加。参考图已按资产名称标注，不得反问用户图1、图2分别是谁。",
  ];

  if (sourceScenes.length) {
    context.push(`可靠匹配场次：${sourceScenes[0].title || sourceScenes[0].location || "已匹配"}；该场次人物候选（只查漏，不扩写场次剧情）：${matchedSceneCharacters.length ? matchedSceneCharacters.join("、") : "未识别到额外人物"}。`);
  }

  if (referenceDirector) {
    if (directorModeActive) {
      context.push(`大师模式（主导演方法）：${directorStyle.instruction}`);
    }

    if (cinemaMasterName && cinemaMaster) {
      context.push(`电影大师风格参数（辅助视觉参考）：${cinemaMasterName}；风格方法：${cinemaMaster.style}；镜头方法：${cinemaMaster.camera}；色彩倾向：${cinemaMaster.palette}；视觉特征：${cinemaMaster.signature}。`);
    } else if (directorStyle?.instruction) {
      context.push(`导演风格参数：${directorStyle.instruction}`);
    }

    context.push(
      "执行方式：把上述强度与风格转译成明确可执行的构图、焦段、景深、机位、运镜、场面调度、光影、色彩、美术和剪辑节奏，并写入优化后的完整 Prompt；不要只在说明文字中提及参数。",
      "优先级：seedance-script-director3 的硬规则与原剧本事实/对白 > 用户本轮明确要求 > 大师模式 > 电影大师风格参数 > 其余导演参数。任何风格都不得增加、删除或改写剧情事实、人物关系、行为动机、关键动作、事件顺序和原始对白。",
    );
  } else {
    context.push("导演风格参考已关闭：不使用任何导演/大师风格，按所选 Skill 的默认规则执行。");
  }

  return context.join("\n");
}

/**
 * 自由对话用的「导演参数 / 大师模式」风格上下文：只带目标模型、画幅时长、导演参数、视觉倾向
 * 与大师模式/电影大师风格；不含“只能优化某组”等优化专属约束，便于自由对话时也遵循导演风格。
 */
export function buildDirectorStyleContext(project = {}) {
  const parameters = project.parameters || {};
  if (parameters.directorRef === false) {
    return "导演风格参考已关闭：不使用任何导演/大师风格，按所选 Skill 的默认规则对话。";
  }
  const directorStyle = resolveDirectorStyleContext(project);
  const cinemaMasterName = parameters.master;
  const cinemaMaster = cinemaMasterDetails[cinemaMasterName];
  const videoModel = videoModels.find((item) => item.id === parameters.model);
  const directorModeActive = project.directorMode?.enabled && directorStyle?.source === "director-mode";
  const localPercent = (value) => Number.isFinite(Number(value)) ? `${Math.round(Number(value) * 100)}%` : "未设置";

  const lines = [
    "【当前导演参数与大师模式｜自由对话参考】",
    "以下仅为导演风格与视觉参数参考，不是另一套 Skill。",
    `目标视频模型：${videoModel?.name || parameters.model || "未设置"}`,
    `输出规格：项目总时长 ${parameters.duration || "未设置"} 秒；画幅 ${parameters.aspectRatio || "未设置"}。`,
    `导演参数：风格强度 ${localPercent(parameters.rhythm)}；剧情强度 ${localPercent(parameters.drama)}；镜头密度 ${localPercent(parameters.shotDensity)}；运动幅度 ${localPercent(parameters.motion)}；角色一致性 ${localPercent(parameters.characterConsistency)}；场景一致性 ${localPercent(parameters.sceneConsistency)}。`,
    `项目视觉倾向：情绪 ${parameters.mood || "按原 Prompt"}；色彩 ${parameters.colorStyle || "按原 Prompt"}；光线 ${parameters.lightStyle || "按原 Prompt"}。`,
  ];
  if (directorModeActive) {
    lines.push(`大师模式（主导演方法）：${directorStyle.instruction}`);
  }
  if (cinemaMasterName && cinemaMaster) {
    lines.push(`电影大师风格参数（辅助视觉参考）：${cinemaMasterName}；风格方法：${cinemaMaster.style}；镜头方法：${cinemaMaster.camera}；色彩倾向：${cinemaMaster.palette}；视觉特征：${cinemaMaster.signature}。`);
  } else if (directorStyle?.instruction) {
    lines.push(`导演风格参数：${directorStyle.instruction}`);
  }
  lines.push(
    "执行方式：在对话与建议中遵循上述风格（构图、焦段、景深、机位、运镜、光影、色彩、节奏、场面调度）；不得改变项目事实与对白。",
  );
  return lines.join("\n");
}

/**
 * 与 Seedance Script Director 完整模式 Agent 对话（多轮）
 *
 * @param {Object} options
 * @param {string} options.skillContext - loadSeedanceDirectorFullContext() 的结果
 * @param {Array<{role: string, content: string}>} options.messages - 历史消息（user/assistant）
 * @param {string} [options.directorContext] - 当前导演参数与大师模式提示词
 * @param {string} [options.targetLabel] - 当前唯一允许优化的 Prompt 组标签
 * @param {number} [options.temperature=1]
 * @param {number} [options.maxTokens=16000]
 * @returns {Promise<{content: string, model: string}>}
 */
export async function chatWithSeedanceDirector({ skillContext, directorContext = "", messages, targetLabel = "当前组", temperature = 1, maxTokens = 16000, signal }) {
  if (!isRelayAvailable()) {
    throw new Error("画布 LLM 独立 API Key 未配置，请在画布设置中配置 LLM API Key，并在右侧 AI 助手中选择模型");
  }
  const request = {
    messages: [
      {
        role: "system",
        content: `${skillContext}\n\n${directorContext}${OPTIMIZE_MODE_INSTRUCTION}`,
      },
      ...messages,
    ],
    temperature,
    maxTokens,
  };
  let result = await chatCompletion({ ...request, signal });
  const validation = validateSinglePromptGroup(result.content, targetLabel);
  if (!validation.valid) {
    result = await chatCompletion({
      ...request,
      signal,
      messages: [
        ...request.messages,
        { role: "assistant", content: result.content },
        {
          role: "user",
          content: `格式纠正：你刚才越界输出了多个 Prompt 组（${validation.reason}）。请重新回答，只输出当前目标 ${targetLabel} 的一个 00-15 秒组，只能有一套【基础设定】【氛围与画质】【声音】【画面内容】，不得出现其他组。`,
        },
      ],
    });
    const retryValidation = validateSinglePromptGroup(result.content, targetLabel);
    if (!retryValidation.valid) {
      throw new Error(`模型仍返回了多个 Prompt 组（${retryValidation.reason}），已阻止错误结果写入，请重试`);
    }
  }
  return { content: result.content, model: result.model };
}

const PROMPT_TAGGED_BLOCK = /```prompt\s*\n([\s\S]*?)```/i;
const PLAIN_FENCE_BLOCK = /```\s*\n([\s\S]*?)```/;

function promptBlock(content) {
  const tagged = String(content || "").match(PROMPT_TAGGED_BLOCK);
  if (tagged) return tagged[1].trim();
  const plain = String(content || "").match(PLAIN_FENCE_BLOCK);
  return plain ? plain[1].trim() : null;
}

/** 检测模型是否越界返回了多个 15 秒 Prompt 组。没有 Prompt 代码块时视为普通澄清对话。 */
export function validateSinglePromptGroup(content, targetLabel = "当前组") {
  const block = promptBlock(content);
  if (!block) return { valid: true, reason: "尚未输出完整 Prompt" };
  const sectionNames = ["基础设定", "氛围与画质", "声音", "画面内容"];
  const sectionCounts = sectionNames.map((name) => ({
    name,
    count: (block.match(new RegExp(`【${name}】`, "g")) || []).length,
  }));
  const groupLabels = [...block.matchAll(/(?:第\s*)?组\s*([0-9一二三四五六七八九十]+)/g)]
    .map((match) => match[1]);
  const distinctGroups = [...new Set(groupLabels)];
  const invalidSection = sectionCounts.find((item) => item.count !== 1);
  if (invalidSection) return { valid: false, reason: `【${invalidSection.name}】出现 ${invalidSection.count} 次，应为 1 次` };
  if (distinctGroups.length > 1) return { valid: false, reason: `检测到组${distinctGroups.join("、组")}` };
  return { valid: true, reason: "单组" };
}

/**
 * 从对话历史中提取最近一次优化后的完整 Prompt（```prompt 代码块，回退到普通代码块）
 * @param {Array<{role: string, content: string}>} messages
 * @returns {string|null}
 */
export function extractOptimizedPrompt(messages = []) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role !== "assistant" || !message.content) continue;
    const candidate = promptBlock(message.content);
    if (candidate) return validateSinglePromptGroup(message.content).valid ? candidate : null;
  }
  return null;
}

/**
 * 组装首条用户消息（把当前 Prompt 原文与用户诉求一起交给导演）
 */
export function buildOptimizeIntroMessage(promptText, userRequest) {
  return [
    `请优化以下 Seedance 2.0 Prompt 组：`,
    "",
    "```",
    String(promptText || "").trim(),
    "```",
    "",
    `我的优化要求：${userRequest || "按你的专业判断整体润色，并说明修改点。"}`,
  ].join("\n");
}

export const seedanceDirectorSkillMetadata = {
  id: SEEDANCE_SKILL_ID,
  label: "Seedance Script Director",
  mode: "full",
  references: SKILL_FILES,
  publicPath: SEEDANCE_SKILL_BASE,
};

export default {
  loadSeedanceDirectorFullContext,
  chatWithSeedanceDirector,
  extractOptimizedPrompt,
  buildOptimizeIntroMessage,
  buildDirectorOptimizationContext,
  buildDirectorStyleContext,
  validateSinglePromptGroup,
  seedanceDirectorSkillMetadata,
};
