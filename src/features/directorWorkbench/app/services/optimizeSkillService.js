/**
 * Prompt 优化 Skill 库服务（05 Prompt 优化）
 *
 * - 内置 seedance-script-director3（完整模式，逻辑沿用 seedanceDirectorSkillService）
 * - 支持用户后续上传自定义 Skill（.md / .txt / .json / .skill / .zip），保存在 localStorage
 * - 统一加载所选 Skill 的 system 上下文，并按 Skill 类型走对应的对话/结果提取逻辑
 *
 * 文件/ZIP 解析见 skillImportService（参考 D:\网页\网页 的 skill-import / skill-zip）。
 */

import { canvasChatCompletion as chatCompletion, canvasChatCompletionStream, isCanvasLlmAvailable as isRelayAvailable } from "./canvasLlmService";
import { parseSkillFiles } from "./skillImportService";
import { toLlmWireMessages } from "./chatImageUtil";
import {
  buildDirectorOptimizationContext,
  buildDirectorStyleContext,
  chatWithSeedanceDirector,
  extractOptimizedPrompt as extractSeedanceOptimizedPrompt,
  loadSeedanceDirectorFullContext,
  seedanceDirectorSkillMetadata,
} from "./seedanceDirectorSkillService";

const CUSTOM_SKILLS_STORAGE_KEY = "ai-director-optimize-skills-v1";
const SELECTED_SKILL_STORAGE_KEY = "ai-director-optimize-selected-skill-v1";

/** 内置微表情导演 Skill：把抽象情绪翻译成镜头可捕捉的微表情动作（图生视频） */
export const MICRO_EXPRESSION_ID = "direct-micro-expression";
const MICRO_EXPRESSION_SKILL_BASE = `/skills/${MICRO_EXPRESSION_ID}`;

/** 内置 Skill：seedance-script-director3 完整模式（与原写死行为完全一致） */
export const BUILTIN_OPTIMIZE_SKILLS = [
  {
    id: seedanceDirectorSkillMetadata.id,
    name: "Seedance Script Director",
    description: "内置完整模式：中文短剧/小说转 Seedance 2.0 分镜提示词，对话式润色并保证四段结构",
    source: "builtin",
    builtin: true,
  },
  {
    id: MICRO_EXPRESSION_ID,
    name: "微表情导演",
    description: "内置微表情调表：把抽象情绪翻译成视线、眼睑、眉间、嘴角、呼吸、泪液等镜头可捕捉的细微动作，保持克制与电影感",
    source: "builtin",
    builtin: true,
  },
];

export const DEFAULT_OPTIMIZE_SKILL_ID = BUILTIN_OPTIMIZE_SKILLS[0].id;

export function isBuiltinSkill(skill) {
  return Boolean(skill?.builtin || skill?.source === "builtin" || skill?.id === DEFAULT_OPTIMIZE_SKILL_ID);
}

/**
 * 是否为“完整模式”的 seedance-script-director3 Skill。
 * 其余内置 Skill（如微表情导演）走通用对话/提取路径，不套用 seedance 的四段结构校验。
 */
export function isSeedanceSkill(skill) {
  return Boolean(skill && skill?.id === seedanceDirectorSkillMetadata.id);
}

function stripBom(text) {
  return String(text || "").replace(/^\uFEFF/, "");
}

/** 加载微表情导演 Skill 的完整 system 上下文（静态文件 /skills/direct-micro-expression/SKILL.md） */
export async function loadMicroExpressionContext() {
  const response = await fetch(`${MICRO_EXPRESSION_SKILL_BASE}/SKILL.md`);
  if (!response.ok) throw new Error(`微表情导演 Skill 资源读取失败：SKILL.md`);
  const content = await response.text();
  return [
    `【已启用 Skill：${MICRO_EXPRESSION_ID}｜微表情导演】`,
    "你现在是电影感微表情导演 Agent，必须严格遵守以下 SKILL 指令来优化并微调人物微表情。",
    `\n===== SKILL.md =====\n${stripBom(content)}`,
  ].join("\n");
}

/* ==================== localStorage 持久化 ==================== */

function safeStorage() {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadCustomSkills() {
  const storage = safeStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(CUSTOM_SKILLS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.name === "string" && typeof item.systemPrompt === "string")
      .map((item) => ({ ...item, source: "custom", builtin: false }));
  } catch {
    return [];
  }
}

function persistCustomSkills(skills) {
  const storage = safeStorage();
  if (!storage) return;
  storage.setItem(CUSTOM_SKILLS_STORAGE_KEY, JSON.stringify(skills));
}

