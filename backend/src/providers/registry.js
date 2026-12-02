const DEFAULT_MODELSCOPE_BASE_URL = 'https://api-inference.modelscope.cn/v1';
const DEFAULT_VOLCENGINE_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3';
const DEFAULT_CTYUN_BASE_URL = 'https://ai.ctaigw.cn/v1';
const DEFAULT_ECLOUD_BASE_URL = 'https://zhenze-huhehaote.cmecloud.cn/api/v3';
const { isAllowedComfyuiUrl } = require('./comfyuiAccess');

const DEFAULT_MODELSCOPE_IMAGE_MODELS = [
  'Tongyi-MAI/Z-Image-Turbo',
  'Qwen/Qwen-Image-2512',
  'Qwen/Qwen-Image-Edit-2511',
  'black-forest-labs/FLUX.2-klein-9B',
];

const DEFAULT_MODELSCOPE_LORAS_VERSION = 1;

const DEFAULT_MODELSCOPE_LORAS = [
  {
    id: 'Daniel8152/film',
    name: 'Z-Image Film',
    targetModel: 'Tongyi-MAI/Z-Image-Turbo',
    strength: 0.8,
    enabled: true,
    note: '',
  },
  {
    id: 'Daniel8152/Qwen-Image-2512-Film',
    name: 'Qwen Image 2512 Film',
    targetModel: 'Qwen/Qwen-Image-2512',
    strength: 0.8,
    enabled: true,
    note: '',
  },
  {
    id: 'Daniel8152/Klein-enhance',
    name: 'Klein enhance',
    targetModel: 'black-forest-labs/FLUX.2-klein-9B',
    strength: 0.8,
    enabled: true,
    note: '',
  },
];

const DEFAULT_MODELSCOPE_CHAT_MODELS = [
  'Qwen/Qwen3-235B-A22B',
  'Qwen/Qwen3-VL-235B-A22B-Instruct',
  'MiniMax/MiniMax-M2.7:MiniMax',
];

const DEFAULT_VOLCENGINE_IMAGE_MODEL = 'doubao-seedream-5-5-261028';
const DEFAULT_VOLCENGINE_IMAGE_MODELS = [
  'doubao-seedream-4-0-250828',
  DEFAULT_VOLCENGINE_IMAGE_MODEL,
];

const DEFAULT_VOLCENGINE_VIDEO_MODELS = [
  'doubao-seedance-2-5-260628',
  'doubao-seedance-2-0-260128',
  'doubao-seedance-2-0-fast-260128',
  'doubao-seedance-2-0-mini-260615',
  'doubao-seedance-1-5-pro-251215',
  'doubao-seedance-1-0-pro-250528',
  'doubao-seedance-1-0-lite-t2v-250428',
  'doubao-seedance-1-0-lite-i2v-250428',
];

const DEFAULT_VOLCENGINE_CHAT_MODELS = [
  'doubao-seed-1-6-250615',
];

const DEFAULT_CTYUN_VIDEO_MODELS = [
  'cdance2.0-0813',
  'cdance2.0-0611',
  'cdance2.0-fast-0611',
  'cdance2.0-mini-0611',
];

const DEFAULT_ECLOUD_VIDEO_MODELS = [
  'doubao-seedance-2.0',
];

const SUPPORTED_PROTOCOLS = new Set([
  'openai-compatible',
  'modelscope',
  'volcengine',
  'comfyui',
  'jimeng-cli',
  'xixiapi',
  'ctyun',
  'ecloud',
  'aistarslab',
]);

const PROVIDER_ID_RE = /^[a-z0-9][a-z0-9_-]{1,47}$/;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;

