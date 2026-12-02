import { generateLlm } from '../services/generation';
import { useApiKeysStore } from '../stores/apiKeys';
import { getSelectedLlmModel, useLlmModelStore } from '../stores/llmModel';
import videoPromptOptimizerSkill from './video-prompt-optimizer/SKILL.md?raw';

/** 与 AI 助手共用模型：已选模型 > 已配置 llmModels 第一个 > 内置默认。 */
async function resolveOptimizerModel(): Promise<string> {
  const selected = useLlmModelStore.getState().selectedModel;
  if (selected) return selected;
  const apiKeys = useApiKeysStore.getState();
  if (!apiKeys.loaded) await apiKeys.load();
  const llmModels = useApiKeysStore.getState().settings?.llmModels;
  const first = Array.isArray(llmModels)
    ? llmModels.find((item) => typeof item === 'string' && item.trim())
    : '';
  return first || getSelectedLlmModel();
}

/** 读取 video-prompt-optimizer skill 作为 system prompt，调用 LLM 返回优化后的提示词。 */
export async function optimizeVideoPrompt(prompt: string, model?: string): Promise<string> {
  const { content } = await generateLlm({
    model: model || await resolveOptimizerModel(),
    messages: [
      { role: 'system', content: videoPromptOptimizerSkill },
      { role: 'user', content: prompt },
    ],
    temperature: 0.7,
  });
  return String(content || '').trim().replace(/^```[a-z]*\n?|\n?```$/g, '').trim();
}
