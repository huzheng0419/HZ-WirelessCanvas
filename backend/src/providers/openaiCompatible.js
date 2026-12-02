const { resolveMediaRef } = require('./mediaResolver');
const { normalizeLlmMessageMedia } = require('./llmMedia');

const DEFAULT_TIMEOUT_MS = 8000;

function cleanBaseUrl(value) {
  // 兼容从文档粘贴完整视频提交地址，避免再次追加视频路径。
  return String(value || '').trim().replace(/\/+$/, '').replace(/\/videos?\/generations$/i, '');
}

function hasApiKey(provider) {
  return typeof provider?.apiKey === 'string' && provider.apiKey.trim().length > 0;
}

async function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs || DEFAULT_TIMEOUT_MS);
  const fetchImpl = options.fetchImpl || fetch;
  const { timeoutMs, fetchImpl: _fetchImpl, ...fetchOptions } = options;
  try {
    return await fetchImpl(url, { ...fetchOptions, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

function validateProvider(provider, { apiKeyRequired = true } = {}) {
  const baseUrl = cleanBaseUrl(provider?.baseUrl);
  if (!baseUrl) {
    return { ok: false, code: 'missing_base_url', error: '请先填写 Base URL。' };
  }
  if (apiKeyRequired && !hasApiKey(provider)) {
    return { ok: false, code: 'missing_api_key', error: '请先填写 API Key。' };
  }
  return { ok: true, baseUrl };
}

// 很多 OpenAI 兼容中转站（new-api / one-api 系）的真实接口都挂在 /v1 下，
// 而用户按文档往往只填 https://api.example.com。这里为每个接口生成一组候选地址：
// 先按原样拼接（保持旧行为），遇到 404/405 再补 /v1 重试，并记住每个 baseUrl 真正可用的地址。
const ENDPOINT_CACHE = new Map();
const ENDPOINT_CACHE_LIMIT = 128;
const PREFIX_CACHE = new Map();
const PREFIX_CACHE_LIMIT = 64;

function rememberApiPrefix(baseUrl, prefix) {
  const base = cleanBaseUrl(baseUrl);
  if (!base) return;
  if (PREFIX_CACHE.size >= PREFIX_CACHE_LIMIT) {
    const oldest = PREFIX_CACHE.keys().next().value;
    if (oldest) PREFIX_CACHE.delete(oldest);
  }
  PREFIX_CACHE.set(base, prefix === '/v1' ? '/v1' : '');
}

function detectApiPrefix(url, baseUrl) {
  const base = cleanBaseUrl(baseUrl);
  return String(url || '').startsWith(`${base}/v1/`) ? '/v1' : '';
}

function endpointCacheKey(provider, kind) {
  const baseUrl = cleanBaseUrl(provider?.baseUrl);
  if (!baseUrl) return '';
  return `${baseUrl}|${kind || ''}`;
}

function rememberEndpoint(provider, kind, url) {
  const key = endpointCacheKey(provider, kind);
  if (!key || !url) return;
  if (ENDPOINT_CACHE.size >= ENDPOINT_CACHE_LIMIT) {
    const oldest = ENDPOINT_CACHE.keys().next().value;
    if (oldest) ENDPOINT_CACHE.delete(oldest);
  }
  ENDPOINT_CACHE.set(key, url);
}

function baseUrlHasVersion(baseUrl) {
  try {
    const pathname = new URL(cleanBaseUrl(baseUrl)).pathname.replace(/\/+$/, '');
    return /(?:^|\/)v\d+$/i.test(pathname);
  } catch {
    return false;
  }
}

function endpointCandidates(provider, defaultPaths, overrideKeys = [], kind = '') {
  const baseUrl = cleanBaseUrl(provider?.baseUrl);
  const defaults = provider?.defaults || {};
  const override = overrideKeys
    .map((key) => defaults[key])
    .find((value) => typeof value === 'string' && value.trim());
  const rawPaths = override ? [override] : [].concat(defaultPaths || []);
  const urls = [];
  const push = (url) => {
    if (url && !urls.includes(url)) urls.push(url);
  };
  const suppliedUrl = String(provider?.baseUrl || '').trim().replace(/\/+$/, '');
  if (!override && rawPaths.some((path) => suppliedUrl.endsWith(path))) push(suppliedUrl);
  const cached = ENDPOINT_CACHE.get(endpointCacheKey(provider, kind));
  if (cached && !override) push(cached);
  const preferVersioned = PREFIX_CACHE.get(baseUrl) === '/v1';
  for (const raw of rawPaths) {
    const text = String(raw || '').trim();
    if (!text) continue;
    if (/^https?:\/\//i.test(text)) {
      push(text.replace(/\/+$/, ''));
      continue;
    }
    const suffix = text.startsWith('/') ? text : `/${text}`;
    if (!baseUrlHasVersion(baseUrl)) {
      if (preferVersioned) push(`${baseUrl}/v1${suffix}`);
      push(`${baseUrl}${suffix}`);
      if (!preferVersioned) push(`${baseUrl}/v1${suffix}`);
    } else {
      push(`${baseUrl}${suffix}`);
    }
  }
  return urls;
}

function providerEndpointUrl(provider, defaultPath, overrideKeys = []) {
  return endpointCandidates(provider, defaultPath, overrideKeys)[0];
}

// 依次尝试候选地址；仅 404/405（路径不存在 / 方法不允许）才认为值得换下一个候选。
async function fetchProviderJson(provider, defaultPaths, overrideKeys, init = {}, options = {}) {
  const urls = endpointCandidates(provider, defaultPaths, overrideKeys, options.endpointKind);
  let last = null;
  for (const url of urls) {
    const startedAt = Date.now();
    const videoRequest = options.endpointKind === 'video';
    const parsedUrl = new URL(url);
    const logUrl = `${parsedUrl.origin}${parsedUrl.pathname}`;
    if (videoRequest) console.info('[external/video/request]', init.method || 'GET', logUrl);
    const res = await fetchWithTimeout(url, {
      ...init,
      timeoutMs: options.timeoutMs,
      fetchImpl: options.fetchImpl,
    });
    const raw = await responseJson(res);
    if (videoRequest) console.info('[external/video/response]', logUrl, `HTTP ${res.status}`, `${Date.now() - startedAt}ms`, `taskId=${extractTaskId(raw) || '-'}`);
    last = { res, raw, url, status: res.status };
    if (res.ok) {
      rememberEndpoint(provider, options.endpointKind, url);
      rememberApiPrefix(provider?.baseUrl, detectApiPrefix(url, provider?.baseUrl));
      return last;
    }
    if (res.status !== 404 && res.status !== 405) return last;
  }
  return last;
}

function selectedModel(requested, providerModels, fallback) {
  const fromList = Array.isArray(providerModels) ? providerModels.find((item) => String(item || '').trim()) : '';
  const model = String(requested || fromList || fallback || '').trim();
  if (!model) throw new Error('模型名称不能为空。');
  if (model.length > 240 || /[\x00-\x1f\x7f]/.test(model)) throw new Error('模型名称不合法。');
  return model;
}

function bearerHeaders(provider) {
  return {
    Accept: 'application/json',
    Authorization: `Bearer ${provider.apiKey}`,
    'Content-Type': 'application/json',
  };
}

function trimBodyForError(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, 300);
}

async function responseJson(res) {
  const text = await res.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}

function unwrapOpenAIResponse(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    if (raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data) && !raw.choices && !raw.data?.url && !raw.data?.b64_json) {
      return raw.data;
    }
  }
  return raw;
}

function textFromContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => textFromContent(part))
      .filter(Boolean)
      .join('\n');
  }
  if (content && typeof content === 'object') {
    return textFromContent(
      content.text
      ?? content.content
      ?? content.value
      ?? content.output_text
      ?? content.reasoning_content
      ?? content.parts,
    );
  }
  return '';
}

function extractChatText(raw) {
  const data = unwrapOpenAIResponse(raw);
  const choice = Array.isArray(data?.choices) ? data.choices[0] : null;
  const candidates = [
    choice?.message?.content,
    choice?.message?.reasoning_content,
    choice?.delta?.content,
    choice?.delta?.reasoning_content,
    choice?.text,
    choice?.content,
    data?.output_text,
    data?.text,
    data?.content,
    data?.message?.content,
    data?.message?.reasoning_content,
    data?.result,
    data?.response,
    data?.answer,
    data?.candidates?.[0]?.content?.parts,
    data?.candidates?.[0]?.content,
    data?.output,
  ];
  for (const candidate of candidates) {
    const text = textFromContent(candidate).trim();
    if (text) return text;
  }
  return '';
}

function normalizeBase64Image(value, mime = 'image/png') {
  const text = String(value || '').trim();
  if (!text) return '';
  if (/^data:image\//i.test(text)) return text;
  return `data:${mime || 'image/png'};base64,${text}`;
}

function collectImagesFromText(value, out = []) {
  const text = String(value || '');
  if (!text) return out;
  const dataUrlRe = /data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+/ig;
  for (const match of text.matchAll(dataUrlRe)) {
    if (match[0]) out.push(match[0]);
  }
  const markdownRe = /!\[[^\]]*]\((https?:\/\/[^)\s]+)\)/ig;
  for (const match of text.matchAll(markdownRe)) {
    if (match[1]) out.push(match[1]);
  }
  const imageUrlRe = /https?:\/\/[^\s"'<>)]*?\.(?:png|jpe?g|webp|gif|bmp|avif)(?:\?[^\s"'<>)]*)?/ig;
  for (const match of text.matchAll(imageUrlRe)) {
    if (match[0]) out.push(match[0]);
  }
  return out;
}