const DEFAULT_ADVANCED_PROVIDERS = [
  {
    id: 'openai-compatible',
    label: 'OpenAI 兼容',
    protocol: 'openai-compatible',
    baseUrl: '',
    enabled: false,
    imageModels: [],
    videoModels: [],
    chatModels: [],
    defaults: {},
  },
  {
    id: 'modelscope',
    label: 'ModelScope',
    protocol: 'modelscope',
    baseUrl: DEFAULT_MODELSCOPE_BASE_URL,
    enabled: false,
    imageModels: DEFAULT_MODELSCOPE_IMAGE_MODELS,
    videoModels: [],
    chatModels: DEFAULT_MODELSCOPE_CHAT_MODELS,
    defaults: {
      imageModel: DEFAULT_MODELSCOPE_IMAGE_MODELS[0],
      chatModel: DEFAULT_MODELSCOPE_CHAT_MODELS[0],
    },
    modelscopeConfig: {
      defaultsVersion: DEFAULT_MODELSCOPE_LORAS_VERSION,
      loras: DEFAULT_MODELSCOPE_LORAS,
    },
  },
  {
    id: 'volcengine',
    label: '火山引擎',
    protocol: 'volcengine',
    baseUrl: DEFAULT_VOLCENGINE_BASE_URL,
    enabled: true,
    imageModels: DEFAULT_VOLCENGINE_IMAGE_MODELS,
    videoModels: DEFAULT_VOLCENGINE_VIDEO_MODELS,
    chatModels: DEFAULT_VOLCENGINE_CHAT_MODELS,
    defaults: {
      imageModel: DEFAULT_VOLCENGINE_IMAGE_MODEL,
      videoModel: DEFAULT_VOLCENGINE_VIDEO_MODELS[1],
      chatModel: DEFAULT_VOLCENGINE_CHAT_MODELS[0],
    },
    volcengineConfig: {
      project: 'default',
      region: 'cn-beijing',
      tosBucket: '',
      premiumCreativePackEnabled: false,
      premiumCreativePackName: 'Seedance 2.0 高级创作权益包',
      assetGroupId: '',
    },
  },
  {
    id: 'ctyun-seedance',
    label: '天翼云 Seedance',
    protocol: 'ctyun',
    baseUrl: DEFAULT_CTYUN_BASE_URL,
    enabled: false,
    imageModels: [],
    videoModels: DEFAULT_CTYUN_VIDEO_MODELS,
    chatModels: [],
    defaults: {
      videoModel: DEFAULT_CTYUN_VIDEO_MODELS[0],
    },
    ctyunOosConfig: {
      bucket: '',
      endpoint: '',
      region: 'cn-ahwh1',
      accessKeyId: '',
      secretAccessKey: '',
      presign: true,
    },
  },
  {
    id: 'ecloud-seedance',
    label: '移动云 Seedance',
    protocol: 'ecloud',
    baseUrl: DEFAULT_ECLOUD_BASE_URL,
    enabled: true,
    imageModels: [],
    videoModels: DEFAULT_ECLOUD_VIDEO_MODELS,
    chatModels: [],
    defaults: {
      videoModel: DEFAULT_ECLOUD_VIDEO_MODELS[0],
    },
  },
  {
    id: 'comfyui',
    label: 'ComfyUI',
    protocol: 'comfyui',
    baseUrl: 'http://127.0.0.1:8188',
    enabled: false,
    imageModels: [],
    videoModels: [],
    chatModels: [],
    defaults: {},
    comfyuiConfig: {
      instances: ['http://127.0.0.1:8188'],
      workflows: [],
    },
  },
  {
    id: 'jimeng-cli',
    label: '即梦 CLI',
    protocol: 'jimeng-cli',
    baseUrl: '',
    enabled: false,
    imageModels: ['jimeng-image-2k', 'jimeng-image-4k'],
    videoModels: ['jimeng-video-720p', 'jimeng-video-1080p', 'seedance2.0fast_vip', 'seedance2.0_vip'],
    chatModels: [],
    defaults: {},
    jimengConfig: {
      executablePath: '',
      useWsl: false,
      wslDistro: '',
      pollSeconds: 3600,
    },
  },

  {
    id: 'xixiapi',
    label: 'xixiapi 中转站',
    protocol: 'xixiapi',
    baseUrl: 'https://xixiapi.com',
    enabled: true,
    imageModels: [],
    videoModels: [
      'seedance2.0',
      'seedance2.0-fast',
      'seedance2.0-mini',
      'seedance2.0-standard',
      'seedance2.0-900-2',
      'seedance2.0-svip-900-720p',
      'seedance-2.5',
      'seedance2.5-480p',
      'seedance2.5-720p',
      'grok-imagine-video-1.5-preview',
      'grok-imagine-1.5-video',
      'grok-imagine-1.5-video-fast',
      'grok-1.5-fast-10s',
      'grok-1.5-fast-15s',
    ],
    chatModels: [],
    defaults: {
      videoModel: 'seedance2.0',
    },
  },
  {
    id: 'aistarslab',
    label: 'AIStarsLab',
    protocol: 'aistarslab',
    baseUrl: 'https://api.video.aistarslab.com/openapi',
    enabled: false,
    imageModels: [],
    videoModels: [],
    chatModels: [],
    defaults: {},
  },
];

