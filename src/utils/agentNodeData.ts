import type { NodeType } from '../types/canvas';
import { DOUBAO_SEEDREAM_55_IMAGE_SOURCE, DOUBAO_SEEDREAM_55_SKILL } from './advancedProviders.ts';

function firstNonEmptyString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value;
  }
  return '';
}

export function normalizeAgentNodeData(type: NodeType, data: Record<string, any>, mode: 'create' | 'patch' = 'create'): Record<string, any> {
  const next = { ...data };
  if (['image', 'image-v4', 'jimeng-image'].includes(type) && next.providerModel === DOUBAO_SEEDREAM_55_SKILL) {
    Object.assign(next, DOUBAO_SEEDREAM_55_IMAGE_SOURCE);
  }
  if (type === 'image' || type === 'image-v4') {
    const prompt = firstNonEmptyString(next.prompt, next.text, next.content, next.userPrompt, next.description);
    if (prompt) next.prompt = prompt;
  }
  if (type === 'image-v4') {
    if (mode === 'create' || Object.hasOwn(next, 'imageV4Mode')) next.imageV4Mode ||= 'text-image';
    for (const key of ['referenceImages', 'promptMentions']) {
      if ((mode === 'create' || Object.hasOwn(next, key)) && !Array.isArray(next[key])) next[key] = [];
    }
  }
  if (type === 'text' || type === 'text-v2') {
    const text = firstNonEmptyString(next.text, next.prompt, next.content, next.userPrompt);
    if (text) {
      next.text = text;
      next.prompt = text;
    }
  }
  return next;
}
