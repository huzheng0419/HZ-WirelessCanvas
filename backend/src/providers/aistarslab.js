const openaiCompatible = require('./openaiCompatible');
const { resolveMediaRef } = require('./mediaResolver');

const DEFAULT_BASE_URL = 'https://api.video.aistarslab.com/openapi';
const POLL_INTERVAL_MS = 10000;
const DEFAULT_TIMEOUT_MS = 60 * 60 * 1000;
// AIStarsLab 服务端限制：prompt 长度不得超过 5000 字符，超出会直接报错。
const MAX_PROMPT_CHARACTERS = 5000;

function cleanBaseUrl(value) {
  const raw = String(value || '').trim().replace(/\/+$/, '') || DEFAULT_BASE_URL;
  return /\/openapi$/i.test(raw) ? raw : `${raw}/openapi`;
}

function cleanApiKey(value) {
  return String(value || '').trim().replace(/^Bearer\s+/i, '').trim();
}

// 按 Unicode 码点计数并截断到服务端允许的最大长度，避免超长 prompt 被拒。
function normalizePrompt(value) {
  const text = String(value || '').trim();
  const chars = Array.from(text);
  if (chars.length <= MAX_PROMPT_CHARACTERS) return text;
  return chars.slice(0, MAX_PROMPT_CHARACTERS).join('');
}

function providerResult(provider, patch = {}) {
  return { providerId: provider?.id || '', protocol: 'aistarslab', ...patch };
}

function validateProvider(provider) {
  const apiKey = cleanApiKey(provider?.apiKey);
  if (!apiKey) return providerResult(provider, { ok: false, code: 'missing_api_key', error: '请先填写 AIStarsLab API Key。' });
  return { ok: true, baseUrl: cleanBaseUrl(provider?.baseUrl), apiKey };
}

function headers(provider) {
  return {
    Accept: 'application/json',
    Authorization: `Bearer ${cleanApiKey(provider?.apiKey)}`,
    'Content-Type': 'application/json',
  };
}

async function responseJson(res) {
  const text = await res.text();
  if (!text) return {};
  try { return JSON.parse(text); } catch { return { msg: text }; }
}

function apiError(raw, fallback) {
  return String(raw?.msg || raw?.message || raw?.error?.message || raw?.errorMessage || fallback || 'AIStarsLab 接口调用失败。')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600);
}

async function apiRequest(provider, path, init = {}, options = {}) {
  const validation = validateProvider(provider);
  if (!validation.ok) throw new Error(validation.error);
  const res = await openaiCompatible.fetchWithTimeout(`${validation.baseUrl}${path}`, {
    ...init,
    headers: { ...headers(provider), ...(init.headers || {}) },
    timeoutMs: Number(options.timeoutMs) || DEFAULT_TIMEOUT_MS,
    fetchImpl: options.fetchImpl,
  });
  const raw = await responseJson(res);
  if (!res.ok || Number(raw?.code) !== 0) {
    const error = new Error(`AIStarsLab 请求失败：HTTP ${res.status}，${apiError(raw)}`);
    error.retryable = res.status === 408 || res.status === 429 || res.status >= 500;
    throw error;
  }
  return raw;
}

async function loadConfig(provider, options = {}) {
  const raw = await apiRequest(provider, '/generation/config', { method: 'GET' }, options);
  return raw?.data || {};
}

function modelOption(channel, model) {
  return `${String(channel || '').trim()}::${String(model || '').trim()}`;
}

function parseModelOption(value) {
  const text = String(value || '').trim();
  const marker = text.indexOf('::');
  return marker > 0
    ? { channel: text.slice(0, marker).trim(), model: text.slice(marker + 2).trim() }
    : { channel: '', model: text };
}

