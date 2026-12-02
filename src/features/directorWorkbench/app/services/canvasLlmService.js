/**
 * 画布 LLM 服务（供导演工作台使用）
 *
 * 使用画布中配置的「LLM 独立 API Key」（llmApiKey / llmBaseUrl），
 * 通过后端代理 /api/proxy/llm 调用 OpenAI 兼容接口。
 *
 * 模型选择来自全局共享 store（useLlmModelStore），
 * 用户在画布右侧 AI 助手中选择的模型会自动同步到此处。
 */

import { useApiKeysStore } from "../../../../stores/apiKeys";
import { getSelectedLlmModel, useLlmModelStore } from "../../../../stores/llmModel";

/**
 * LLM 代理请求默认超时（毫秒）。
 * 上游 LLM 或后端代理僵死时，fetch 必须在一个有界时间内失败，
 * 否则导演工作台会无限停留在「Skill 提取中…」。
 * 导演工作台常生成最长 maxTokens=10000 的长文本（Seedance Prompt / 导演包），
 * 慢模型生成这些内容常需 2~4 分钟，默认超时设得比历史 120s 更宽裕。
 */
const DEFAULT_LLM_TIMEOUT_MS = 240000;

/** 速率限制/配额错误关键词（小写匹配） */
const RATE_LIMIT_PATTERNS = [
  "tpm",
  "rate limit",
  "rate_limit",
  "too many requests",
  "429",
  "quota",
  "tokens per minute",
  "requests per minute",
  "rpm",
  "exhausted",
  "insufficient_quota",
];

/**
 * 判断错误是否为速率限制/配额类错误。
 * @param {Response} response - fetch 响应
 * @param {Object} payload - 解析后的响应体
 * @returns {boolean}
 */
function isRateLimitError(response, payload) {
  if (response.status === 429) return true;
  const msg = String(
    payload?.error?.message || payload?.error || payload?.message || ""
  ).toLowerCase();
  return RATE_LIMIT_PATTERNS.some((pattern) => msg.includes(pattern));
}

/** 每分钟类配额错误（TPM/RPM “per minute”）：配额按分钟窗口刷新，需更长等待才有机会恢复 */
const TPM_STYLE_PATTERNS = ["tpm", "tokens per minute", "requests per minute", "per minute"];

/**
 * 判断错误是否为「按分钟刷新」的速率/配额错误（如 inference tpm exhausted）。
 * 这类错误通常要等下一个分钟窗口才会恢复，退避时长应明显长于普通瞬时限流。
 */
function isTpmStyleRateError(payload) {
  const msg = String(
    payload?.error?.message || payload?.error || payload?.message || ""
  ).toLowerCase();
  return TPM_STYLE_PATTERNS.some((pattern) => msg.includes(pattern));
}

/** 休眠指定毫秒 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function abortableSleep(ms, signal) {
  if (!signal) return sleep(ms);
  if (signal.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    }, { once: true });
  });
}

/**
 * 判断画布 LLM 独立 API Key 是否已配置。
 * 如果 store 尚未加载，会触发一次加载。
 */
export function isCanvasLlmAvailable() {
  const state = useApiKeysStore.getState();
  if (!state.loaded) {
    // 异步触发加载，不阻塞当前判断；实际调用时后端会再次校验
    state.load().catch(() => {});
  }
  return Boolean(state.settings?.llmApiKey);
}

/**
 * 等待 API Key store 初次加载后再判断可用性。
 * 需要精确解析的 Skill 不能在加载间隙静默降级为正则解析。
 */
export async function ensureCanvasLlmAvailable() {
  const state = useApiKeysStore.getState();
  if (!state.loaded) {
    await state.load();
  }
  return Boolean(useApiKeysStore.getState().settings?.llmApiKey);
}

/**
 * 获取当前选中的 LLM 模型（来自 AI 助手面板的共享选择）。
 */
export function getCanvasLlmModel() {
  return getSelectedLlmModel();
}

/**
 * 解析实际请求使用的模型：显式传入 > 用户已选择的模型 > 已配置 llmModels 第一个 > 内置默认。
 * 避免在用户未选择模型时，把硬编码默认模型（如 gpt-4.1）发给不兼容的上游而失败。
 */
function resolveRequestModel(explicitModel) {
  if (explicitModel) return explicitModel;
  const selected = useLlmModelStore.getState().selectedModel;
  if (selected) return selected;
  const llmModels = useApiKeysStore.getState().settings?.llmModels;
  const first = Array.isArray(llmModels)
    ? llmModels.find((item) => typeof item === "string" && item.trim())
    : "";
  return first || getSelectedLlmModel();
}

