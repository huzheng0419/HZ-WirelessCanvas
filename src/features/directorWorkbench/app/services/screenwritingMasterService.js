/**
 * 超级编剧大师 Skill（剧情短片版）
 *
 * 提供两种用法：
 * 1. 一键生成：在"从创意生成剧本 / 一键生成导演工程包"时注入到 LLM 系统提示，
 *    使创意策划、剧本大纲与场景剧本遵循超级编剧大师的写作红线与短片结构。
 * 2. 多步 Agent 工作流：按 8 步逐步生成，每步暂停等【通过 / 修改 / 自检】，提供记忆检查点。
 */

import { SCREENWRITING_STEPS, getScreenwritingStep } from "../data/screenwritingWorkflow";

const SCREENWRITING_MASTER_SKILL_ID = "screenwriting-master";
const SCREENWRITING_STEPS_COUNT = SCREENWRITING_STEPS.length;

// 触发本 Skill 的视频类型（创意策划 · 剧情短片）
export const STORY_SHORT_FILM_TYPE = "剧情短片";

const skillCache = new Map();

async function readSkillFile(path) {
  const cacheKey = `${SCREENWRITING_MASTER_SKILL_ID}:${path}`;
  if (skillCache.has(cacheKey)) return skillCache.get(cacheKey);
  const request = fetch(`/skills/${SCREENWRITING_MASTER_SKILL_ID}/${path}`).then(async (response) => {
    if (!response.ok) throw new Error(`内置 Skill 资源读取失败：${path}`);
    return response.text();
  });
  skillCache.set(cacheKey, request);
  return request;
}

/**
 * 判断视频类型是否为剧情短片（默认启用超级编剧大师）。
 * 兼容 exact "剧情短片" 以及包含 "剧情" 或 "短片" 的叙事类型。
 * @param {string} type
 * @returns {boolean}
 */
export function isStoryShortFilmType(type) {
  if (!type) return false;
  return type === STORY_SHORT_FILM_TYPE
    || type.includes("剧情短片")
    || (type.includes("剧情") && type.includes("短片"));
}

/**
 * 读取超级编剧大师 Skill 上下文，供 LLM 系统提示使用。
 * @param {Object} [options]
 * @param {string} [options.mode] - "plan"（默认）：创意策划 + 剧本生成
 * @returns {Promise<string>}
 */
export async function loadScreenwritingMasterSkillContext(options = {}) {
  const skill = await readSkillFile("SKILL.md");
  const modeInstruction = "创作方向：5-10 分钟叙事短片，现实主义背景、单一核心事件、1-2 个主角、无支线、禁止过于夸张或戏剧性的设计。";
  return [
    `【内置 Skill：${SCREENWRITING_MASTER_SKILL_ID}（超级编剧大师 · 剧情短片版）】`,
    `以下编剧方法论是"创意策划 + 剧本大纲 + 场景剧本"的权威约束。你在生成创意策划（Logline/Synopsis）与剧本时，必须落实其中的写作红线、戏剧动作、人物弧光、四段式结构、开场钩子、视听化写作、双轨节奏、时长估算与标准剧本格式。`,
    modeInstruction,
    `\n===== SKILL.md =====\n${skill}`,
  ].join("\n");
}

/* ==================== 多步 Agent 工作流构建器 ==================== */

const PRIOR_RESULT_LIMIT = 1400;

function isStepDone(entry) {
  return entry?.status === "done" && typeof entry?.content === "string" && entry.content.trim();
}

/** 把已完成步骤的结果压缩为一段带分隔的总结，供后续步骤作为“前文”上下文。 */
function summarizeCompletedSteps(results = {}) {
  const lines = [];
  for (const [stepId, entry] of Object.entries(results || {})) {
    if (!isStepDone(entry)) continue;
    const step = getScreenwritingStep(stepId);
    lines.push(`【${step?.index || "?"} · ${step?.title || stepId}】`);
    const content = String(entry.content || "").trim();
    lines.push(content.length > PRIOR_RESULT_LIMIT ? `${content.slice(0, PRIOR_RESULT_LIMIT)}…（已截断）` : content);
  }
  return lines.length ? lines.join("\n\n") : "（尚未有已通过的步骤）";
}