function collectImageUrls(value, out = [], baseUrl = '') {
  if (!value) return out;
  if (typeof value === 'string') {
    const text = value.trim();
    if (/^(https?:\/\/|data:image\/)/i.test(text)) out.push(text);
    else if (text.startsWith('/') && baseUrl) out.push(`${cleanBaseUrl(baseUrl)}${text}`);
    collectImagesFromText(text, out);
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectImageUrls(item, out, baseUrl);
    return out;
  }
  if (typeof value !== 'object') return out;

  const mime = value.mime_type || value.mime || value.content_type || 'image/png';
  const direct = value.url || value.image_url || value.imageUrl || value.result_url || value.resultUrl
    || value.output_url || value.outputUrl || value.file_url || value.fileUrl
    || value.download_url || value.downloadUrl || value.uri || value.value || value.image;
  if (direct) collectImageUrls(direct, out, baseUrl);
  if (value.b64_json || value.image_base64 || value.imageBase64 || value.base64) {
    out.push(normalizeBase64Image(value.b64_json || value.image_base64 || value.imageBase64 || value.base64, mime));
  }
  if (value.inlineData?.data) out.push(normalizeBase64Image(value.inlineData.data, value.inlineData.mimeType || value.inlineData.mime_type || mime));
  if (value.inline_data?.data) out.push(normalizeBase64Image(value.inline_data.data, value.inline_data.mimeType || value.inline_data.mime_type || mime));
  if (typeof value.text === 'string') collectImagesFromText(value.text, out);

  for (const key of ['data', 'images', 'image_urls', 'imageUrls', 'output_images', 'outputs', 'results', 'candidates', 'content', 'parts']) {
    if (Object.prototype.hasOwnProperty.call(value, key)) collectImageUrls(value[key], out, baseUrl);
  }
  return out;
}

function extractImageUrls(raw, baseUrl = '') {
  const data = unwrapOpenAIResponse(raw);
  return [...new Set(collectImageUrls(data, [], baseUrl))];
}

function collectVideoUrls(value, out = []) {
  if (!value) return out;
  if (typeof value === 'string') {
    const text = value.trim();
    if (/^(https?:\/\/|data:video\/|\/files\/output\/)/i.test(text)) out.push(text);
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectVideoUrls(item, out);
    return out;
  }
  if (typeof value !== 'object') return out;

  const direct = value.video_url || value.videoUrl || value.url || value.uri || value.value || value.download_url || value.downloadUrl;
  if (direct) collectVideoUrls(direct, out);
  for (const key of ['data', 'videos', 'video_urls', 'videoUrls', 'output_videos', 'outputs', 'results', 'files']) {
    if (Object.prototype.hasOwnProperty.call(value, key)) collectVideoUrls(value[key], out);
  }
  return out;
}

function extractVideoUrls(raw) {
  const data = unwrapOpenAIResponse(raw);
  return [...new Set(collectVideoUrls(data))];
}

function extractTaskId(raw) {
  const data = unwrapOpenAIResponse(raw);
  return String(
    data?.task_id ||
    data?.taskId ||
    data?.id ||
    raw?.task_id ||
    raw?.taskId ||
    raw?.id ||
    '',
  ).trim();
}