/**
 * LLM 对话（通过后端 /api/proxy/llm 代理）
 *
 * @param {Object} options
 * @param {string} options.systemPrompt - 系统提示词
 * @param {string} options.userPrompt - 用户提示词
 * @param {string} [options.model] - 覆盖默认模型（默认使用 AI 助手中选中的模型）
 * @param {number} [options.temperature=0.7] - 温度
 * @param {number} [options.maxTokens=2048] - 最大 token
 * @param {Array} [options.messages] - 直接传入消息数组（优先于 system/user）
 * @returns {Promise<Object>} { content, raw, usage, model }
 */
export async function canvasChatCompletion({
  systemPrompt,
  userPrompt,
  model,
  temperature = 0.7,
  maxTokens = 2048,
  messages,
  signal,
  timeout = DEFAULT_LLM_TIMEOUT_MS,
}) {
  const modelName = resolveRequestModel(model);

  const requestMessages = messages || [
    ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
    { role: "user", content: userPrompt },
  ];

  async function sendRequest(requestTemperature) {
    // 每次请求用独立的 AbortController 施加超时：上游 LLM 或后端代理僵死时，
    // fetch 必须在一个有界时间内中止，绝不能让「Skill 提取中…」无限挂起。
    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener("abort", onExternalAbort, { once: true });
    }
    const timer = setTimeout(() => {
      controller.abort(new DOMException("LLM 请求超时", "TimeoutError"));
    }, timeout);
    try {
      const response = await fetch("/api/proxy/llm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          model: modelName,
          messages: requestMessages,
          temperature: requestTemperature,
          max_tokens: maxTokens,
          stream: false,
        }),
      });
      const text = await response.text();
      let payload;
      try {
        payload = JSON.parse(text);
      } catch {
        payload = { _raw: text };
      }
      return { response, payload };
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onExternalAbort);
    }
  }

  // 速率限制重试配置：最多重试 2 次，指数退避 5s → 15s
  const MAX_RATE_LIMIT_RETRIES = 2;
  const RATE_LIMIT_BACKOFFS = [5000, 15000];
  // 「按分钟刷新」的配额错误（TPM/RPM exhausted）退避更久，给下一个分钟窗口留出恢复时间
  const TPM_BACKOFFS = [60000, 60000];

  let res;
  let data;
  let rateLimitRetries = 0;

  while (true) {
    ({ response: res, payload: data } = await sendRequest(temperature));

    // 部分推理模型只接受 temperature=1。保持各业务场景原有温度设置，
    // 仅在上游明确拒绝该参数时自动用兼容值重试一次。
    if (!res.ok && temperature !== 1) {
      const firstError = String(data?.error?.message || data?.error || data?.message || "");
      const normalizedError = firstError.toLowerCase();
      const requiresTemperatureOne = normalizedError.includes("temperature")
        && (/only\s+1\s+is\s+allowed/.test(normalizedError)
          || /must\s+be\s+1/.test(normalizedError)
          || /temperature[^\d]*1[^\d]*(?:only|allowed|required)/.test(normalizedError));
      if (requiresTemperatureOne) {
        console.warn(`[canvasLlm] ${modelName} 仅支持 temperature=1，正在自动重试`);
        ({ response: res, payload: data } = await sendRequest(1));
      }
    }

    // 速率限制/配额耗尽：指数退避后自动重试。
    // TPM/RPM 类「按分钟刷新」的配额错误等待更久，避免在同一分钟窗口内反复撞墙。
    if (!res.ok && isRateLimitError(res, data)) {
      if (rateLimitRetries < MAX_RATE_LIMIT_RETRIES) {
        const isTpmStyle = isTpmStyleRateError(data);
        const backoffs = isTpmStyle ? TPM_BACKOFFS : RATE_LIMIT_BACKOFFS;
        const waitMs = backoffs[rateLimitRetries] || (isTpmStyle ? 60000 : 15000);
        const errorMsg = String(data?.error?.message || data?.error || data?.message || `HTTP ${res.status}`);
        console.warn(`[canvasLlm] 速率限制（${errorMsg}），${waitMs / 1000}s 后第 ${rateLimitRetries + 1}/${MAX_RATE_LIMIT_RETRIES} 次重试…`);
        await abortableSleep(waitMs, signal);
        rateLimitRetries++;
        continue;
      }
      console.warn(`[canvasLlm] 速率限制重试已达上限（${MAX_RATE_LIMIT_RETRIES} 次），放弃重试`);
    }

    break;
  }

  if (!res.ok) {
    const errorMsg = data?.error?.message || data?.error || data?.message || `HTTP ${res.status}`;
    if (isRateLimitError(res, data)) {
      throw new Error(
        `画布 LLM 代理错误：LLM 速率/额度已达上限（${errorMsg}）。这是所用模型接口的每分钟限流，请等 1~2 分钟重试，或更换模型 / 提升 API 额度 / 降低单次生成量。`
      );
    }
    throw new Error(`画布 LLM 代理错误：${errorMsg}`);
  }

  // 兼容多种响应格式：OpenAI chat / completions / 多模态 / 第三方代理
  let content = "";
  const choice = data.choices?.[0];
  if (choice) {
    // 标准 chat 格式: choices[0].message.content
    if (choice.message?.content) {
      content = typeof choice.message.content === "string"
        ? choice.message.content
        : choice.message.content.map((part) => part.text || "").join("");
    }
    // 旧版 completions 格式: choices[0].text（部分代理使用）
    if (!content && typeof choice.text === "string") {
      content = choice.text;
    }
    // 部分代理使用 choices[0].message.content 为数组
    if (!content && Array.isArray(choice.message?.content)) {
      content = choice.message.content.map((part) => part.text || "").join("");
    }
  }
  // 部分非标准响应直接在根节点返回
  if (!content && typeof data.output_text === "string") content = data.output_text;
  if (!content && typeof data.content === "string") content = data.content;

  if (!content.trim()) {
    console.warn("[canvasLlm] LLM 返回内容为空，原始响应:", JSON.stringify(data).slice(0, 800));
    if (choice?.finish_reason === "length") {
      console.warn("[canvasLlm] finish_reason=length，输出可能因 max_tokens 被截断");
    }
  }

  return {
    content,
    raw: data,
    usage: data.usage || null,
    model: modelName,
    finishReason: choice?.finish_reason || null,
  };
}