const DEFAULT_ADVANCED_PROVIDER_IDS = DEFAULT_ADVANCED_PROVIDERS.map((provider) => provider.id);
const DEFAULT_PROVIDER_LABELS = {
  'openai-compatible': 'OpenAI \u517c\u5bb9',
  modelscope: 'ModelScope',
  volcengine: '\u706b\u5c71\u5f15\u64ce',
  comfyui: 'ComfyUI',
  'jimeng-cli': '即梦 CLI',
  xixiapi: 'xixiapi 中转站',
  'ctyun-seedance': '天翼云 Seedance',
  'ecloud-seedance': '移动云 Seedance',
  aistarslab: 'AIStarsLab',
};
const DEFAULT_VOLCENGINE_PACK_NAME = 'Seedance 2.0 \u9ad8\u7ea7\u521b\u4f5c\u6743\u76ca\u5305';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function cleanText(value, maxLen) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function looksCorruptedText(value) {
  const text = String(value || '').trim();
  return !text || text.includes('\ufffd') || /\?{2,}/.test(text);
}

function cleanDisplayText(value, fallback, maxLen) {
  const text = cleanText(value, maxLen);
  return looksCorruptedText(text) ? fallback : text;
}

function cleanId(value) {
  const id = String(value || '').trim().toLowerCase();
  return PROVIDER_ID_RE.test(id) ? id : '';
}

function cleanProtocol(value) {
  const protocol = String(value || '').trim().toLowerCase();
  return SUPPORTED_PROTOCOLS.has(protocol) ? protocol : '';
}

function isMaskedSecret(value) {
  return typeof value === 'string' && /^\*{2,}/.test(value.trim());
}

function cleanSecret(value, previous = '') {
  if (typeof value !== 'string') return previous || '';
  const trimmed = value.trim().replace(/\s+/g, '');
  if (!trimmed || isMaskedSecret(trimmed)) return previous || '';
  return trimmed.slice(0, 4096);
}

function maskSecret(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  return `****${text.slice(-4)}`;
}

function normalizeModelList(values) {
  const out = [];
  for (const value of Array.isArray(values) ? values : []) {
    const item = String(value || '').trim();
    if (!item || item.length > 240 || CONTROL_CHAR_RE.test(item)) continue;
    if (!out.includes(item)) out.push(item);
  }
  return out;
}

function normalizeModelscopeLoraStrength(value, fallback = 0.8) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(2, n));
}

