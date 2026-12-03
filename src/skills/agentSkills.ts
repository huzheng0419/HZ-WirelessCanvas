import type { AgentTool } from '../services/agentMcp';
import { loadCustomAgentSkillContext, type CustomAgentSkillId } from './customAgentSkills.ts';

export const SD25V5_SKILL_ID = 'sd2-5-v5';
export const CHARACTER_DESIGN_SKILL_ID = 'script-character-profile';

type BuiltInAgentSkillId = typeof SD25V5_SKILL_ID | typeof CHARACTER_DESIGN_SKILL_ID;
export type AgentSkillId = 'none' | BuiltInAgentSkillId | CustomAgentSkillId;

export function isCustomAgentSkillId(id: string): id is CustomAgentSkillId {
  return id.startsWith('custom:');
}

export type AgentSkillOption = {
  id: Exclude<AgentSkillId, 'none'>;
  label: string;
  description: string;
};

export const AGENT_SKILLS: AgentSkillOption[] = [
  {
    id: SD25V5_SKILL_ID,
    label: 'SD2.5V5',
    description: '把小说或短剧转成 Seedance 分镜提示词，按需生成角色、场景和道具资产。',
  },
  {
    id: CHARACTER_DESIGN_SKILL_ID,
    label: '角色设计',
    description: '从剧本或人物要求设计角色画像、身份锚点和大头照提示词，也可复盘成图。',
  },
];

type SkillReferenceReader = {
  tool: AgentTool;
  read: (args: Record<string, unknown>) => Promise<{ path: string; content: string }>;
};

const textCache = new Map<string, string>();

async function readSkillAsset(skillId: BuiltInAgentSkillId, relativePath: string, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  const base = import.meta.env?.BASE_URL || '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const url = `${normalizedBase}skills/${skillId}/${relativePath}`;
  const cached = textCache.get(url);
  if (cached !== undefined) return cached;

  const response = await fetch(url, { signal });
  if (!response.ok || response.headers.get('content-type')?.includes('text/html')) {
    throw new Error(`技能资源读取失败：${relativePath} (HTTP ${response.status})`);
  }
  const text = (await response.text()).trim();
  if (!text) throw new Error(`技能资源为空：${relativePath}`);
  textCache.set(url, text);
  return text;
}

function readSections(markdown: string, sections: string[]): string {
  const lines = markdown.split(/\r?\n/);
  const headings: { line: number; level: number; title: string }[] = [];
  let fenced = false;
  for (const [line, text] of lines.entries()) {
    if (/^ {0,3}(?:`{3,}|~{3,})/.test(text)) {
      fenced = !fenced;
      continue;
    }
    const heading = !fenced && /^(#{1,6})\s+(.+?)\s*$/.exec(text);
    if (heading) headings.push({ line, level: heading[1].length, title: heading[2] });
  }

  const ranges = sections.map((section) => {
    const start = headings.findIndex(({ title }) => (
      title === section || /^\d+$/.test(section) && (title.startsWith(`${section}. `) || title.startsWith(`${section} `))
    ));
    if (start < 0) {
      throw new Error(`找不到章节「${section}」。可用章节：${headings.map(({ title }) => title).join('、')}`);
    }
    const heading = headings[start];
    const next = headings.slice(start + 1).find(({ level }) => level <= heading.level);
    return { start: heading.line, end: next?.line ?? lines.length };
  });

  const selectedLines = new Set(ranges.flatMap(({ start, end }) => (
    Array.from({ length: end - start }, (_, index) => start + index)
  )));
  return lines.filter((_, index) => selectedLines.has(index)).join('\n').trim();
}

export async function loadAgentSkill(skillId: AgentSkillId, signal?: AbortSignal, { includeAllCustomReferences = false } = {}): Promise<{
  context: string;
  references?: SkillReferenceReader;
}> {
  if (skillId === 'none') return { context: '' };
  if (isCustomAgentSkillId(skillId)) {
    return { context: await loadCustomAgentSkillContext(skillId, signal, { includeAllReferences: includeAllCustomReferences }) };
  }

  const skill = await readSkillAsset(skillId, 'SKILL.md', signal);
  if (skillId === CHARACTER_DESIGN_SKILL_ID) {
    return {
      context: [
        '【已启用技能：角色设计】',
        '按技能正文设计角色。画布工具权限、确认流程、素材引用及提交授权沿用应用规则。',
        `\n===== SKILL.md =====\n${skill}`,
      ].join('\n'),
    };
  }

  const files = new Set(Array.from(skill.matchAll(/\]\((references\/[a-z0-9-]+\.md)\)/g), (match) => match[1]));
  const tool: AgentTool = {
    name: 'agent_read_skill_reference',
    description: '读取已启用的 SD2.5V5 内置参考资料。按 SKILL.md 指定的阶段使用，可指定章节编号或完整标题。需要同阶段的多个文件时可在一轮中请求。',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', enum: [...files] },
        sections: {
          type: 'array', minItems: 1, maxItems: 8, items: { type: 'string' },
          description: '章节编号或完整标题，例如 ["0", "2"] 或 ["剧情到光线"]。模板等需要完整资料时省略。',
        },
      },
      required: ['path'],
      additionalProperties: false,
    },
  };

  return {
    context: [
      '【已启用技能：SD2.5V5】',
      '按 SKILL.md 的阶段使用 agent_read_skill_reference 获取所需资料。只把实际返回的正文计为已读。画布工具权限、确认流程、素材引用及提交授权沿用应用规则。没有可用的文件、联网或程序执行工具时，按技能的回退规则处理并如实说明。',
      `\n===== SKILL.md =====\n${skill}`,
    ].join('\n'),
    references: {
      tool,
      read: async ({ path, sections }) => {
        if (typeof path !== 'string' || !files.has(path)) throw new Error('只能读取 SD2.5V5 宣告的内置参考资料。');
        if (sections !== undefined && (!Array.isArray(sections) || !sections.length || sections.length > 8 ||
            sections.some((section) => typeof section !== 'string' || !section.trim()))) {
          throw new Error('sections 需要包含 1 到 8 个章节编号或标题。');
        }
        const markdown = await readSkillAsset(skillId, path, signal);
        return { path, content: sections ? readSections(markdown, sections.map((section) => section.trim())) : markdown };
      },
    },
  };
}