export default {
  isCanvasLlmAvailable,
  ensureCanvasLlmAvailable,
  getCanvasLlmModel,
  canvasChatCompletion,
  canvasChatCompletionStream,
};

/** 从 SSE 单条 data 中解析 OpenAI 兼容的增量文本 */
function extractStreamDelta(dataStr) {
  try {
    const parsed = JSON.parse(dataStr);
    const delta = parsed?.choices?.[0]?.delta;
    if (delta && typeof delta.content === "string") return delta.content;
    if (typeof parsed?.output_text === "string") return parsed.output_text;
    return "";
  } catch {
    return "";
  }
}

/**
 * 流式 LLM 对话（通过后端 /api/proxy/llm，stream:true 走 SSE）。
 * 上游 SSE 字节会被后端原样转发，这里逐段解析 choices[].delta.content 并回调 onToken。
 * @returns {Promise<{content: string, model: string}>}
 */
export async function canvasChatCompletionStream({
  model,
  temperature = 0.7,
  maxTokens = 16000,
  messages,
  signal,
  timeout = DEFAULT_LLM_TIMEOUT_MS,
  onToken,
}) {
  const modelName = resolveRequestModel(model);

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => {
    controller.abort(new DOMException("LLM 请求超时", "TimeoutError"));
  }, timeout);

  let content = "";
  try {
    const response = await fetch("/api/proxy/llm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        model: modelName,
        messages,
        temperature,
        max_tokens: maxTokens,
        stream: true,
      }),
    });
    if (!response.ok) {
      const text = await response.text();
      let detail = text;
      try {
        const p = JSON.parse(text);
        detail = p?.error?.message || p?.message || text;
      } catch { /* keep raw text */ }
      throw new Error(`画布 LLM 代理错误：${detail}`);
    }
    if (!response.body) throw new Error("画布 LLM 代理未返回流");

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    // 硬上限：防止上游流不结束导致死循环/无限重渲染（上次白屏的元凶之一）。
    const hardCharCap = Math.max(20000, maxTokens * 4);
    while (content.length <= hardCharCap) {
      // eslint-disable-next-line no-await-in-loop
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(":")) continue;
        if (trimmed.startsWith("data:")) {
          const data = trimmed.slice(5).trim();
          if (data === "[DONE]") continue;
          const delta = extractStreamDelta(data);
          if (delta) {
            content += delta;
            try { onToken?.(delta); } catch { /* ignore callback errors */ }
          }
        }
      }
    }
    try { reader.cancel(); } catch { /* ignore */ }
  } catch (error) {
    // 不把流式异常抛给上层：已有内容照常返回，避免触发未捕获异常。
    console.warn('[canvasLlm] stream ended with error:', error);
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onExternalAbort);
  }
  return { content, model: modelName };
}
