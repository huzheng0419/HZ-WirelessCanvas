/**
 * 创意策划 Agent 注册表
 *
 * "整个创意策划卡片"就是一个 Agent：根据视频类型分派到对应 Skill 的多步工作流。
 * - 剧情短片 → screenwriting-master（山音超级编剧大师，8 步）
 * - 广告片 / TVC / 产品展示 → tvc-director（TVC 广告导演 Skill，5 步）
 * - 其他 → 通用（无专属多步工作流，走一键生成）
 */

import { SCREENWRITING_STEPS } from "./screenwritingWorkflow";
import { TVC_STEPS } from "./tvcAgentWorkflow";

export const CREATIVE_AGENTS = [
  {
    id: "storyShort",
    skillId: "screenwriting-master",
    label: "超级编剧大师 · 剧情短片",
    match: (videoType) => {
      if (!videoType) return false;
      return videoType === "剧情短片"
        || videoType.includes("剧情短片")
        || (videoType.includes("剧情") && videoType.includes("短片"));
    },
    steps: SCREENWRITING_STEPS,
    writeMode: "screenplay",
  },
  {
    id: "tvc",
    skillId: "tvc-director",
    label: "TVC 广告导演 Skill",
    match: (videoType) => Boolean(videoType && /广告|TVC|tvc|产品/.test(videoType)),
    steps: TVC_STEPS,
    writeMode: "tvc",
  },
];

export const CREATIVE_AGENT_BY_ID = Object.fromEntries(CREATIVE_AGENTS.map((agent) => [agent.id, agent]));

export function getCreativeAgentById(agentId) {
  return CREATIVE_AGENT_BY_ID[agentId] || null;
}

/** 根据视频类型解析应当启用的创意策划 Agent，未命中返回 null（走通用流程）。 */
export function resolveCreativeAgent(videoType) {
  return CREATIVE_AGENTS.find((agent) => agent.match(videoType)) || null;
}