export function addCustomSkill(skillData) {
  const skill = {
    id: skillData.id || `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: String(skillData.name || "未命名 Skill").trim() || "未命名 Skill",
    description: String(skillData.description || "").trim(),
    systemPrompt: String(skillData.systemPrompt || ""),
    icon: skillData.icon,
    welcomeMessage: skillData.welcomeMessage,
    references: Array.isArray(skillData.references) ? skillData.references : undefined,
    source: "custom",
    builtin: false,
    createdAt: new Date().toISOString(),
  };
  const list = loadCustomSkills().filter((item) => item.id !== skill.id);
  list.push(skill);
  persistCustomSkills(list);
  return skill;
}

export function removeCustomSkill(id) {
  persistCustomSkills(loadCustomSkills().filter((item) => item.id !== id));
}

export function loadSelectedSkillId() {
  const storage = safeStorage();
  if (!storage) return DEFAULT_OPTIMIZE_SKILL_ID;
  return storage.getItem(SELECTED_SKILL_STORAGE_KEY) || DEFAULT_OPTIMIZE_SKILL_ID;
}

export function persistSelectedSkillId(id) {
  const storage = safeStorage();
  if (!storage) return;
  storage.setItem(SELECTED_SKILL_STORAGE_KEY, String(id || DEFAULT_OPTIMIZE_SKILL_ID));
}

/* ==================== 上下文加载 ==================== */

function buildCustomSkillContext(skill) {
  const sections = [
    `【已启用 Skill：${skill.name}｜自定义】`,
    "你现在必须严格遵循以下 Skill 指令与参考资料来完成对话式 Prompt 优化。",
    "\n===== SKILL.md =====\n" + String(skill.systemPrompt || ""),
  ];
  for (const ref of Array.isArray(skill.references) ? skill.references : []) {
    sections.push(`\n===== ${ref.name} =====\n${String(ref.content || "")}`);
  }
  return sections.join("\n");
}

/** 加载所选 Skill 的完整 system 上下文（seedance/微表情走静态文件，自定义走内联内容） */
export async function loadSkillContext(skill) {
  if (isSeedanceSkill(skill)) return loadSeedanceDirectorFullContext();
  if (skill?.id === MICRO_EXPRESSION_ID) return loadMicroExpressionContext();
  return buildCustomSkillContext(skill);
}

/* ==================== 自定义 Skill 的通用优化模式 ==================== */

const GENERIC_OPTIMIZE_INSTRUCTION = `

【对话式 Prompt 优化模式】
当前任务：与用户多轮对话，严格按上方所选 Skill 的方法，优化用户提供的视频 Prompt。请遵守：
1. 完整遵循上方所选 Skill 的规则、结构与风格。
2. 先理解用户诉求，必要时简短反问；再给出简短修改说明，以及修改后的完整 Prompt。
3. 每次给出「修改后的完整 Prompt」时，必须完整放在 \`\`\`prompt 代码块中；代码块之外只写简短修改说明。
4. 除非用户明确要求，不要删除原始台词、不要减少必要分镜。
5. 这是多轮对话：后续每轮都基于上一版结果迭代。
6. 一次只优化当前选中的这一个 Prompt 组，不要扩展出上一组、下一组或其他时间组。`;

/** 自定义 Skill 使用的轻量事实上下文（不内置 seedance 硬规则） */
export function buildGenericOptimizationContext(project = {}, selectedPrompt = null) {
  const parameters = project.parameters || {};
  return [
    "【本次优化目标与输出规格｜每轮必须执行】",
    `唯一优化目标：${selectedPrompt?.shot || selectedPrompt?.id || "当前 Prompt 组"}（ID：${selectedPrompt?.id || "未提供"}），只优化这一组。`,
    `输出规格：画幅 ${parameters.aspectRatio || "未设置"}；项目总时长 ${parameters.duration || "未设置"} 秒。`,
    "当前 Prompt 原文已在用户消息中给出；项目导演参数与资产仅作事实参考，不得改写剧情事实与原始对白。",
  ].join("\n");
}

const PROMPT_TAGGED_BLOCK = /```prompt\s*\n([\s\S]*?)```/i;
const ANY_FENCE_BLOCK = /```[a-zA-Z0-9]*\s*\n([\s\S]*?)```/;

function fencedPrompt(content) {
  const text = String(content || "");
  const tagged = text.match(PROMPT_TAGGED_BLOCK);
  if (tagged) return tagged[1].trim();
  const plain = text.match(ANY_FENCE_BLOCK);
  return plain ? plain[1].trim() : null;
}

/** 从对话历史提取最近一次优化结果（自定义 Skill 不做 seedance 四段结构校验） */
export function extractGenericOptimizedPrompt(messages = []) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role !== "assistant" || !message.content) continue;
    const block = fencedPrompt(message.content);
    if (block) return block;
  }
  return null;
}

