/**
 * 中转站 API Service（OpenAI 兼容接口）
 *
 * 支持：
 * - LLM 对话：POST {baseUrl}/chat/completions
 * - 生图：POST {baseUrl}/images/generations
 *
 * 配置来源：设置中心 → 中转站
 * 所有调用自动读取 localStorage 中的中转站配置
 */

import { readRelayConfig } from "../hooks/useSettings";

/**
 * 获取当前激活的中转站配置
 * @returns {Object|null} { baseUrl, apiKey, llmModel, imageModel, ... }
 */
export function getActiveRelay() {
  return readRelayConfig();
}

/**
 * 判断中转站是否已配置并启用
 */
export function isRelayAvailable() {
  return Boolean(getActiveRelay());
}

/**
 * 构建请求头
 */
function buildHeaders(apiKey) {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`,
  };
}

/**
 * 处理 fetch 响应，统一错误处理
 */
async function handleResponse(res) {
  if (!res.ok) {
    let errorMsg = `HTTP ${res.status}`;
    try {
      const errBody = await res.json();
      errorMsg = errBody.error?.message || errBody.message || JSON.stringify(errBody);
    } catch {
      // ignore parse error
    }
    throw new Error(`中转站 API 错误：${errorMsg}`);
  }
  return res.json();
}

/**
 * LLM 对话（OpenAI 兼容 /chat/completions）
 *
 * @param {Object} options
 * @param {string} options.systemPrompt - 系统提示词
 * @param {string} options.userPrompt - 用户提示词
 * @param {string} [options.model] - 覆盖默认 LLM 模型
 * @param {number} [options.temperature=0.7] - 温度
 * @param {number} [options.maxTokens=2048] - 最大 token
 * @param {Array} [options.messages] - 直接传入消息数组（优先于 system/user）
 * @returns {Promise<Object>} { content, raw, usage }
 */
export async function chatCompletion({
  systemPrompt,
  userPrompt,
  model,
  temperature = 0.7,
  maxTokens = 2048,
  messages,
}) {
  const relay = getActiveRelay();
  if (!relay) throw new Error("中转站未配置，请在设置中心配置中转站 API");

  const modelName = model || relay.llmModel;
  if (!modelName) throw new Error("未指定 LLM 模型");

  const requestMessages = messages || [
    ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
    { role: "user", content: userPrompt },
  ];

  const body = {
    model: modelName,
    messages: requestMessages,
    temperature,
    max_tokens: maxTokens,
  };

  const res = await fetch(`${relay.baseUrl}/chat/completions`, {
    method: "POST",
    headers: buildHeaders(relay.apiKey),
    body: JSON.stringify(body),
  });

  const data = await handleResponse(res);
  const content = data.choices?.[0]?.message?.content || "";

  return {
    content,
    raw: data,
    usage: data.usage || null,
    model: modelName,
  };
}

/**
 * 生图（OpenAI 兼容 /images/generations）
 *
 * @param {Object} options
 * @param {string} options.prompt - 生图提示词
 * @param {string} [options.model] - 覆盖默认生图模型
 * @param {string} [options.size="1024x1024"] - 图片尺寸
 * @param {number} [options.n=1] - 生成数量
 * @param {string} [options.responseFormat="url"] - 返回格式 url | b64_json
 * @returns {Promise<Object>} { images: [{url, b64_json}], raw }
 */
export async function generateImage({
  prompt,
  model,
  size = "1024x1024",
  n = 1,
  responseFormat = "url",
}) {
  const relay = getActiveRelay();
  if (!relay) throw new Error("中转站未配置，请在设置中心配置中转站 API");

  const modelName = model || relay.imageModel;
  if (!modelName) throw new Error("未指定生图模型");

  const body = {
    model: modelName,
    prompt,
    size,
    n,
    response_format: responseFormat,
  };

  const res = await fetch(`${relay.baseUrl}/images/generations`, {
    method: "POST",
    headers: buildHeaders(relay.apiKey),
    body: JSON.stringify(body),
  });

  const data = await handleResponse(res);
  const images = (data.data || []).map((item) => ({
    url: item.url || null,
    b64_json: item.b64_json || null,
  }));

  return {
    images,
    raw: data,
    model: modelName,
  };
}

/**
 * 测试中转站连接（调用 /models 或简单 chat）
 * @returns {Promise<Object>} { ok, message, models? }
 */
export async function testRelayConnection() {
  const relay = getActiveRelay();
  if (!relay) {
    return { ok: false, message: "中转站未启用或未填写 API Key" };
  }

  try {
    // 尝试调用 /models 列表（部分中转站支持）
    const res = await fetch(`${relay.baseUrl}/models`, {
      method: "GET",
      headers: buildHeaders(relay.apiKey),
    });

    if (res.ok) {
      const data = await res.json();
      const modelCount = data.data?.length || 0;
      return {
        ok: true,
        message: `连接成功 · 可用模型 ${modelCount} 个 · ${relay.name || relay.baseUrl}`,
        models: data.data?.slice(0, 20) || [],
      };
    }

    // /models 不支持时，用极简 chat 测试
    if (res.status === 404 || res.status === 405) {
      const test = await chatCompletion({
        systemPrompt: "You are a test bot.",
        userPrompt: "Reply with exactly: OK",
        maxTokens: 10,
        temperature: 0,
      });
      return {
        ok: true,
        message: `连接成功 · LLM 模型 ${test.model} 响应正常`,
      };
    }

    const errText = await res.text();
    return { ok: false, message: `连接失败：HTTP ${res.status} ${errText.slice(0, 100)}` };
  } catch (error) {
    return { ok: false, message: `连接失败：${error.message}` };
  }
}

/**
 * 获取中转站可用模型列表（如果支持 /models）
 */
export async function listModels() {
  const relay = getActiveRelay();
  if (!relay) throw new Error("中转站未配置");

  const res = await fetch(`${relay.baseUrl}/models`, {
    method: "GET",
    headers: buildHeaders(relay.apiKey),
  });

  if (!res.ok) throw new Error(`获取模型列表失败：HTTP ${res.status}`);
  const data = await res.json();
  return data.data || [];
}

export default {
  getActiveRelay,
  isRelayAvailable,
  chatCompletion,
  generateImage,
  testRelayConnection,
  listModels,
};
