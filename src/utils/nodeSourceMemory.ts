import {
  GROK_FAL_RATIOS,
  IMAGE_MODELS,
  MJ_RATIOS,
  SD20_RATIO_OPTIONS,
  SD25_RATIO_OPTIONS,
  SORA2_FAL_RATIOS,
  VEO_FAL_RATIOS,
  VIDEO_SEEDANCE_RATIOS,
  resolveSeedanceVersion,
  resolveVideoModel,
} from '../providers/models.ts';

const STORAGE_KEY = 't8.node-source-memory.v1';
const RATIO_STORAGE_PREFIX = 't8.node-ratio-memory.v1.';

type MediaKind = 'image' | 'video';

const IMAGE_NODE_TYPES = new Set(['image', 'image-v4', 'jimeng-image']);
const VIDEO_NODE_TYPES = new Set(['video', 'seedance', 'seedance-2-5', 'cd-video', 'video-gen']);

const REMEMBERED_FIELDS: Record<string, string[]> = {
  'image-v4': ['imageV4ProviderId', 'providerSource', 'providerModel', 'model', 'apiModel'],
  seedance: ['providerSource', 'providerId', 'providerModel', 'model'],
  'seedance-2-5': ['providerSource', 'providerId', 'providerModel', 'model'],
  'cd-video': ['providerSource', 'providerId', 'providerModel', 'model'],
  'video-gen': ['seedanceVersion', 'providerSource', 'providerId', 'providerModel', 'model'],
};

function readAll(): Record<string, Record<string, any>> {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function rememberNodeSource(type: string | undefined, patch: Record<string, any>): void {
  const fields = REMEMBERED_FIELDS[String(type || '')];
  if (!fields) return;
  const picked = Object.fromEntries(Object.entries(patch).filter(([key]) => fields.includes(key)));
  if (!Object.keys(picked).length) return;
  try {
    const all = readAll();
    all[type as string] = { ...(all[type as string] || {}), ...picked };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // localStorage 不可用时不记忆
  }
}

export function rememberNodeRatio(kind: MediaKind, ratio: string): void {
  try {
    window.localStorage.setItem(RATIO_STORAGE_PREFIX + kind, ratio);
  } catch {
    // 当前节点仍可更新，只有新节点的偏好记忆依赖本地存储。
  }
}

function recallNodeRatio(kind: MediaKind): string | null {
  try {
    return window.localStorage.getItem(RATIO_STORAGE_PREFIX + kind);
  } catch {
    return null;
  }
}

export function initializeNodePreferences(
  type: string,
  defaults: Record<string, any>,
  explicit: Record<string, any> = {},
): Record<string, any> {
  const source = REMEMBERED_FIELDS[type] ? readAll()[type] : undefined;
  const data = { ...defaults, ...source, ...explicit };
  const kind = IMAGE_NODE_TYPES.has(type) ? 'image' : VIDEO_NODE_TYPES.has(type) ? 'video' : undefined;
  if (!kind) return data;
  const ratio = recallNodeRatio(kind);
  if (!ratio) return data;

  const inherit = (field: string, allowed: readonly string[], modelDefault?: string) => {
    if (Object.hasOwn(explicit, field)) return;
    if (allowed.includes(ratio)) data[field] = ratio;
    else if (modelDefault && !allowed.includes(data[field])) data[field] = modelDefault;
  };

  if (kind === 'image') {
    const model = IMAGE_MODELS.find((item) => item.id === data.model && (type === 'image' || item.paramKind !== 'mj')) || IMAGE_MODELS[0];
    inherit('aspectRatio', model.aspectRatios, model.defaultAspectRatio);
    if (type === 'image' && !Object.hasOwn(explicit, 'aspectRatio')) inherit('mjAr', MJ_RATIOS);
  } else if (type === 'video') {
    const model = resolveVideoModel(data.mainId, data.model);
    inherit('ratio', model.kind === 'seedance' ? VIDEO_SEEDANCE_RATIOS : model.ratios);
    if (!Object.hasOwn(explicit, 'ratio')) {
      inherit('vfRatio', VEO_FAL_RATIOS);
      inherit('gkfRatio', GROK_FAL_RATIOS);
      inherit('soraRatio', SORA2_FAL_RATIOS);
    }
  } else {
    const version = resolveSeedanceVersion(type, data);
    inherit('ratio', version === '2.5' ? SD25_RATIO_OPTIONS : SD20_RATIO_OPTIONS);
  }
  return data;
}
