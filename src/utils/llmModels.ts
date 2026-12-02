import type { AdvancedProviderConfig, ApiSettings } from '../types/canvas';
import { LLM_MODELS, type LlmModelDef } from '../providers/models';
import { advancedProviderModelOptions, advancedProvidersForNode } from './advancedProviders';

export type LlmModelListMode = 'llm' | 'agent';

export interface UiLlmModelOption {
  id: string;
  label: string;
  source: 'settings' | 'advanced' | 'builtin';
  imageOutput?: boolean;
}

function uniquePush(out: UiLlmModelOption[], seen: Set<string>, option: UiLlmModelOption) {
  const id = String(option.id || '').trim();
  if (!id || seen.has(id)) return;
  seen.add(id);
  out.push({ ...option, id, label: String(option.label || id).trim() || id });
}

function addModelNames(out: UiLlmModelOption[], seen: Set<string>, values: unknown, source: UiLlmModelOption['source']) {
  const list = Array.isArray(values) ? values : String(values || '').split(/[\n,]/);
  for (const raw of list) {
    const id = String(raw || '').trim();
    if (!id) continue;
    uniquePush(out, seen, { id, label: id, source });
  }
}

function addBuiltins(out: UiLlmModelOption[], seen: Set<string>, includeImageOutput: boolean) {
  for (const model of LLM_MODELS) {
    if (!includeImageOutput && model.imageOutput) continue;
    uniquePush(out, seen, {
      id: model.id,
      label: model.label || model.id,
      source: 'builtin',
      imageOutput: model.imageOutput,
    });
  }
}

function addAdvancedChatModels(out: UiLlmModelOption[], seen: Set<string>, providers?: AdvancedProviderConfig[]) {
  for (const provider of advancedProvidersForNode(providers, 'llm')) {
    for (const model of advancedProviderModelOptions(provider, 'llm')) {
      uniquePush(out, seen, {
        id: model,
        label: `${model} · ${provider.label || provider.id}`,
        source: 'advanced',
      });
    }
  }
}

export function buildLlmModelOptions(
  settings: Partial<ApiSettings> | null | undefined,
  mode: LlmModelListMode = 'llm',
  options: { includeImageOutput?: boolean; includeAdvanced?: boolean; includeBuiltins?: boolean } = {},
): UiLlmModelOption[] {
  const out: UiLlmModelOption[] = [];
  const seen = new Set<string>();
  if (mode === 'agent') {
    addModelNames(out, seen, settings?.agentModels, 'settings');
    addModelNames(out, seen, settings?.llmModels, 'settings');
  } else {
    addModelNames(out, seen, settings?.llmModels, 'settings');
  }
  if (options.includeAdvanced !== false) addAdvancedChatModels(out, seen, settings?.advancedProviders);
  if (options.includeBuiltins !== false) addBuiltins(out, seen, options.includeImageOutput !== false);
  return out;
}

export function hasImageOutputLlm(modelId: string, options?: UiLlmModelOption[]): boolean {
  const id = String(modelId || '').trim();
  if (!id) return false;
  if (options?.find((item) => item.id === id)?.imageOutput) return true;
  return LLM_MODELS.find((m: LlmModelDef) => m.id === id)?.imageOutput === true;
}