async function resolveReferenceImages(refs, options = {}) {
  const out = [];
  for (const ref of Array.isArray(refs) ? refs : []) {
    const value = typeof ref === 'string'
      ? ref
      : ref?.source || ref?.xixiReferenceSource || ref?.url || ref?.imageUrl || ref?.value;
    if (!value) continue;
    const resolved = await resolveMediaRef(value, {
      target: options.referenceTarget || 'data-url',
      baseUrl: options.baseUrl,
    });
    out.push(resolved.dataUrl || resolved.url || resolved.path || value);
  }
  return out;
}

async function generateChat(provider, input = {}, options = {}) {
  const validation = validateProvider(provider, { apiKeyRequired: true });
  if (!validation.ok) return validation;

  let model;
  try {
    model = selectedModel(input.model || input.providerModel, provider.chatModels, provider.defaults?.chatModel || 'gpt-4o-mini');
  } catch (e) {
    return { ok: false, code: 'invalid_model', providerId: provider.id, protocol: provider.protocol, error: e.message };
  }

  const messages = Array.isArray(input.messages) && input.messages.length
    ? input.messages
    : [{ role: 'user', content: String(input.prompt || '').trim() }];
  if (!messages.some((message) => String(message?.content || '').trim())) {
    return { ok: false, code: 'missing_prompt', providerId: provider.id, protocol: provider.protocol, error: '请输入要发送给 LLM 的内容。' };
  }

  let normalizedMessages;
  try {
    normalizedMessages = await normalizeLlmMessageMedia(messages, input, {
      baseUrl: options.baseUrl,
      ffmpegPath: options.ffmpegPath,
      ffmpegTimeoutMs: options.ffmpegTimeoutMs,
    });
  } catch (e) {
    return {
      ok: false,
      code: 'invalid_multimodal_reference',
      providerId: provider.id,
      protocol: provider.protocol,
      error: e?.message || 'LLM 多模态素材预处理失败。',
    };
  }

  const body = {
    model,
    messages: normalizedMessages,
  };
  if (input.temperature != null) body.temperature = Number(input.temperature);
  if (input.maxTokens != null) body.max_tokens = Number(input.maxTokens);
  if (input.max_tokens != null) body.max_tokens = Number(input.max_tokens);
  if (input.stream != null) body.stream = !!input.stream;

  try {
    const { res, raw } = await fetchProviderJson(provider, '/chat/completions', ['chatEndpoint', 'chat_endpoint'], {
      method: 'POST',
      headers: bearerHeaders(provider),
      body: JSON.stringify(body),
    }, { ...options, endpointKind: 'chat' });
    if (!res.ok) {
      return {
        ok: false,
        code: 'http_error',
        providerId: provider.id,
        protocol: provider.protocol,
        error: `扩展 LLM 调用失败：HTTP ${res.status}${raw?.message ? ` ${trimBodyForError(raw.message)}` : ''}`,
        raw,
      };
    }
    const text = extractChatText(raw);
    if (!text) {
      return { ok: false, code: 'empty_text', providerId: provider.id, protocol: provider.protocol, error: '扩展 LLM 没有返回文本。', raw };
    }
    return { ok: true, kind: 'llm', code: 'completed', providerId: provider.id, protocol: provider.protocol, model, text, raw };
  } catch (e) {
    return {
      ok: false,
      code: e?.name === 'AbortError' ? 'timeout' : 'network_error',
      providerId: provider.id,
      protocol: provider.protocol,
      error: e?.name === 'AbortError' ? '扩展 LLM 调用超时。' : (e?.message || '扩展 LLM 调用失败。'),
    };
  }
}