function configModelOptions(config, kind) {
  const entries = Array.isArray(kind === 'image' ? config?.imageConfig : config?.videoConfig)
    ? (kind === 'image' ? config.imageConfig : config.videoConfig)
    : [];
  const seenModels = new Map();
  for (const channelItem of entries) {
    const channel = String(channelItem?.channel || '').trim();
    for (const item of Array.isArray(channelItem?.models) ? channelItem.models : []) {
      const model = String(item?.model || '').trim();
      if (!channel || !model) continue;
      const list = seenModels.get(model) || [];
      list.push(channel);
      seenModels.set(model, list);
    }
  }
  const options = [];
  for (const channelItem of entries) {
    const channel = String(channelItem?.channel || '').trim();
    for (const item of Array.isArray(channelItem?.models) ? channelItem.models : []) {
      const model = String(item?.model || '').trim();
      if (!channel || !model) continue;
      options.push((seenModels.get(model) || []).length > 1 ? modelOption(channel, model) : model);
    }
  }
  return [...new Set(options)];
}

function resolveModelConfig(config, kind, requested) {
  const entries = Array.isArray(kind === 'image' ? config?.imageConfig : config?.videoConfig)
    ? (kind === 'image' ? config.imageConfig : config.videoConfig)
    : [];
  const parsed = parseModelOption(requested);
  const matches = [];
  for (const channelItem of entries) {
    const channel = String(channelItem?.channel || '').trim();
    for (const modelItem of Array.isArray(channelItem?.models) ? channelItem.models : []) {
      if (String(modelItem?.model || '').trim() !== parsed.model) continue;
      if (parsed.channel && channel !== parsed.channel) continue;
      matches.push({ channelItem, modelItem, channel });
    }
  }
  if (!matches.length) throw new Error(`AIStarsLab 当前配置中没有模型：${String(requested || '').trim() || '未选择模型'}。请在 API 设置点击“同步模型”。`);
  return matches.find((item) => item.channelItem?.defaultOption) || matches[0];
}

function sameValue(a, b) { return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase(); }

function chooseOption(values, requested, fallback = '') {
  const list = Array.isArray(values) ? values.map((item) => String(item || '').trim()).filter(Boolean) : [];
  if (!list.length) return String(requested || fallback || '').trim();
  return list.find((item) => sameValue(item, requested)) || list.find((item) => sameValue(item, fallback)) || list[0];
}

function chooseDuration(range, requested) {
  const n = Number.parseInt(String(requested), 10);
  const options = Array.isArray(range?.options) ? range.options.map(Number).filter(Number.isFinite) : [];
  if (options.length) return options.includes(n) ? n : options[0];
  const min = Number.isFinite(Number(range?.min)) ? Number(range.min) : 1;
  const max = Number.isFinite(Number(range?.max)) ? Number(range.max) : Math.max(min, 60);
  return Math.max(min, Math.min(max, Number.isFinite(n) && n > 0 ? n : min));
}

function chooseVideoDuration(range, requested) {
  const n = Number.parseInt(String(requested), 10);
  const hasRequestedDuration = Number.isFinite(n) && n > 0;
  const min = Number.isFinite(Number(range?.min)) ? Number(range.min) : 1;
  const max = Number.isFinite(Number(range?.max)) ? Number(range.max) : Math.max(min, 60);
  if (hasRequestedDuration) return Math.max(min, Math.min(max, n));
  const options = Array.isArray(range?.options) ? range.options.map(Number).filter((item) => Number.isFinite(item) && item > 0) : [];
  if (options.length) return options[0];
  return min;
}

function mediaKindFromMime(mime) {
  const text = String(mime || '').toLowerCase();
  if (text.startsWith('audio/')) return 'audio';
  if (text.startsWith('video/')) return 'video';
  return 'image';
}

