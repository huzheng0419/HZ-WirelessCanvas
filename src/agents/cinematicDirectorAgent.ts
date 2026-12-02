import { generateLlm } from '../services/generation';
import { isLlmBalanceError, type CinematicLlmCandidate } from '../utils/cinematicLlmFallback';
import {
  formatCinematicPromptPackage,
  parseCinematicPromptPackage,
  type CinematicPromptPackage,
} from '../utils/cinematicPrompt';

export const SOUL_CINEMA_SKILL_ID = 'soul-cinema-prompt-director';

const CINEMATIC_REQUEST = 'Preserve the reference image subject and turn it into a restrained cinematic film still.';
const PACKAGE_ORDER = [
  'Cinematic Direction',
  'Visual Interpretation',
  'Aesthetic Anchor',
  'Complete Generation Prompt',
  'Negative Prompt',
  'Retouch / Edit Prompt',
  'Generation Notes',
  '实际效果预判',
  'Waiting for Confirmation',
];

const textCache = new Map<string, Promise<string>>();

function readSkillFile(relativePath: string) {
  const cached = textCache.get(relativePath);
  if (cached) return cached;
  const base = import.meta.env.BASE_URL || '/';
  const url = `${base.endsWith('/') ? base : `${base}/`}skills/${SOUL_CINEMA_SKILL_ID}/${relativePath}`;
  const request = fetch(url).then(async (response) => {
    if (!response.ok) throw new Error(`电影感 Skill 资源读取失败: ${relativePath} (HTTP ${response.status})`);
    return (await response.text()).replace(/^\uFEFF/, '');
  });
  request.catch(() => textCache.delete(relativePath));
  textCache.set(relativePath, request);
  return request;
}

export async function loadSoulCinemaSkillContext() {
  const [skill, canvasContract] = await Promise.all([
    readSkillFile('SKILL.md'),
    readSkillFile('agents/canvas.md'),
  ]);
  return [
    `【已启用 Skill：${SOUL_CINEMA_SKILL_ID}】`,
    `\n===== SKILL.md =====\n${skill.trim()}`,
    `\n===== agents/canvas.md =====\n${canvasContract.trim()}`,
  ].join('\n');
}

export interface CinematicDirectorInput<TProvider = unknown> {
  candidates: CinematicLlmCandidate<TProvider>[];
  images: string[];
  onProgress?: (progress: string) => void;
}

export interface CinematicDirectorResult {
  promptPackage: CinematicPromptPackage;
  visiblePrompt: string;
  generatedPrompt: string;
}

export async function runCinematicDirectorAgent<TProvider>({
  candidates,
  images,
  onProgress,
}: CinematicDirectorInput<TProvider>): Promise<CinematicDirectorResult> {
  const systemPrompt = await loadSoulCinemaSkillContext();
  const withImages = (text: string) => [
    { type: 'text' as const, text },
    ...images.map((url) => ({ type: 'image_url' as const, image_url: { url } })),
  ];
  const messages = [
    { role: 'system' as const, content: systemPrompt },
    { role: 'user' as const, content: withImages(`Create the cinematic prompt package for this request: ${CINEMATIC_REQUEST}`) },
  ];

  let directorResult: Awaited<ReturnType<typeof generateLlm>> | null = null;
  let directorCandidate: CinematicLlmCandidate<TProvider> | null = null;
  const balanceFailures: string[] = [];
  for (const candidate of candidates) {
    try {
      directorResult = await generateLlm({
        model: candidate.model,
        messages,
        llmImageProfile: 'cinematic-reference',
        temperature: 0.35,
        max_tokens: 4096,
      });
      directorCandidate = candidate;
      break;
    } catch (cause) {
      if (!isLlmBalanceError(cause)) throw cause;
      balanceFailures.push(candidate.label);
      const nextCandidate = candidates[balanceFailures.length];
      if (nextCandidate) onProgress?.(`LLM 余额不足，切换 ${nextCandidate.label}…`);
    }
  }
  if (!directorResult || !directorCandidate) {
    throw new Error(`电影感 LLM 余额不足，已尝试：${balanceFailures.join('、')}。请在服务商后台补充余额，或在 API 设置中启用其他 LLM。`);
  }

  let promptPackage = parseCinematicPromptPackage(directorResult.content);
  if (!promptPackage) {
    onProgress?.('电影感 Skill 输出格式修复中…');
    const repairText = [
      `The previous response did not match the required ${SOUL_CINEMA_SKILL_ID} package format.`,
      'Rewrite it into the exact required package order below. Do not explain. Do not use JSON. Do not use Markdown code fences.',
      'Required order:',
      ...PACKAGE_ORDER,
      '',
      'Keep Complete Generation Prompt as one dense English paragraph using the full Skill rules: visual focus, camera distance, motivated light, restrained color, material hierarchy, identity lock when reference people are present, and subtraction pass.',
      '',
      `Original user request: ${CINEMATIC_REQUEST}`,
      '',
      `Previous response to repair:\n${directorResult.content.slice(0, 12000)}`,
    ].join('\n');
    const repairedResult = await generateLlm({
      model: directorCandidate.model,
      llmImageProfile: 'cinematic-reference',
      messages: [
        { role: 'system' as const, content: systemPrompt },
        { role: 'user' as const, content: withImages(repairText) },
      ],
      temperature: 0.1,
      max_tokens: 4096,
    });
    promptPackage = parseCinematicPromptPackage(repairedResult.content);
  }
  if (!promptPackage) throw new Error('电影感 Skill 没有返回完整提示词包。通常是所选 LLM 没有稳定遵守结构化指令、输出被截断，或该模型不支持当前参考图输入；已自动重试修复但仍失败，请换更强的 LLM / 多模态 LLM 后重试。');

  return {
    promptPackage,
    visiblePrompt: formatCinematicPromptPackage(promptPackage),
    generatedPrompt: `${promptPackage.completePrompt}\n\nNegative constraints: ${promptPackage.negativePrompt}`,
  };
}