/**
 * 构建某个编剧步骤的系统提示：方法论 + 当前步骤任务 + 已完成步骤前文 + 红线约束。
 */
export async function buildScreenwritingStepSystemPrompt(stepId, results = {}) {
  const step = getScreenwritingStep(stepId);
  if (!step) throw new Error(`未知编剧步骤：${stepId}`);
  const methodology = await loadScreenwritingMasterSkillContext();
  return [
    methodology,
    `【当前步骤 ${step.index}/${SCREENWRITING_STEPS_COUNT}】${step.title}`,
    `任务：${step.task}`,
    `【已完成步骤的成果（前文上下文）】\n${summarizeCompletedSteps(results)}`,
    `【输出要求】只输出本步骤的成果文本，采用清晰、可读的结构，不要输出 JSON 或代码块标记；必须通过上方写作红线的自检后再输出。`,
  ].join("\n\n");
}

/**
 * 构建某个编剧步骤的用户提示：创意种子 + 用户本轮补充/修改意见。
 */
export function buildScreenwritingStepUserPrompt(stepId, project, userInput = "") {
  const step = getScreenwritingStep(stepId);
  const seed = (project?.logline || project?.idea || "").trim() || "（用户未输入创意）";
  const notes = String(userInput || "").trim();
  return [
    `创意种子（项目创意描述）：\n${seed}`,
    notes ? `用户针对本步骤的补充 / 修改意见：\n${notes}` : `用户没有额外备注，请按任务要求生成。`,
    step ? `请生成「${step.title}」的成果。` : "请按任务生成。",
  ].join("\n\n");
}

/**
 * 构建某个编剧步骤的自检系统提示：让专家按该步骤的检查清单逐条评估当前成果。
 */
export async function buildScreenwritingSelfCheckSystemPrompt(stepId, content = "") {
  const step = getScreenwritingStep(stepId);
  if (!step) throw new Error(`未知编剧步骤：${stepId}`);
  const checklist = step.selfCheck.length
    ? step.selfCheck.map((item) => `- ${item}`).join("\n")
    : "- （无该步骤专属检查项，按写作红线评估）";
  return [
    `你是超级编剧大师的【自检】审阅者。针对本步骤的成果，逐条评估下方检查清单，并给出:通过 / 需修改 + 具体问题说明 + 修改方向。`,
    `【步骤】${step.title}`,
    `【检查清单】\n${checklist}`,
    `【写作红线】禁心理描写、禁括号暗示、禁说教片段、台词口语化、用动作代替解释、只写能被摄影机拍到的内容。`,
    `【需检查的成果】\n${String(content || "").slice(0, 3000)}`,
    `请以简洁的分条报告输出：每条检查项 → 通过/问题；整体结论 → 通过 / 需修改。`,
  ].join("\n\n");
}

/**
 * 构建记忆检查点的系统提示：压缩当前进度，防止长内容创作前后矛盾。
 */
export async function buildScreenwritingCheckpointSystemPrompt(results = {}) {
  const methodology = await loadScreenwritingMasterSkillContext();
  return [
    methodology,
    `【任务】生成一份结构化的“记忆检查点”，用于锁定当前创作进度，方便后续恢复上下文继续创作。`,
    `【当前各步骤成果】\n${summarizeCompletedSteps(results)}`,
    `【输出要求】按通用检查点模板输出：已完成进度 / 故事核心（不变）/ 角色当前状态 / 已完成段落摘要 / 活跃线索 / 伏笔状态 / 节奏状态 / 待写内容预告。只记结论与变化，不记过程；只记后续需要的信息。不要输出 JSON 或代码块。`,
  ].join("\n\n");
}