function filenameForDataUrl(dataUrl, kind) {
  const mime = String(dataUrl || '').match(/^data:([^;,]+)/i)?.[1]?.toLowerCase() || '';
  const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : mime.includes('gif') ? 'gif'
    : mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : mime.includes('wav') ? 'wav'
      : mime.includes('mp3') || mime.includes('mpeg') ? 'mp3' : mime.includes('quicktime') ? 'mov'
        : mime.includes('webm') ? 'webm' : 'mp4';
  return `aistarslab-${kind}-${Date.now()}.${ext}`;
}

async function uploadDataUrl(provider, dataUrl, expectedKind, options = {}) {
  const match = String(dataUrl || '').match(/^data:([^;,]+);base64,(.+)$/is);
  if (!match) throw new Error('AIStarsLab 素材格式无效，无法上传。');
  const contentType = match[1].toLowerCase();
  const bytes = Buffer.from(match[2], 'base64');
  if (!bytes.length) throw new Error('AIStarsLab 素材为空，无法上传。');
  const actualKind = mediaKindFromMime(contentType);
  if (expectedKind && actualKind !== expectedKind) throw new Error(`素材类型不匹配：期望 ${expectedKind}，实际为 ${actualKind}。`);
  const presign = await apiRequest(provider, '/uploads/presign', {
    method: 'POST',
    body: JSON.stringify({ filename: filenameForDataUrl(dataUrl, actualKind), contentType, size: bytes.length }),
  }, options);
  const ticket = presign?.data || {};
  if (!ticket.uploadUrl || !ticket.fileKey || !ticket.method) throw new Error('AIStarsLab 未返回有效的素材上传签名。');
  const upload = await openaiCompatible.fetchWithTimeout(ticket.uploadUrl, {
    method: ticket.method,
    headers: ticket.headers || {},
    body: bytes,
    timeoutMs: Number(options.timeoutMs) || DEFAULT_TIMEOUT_MS,
    fetchImpl: options.fetchImpl,
  });
  if (!upload.ok) throw new Error(`AIStarsLab 素材直传失败：HTTP ${upload.status}`);
  const completed = await apiRequest(provider, '/uploads/complete', {
    method: 'POST',
    body: JSON.stringify({ fileKey: ticket.fileKey }),
  }, options);
  const url = String(completed?.data?.url || '').trim();
  if (!/^https:\/\//i.test(url)) throw new Error('AIStarsLab 素材确认成功但没有返回 HTTPS URL。');
  return url;
}

async function resolveMediaItems(provider, values, kind, options = {}) {
  const output = [];
  const seen = new Set();
  for (const item of Array.isArray(values) ? values : []) {
    const value = typeof item === 'string'
      ? item
      : item?.source || item?.xixiReferenceSource || item?.url || item?.value || item?.imageUrl || item?.videoUrl || item?.audioUrl;
    const source = String(value || '').trim();
    if (!source) continue;
    if (/^https:\/\//i.test(source)) {
      if (!seen.has(source)) { seen.add(source); output.push(source); }
      continue;
    }
    const resolved = await resolveMediaRef(source, { target: 'data-url', baseUrl: options.baseUrl });
    const dataUrl = resolved?.dataUrl;
    if (!dataUrl) throw new Error(`${kind === 'image' ? '图片' : kind === 'audio' ? '音频' : '视频'}参考素材无法解析为可上传文件。`);
    const uploaded = await uploadDataUrl(provider, dataUrl, kind, options);
    if (!seen.has(uploaded)) { seen.add(uploaded); output.push(uploaded); }
  }
  return output;
}

function statusFromValue(value) {
  const text = String(value || '').trim().toLowerCase();
  if (['3', 'completed', 'complete', 'succeeded', 'success', 'done', 'finished'].includes(text)) return 'completed';
  if (['4', 'failed', 'failure', 'error', 'cancelled', 'canceled', 'rejected'].includes(text)) return 'failed';
  const status = Number(value);
  if (status === 3) return 'completed';
  if (status === 4) return 'failed';
  return 'processing';
}

function collectOutputUrls(value, out = []) {
  if (!value) return out;
  if (typeof value === 'string') {
    const text = value.trim();
    if (/^https?:\/\//i.test(text)) out.push(text);
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectOutputUrls(item, out);
    return out;
  }
  if (typeof value !== 'object') return out;
  const direct = value.url || value.value || value.src || value.imageUrl || value.image_url || value.resultUrl || value.result_url || value.videoUrl || value.video_url || value.outputUrl || value.output_url || value.fileUrl || value.file_url || value.downloadUrl || value.download_url;
  if (direct) collectOutputUrls(direct, out);
  for (const key of ['outputs', 'output', 'results', 'result', 'urls', 'files', 'data', 'images', 'imageUrls', 'image_urls']) {
    if (Object.prototype.hasOwnProperty.call(value, key)) collectOutputUrls(value[key], out);
  }
  return out;
}

function outputUrlsFromData(data) {
  return [...new Set(collectOutputUrls(data))];
}

async function createImageTask(provider, input = {}, options = {}) {
  const config = await loadConfig(provider, options);
  const selected = resolveModelConfig(config, 'image', input.model || input.providerModel);
  const params = input.providerParams && typeof input.providerParams === 'object' ? input.providerParams : {};
  const aspectRatio = chooseOption(selected.modelItem?.aspectRatios, params.aspectRatio || input.aspect_ratio || input.ratio, '1:1');
  const qualities = (selected.modelItem?.qualities || []).map((item) => String(item?.quality || '').trim()).filter(Boolean);
  // AIStarsLab quality is resolution, not the UI's low/medium/high rendering quality.
  const requestedQuality = String(params.sizeLevel || input.sizeLevel || params.image_size || input.image_size
    || params.resolution || input.resolution || params.quality || input.quality || '').trim();
  const matchedQuality = qualities.find((item) => sameValue(item, requestedQuality));
  if (requestedQuality && qualities.length && !matchedQuality) {
    throw new Error(`AIStarsLab 模型 ${selected.modelItem.model} 不支持分辨率 ${requestedQuality}，支持：${qualities.join(' / ')}。未提交任务。`);
  }
  const quality = matchedQuality || requestedQuality || qualities[0] || '1K';
  const n = chooseDuration(selected.modelItem?.n, Number(input.n) || 1);
  const prompt = normalizePrompt(input.prompt);
  if (!prompt) throw new Error('请输入图像提示词。');
  const images = await resolveMediaItems(provider, input.images || input.referenceImages || [], 'image', options);
  const body = { channel: selected.channel, model: selected.modelItem.model, prompt, aspectRatio, quality, n };
  if (images.length) body.inputImages = images;
  const raw = await apiRequest(provider, '/generation/create/image', { method: 'POST', body: JSON.stringify(body) }, options);
  const task = raw?.data || {};
  return { taskId: String(task.taskId || '').trim(), raw, model: selected.modelItem.model };
}

async function createVideoTask(provider, input = {}, options = {}) {
  const validation = validateProvider(provider);
  if (!validation.ok) return validation;
  try {
    const config = await loadConfig(provider, options);
    const selected = resolveModelConfig(config, 'video', input.model || input.providerModel);
    const params = input.providerParams && typeof input.providerParams === 'object' ? input.providerParams : {};
    const images = await resolveMediaItems(provider, input.assetImages || input.images || input.referenceImages || [], 'image', options);
    const videos = await resolveMediaItems(provider, input.videos || input.referenceVideos || [], 'video', options);
    const audios = await resolveMediaItems(provider, input.audios || input.referenceAudios || [], 'audio', options);
    const aspectRatio = chooseOption(selected.modelItem?.aspectRatios, params.aspectRatio || input.aspect_ratio || input.ratio, '16:9');
    const quality = chooseOption((selected.modelItem?.qualities || []).map((item) => item?.quality), params.quality || input.resolution, '720p');
    const duration = chooseVideoDuration(selected.modelItem?.duration, input.duration ?? params.duration);
    let mode = String(params.mode || '').trim();
    if (!mode) mode = images.length ? ((params.frameMode === 'firstlast' && images.length === 2) ? 'frames2video' : 'image2video') : 'text2video';
    if (!(selected.modelItem?.modes || []).includes(mode)) throw new Error(`模型 ${selected.modelItem.model} 不支持 ${mode} 模式。`);
    if (mode === 'text2video' && images.length) throw new Error('文生视频模式不能提交参考图片。');
    if (mode === 'image2video' && !images.length) throw new Error('全能参考模式至少需要 1 张参考图片。');
    if (mode === 'frames2video' && images.length !== 2) throw new Error('首尾帧模式必须恰好提交 2 张参考图片。');
    const prompt = normalizePrompt(input.prompt);
    if (!prompt) return providerResult(provider, { ok: false, code: 'missing_prompt', error: '请输入视频提示词。' });
    const body = { channel: selected.channel, model: selected.modelItem.model, prompt, aspectRatio, quality, duration, mode };
    if (images.length) body.inputImages = images;
    if (videos.length) body.inputVideos = videos;
    if (audios.length) body.inputAudios = audios;
    const raw = await apiRequest(provider, '/generation/create/video', { method: 'POST', body: JSON.stringify(body) }, options);
    const task = raw?.data || {};
    const taskId = String(task.taskId || '').trim();
    if (!taskId) return providerResult(provider, { ok: false, code: 'missing_task_id', error: 'AIStarsLab 提交后未返回 taskId。', raw });
    return providerResult(provider, { ok: true, kind: 'video', code: 'submitted', status: 'queued', taskId, model: selected.modelItem.model, raw, videoUrls: [] });
  } catch (e) {
    return providerResult(provider, { ok: false, code: e?.name === 'AbortError' ? 'timeout' : 'request_failed', error: e?.message || String(e) });
  }
}

async function queryVideoTask(provider, taskId, options = {}) {
  const validation = validateProvider(provider);
  if (!validation.ok) return validation;
  const id = String(taskId || '').trim();
  if (!id) return providerResult(provider, { ok: false, code: 'missing_task_id', error: '缺少 AIStarsLab taskId。' });
  try {
    const raw = await apiRequest(provider, `/generation/status?taskId=${encodeURIComponent(id)}`, { method: 'GET' }, options);
    const data = raw?.data || {};
    const status = statusFromValue(data.status);
    const outputs = outputUrlsFromData(data);
    if (status === 'completed') {
      return providerResult(provider, { ok: true, kind: 'video', code: 'completed', status, taskId: id, progress: data.progress, videoUrls: outputs, raw });
    }
    if (status === 'failed') {
      return providerResult(provider, { ok: false, code: 'task_failed', status, taskId: id, error: String(data.errorMessage || data.errorCode || 'AIStarsLab 视频任务失败。'), raw });
    }
    return providerResult(provider, { ok: true, kind: 'video', code: 'processing', status, taskId: id, progress: data.progress, videoUrls: [], raw });
  } catch (e) {
    return providerResult(provider, { ok: false, code: e?.name === 'AbortError' ? 'timeout' : 'network_error', status: 'processing', taskId: id, error: e?.message || String(e) });
  }
}

async function waitForTask(provider, taskId, kind, options = {}) {
  const deadline = Date.now() + (Number(options.timeoutMs) || DEFAULT_TIMEOUT_MS);
  while (Date.now() < deadline) {
    const result = await queryImageTask(provider, taskId, { ...options, timeoutMs: Math.min(30000, deadline - Date.now()) });
    if (result.status === 'completed') {
      return { raw: result.raw, outputs: result.imageUrls };
    }
    if (result.status === 'failed') throw new Error(result.error);
    await new Promise((resolve) => setTimeout(resolve, options.pollIntervalMs ?? POLL_INTERVAL_MS));
  }
  throw new Error('AIStarsLab 任务查询超时。');
}

async function queryImageTask(provider, taskId, options = {}) {
  const validation = validateProvider(provider);
  if (!validation.ok) return { ...validation, status: 'failed', taskId };
  if (!String(taskId || '').trim()) return providerResult(provider, { ok: false, status: 'failed', code: 'missing_task_id', error: '缺少图片任务 ID。' });
  try {
    const raw = await apiRequest(provider, `/generation/status?taskId=${encodeURIComponent(taskId)}`, { method: 'GET' }, { ...options, timeoutMs: Number(options.timeoutMs) || 30000 });
    const data = raw?.data || {};
    const status = statusFromValue(data.status);
    if (status === 'failed') return providerResult(provider, { ok: false, status, taskId, code: 'task_failed', error: String(data.errorMessage || data.errorCode || 'AIStarsLab 任务失败。') });
    const outputs = status === 'completed' ? outputUrlsFromData(data) : [];
    return providerResult(provider, {
      ok: true, taskId, status: outputs.length ? 'completed' : 'processing',
      code: outputs.length ? 'completed' : 'processing', progress: data.progress,
      imageUrls: outputs, raw,
    });
  } catch (e) {
    const retryable = e.retryable !== false;
    return providerResult(provider, { ok: false, taskId, status: retryable ? 'processing' : 'failed', code: retryable ? 'network_error' : 'request_failed', error: e?.message || String(e) });
  }
}

async function generateImage(provider, input = {}, options = {}) {
  let created;
  try {
    created = await createImageTask(provider, input, options);
    if (!created.taskId) return providerResult(provider, { ok: false, code: 'missing_task_id', error: 'AIStarsLab 图片提交后未返回 taskId。', raw: created.raw });
    const completed = await waitForTask(provider, created.taskId, 'image', options);
    return providerResult(provider, { ok: true, kind: 'image', code: 'completed', taskId: created.taskId, model: created.model, imageUrls: completed.outputs, raw: completed.raw });
  } catch (e) {
    return providerResult(provider, { ok: false, taskId: created?.taskId, code: e?.name === 'AbortError' ? 'timeout' : 'request_failed', error: e?.message || String(e) });
  }
}

async function generateVideo(provider, input = {}, options = {}) {
  const created = await createVideoTask(provider, input, options);
  if (!created.ok) return created;
  try {
    const completed = await waitForTask(provider, created.taskId, 'video', options);
    return providerResult(provider, { ok: true, kind: 'video', code: 'completed', status: 'completed', taskId: created.taskId, model: created.model, videoUrls: completed.outputs, raw: completed.raw });
  } catch (e) {
    return providerResult(provider, { ok: false, code: 'task_failed', status: 'failed', taskId: created.taskId, error: e?.message || String(e) });
  }
}

async function testProvider(provider, options = {}) {
  const validation = validateProvider(provider);
  if (!validation.ok) return validation;
  if (options.dryRun) return providerResult(provider, { ok: true, code: 'dry_run_ok', message: '配置格式可用，已跳过网络请求。' });
  try {
    const config = await loadConfig(provider, options);
    const imageModels = configModelOptions(config, 'image');
    const videoModels = configModelOptions(config, 'video');
    return providerResult(provider, {
      ok: true,
      code: 'connected',
      message: `连接成功，已发现 ${imageModels.length} 个图片模型、${videoModels.length} 个视频模型。`,
      imageModels,
      videoModels,
    });
  } catch (e) {
    return providerResult(provider, { ok: false, code: e?.name === 'AbortError' ? 'timeout' : 'network_error', error: e?.message || 'AIStarsLab 连接失败。' });
  }
}

module.exports = {
  createImageTask,
  queryImageTask,
  createVideoTask,
  generateImage,
  generateVideo,
  queryVideoTask,
  testProvider,
};
