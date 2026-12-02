/**
 * 创意策划 Agent 服务
 *
 * 整个"创意策划"卡片由一个 Agent 驱动：根据视频类型分派到对应 Skill（超级编剧大师 /
 * TVC 广告导演），并按其多步工作流逐步生成，每步暂停等【通过 / 修改 / 自检】。
 */

import { resolveCreativeAgent, getCreativeAgentById } from "../data/creativeAgents";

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

export async function loadCreativeAgentSkillContext(agentId) {
  const agent = getCreativeAgentById(agentId);
  if (!agent) return "";
  const skill = await readSkillFile(agent.skillId, "SKILL.md");
  return [
    `【内置 Skill：${agent.skillId}（${agent.label}）】`,
    `以下方法是"创意策划 + 剧本/分镜产出"的权威约束，你必须落实其中的写作红线、结构与节奏。`,
    `\n===== SKILL.md =====\n${skill}`,
  ].join("\n");
}

function getStep(agentId, stepId) {
  const agent = getCreativeAgentById(agentId);
  const step = agent?.steps?.find((item) => item.id === stepId);
  if (!step) throw new Error(`未知创意策划步骤：${agentId}/${stepId}`);
  return step;
}

function isStepDone(entry) {
  return entry?.status === "done" && typeof entry?.content === "string" && entry.content.trim();
}

function summarizeCompletedSteps(agentId, results = {}) {
  const agent = getCreativeAgentById(agentId);
  const lines = [];
  for (const [stepId, entry] of Object.entries(results || {})) {
    if (!isStepDone(entry)) continue;
    const step = agent?.steps?.find((item) => item.id === stepId);
    lines.push(`【${step?.title || stepId}】${String(entry.content || "").trim().slice(0, 1400)}`);
  }
  return lines.length ? lines.join("\n\n") : "（尚未有已通过的步骤）";
}

/**
 * 构建某个创意策划步骤的系统提示：skill 方法论 + 当前步骤任务 + 前文成果 + 红线约束。
 */
export async function buildAgentStepSystemPrompt(agentId, stepId, results = {}) {
  const step = getStep(agentId, stepId);
  const agent = getCreativeAgentById(agentId);
  const methodology = await loadCreativeAgentSkillContext(agentId);
  return [
    methodology,
    `【当前步骤】${step.title}`,
    `任务：${step.task}`,
    `【已完成步骤的成果（前文上下文）】\n${summarizeCompletedSteps(agentId, results)}`,
    `【输出要求】只输出本步骤的成果文本，采用清晰、可读的结构，不要输出 JSON 或代码块标记；必须通过写作规则/红线自检后再输出。`,
  ].join("\n\n");
}

/**
 * 构建某个创意策划步骤的用户提示：创意种子 + 用户选定的方向偏好 + 用户本轮补充/修改意见。
 */
export function buildAgentStepUserPrompt(agentId, project, userInput = "", preferences = "") {
  const seed = (project?.logline || project?.idea || "").trim() || "（用户未输入创意）";
  const notes = String(userInput || "").trim();
  const prefs = String(preferences || "").trim();
  return [
    `创意种子：\n${seed}`,
    prefs ? `用户指定的方向偏好（必须遵循）：\n${prefs}` : "",
    notes ? `用户针对本步骤的补充 / 修改意见：\n${notes}` : `用户没有额外备注，请按任务要求生成。`,
    `请生成本步骤的成果。`,
  ].filter(Boolean).join("\n\n");
}

/**
 * 构建某个创意策划步骤的自检系统提示。
 */
export async function buildAgentSelfCheckSystemPrompt(agentId, stepId, content = "") {
  const step = getStep(agentId, stepId);
  const checklist = step.selfCheck?.length
    ? step.selfCheck.map((item) => `- ${item}`).join("\n")
    : "- （无专属检查项，按写作红线评估）";
  return [
    `你是本 Skill 的【自检】审阅者。针对本步骤成果，逐条评估下方检查清单，给出:通过 / 需修改 + 具体问题说明 + 修改方向。`,
    `【步骤】${step.title}`,
    `【检查清单】\n${checklist}`,
    `【需检查的成果】\n${String(content || "").slice(0, 3000)}`,
    `请以简洁的分条报告输出：每条检查项 → 通过/问题；整体结论 → 通过 / 需修改。`,
  ].join("\n\n");
}

/**
 * 构建记忆检查点系统提示（长内容防丢失；主要用于剧本类多步工作流）。
 */
export async function buildAgentCheckpointSystemPrompt(agentId, results = {}) {
  const methodology = await loadCreativeAgentSkillContext(agentId);
  return [
    methodology,
    `【任务】生成一份结构化的“记忆检查点”，锁定当前创作进度，方便后续恢复上下文继续创作。`,
    `【当前各步骤成果】\n${summarizeCompletedSteps(agentId, results)}`,
    `【输出要求】按通用检查点模板输出：已完成进度 / 故事核心（不变）/ 角色当前状态 / 已完成段落摘要 / 活跃线索 / 伏笔状态 / 节奏状态 / 待写内容预告。只记结论与变化，不记过程；不要输出 JSON 或代码块。`,
  ].join("\n\n");
}

export { resolveCreativeAgent };
