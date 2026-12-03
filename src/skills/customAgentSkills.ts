import type { AgentSkillImport, AgentSkillMarkdown } from './agentSkillImport';

export type CustomAgentSkillId = `custom:${string}`;
export type CustomAgentSkill = {
  id: CustomAgentSkillId;
  label: string;
  description: string;
  fileCount: number;
};

type CustomAgentSkillContents = CustomAgentSkill & { files: AgentSkillMarkdown[] };
const API = '/api/agent-skills';
const MAX_CONTEXT_CHARS = 120_000;

async function skillRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...init });
  if (response.status === 204) return undefined as T;
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) {
    throw new Error(payload?.error || (response.status === 404 ? '当前画布后端未加载技能管理接口。' : `技能管理请求失败 (HTTP ${response.status})`));
  }
  return payload;
}

export function listCustomAgentSkills(signal?: AbortSignal): Promise<CustomAgentSkill[]> {
  return skillRequest(API, { signal });
}

export function saveCustomAgentSkill(skill: AgentSkillImport): Promise<CustomAgentSkill> {
  return skillRequest(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(skill),
  });
}

export function deleteCustomAgentSkill(id: CustomAgentSkillId): Promise<void> {
  return skillRequest(`${API}/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function loadCustomAgentSkillContext(
  id: CustomAgentSkillId, signal?: AbortSignal, { includeAllReferences = false } = {},
): Promise<string> {
  const skill = await skillRequest<CustomAgentSkillContents>(`${API}/${encodeURIComponent(id)}`, { signal });
  const main = skill.files.find((file) => file.path === 'SKILL.md');
  if (!main) throw new Error('自定义技能缺少 SKILL.md。');

  const sections = [
    `【已启用自定义技能：${skill.label}】`,
    '将导入的文本用于用户当前任务。画布工具权限、确认流程和素材规则沿用应用上文的约束。只使用本次附带的文件内容。',
    `\n===== SKILL.md =====\n${main.content.trim()}`,
  ];
  let remaining = MAX_CONTEXT_CHARS - sections.join('\n').length;
  const references = skill.files.filter((file) => file !== main);
  const referenced = (file: AgentSkillMarkdown) => Number(main.content.includes(file.path));
  references.sort((a, b) => referenced(b) - referenced(a));
  let omitted = 0;
  for (const file of references) {
    if (!file.content.trim()) continue;
    const section = `\n===== ${file.path} =====\n${file.content.trim()}`;
    if (!includeAllReferences && section.length + 1 > remaining) {
      omitted += 1;
      continue;
    }
    sections.push(section);
    remaining -= section.length + 1;
  }
  if (omitted) sections.push(`另有 ${omitted} 个参考文件超出本次上下文长度。`);
  return sections.join('\n');
}