function normalizeModelscopeLoras(values) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(values) ? values : []) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const id = cleanText(raw.id || raw.loraId || '', 180);
    const targetModel = cleanText(raw.targetModel || raw.target_model || raw.model || '', 180);
    if (!id || !targetModel) continue;
    const key = `${targetModel}\n${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id,
      name: cleanText(raw.name || id, 80) || id,
      targetModel,
      strength: normalizeModelscopeLoraStrength(raw.strength ?? raw.default_strength ?? raw.defaultStrength, 0.8),
      enabled: normalizeBoolean(raw.enabled, true),
      note: cleanText(raw.note || '', 300),
    });
  }
  return out.slice(0, 120);
}

function normalizeModelscopeConfig(value, raw = {}) {
  const config = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return {
    defaultsVersion: DEFAULT_MODELSCOPE_LORAS_VERSION,
    loras: normalizeModelscopeLoras([
      ...DEFAULT_MODELSCOPE_LORAS,
      ...(Array.isArray(config.loras) ? config.loras : []),
      ...(Array.isArray(raw.ms_loras) ? raw.ms_loras : []),
      ...(Array.isArray(raw.msLoras) ? raw.msLoras : []),
    ]),
  };
}

function mergeModelLists(defaults, values) {
  return normalizeModelList([...(Array.isArray(defaults) ? defaults : []), ...(Array.isArray(values) ? values : [])]);
}

function normalizeCtyunVideoModel(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  if (/^cdance2\.0-0813/i.test(text)) return 'cdance2.0-0813';
  return text;
}

function normalizeCtyunVideoModels(values) {
  return normalizeModelList((Array.isArray(values) ? values : []).map(normalizeCtyunVideoModel));
}

function normalizeUrl(value) {
  const text = String(value || '').trim().replace(/\/+$/, '');
  if (!text) return '';
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    return '';
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) return '';
  return text;
}

function normalizeBoolean(value, fallback = false) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(v)) return true;
    if (['0', 'false', 'no', 'off'].includes(v)) return false;
  }
  return fallback;
}

function normalizeVolcengineRegion(value, fallback = 'cn-beijing') {
  const text = cleanText(value || fallback, 80)
    .replace(/\s+/g, '')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .toLowerCase();
  if (!text) return fallback;
  if (text === 'cn-beijing' || text.includes('北京') || text.includes('beijing')) return 'cn-beijing';
  if (text === 'cn-shanghai' || text.includes('上海') || text.includes('shanghai')) return 'cn-shanghai';
  if (text === 'cn-guangzhou' || text.includes('广州') || text.includes('guangzhou')) return 'cn-guangzhou';
  return /^[a-z]+-[a-z0-9-]+$/.test(text) ? text : fallback;
}

function normalizeVolcengineAssetGroupId(value, previous = '') {
  const resolved = value !== undefined && value !== null ? value : previous;
  const text = cleanText(resolved || '', 160);
  if (!text) return '';
  return /^(group|ag)-[a-z0-9_-]+$/i.test(text) ? text : '';
}

function normalizeNumber(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function normalizePlainObject(value, maxEntries = 64) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out = {};
  for (const [key, item] of Object.entries(value).slice(0, maxEntries)) {
    const cleanKey = cleanText(key, 80);
    if (!cleanKey || CONTROL_CHAR_RE.test(cleanKey)) continue;
    if (item == null) continue;
    if (['string', 'number', 'boolean'].includes(typeof item)) out[cleanKey] = item;
  }
  return out;
}

function cloneJsonValue(value, maxBytes = 2 * 1024 * 1024) {
  if (value == null) return undefined;
  try {
    const text = JSON.stringify(value);
    if (!text || text.length > maxBytes) return undefined;
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function normalizeComfyFields(value) {
  const out = [];
  for (const raw of Array.isArray(value) ? value : []) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const nodeId = cleanText(raw.nodeId || raw.node || '', 80);
    const fieldName = cleanText(raw.fieldName || raw.input || raw.name || '', 80);
    const fixedValue = cloneJsonValue(raw.value, 64 * 1024);
    const source = cleanText(raw.source || (fixedValue !== undefined ? 'fixed' : fieldName), 80);
    if (!nodeId || !fieldName) continue;
    const field = { nodeId, fieldName, source };
    if (source === 'fixed' && fixedValue !== undefined) field.value = fixedValue;
    out.push(field);
  }
  return out.slice(0, 200);
}

function normalizeComfyExcludeRules(value) {
  const rawItems = Array.isArray(value)
    ? value
    : String(value || '').split(/[\n,;，；]+/);
  const out = [];
  for (const raw of rawItems) {
    const item = cleanText(raw, 120);
    if (!item || out.includes(item)) continue;
    out.push(item);
  }
  return out.slice(0, 200);
}

function normalizeVolcengineConfig(value, previous = {}) {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return {
    project: cleanText(raw.project || raw.projectName || previous.project || 'default', 80) || 'default',
    region: normalizeVolcengineRegion(raw.region || previous.region || 'cn-beijing'),
    tosBucket: cleanText(
      raw.tosBucket !== undefined && raw.tosBucket !== null ? raw.tosBucket
        : raw.tos_bucket !== undefined && raw.tos_bucket !== null ? raw.tos_bucket
        : (previous.tosBucket || ''),
      120,
    ),
    premiumCreativePackEnabled: normalizeBoolean(
      raw.premiumCreativePackEnabled ?? raw.premium_creative_pack_enabled ?? raw.advancedCreationPackEnabled ?? raw.entitlementEnabled,
      previous.premiumCreativePackEnabled || false,
    ),
    premiumCreativePackName: cleanDisplayText(
      raw.premiumCreativePackName || raw.premium_creative_pack_name || raw.advancedCreationPackName || raw.entitlementName || previous.premiumCreativePackName || DEFAULT_VOLCENGINE_PACK_NAME,
      DEFAULT_VOLCENGINE_PACK_NAME,
      120,
    ),
    assetGroupId: normalizeVolcengineAssetGroupId(
      raw.assetGroupId !== undefined && raw.assetGroupId !== null ? raw.assetGroupId : raw.asset_group_id,
      previous.assetGroupId,
    ),
    accessKeyId: cleanSecret(raw.accessKeyId || raw.accessKeyID || raw.ak, previous.accessKeyId),
    secretAccessKey: cleanSecret(raw.secretAccessKey || raw.secretKey || raw.sk, previous.secretAccessKey),
  };
}

function normalizeComfyuiConfig(value, options = {}) {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const instances = [];
  const rawInstances = Array.isArray(raw.instances) ? raw.instances : [];
  for (const item of rawInstances) {
    const url = normalizeUrl(item);
    if (url && isAllowedComfyuiUrl(url, options) && !instances.includes(url)) instances.push(url);
  }
  const workflows = Array.isArray(raw.workflows)
    ? raw.workflows
        .map((item) => {
          if (!item || typeof item !== 'object') return null;
          const workflowJson = cloneJsonValue(item.workflowJson || item.workflow || item.raw);
          const workflow = {
            id: cleanText(item.id || item.name, 80),
            name: cleanText(item.name || item.id, 120),
          };
          if (workflowJson !== undefined) workflow.workflowJson = workflowJson;
          const fields = normalizeComfyFields(item.fields);
          if (fields.length) workflow.fields = fields;
          const excludeRules = normalizeComfyExcludeRules(item.excludeRules || item.exclude_rules || item.excludedFields || item.excluded_fields);
          if (excludeRules.length) workflow.excludeRules = excludeRules;
          return workflow;
        })
        .filter((item) => item && item.id && item.name)
        .slice(0, 80)
    : [];
  return { instances, workflows };
}

function normalizeJimengConfig(value) {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return {
    executablePath: cleanText(raw.executablePath || raw.binPath || '', 260),
    useWsl: normalizeBoolean(raw.useWsl, false),
    wslDistro: cleanText(raw.wslDistro || '', 80),
    pollSeconds: normalizeNumber(raw.pollSeconds, 3600, 0, 3600),
  };
}

function normalizeCtyunOosConfig(value, previous = {}) {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const prev = previous && typeof previous === 'object' ? previous : {};
  return {
    bucket: cleanText(raw.bucket || raw.bucketName || prev.bucket || '', 160),
    endpoint: cleanText(raw.endpoint || prev.endpoint || '', 160),
    region: cleanText(raw.region || prev.region || 'cn-ahwh1', 80),
    accessKeyId: cleanSecret(raw.accessKeyId || raw.ak || raw.accessKeyID, prev.accessKeyId),
    secretAccessKey: cleanSecret(raw.secretAccessKey || raw.sk || raw.secretKey, prev.secretAccessKey),
    presign: normalizeBoolean(raw.presign, prev.presign ?? true),
  };
}

function normalizeProvider(raw, previous = null) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = cleanId(raw.id);
  if (!id) return null;
  const protocol = cleanProtocol(raw.protocol);
  if (!protocol) return null;

  const previousConfig = previous || {};
  let baseUrl = normalizeUrl(raw.baseUrl || raw.base_url || '');
  if (!baseUrl && protocol === 'modelscope') baseUrl = DEFAULT_MODELSCOPE_BASE_URL;
  if (!baseUrl && protocol === 'volcengine') baseUrl = DEFAULT_VOLCENGINE_BASE_URL;
  if (!baseUrl && protocol === 'ctyun') baseUrl = DEFAULT_CTYUN_BASE_URL;
  if (!baseUrl && protocol === 'ecloud') baseUrl = DEFAULT_ECLOUD_BASE_URL;
  if (protocol === 'jimeng-cli') baseUrl = '';
  if (protocol === 'comfyui') {
    const allowRemote = normalizeBoolean(raw.allowRemote, false);
    if (!baseUrl) baseUrl = 'http://127.0.0.1:8188';
    if (!isAllowedComfyuiUrl(baseUrl, { allowRemote })) return null;
  } else if (baseUrl && !normalizeUrl(baseUrl)) {
    return null;
  }

  const provider = {
    id,
    label: cleanDisplayText(
      raw.label || raw.name || previousConfig.label || id,
      DEFAULT_PROVIDER_LABELS[id] || id,
      60,
    ) || id,
    protocol,
    baseUrl,
    enabled: normalizeBoolean(raw.enabled, false),
    apiKey: cleanSecret(raw.apiKey || raw.api_key, previousConfig.apiKey),
    imageModels: normalizeModelList(raw.imageModels || raw.image_models),
    videoModels: normalizeModelList(raw.videoModels || raw.video_models),
    chatModels: normalizeModelList(raw.chatModels || raw.chat_models),
    defaults: normalizePlainObject(raw.defaults),
  };

  if (protocol === 'comfyui' && normalizeBoolean(raw.allowRemote, false)) {
    provider.allowRemote = true;
  }

  if (id === 'modelscope' && protocol === 'modelscope') {
    provider.imageModels = mergeModelLists(DEFAULT_MODELSCOPE_IMAGE_MODELS, provider.imageModels);
    provider.chatModels = mergeModelLists(DEFAULT_MODELSCOPE_CHAT_MODELS, provider.chatModels);
    provider.defaults = {
      imageModel: DEFAULT_MODELSCOPE_IMAGE_MODELS[0],
      chatModel: DEFAULT_MODELSCOPE_CHAT_MODELS[0],
      ...provider.defaults,
    };
    provider.modelscopeConfig = normalizeModelscopeConfig(raw.modelscopeConfig || raw.modelscope_config, raw);
  }

  if (id === 'volcengine' && protocol === 'volcengine') {
    provider.imageModels = mergeModelLists(DEFAULT_VOLCENGINE_IMAGE_MODELS, provider.imageModels);
    provider.videoModels = mergeModelLists(DEFAULT_VOLCENGINE_VIDEO_MODELS, provider.videoModels);
    provider.chatModels = mergeModelLists(DEFAULT_VOLCENGINE_CHAT_MODELS, provider.chatModels);
    provider.defaults = {
      imageModel: DEFAULT_VOLCENGINE_IMAGE_MODEL,
      videoModel: DEFAULT_VOLCENGINE_VIDEO_MODELS[1],
      chatModel: DEFAULT_VOLCENGINE_CHAT_MODELS[0],
      ...provider.defaults,
    };
  }

  if (id === 'ctyun-seedance' && protocol === 'ctyun') {
    provider.videoModels = mergeModelLists(DEFAULT_CTYUN_VIDEO_MODELS, normalizeCtyunVideoModels(provider.videoModels));
    const rawDefaultModel = normalizeCtyunVideoModel(provider.defaults?.videoModel);
    provider.defaults = {
      ...provider.defaults,
      videoModel: rawDefaultModel || DEFAULT_CTYUN_VIDEO_MODELS[0],
    };
    provider.ctyunOosConfig = normalizeCtyunOosConfig(raw.ctyunOosConfig || raw.ctyun_oos_config, previousConfig.ctyunOosConfig);
  }

  if (id === 'ecloud-seedance' && protocol === 'ecloud') {
    provider.videoModels = mergeModelLists(DEFAULT_ECLOUD_VIDEO_MODELS, provider.videoModels);
    provider.defaults = {
      videoModel: DEFAULT_ECLOUD_VIDEO_MODELS[0],
      ...provider.defaults,
    };
  }

  if (protocol === 'volcengine') {
    provider.volcengineConfig = normalizeVolcengineConfig(raw.volcengineConfig || raw.volcengine_config, previousConfig.volcengineConfig);
  }
  if (protocol === 'comfyui') {
    provider.comfyuiConfig = normalizeComfyuiConfig(raw.comfyuiConfig || raw.comfyui_config, {
      allowRemote: !!provider.allowRemote,
    });
  }
  if (protocol === 'jimeng-cli') {
    provider.jimengConfig = normalizeJimengConfig(raw.jimengConfig || raw.jimeng_config);
  }

  return provider;
}

function normalizeAdvancedProviders(rawProviders, currentProviders = []) {
  const previousById = new Map(
    (Array.isArray(currentProviders) ? currentProviders : [])
      .filter((item) => item && typeof item === 'object')
      .map((item) => [cleanId(item.id), item])
      .filter(([id]) => !!id),
  );
  const byId = new Map();

  for (const template of DEFAULT_ADVANCED_PROVIDERS) {
    const previous = previousById.get(template.id);
    const provider = normalizeProvider({ ...clone(template), ...(previous || {}) }, previous);
    if (provider) byId.set(provider.id, provider);
  }

  for (const raw of Array.isArray(rawProviders) ? rawProviders : []) {
    const id = cleanId(raw?.id);
    const previous = previousById.get(id) || byId.get(id) || null;
    const provider = normalizeProvider(raw, previous);
    if (provider) byId.set(provider.id, provider);
  }

  return [...byId.values()];
}

function ensureRequiredAdvancedProviders(providers) {
  return normalizeAdvancedProviders(providers).map((provider) => (
    (
      (provider.id === 'xixiapi' && provider.protocol === 'xixiapi') ||
      (provider.id === 'volcengine' && provider.protocol === 'volcengine') ||
      (provider.id === 'ctyun-seedance' && provider.protocol === 'ctyun') ||
      (provider.id === 'ecloud-seedance' && provider.protocol === 'ecloud')
    )
      ? { ...provider, enabled: true }
      : provider
  ));
}

function maskAdvancedProviders(providers) {
  return normalizeAdvancedProviders(providers).map((provider) => {
    const masked = { ...provider };
    masked.hasApiKey = !!provider.apiKey;
    masked.apiKey = maskSecret(provider.apiKey);
    if (provider.volcengineConfig) {
      masked.volcengineConfig = {
        ...provider.volcengineConfig,
        hasAccessKeyId: !!provider.volcengineConfig.accessKeyId,
        hasSecretAccessKey: !!provider.volcengineConfig.secretAccessKey,
        accessKeyId: maskSecret(provider.volcengineConfig.accessKeyId),
        secretAccessKey: maskSecret(provider.volcengineConfig.secretAccessKey),
      };
    }
    if (provider.ctyunOosConfig) {
      masked.ctyunOosConfig = {
        ...provider.ctyunOosConfig,
        hasAccessKeyId: !!provider.ctyunOosConfig.accessKeyId,
        hasSecretAccessKey: !!provider.ctyunOosConfig.secretAccessKey,
        accessKeyId: maskSecret(provider.ctyunOosConfig.accessKeyId),
        secretAccessKey: maskSecret(provider.ctyunOosConfig.secretAccessKey),
      };
    }
    return masked;
  });
}

function summarizeAdvancedProviders(providers) {
  const normalized = normalizeAdvancedProviders(providers);
  let configuredKeyCount = 0;
  let comfyuiConfigured = false;
  let jimengConfigured = false;
  for (const provider of normalized) {
    if (provider.apiKey) configuredKeyCount += 1;
    if (provider.volcengineConfig?.accessKeyId) configuredKeyCount += 1;
    if (provider.volcengineConfig?.secretAccessKey) configuredKeyCount += 1;
    if (provider.protocol === 'comfyui' && (provider.baseUrl || provider.comfyuiConfig?.instances?.length)) {
      comfyuiConfigured = true;
    }
    if (provider.protocol === 'jimeng-cli' && provider.jimengConfig?.executablePath) {
      jimengConfigured = true;
    }
  }
  return {
    enabledCount: normalized.filter((provider) => provider.enabled).length,
    configuredKeyCount,
    comfyuiConfigured,
    jimengConfigured,
  };
}

function getEnabledAdvancedProviders(providers) {
  return normalizeAdvancedProviders(providers).filter((provider) => provider.enabled);
}

module.exports = {
  DEFAULT_ADVANCED_PROVIDERS,
  DEFAULT_ADVANCED_PROVIDER_IDS,
  DEFAULT_MODELSCOPE_CHAT_MODELS,
  DEFAULT_MODELSCOPE_IMAGE_MODELS,
  DEFAULT_MODELSCOPE_LORAS,
  DEFAULT_MODELSCOPE_BASE_URL,
  DEFAULT_VOLCENGINE_CHAT_MODELS,
  DEFAULT_VOLCENGINE_IMAGE_MODEL,
  DEFAULT_VOLCENGINE_IMAGE_MODELS,
  DEFAULT_VOLCENGINE_VIDEO_MODELS,
  DEFAULT_VOLCENGINE_BASE_URL,
  DEFAULT_CTYUN_BASE_URL,
  DEFAULT_CTYUN_VIDEO_MODELS,
  DEFAULT_ECLOUD_BASE_URL,
  DEFAULT_ECLOUD_VIDEO_MODELS,
  SUPPORTED_PROTOCOLS,
  getEnabledAdvancedProviders,
  ensureRequiredAdvancedProviders,
  maskAdvancedProviders,
  normalizeAdvancedProviders,
  normalizeModelscopeLoras,
  summarizeAdvancedProviders,
};