/**
 * 统一对话入口：内置 Skill 走 seedance 完整模式（含单组校验/纠偏重试），自定义 Skill 走通用模式。
 * @returns {Promise<{content: string, model: string}>}
 */
export async function chatOptimize({ skill, skillContext, directorContext = "", messages, targetLabel = "当前组", temperature = 1, maxTokens = 16000, signal }) {
  // 用户消息可能携带图片，统一转换成 OpenAI 多模态 content 数组（无图片时与原格式一致）。
  const wireMessages = toLlmWireMessages(messages);
  if (isSeedanceSkill(skill)) {
    return chatWithSeedanceDirector({ skillContext, directorContext, messages: wireMessages, targetLabel, temperature, maxTokens, signal });
  }
  if (!isRelayAvailable()) {
    throw new Error("画布 LLM 独立 API Key 未配置，请在画布设置中配置 LLM API Key，并在右侧 AI 助手中选择模型");
  }
  const result = await chatCompletion({
    messages: [
      { role: "system", content: `${skillContext}\n\n${directorContext}${GENERIC_OPTIMIZE_INSTRUCTION}` },
      ...wireMessages,
    ],
    temperature,
    maxTokens,
    signal,
  });
  return { content: result.content, model: result.model };
}

/**
 * 无 Prompt 组的流式自由对话：只注入所选 Skill 的上下文（system），并可选附带导演参数/大师模式风格上下文。
 * 流式解析已做终止保护与异常兜底（见 canvasChatCompletionStream），不会抛出未捕获异常。
 * @returns {Promise<{content: string, model: string}>}
 */
export async function chatFreeStream({ skill, skillContext, directorContext = "", messages, temperature = 1, maxTokens = 16000, signal, onToken }) {
  const wireMessages = toLlmWireMessages(messages);
  if (!isRelayAvailable()) {
    throw new Error("画布 LLM 独立 API Key 未配置，请在画布设置中配置 LLM API Key，并在右侧 AI 助手中选择模型");
  }
  const systemContent = directorContext ? `${skillContext}\n\n${directorContext}` : skillContext;
  return canvasChatCompletionStream({
    messages: [
      { role: "system", content: systemContent },
      ...wireMessages,
    ],
    temperature,
    maxTokens,
    signal,
    onToken,
  });
}

/** 自由对话用的导演参数/大师模式风格上下文（纯风格，不带“只能优化某组”等优化专属约束）。 */
export function buildFreeChatDirectorContext(skill, project) {
  return buildDirectorStyleContext(project);
}

/** 按 Skill 类型从历史中提取可应用的优化稿 */
export function extractOptimizedForSkill(skill, messages) {
  return isSeedanceSkill(skill) ? extractSeedanceOptimizedPrompt(messages) : extractGenericOptimizedPrompt(messages);
}

/**
 * 无 Prompt 组的自由对话：只注入所选 Skill 的上下文（system），不套优化模式指令与导演上下文，
 * 让用户能与 Agent 就任意话题对话，并完整调用所选 Skill 的方法。参考 D:\网页\网页 的 Skill 对话模式。
 * @returns {Promise<{content: string, model: string}>}
 */
export async function chatFree({ skill, skillContext, messages, temperature = 1, maxTokens = 16000, signal }) {
  const wireMessages = toLlmWireMessages(messages);
  if (!isRelayAvailable()) {
    throw new Error("画布 LLM 独立 API Key 未配置，请在画布设置中配置 LLM API Key，并在右侧 AI 助手中选择模型");
  }
  const result = await chatCompletion({
    messages: [
      { role: "system", content: skillContext },
      ...wireMessages,
    ],
    temperature,
    maxTokens,
    signal,
  });
  return { content: result.content, model: result.model };
}

/** seedance 使用完整导演上下文；其他内置/自定义 Skill 使用轻量事实上下文 */
export function buildDirectorContextForSkill(skill, project, selectedPrompt) {
  return isSeedanceSkill(skill)
    ? buildDirectorOptimizationContext(project, selectedPrompt)
    : buildGenericOptimizationContext(project, selectedPrompt);
}

export { parseSkillFiles };

export default {
  BUILTIN_OPTIMIZE_SKILLS,
  DEFAULT_OPTIMIZE_SKILL_ID,
  MICRO_EXPRESSION_ID,
  isBuiltinSkill,
  isSeedanceSkill,
  loadCustomSkills,
  addCustomSkill,
  removeCustomSkill,
  loadSelectedSkillId,
  persistSelectedSkillId,
  parseSkillFiles,
  loadSkillContext,
  loadMicroExpressionContext,
  chatOptimize,
  chatFree,
  chatFreeStream,
  buildFreeChatDirectorContext,
  extractOptimizedForSkill,
  buildDirectorContextForSkill,
};
