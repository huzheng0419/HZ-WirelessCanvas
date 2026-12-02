import { useState, useEffect, useCallback } from "react";

/**
 * 应用级设置（独立于项目数据）
 * - API 配置（各视频模型的 Key / Endpoint）
 * - 中转站配置（OpenAI 兼容接口，统一管理 LLM + 生图模型）
 * - 通用偏好（默认模型、主题等）
 * 存储在 localStorage，跨项目持久化
 */

const STORAGE_KEY = "ai-director-settings";

/** 预设中转站 */
export const relayPresets = [
  {
    id: "siliconflow",
    name: "硅基流动 SiliconFlow",
    baseUrl: "https://api.siliconflow.cn/v1",
    llmModels: [
      "Qwen/Qwen2.5-72B-Instruct",
      "Qwen/Qwen2.5-32B-Instruct",
      "deepseek-ai/DeepSeek-V3",
      "deepseek-ai/DeepSeek-R1",
      "meta-llama/Meta-Llama-3.1-70B-Instruct",
      "THUDM/glm-4-9b-chat",
    ],
    imageModels: [
      "black-forest-labs/FLUX.1-schnell",
      "black-forest-labs/FLUX.1-dev",
      "stabilityai/stable-diffusion-3.5-large",
      "stabilityai/stable-diffusion-xl-base-1.0",
    ],
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    llmModels: [
      "openai/gpt-4o",
      "openai/gpt-4o-mini",
      "anthropic/claude-3.5-sonnet",
      "meta-llama/llama-3.1-70b-instruct",
      "deepseek/deepseek-chat",
      "qwen/qwen-2.5-72b-instruct",
    ],
    imageModels: [
      "black-forest-labs/flux-schnell",
      "black-forest-labs/flux-dev",
      "stabilityai/stable-diffusion-3.5-large",
    ],
  },
  {
    id: "zhipu",
    name: "智谱 AI BigModel",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    llmModels: [
      "glm-4-plus",
      "glm-4-air",
      "glm-4-flash",
      "glm-4-long",
      "glm-3-turbo",
    ],
    imageModels: [
      "cogview-3-plus",
      "cogview-3",
    ],
  },
  {
    id: "dashscope",
    name: "通义千问 DashScope",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    llmModels: [
      "qwen-max",
      "qwen-plus",
      "qwen-turbo",
      "qwen-long",
      "qwen3-max",
    ],
    imageModels: [
      "wanx2.1-t2i-turbo",
      "wanx2.1-t2i-plus",
      "flux-schnell",
    ],
  },
  {
    id: "custom",
    name: "自定义中转站",
    baseUrl: "",
    llmModels: [],
    imageModels: [],
  },
];

const defaultSettings = {
  apiConfigs: {
    seedance: {
      enabled: false,
      apiKey: "",
      baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
      model: "doubao-seedance-1-0-pro-250528",
    },
  },
  relay: {
    enabled: false,
    presetId: "siliconflow",
    name: "硅基流动 SiliconFlow",
    baseUrl: "https://api.siliconflow.cn/v1",
    apiKey: "",
    llmModel: "Qwen/Qwen2.5-72B-Instruct",
    imageModel: "black-forest-labs/FLUX.1-schnell",
    customLlmModel: "",
    customImageModel: "",
  },
  general: {
    defaultModel: "seedance",
    useMockWhenNoKey: true,
    autoSave: true,
    useRelayForLlm: true,
    useRelayForImage: true,
  },
};

function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultSettings;
    const parsed = JSON.parse(raw);
    const merged = {
      apiConfigs: Object.fromEntries(
        Object.entries(defaultSettings.apiConfigs).map(([key, val]) => [
          key,
          { ...val, ...(parsed.apiConfigs?.[key] || {}) },
        ]),
      ),
      relay: { ...defaultSettings.relay, ...(parsed.relay || {}) },
      general: { ...defaultSettings.general, ...(parsed.general || {}) },
    };
    // 迁移：旧设置中默认模型若已下架，强制切到 Seedance 2.0
    if (merged.general.defaultModel !== "seedance") {
      merged.general.defaultModel = "seedance";
    }
    return merged;
  } catch {
    return defaultSettings;
  }
}

function saveSettings(settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch (e) {
    console.error("Failed to save settings:", e);
  }
}

export function useSettings() {
  const [settings, setSettings] = useState(loadSettings);

  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  const updateApiConfig = useCallback((providerId, patch) => {
    setSettings((prev) => ({
      ...prev,
      apiConfigs: {
        ...prev.apiConfigs,
        [providerId]: { ...prev.apiConfigs[providerId], ...patch },
      },
    }));
  }, []);

  const updateRelayConfig = useCallback((patch) => {
    setSettings((prev) => ({
      ...prev,
      relay: { ...prev.relay, ...patch },
    }));
  }, []);

  const updateGeneral = useCallback((patch) => {
    setSettings((prev) => ({
      ...prev,
      general: { ...prev.general, ...patch },
    }));
  }, []);

  const resetSettings = useCallback(() => {
    setSettings(defaultSettings);
  }, []);

  const getActiveApiConfig = useCallback(
    (providerId) => {
      const cfg = settings.apiConfigs[providerId];
      if (!cfg || !cfg.enabled || !cfg.apiKey) return null;
      return cfg;
    },
    [settings],
  );

  const getActiveRelay = useCallback(() => {
    const r = settings.relay;
    if (!r || !r.enabled || !r.apiKey || !r.baseUrl) return null;
    return r;
  }, [settings]);

  return {
    settings,
    updateApiConfig,
    updateRelayConfig,
    updateGeneral,
    resetSettings,
    getActiveApiConfig,
    getActiveRelay,
  };
}

/**
 * 非组件环境下读取 API 配置（供 aiService 使用）
 */
export function readApiConfig(providerId) {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const cfg = parsed.apiConfigs?.[providerId];
    if (!cfg || !cfg.enabled || !cfg.apiKey) return null;
    return cfg;
  } catch {
    return null;
  }
}

/**
 * 非组件环境下读取中转站配置（供 aiService / relayApiService 使用）
 */
export function readRelayConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const r = parsed.relay;
    if (!r || !r.enabled || !r.apiKey || !r.baseUrl) return null;
    return {
      ...r,
      general: parsed.general || defaultSettings.general,
    };
  } catch {
    return null;
  }
}