async function generateImage(provider, input = {}, options = {}) {
  const validation = validateProvider(provider, { apiKeyRequired: true });
  if (!validation.ok) return validation;

  const prompt = String(input.prompt || '').trim();
  if (!prompt) {
    return { ok: false, code: 'missing_prompt', providerId: provider.id, protocol: provider.protocol, error: '请输入图像提示词。' };
  }

  let model;
  try {
    model = selectedModel(input.model || input.providerModel, provider.imageModels, provider.defaults?.imageModel || 'gpt-image-1');
  } catch (e) {
    return { ok: false, code: 'invalid_model', providerId: provider.id, protocol: provider.protocol, error: e.message };
  }

  const body = {
    model,
    prompt,
  };
  if (input.size) body.size = String(input.size);
  if (input.n != null) body.n = Number(input.n);
  if (input.quality) body.quality = String(input.quality);
  if (input.response_format) body.response_format = String(input.response_format);

  try {
    const refs = await resolveReferenceImages(input.images || input.referenceImages || input.reference_images, {
      baseUrl: options.baseUrl,
      referenceTarget: input.referenceTarget || provider.defaults?.referenceTarget || 'data-url',
    });
    if (refs.length) body.image = refs;
  } catch (e) {
    return { ok: false, code: 'invalid_reference', providerId: provider.id, protocol: provider.protocol, error: e?.message || '参考图解析失败。' };
  }

  try {
    const { res, raw } = await fetchProviderJson(provider, '/images/generations', ['imageGenerationEndpoint', 'image_generation_endpoint'], {
      method: 'POST',
      headers: bearerHeaders(provider),
      body: JSON.stringify(body),
    }, { ...options, endpointKind: 'image' });
    if (!res.ok) {
      return {
        ok: false,
        code: 'http_error',
        providerId: provider.id,
        protocol: provider.protocol,
        error: `扩展图像调用失败：HTTP ${res.status}${raw?.message ? ` ${trimBodyForError(raw.message)}` : ''}`,
        raw,
      };
    }
    const imageUrls = extractImageUrls(raw, provider?.baseUrl || '');
    if (!imageUrls.length) {
      return { ok: false, code: 'empty_image', providerId: provider.id, protocol: provider.protocol, error: '扩展图像接口没有返回图片。', raw };
    }
    return { ok: true, kind: 'image', code: 'completed', providerId: provider.id, protocol: provider.protocol, model, imageUrls, raw };
  } catch (e) {
    return {
      ok: false,
      code: e?.name === 'AbortError' ? 'timeout' : 'network_error',
      providerId: provider.id,
      protocol: provider.protocol,
      error: e?.name === 'AbortError' ? '扩展图像调用超时。' : (e?.message || '扩展图像调用失败。'),
    };
  }
}

const VIDEO_TASK_POLL_INTERVAL_MS = 5000;
const VIDEO_TASK_TIMEOUT_MS = 45 * 60 * 1000;
const VIDEO_TASK_SUCCESS_STATUS = /(SUCCESS|SUCCEED|COMPLETE|COMPLETED|DONE|FINISH|FINISHED|READY)/i;
const VIDEO_TASK_FAILURE_STATUS = /(FAIL|FAILED|FAILURE|ERROR|CANCEL|CANCELLED|CANCELED|REJECT|EXPIRED|TIMEOUT)/i;

function normalizeVideoSize(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  const match = text.match(/^(\d{3,4})\s*[pP]$/);
  if (match) return `${match[1]}P`;
  return text;
}

function absoluteOutputUrl(value, baseUrl) {
  const text = String(value || '').trim();
  if (!text) return '';
  if (/^https?:\/\//i.test(text) || /^data:/i.test(text)) return text;
  if (text.startsWith('//')) return `https:${text}`;
  if (text.startsWith('/')) {
    try {
      return `${new URL(cleanBaseUrl(baseUrl)).origin}${text}`;
    } catch {
      return '';
    }
  }
  return '';
}

function collectVideoResultUrls(value, baseUrl, out = [], depth = 0) {
  if (!value || depth > 8) return out;
  if (typeof value === 'string') {
    const url = absoluteOutputUrl(value, baseUrl);
    if (url && (/^data:video\//i.test(url) || /\.(mp4|webm|mov|m4v|mkv)(\?|#|$)/i.test(url) || /\/(content|download)(\?|#|$)/i.test(url))) {
      out.push(url);
    }
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectVideoResultUrls(item, baseUrl, out, depth + 1);
    return out;
  }
  if (typeof value !== 'object') return out;
  for (const key of ['url', 'video_url', 'videoUrl', 'result_url', 'resultUrl', 'download_url', 'downloadUrl', 'output', 'outputs', 'videos', 'video_urls', 'data', 'content', 'file', 'files']) {
    if (Object.prototype.hasOwnProperty.call(value, key)) {
      collectVideoResultUrls(value[key], baseUrl, out, depth + 1);
    }
  }
  return out;
}

function videoTaskStatus(raw) {
  const nodes = [raw, raw?.data, raw?.data?.output, raw?.data?.result, raw?.data?.data, raw?.output, raw?.result];
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    for (const key of ['status', 'state', 'task_status', 'taskStatus']) {
      const value = node[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
  }
  return '';
}

function videoTaskFailReason(raw) {
  const nodes = [raw, raw?.data, raw?.data?.output, raw?.data?.result];
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    for (const key of ['fail_reason', 'failReason', 'error', 'message']) {
      const value = node[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
  }
  return '';
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// 兼容 new-api / one-api 中转站的异步视频接口：
// POST /v1/video/generations 返回 task_id，再 GET /v1/video/generations/{task_id} 轮询状态。
async function pollVideoTask(provider, taskId, submitUrl, options = {}) {
  const queryUrl = `${String(submitUrl || '').replace(/\/+$/, '')}/${encodeURIComponent(taskId)}`;
  const intervalMs = Math.max(200, Number(options.videoPollIntervalMs) || VIDEO_TASK_POLL_INTERVAL_MS);
  const timeoutMs = Number(options.videoPollTimeoutMs) || VIDEO_TASK_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  let lastRaw = {};
  let lastStatus = '';
  while (Date.now() < deadline) {
    const res = await fetchWithTimeout(queryUrl, {
      method: 'GET',
      headers: bearerHeaders(provider),
      timeoutMs: Math.min(Number(options.timeoutMs) || 30000, 60000),
      fetchImpl: options.fetchImpl,
    });
    const raw = await responseJson(res);
    lastRaw = raw;
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        return { ok: false, code: 'http_error', error: `扩展视频任务查询失败：HTTP ${res.status}`, raw };
      }
      if (res.status === 404) {
        return { ok: false, code: 'task_not_found', error: `扩展视频任务查询失败：HTTP 404（任务不存在或查询地址不对：${queryUrl}）`, raw };
      }
    } else {
      lastStatus = videoTaskStatus(raw);
      const failReason = videoTaskFailReason(raw);
      if (VIDEO_TASK_FAILURE_STATUS.test(lastStatus)) {
        return {
          ok: false,
          code: 'task_failed',
          error: `扩展视频任务失败：${lastStatus}${failReason ? `（${trimBodyForError(failReason)}）` : ''}`,
          raw,
        };
      }
      if (VIDEO_TASK_SUCCESS_STATUS.test(lastStatus)) {
        const urls = [...new Set(collectVideoResultUrls(raw, provider?.baseUrl))];
        if (urls.length) return { ok: true, videoUrls: urls, raw, status: lastStatus };
        return { ok: false, code: 'empty_video', error: '扩展视频任务已完成，但没有返回视频地址。', raw };
      }
      if (!lastStatus) {
        const urls = [...new Set(collectVideoResultUrls(raw, provider?.baseUrl))];
        if (urls.length) return { ok: true, videoUrls: urls, raw, status: lastStatus };
      }
    }
    if (options.singleQuery) {
      if (!res.ok) return { ok: false, code: 'http_error', error: `扩展视频任务查询失败：HTTP ${res.status}`, raw };
      return { ok: true, code: 'processing', status: 'processing', videoUrls: [], raw };
    }
    await sleep(intervalMs);
  }
  return {
    ok: false,
    code: 'timeout',
    error: `扩展视频任务等待超时（${lastStatus || '等待中'}），可以稍后用任务号 ${taskId} 重新查询。`,
    raw: lastRaw,
  };
}

async function generateVideo(provider, input = {}, options = {}) {
  const validation = validateProvider(provider, { apiKeyRequired: true });
  if (!validation.ok) return validation;

  const prompt = String(input.prompt || '').trim();
  if (!prompt) {
    return { ok: false, code: 'missing_prompt', providerId: provider.id, protocol: provider.protocol, error: '请输入视频提示词。' };
  }

  let model;
  try {
    model = selectedModel(input.model || input.providerModel, provider.videoModels, provider.defaults?.videoModel || '');
  } catch (e) {
    return { ok: false, code: 'invalid_model', providerId: provider.id, protocol: provider.protocol, error: e.message };
  }

  const body = { model, prompt };
  if (input.aspect_ratio) body.aspect_ratio = String(input.aspect_ratio);
  if (input.ratio) body.ratio = String(input.ratio);
  const usesLumuxVideoApi = /^https?:\/\/api\.lumux\.cn(?::\d+)?(?:\/|$)/i.test(validation.baseUrl);
  if (!usesLumuxVideoApi && input.duration != null) body.duration = Number(input.duration);
  if (!usesLumuxVideoApi && input.resolution) body.resolution = String(input.resolution);
  if (input.seed != null && Number(input.seed) >= 0) body.seed = Number(input.seed);

  // /v1 简化接口使用 size/seconds；Lumux 的 -1 表示智能时长。
  const videoSize = normalizeVideoSize(input.size || input.video_size || input.videoSize || input.resolution);
  if (videoSize) body.size = videoSize;
  const videoSeconds = input.seconds != null ? input.seconds : input.duration;
  if (videoSeconds != null && (Number(videoSeconds) > 0 || (usesLumuxVideoApi && Number(videoSeconds) === -1))) {
    body.seconds = String(Math.round(Number(videoSeconds)));
  }

  try {
    const refs = await resolveReferenceImages(input.images || input.referenceImages || input.reference_images, {
      baseUrl: options.baseUrl,
      referenceTarget: input.referenceTarget || provider.defaults?.videoReferenceTarget || provider.defaults?.referenceTarget || 'data-url',
    });
    if (refs.length) body.images = refs;
  } catch (e) {
    return { ok: false, code: 'invalid_reference', providerId: provider.id, protocol: provider.protocol, error: e?.message || '参考图解析失败。' };
  }

  const url = providerEndpointUrl(provider, ['/video/generations', '/videos/generations'], ['videoGenerationEndpoint', 'video_generation_endpoint']);
  try {
    const submitted = await fetchProviderJson(provider, ['/video/generations', '/videos/generations'], ['videoGenerationEndpoint', 'video_generation_endpoint'], {
      method: 'POST',
      headers: bearerHeaders(provider),
      body: JSON.stringify(body),
    }, { ...options, endpointKind: 'video' });
    const res = submitted?.res;
    const raw = submitted?.raw;
    if (!res) {
      return { ok: false, code: 'network_error', providerId: provider.id, protocol: provider.protocol, error: '扩展视频调用失败：没有拿到响应。' };
    }
    if (!res.ok) {
      const bodyText = trimBodyForError(raw?.message || '');
      if (res.status === 504) {
        return {
          ok: false,
          code: 'upstream_timeout',
          providerId: provider.id,
          protocol: provider.protocol,
          error: `扩展视频提交失败：上游网关等待后端响应超时（HTTP 504，当前请求 ${submitted?.url || url}）。尚未收到任务号，任务可能已被受理，请先核对平台任务记录再决定是否重提。`,
          raw,
        };
      }
      const hint = res.status === 404 || res.status === 405
        ? `。请核对扩展平台的 Base URL 和视频接口路径（当前请求 ${submitted?.url || url}），并结合平台任务记录确认是否已受理。`
        : '';
      return {
        ok: false,
        code: 'http_error',
        providerId: provider.id,
        protocol: provider.protocol,
        error: `扩展视频调用失败：HTTP ${res.status}${bodyText ? ` ${bodyText}` : ''}${hint}`,
        raw,
      };
    }

    // 同步接口：响应里直接带视频地址
    const videoUrls = extractVideoUrls(raw);
    const taskId = extractTaskId(raw);
    if (videoUrls.length) {
      return { ok: true, kind: 'video', code: 'completed', providerId: provider.id, protocol: provider.protocol, model, taskId, videoUrls, raw };
    }
    // 异步接口（new-api / one-api 中转站）：提交后返回 task_id，需要轮询查询任务。
    if (!taskId) {
      return { ok: false, code: 'empty_video', providerId: provider.id, protocol: provider.protocol, error: '扩展视频接口没有返回视频，也没有返回任务号。', raw };
    }
    if (options.submitOnly) {
      return { ok: true, kind: 'video', code: 'submitted', status: 'queued', providerId: provider.id, protocol: provider.protocol, model, taskId, submitUrl: submitted.url, videoUrls: [], raw };
    }
    const polled = await pollVideoTask(provider, taskId, submitted?.url || url, options);
    if (!polled.ok) {
      return {
        ok: false,
        code: polled.code,
        providerId: provider.id,
        protocol: provider.protocol,
        taskId,
        error: polled.error,
        raw: polled.raw,
      };
    }
    return {
      ok: true,
      kind: 'video',
      code: 'completed',
      providerId: provider.id,
      protocol: provider.protocol,
      model,
      taskId,
      videoUrls: polled.videoUrls,
      raw: polled.raw,
    };
  } catch (e) {
    return {
      ok: false,
      code: e?.name === 'AbortError' ? 'timeout' : 'network_error',
      providerId: provider.id,
      protocol: provider.protocol,
      error: e?.name === 'AbortError' ? '扩展视频调用超时。' : (e?.message || '扩展视频调用失败。'),
    };
  }
}

async function createVideoTask(provider, input = {}, options = {}) {
  return generateVideo(provider, input, { ...options, submitOnly: true });
}

async function queryVideoTask(provider, taskId, options = {}) {
  const validation = validateProvider(provider);
  if (!validation.ok) return validation;
  const submitUrl = options.submitUrl || endpointCandidates(provider,
    ['/video/generations', '/videos/generations'],
    ['videoGenerationEndpoint', 'video_generation_endpoint'], 'video')[0];
  try {
    const result = await pollVideoTask(provider, taskId, submitUrl, { ...options, singleQuery: true });
    const completed = result.ok && result.videoUrls?.length > 0;
    return { ...result, taskId, ...(completed ? { code: 'completed', status: 'completed' } : {}) };
  } catch (e) {
    return { ok: false, taskId, code: e?.name === 'AbortError' ? 'timeout' : 'network_error', error: e?.message || '扩展视频任务查询失败。' };
  }
}

async function testProvider(provider, options = {}) {
  const validation = validateProvider(provider, { apiKeyRequired: true });
  if (!validation.ok) return validation;

  if (options.dryRun) {
    return {
      ok: true,
      code: 'dry_run_ok',
      providerId: provider.id,
      protocol: provider.protocol,
      message: '配置格式可用，已跳过真实网络请求。',
    };
  }

  try {
    const candidates = endpointCandidates(provider, '/models');
    let last = null;
    let lastText = '';
    let lastOk = false;
    for (const url of candidates) {
      const res = await fetchWithTimeout(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${provider.apiKey}` },
        timeoutMs: options.timeoutMs || 15000,
        fetchImpl: options.fetchImpl,
      });
      const text = await res.text();
      last = { url, status: res.status };
      lastText = text;
      let data = null;
      try { data = JSON.parse(text); } catch { data = null; }
      // 只把「200 且返回 JSON」当成真正连通：很多站点根路径会返回 200 的网页，
      // 旧逻辑会误判为连接成功。网页 200 不算失败，继续尝试下一个候选（如 /v1/models）。
      if (res.ok && data && typeof data === 'object') {
        rememberEndpoint(provider, '', url);
        rememberApiPrefix(provider?.baseUrl, detectApiPrefix(url, provider?.baseUrl));
        const models = Array.isArray(data?.data)
          ? data.data.map((item) => (typeof item === 'string' ? item : item?.id)).filter(Boolean)
          : [];
        return {
          ok: true,
          code: 'connected',
          providerId: provider.id,
          protocol: provider.protocol,
          url,
          models,
          message: models.length ? `连接成功，可用模型 ${models.length} 个。` : '连接成功。',
        };
      }
      lastOk = res.ok;
    }
    if (lastOk) {
      return {
        ok: false,
        code: 'invalid_response',
        providerId: provider.id,
        protocol: provider.protocol,
        url: last?.url,
        error: `测试连接失败：${last?.url || '接口'} 返回的不是 JSON，可能填错了 Base URL。`,
      };
    }
    return {
      ok: false,
      code: 'http_error',
      providerId: provider.id,
      protocol: provider.protocol,
      url: last?.url,
      error: `测试连接失败：HTTP ${last?.status ?? 0}${trimBodyForError(lastText) ? ` ${trimBodyForError(lastText)}` : ''}`,
    };
  } catch (e) {
    return {
      ok: false,
      code: e?.name === 'AbortError' ? 'timeout' : 'network_error',
      providerId: provider.id,
      protocol: provider.protocol,
      error: e?.name === 'AbortError' ? '测试连接超时。' : (e?.message || '测试连接失败。'),
    };
  }
}

module.exports = {
  createVideoTask,
  queryVideoTask,
  cleanBaseUrl,
  endpointCandidates,
  extractChatText,
  extractImageUrls,
  extractVideoUrls,
  fetchProviderJson,
  fetchWithTimeout,
  generateChat,
  generateImage,
  generateVideo,
  providerEndpointUrl,
  testProvider,
  validateProvider,
};
