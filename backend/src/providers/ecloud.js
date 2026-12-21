const path = require('path');
const { mimeFromPath, resolveUploadSource } = require('../cloudUploads/uploader');
const { getPreSignedUrl, uploadVolcengineTosAsset } = require('./volcengineTos');

const DEFAULT_BASE_URL = 'https://zhenze-huhehaote.cmecloud.cn/api/v3';
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_POLL_INTERVAL_MS = 10000;
const DEFAULT_POLL_TIMEOUT_MS = 60 * 60 * 1000;
const DEFAULT_MODEL = 'doubao-seedance-2.0';
const MIN_DURATION_SECONDS = 4;
const MAX_DURATION_SECONDS = 60;

function cleanBaseUrl(value) {
  return String(value || DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
}

function validateProvider(provider) {
  const baseUrl = cleanBaseUrl(provider?.baseUrl);
  if (!baseUrl) return { ok: false, code: 'missing_base_url', error: '请先填写移动云 Seedance Base URL。' };
  if (!String(provider?.apiKey || '').trim()) {
    return { ok: false, code: 'missing_api_key', error: '请先在 API 设置中填写移动云 Seedance API Key。' };
  }
  return { ok: true, baseUrl };
}

function selectedModel(provider, input = {}) {
  const models = Array.isArray(provider?.videoModels) ? provider.videoModels : [];
  const model = String(
    input.providerModel || input.model || provider?.defaults?.videoModel || models[0] || DEFAULT_MODEL,
  ).trim();
  if (!model) throw new Error('移动云 Seedance 模型 ID 不能为空。');
  if (model.length > 240 || /[\x00-\x1f\x7f]/.test(model)) throw new Error('移动云 Seedance 模型 ID 不合法。');
  return model;
}

function bearerHeaders(provider) {
  return {
    Accept: 'application/json',
    Authorization: `Bearer ${String(provider.apiKey || '').trim().replace(/^Bearer\s+/i, '')}`,
    'Content-Type': 'application/json',
  };
}

async function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Number(options.timeoutMs) || DEFAULT_TIMEOUT_MS);
  const fetchImpl = options.fetchImpl || fetch;
  const { timeoutMs, fetchImpl: _fetchImpl, ...fetchOptions } = options;
  try {
    return await fetchImpl(url, { ...fetchOptions, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

async function responseJson(res) {
  const text = await res.text();
  if (!text) return {};
  try { return JSON.parse(text); } catch { return { message: text }; }
}

function errorText(raw, fallback) {
  const value = raw?.error?.message || raw?.error || raw?.message || raw?.msg || raw?.data?.message;
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function endpoint(baseUrl, taskId = '') {
  const base = cleanBaseUrl(baseUrl);
  const tasksPath = base.endsWith('/contents/generations/tasks')
    ? base
    : `${base}/contents/generations/tasks`;
  return taskId ? `${tasksPath}/${encodeURIComponent(String(taskId).trim())}` : tasksPath;
}

function mediaValue(item, nestedKey) {
  if (typeof item === 'string') return item.trim();
  if (!item || typeof item !== 'object') return '';
  const nested = item[nestedKey];
  return String(
    item.url || item.value || item.src ||
    (typeof nested === 'string' ? nested : nested?.url) || '',
  ).trim();
}

function mediaTitle(item, fallback = 'ecloud-reference') {
  if (typeof item === 'string') return fallback;
  return String(item?.title || item?.name || item?.filename || item?.label || fallback).trim() || fallback;
}

function isPrivateRemoteHost(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === '::1' || host === '0:0:0:0:0:0:0:1') return true;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const parts = ipv4.slice(1).map(Number);
    if (parts.some((part) => part < 0 || part > 255)) return true;
    const [a, b] = parts;
    return a === 10
      || a === 127
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || a === 0;
  }
  if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) return true;
  return false;
}

function isPublicUrl(value) {
  const text = String(value || '').trim();
  try {
    const parsed = new URL(text);
    return /^https?:$/.test(parsed.protocol) && !isPrivateRemoteHost(parsed.hostname);
  } catch {
    return false;
  }
}

function assertPublicUrl(value, label) {
  if (isPublicUrl(value)) return;
  throw new Error(`${label}必须是可公网访问的 http(s) URL；移动云 Seedance 不支持直接提交本地路径、Base64 或 asset://。`);
}

function findVolcengineTosProvider(options = {}) {
  if (options.volcengineProvider?.protocol === 'volcengine') return options.volcengineProvider;
  const providers = Array.isArray(options.providers) ? options.providers : [];
  return providers.find((item) => item?.id === 'volcengine' && item?.protocol === 'volcengine')
    || providers.find((item) => item?.protocol === 'volcengine')
    || null;
}

function uploadConfigError() {
  return '移动云参考素材包含本地文件或 Base64，需要先自动上传到火山 TOS。请在 API 设置里配置“火山引擎”的 TOS 桶、Access Key ID 和 Secret Access Key。';
}

async function uploadReferenceToVolcengineTos(source, kind, item, options = {}) {
  const volcProvider = findVolcengineTosProvider(options);
  if (!volcProvider?.volcengineConfig?.accessKeyId || !volcProvider?.volcengineConfig?.secretAccessKey) {
    throw new Error(uploadConfigError());
  }
  let filePath = '';
  try {
    filePath = await (options.resolveUploadSourceImpl || resolveUploadSource)(source);
  } catch (e) {
    throw new Error(`移动云参考素材上传前读取失败：${e?.message || e}`);
  }
  const contentType = (options.mimeFromPathImpl || mimeFromPath)(filePath);
  let uploaded;
  try {
    uploaded = await (options.uploadVolcengineTosImpl || uploadVolcengineTosAsset)(volcProvider, {
      filePath,
      contentType,
      kind,
      title: mediaTitle(item, path.basename(filePath) || `${kind}-reference`),
    });
  } catch (e) {
    throw new Error(`移动云参考素材上传火山 TOS 失败：${e?.message || e}`);
  }
  if (!uploaded?.key) throw new Error('移动云参考素材上传火山 TOS 成功，但没有返回对象 key。');
  const publicUrl = (options.getVolcenginePreSignedUrlImpl || getPreSignedUrl)(volcProvider, uploaded.key, { expires: 604800 });
  return {
    url: publicUrl,
    uploaded: {
      kind,
      source,
      url: publicUrl,
      tosKey: uploaded.key,
      filename: uploaded.filename || path.basename(filePath),
      size: uploaded.size,
      mime: uploaded.mime || contentType,
    },
  };
}

async function resolveReferenceItems(items, kind, nestedKey, options = {}) {
  const out = [];
  const uploadedReferenceUrls = [];
  for (const item of Array.isArray(items) ? items : []) {
    const source = mediaValue(item, nestedKey);
    if (!source) continue;
    if (isPublicUrl(source)) {
      out.push(item);
      continue;
    }
    const uploaded = await uploadReferenceToVolcengineTos(source, kind, item, options);
    uploadedReferenceUrls.push(uploaded.uploaded);
    out.push(typeof item === 'string' ? uploaded.url : { ...item, url: uploaded.url });
  }
  return { items: out, uploadedReferenceUrls };
}

async function resolveInputReferences(input = {}, options = {}) {
  const images = await resolveReferenceItems(input.images, 'image', 'image_url', options);
  const videos = await resolveReferenceItems(input.videos, 'video', 'video_url', options);
  const audios = await resolveReferenceItems(input.audios, 'audio', 'audio_url', options);
  return {
    input: {
      ...input,
      images: images.items,
      videos: videos.items,
      audios: audios.items,
    },
    uploadedReferenceUrls: [
      ...images.uploadedReferenceUrls,
      ...videos.uploadedReferenceUrls,
      ...audios.uploadedReferenceUrls,
    ],
  };
}

function contentFromInput(input = {}, options = {}) {
  const prompt = String(input.prompt || '').trim();
  if (!prompt) throw new Error('请输入视频提示词。');
  const content = [{ type: 'text', text: prompt }];

  for (const item of Array.isArray(input.images) ? input.images : []) {
    const url = mediaValue(item, 'image_url');
    if (!url) continue;
    assertPublicUrl(url, '参考图片');
    content.push({
      type: 'image_url',
      image_url: { url },
      role: options.forceReferenceImageRole ? 'reference_image' : String(item?.role || item?.mediaRole || 'reference_image'),
    });
  }
  for (const item of Array.isArray(input.videos) ? input.videos : []) {
    const url = mediaValue(item, 'video_url');
    if (!url) continue;
    assertPublicUrl(url, '参考视频');
    content.push({
      type: 'video_url',
      video_url: { url },
      role: String(item?.role || item?.mediaRole || 'reference_video'),
    });
  }
  for (const item of Array.isArray(input.audios) ? input.audios : []) {
    const url = mediaValue(item, 'audio_url');
    if (!url) continue;
    assertPublicUrl(url, '参考音频');
    content.push({
      type: 'audio_url',
      audio_url: { url },
      role: String(item?.role || item?.mediaRole || 'reference_audio'),
    });
  }
  return content;
}

function durationSeconds(value) {
  if (value == null || value === '') return null;
  const match = String(value).trim().match(/^-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const n = Number(match[0]);
  return Number.isFinite(n) ? n : null;
}

function hasReferenceInput(input = {}) {
  return (Array.isArray(input.images) && input.images.length > 0)
    || (Array.isArray(input.videos) && input.videos.length > 0)
    || (Array.isArray(input.audios) && input.audios.length > 0);
}

function hasReferenceContent(body = {}) {
  return (Array.isArray(body.content) ? body.content : []).some((item) => (
    item?.type === 'image_url' || item?.type === 'video_url' || item?.type === 'audio_url'
  ));
}

function isInvalidReferenceDurationError(raw) {
  const text = errorText(raw, '');
  return /duration/i.test(text) && /not valid|invalid|不合法|无效/i.test(text);
}

function normalizeDuration(input = {}) {
  const value = input.duration;
  const duration = durationSeconds(value);
  if (duration == null) return null;
  if (duration === -1) return -1;
  if (duration < MIN_DURATION_SECONDS) return MIN_DURATION_SECONDS;
  if (duration > MAX_DURATION_SECONDS) return MAX_DURATION_SECONDS;
  return Math.round(duration);
}

function submitBody(provider, input = {}) {
  const params = input.providerParams && typeof input.providerParams === 'object' ? input.providerParams : {};
  const body = {
    model: selectedModel(provider, input),
    content: contentFromInput(input, { forceReferenceImageRole: true }),
  };
  const ratio = input.ratio || input.aspect_ratio;
  if (ratio) body.ratio = String(ratio);
  const duration = normalizeDuration(input);
  if (duration != null) body.duration = duration;
  if (params.generate_audio != null) body.generate_audio = params.generate_audio !== false;
  if (params.watermark != null) body.watermark = params.watermark === true;
  return body;
}

function taskIdFrom(raw) {
  return String(raw?.id || raw?.task_id || raw?.taskId || raw?.data?.id || raw?.data?.task_id || '').trim();
}

function normalizeStatus(raw) {
  const value = String(raw?.status || raw?.data?.status || '').trim().toLowerCase();
  if (['succeeded', 'success', 'completed', 'done'].includes(value)) return 'completed';
  if (['failed', 'failure', 'error', 'cancelled', 'canceled'].includes(value)) return 'failed';
  if (['running', 'processing', 'in_progress'].includes(value)) return 'processing';
  return value || 'pending';
}

function collectVideoUrls(raw) {
  const out = [];
  const seen = new Set();
  const push = (value) => {
    if (Array.isArray(value)) {
      for (const item of value) push(item);
      return;
    }
    if (value && typeof value === 'object') {
      push(value.video_url);
      push(value.videoUrl);
      push(value.url);
      push(value.output_url);
      push(value.outputUrl);
      push(value.download_url);
      push(value.downloadUrl);
      return;
    }
    const text = String(value || '').trim();
    if (!/^https?:\/\//i.test(text) && !/^data:video\//i.test(text)) return;
    if (seen.has(text)) return;
    seen.add(text);
    out.push(text);
  };
  push(raw?.content);
  push(raw?.video_url);
  push(raw?.videoUrl);
  push(raw?.output_url);
  push(raw?.outputUrl);
  push(raw?.download_url);
  push(raw?.downloadUrl);
  push(raw?.result);
  push(raw?.results);
  push(raw?.outputs);
  push(raw?.data?.content);
  push(raw?.data?.video_url);
  push(raw?.data?.videoUrl);
  push(raw?.data?.output_url);
  push(raw?.data?.outputUrl);
  push(raw?.data?.download_url);
  push(raw?.data?.downloadUrl);
  push(raw?.data?.result);
  push(raw?.data?.results);
  push(raw?.data?.outputs);
  return out;
}

function lastFrameUrlFrom(raw) {
  return String(
    raw?.content?.last_frame_url
    || raw?.content?.lastFrameUrl
    || raw?.last_frame_url
    || raw?.lastFrameUrl
    || raw?.data?.content?.last_frame_url
    || raw?.data?.content?.lastFrameUrl
    || raw?.data?.last_frame_url
    || raw?.data?.lastFrameUrl
    || '',
  ).trim();
}

async function createVideoTask(provider, input = {}, options = {}) {
  const validation = validateProvider(provider);
  if (!validation.ok) return validation;
  let body;
  let uploadedReferenceUrls = [];
  try {
    const resolved = await resolveInputReferences(input, options);
    uploadedReferenceUrls = resolved.uploadedReferenceUrls;
    body = submitBody(provider, resolved.input);
  } catch (e) {
    return { ok: false, code: 'invalid_request', providerId: provider?.id || '', protocol: 'ecloud', error: e.message };
  }

  try {
    const submitOnce = async (requestBody) => {
      const res = await fetchWithTimeout(endpoint(validation.baseUrl), {
        method: 'POST',
        headers: bearerHeaders(provider),
        body: JSON.stringify(requestBody),
        timeoutMs: options.timeoutMs,
        fetchImpl: options.fetchImpl,
      });
      return { res, raw: await responseJson(res) };
    };

    let { res, raw } = await submitOnce(body);
    let durationOmittedForReference = false;
    if (!res.ok && body.duration != null && body.duration <= 15 && hasReferenceContent(body) && isInvalidReferenceDurationError(raw)) {
      const retryBody = { ...body };
      delete retryBody.duration;
      const retried = await submitOnce(retryBody);
      res = retried.res;
      raw = retried.raw;
      body = retryBody;
      durationOmittedForReference = true;
    }

    if (!res.ok) {
      return {
        ok: false,
        code: 'http_error',
        providerId: provider.id,
        protocol: 'ecloud',
        error: `移动云 Seedance 提交失败：HTTP ${res.status} ${errorText(raw, '')}`.trim(),
        raw,
      };
    }
    const taskId = taskIdFrom(raw);
    if (!taskId) return { ok: false, code: 'missing_task_id', providerId: provider.id, protocol: 'ecloud', error: '移动云没有返回视频任务 ID。', raw };
    return { ok: true, kind: 'video', code: 'submitted', providerId: provider.id, protocol: 'ecloud', model: body.model, taskId, uploadedReferenceUrls, durationOmittedForReference, raw };
  } catch (e) {
    return {
      ok: false,
      code: e?.name === 'AbortError' ? 'timeout' : 'network_error',
      providerId: provider?.id || '',
      protocol: 'ecloud',
      error: e?.name === 'AbortError' ? '移动云 Seedance 提交超时。' : (e?.message || '移动云 Seedance 提交失败。'),
    };
  }
}

async function queryVideoTask(provider, taskId, options = {}) {
  const validation = validateProvider(provider);
  if (!validation.ok) return validation;
  const id = String(taskId || '').trim();
  if (!id) return { ok: false, code: 'missing_task_id', error: 'taskId required' };
  try {
    const res = await fetchWithTimeout(endpoint(validation.baseUrl, id), {
      method: 'GET',
      headers: bearerHeaders(provider),
      timeoutMs: options.timeoutMs,
      fetchImpl: options.fetchImpl,
    });
    const raw = await responseJson(res);
    if (!res.ok) {
      return { ok: false, code: 'http_error', providerId: provider.id, protocol: 'ecloud', error: `移动云 Seedance 查询失败：HTTP ${res.status} ${errorText(raw, '')}`.trim(), raw };
    }
    const status = normalizeStatus(raw);
    const videoUrls = status === 'completed' ? collectVideoUrls(raw) : [];
    const lastFrameUrl = lastFrameUrlFrom(raw);
    if (status === 'failed') {
      return { ok: false, code: 'task_failed', status, providerId: provider.id, protocol: 'ecloud', error: errorText(raw, '移动云视频任务失败。'), raw };
    }
    return { ok: true, kind: 'video', code: status, status, providerId: provider.id, protocol: 'ecloud', taskId: id, videoUrls, lastFrameUrl, raw };
  } catch (e) {
    return {
      ok: false,
      code: e?.name === 'AbortError' ? 'timeout' : 'network_error',
      status: 'processing',
      providerId: provider?.id || '',
      protocol: 'ecloud',
      error: e?.name === 'AbortError' ? '移动云 Seedance 查询超时。' : (e?.message || '移动云 Seedance 查询失败。'),
    };
  }
}

async function generateVideo(provider, input = {}, options = {}) {
  const submitted = await createVideoTask(provider, input, options);
  if (!submitted.ok || !submitted.taskId) return submitted;
  const startedAt = Date.now();
  const timeoutMs = Math.max(DEFAULT_POLL_TIMEOUT_MS, Number(options.timeoutMs) || 0);
  const pollIntervalMs = Math.max(2000, Number(options.pollIntervalMs) || DEFAULT_POLL_INTERVAL_MS);
  while (Date.now() - startedAt <= timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    const result = await queryVideoTask(provider, submitted.taskId, options);
    if (result.code === 'task_failed') return result;
    if (result.ok && result.status === 'completed') return { ...result, model: submitted.model, uploadedReferenceUrls: submitted.uploadedReferenceUrls };
    if (!result.ok && !['network_error', 'timeout'].includes(result.code)) return result;
  }
  return { ok: false, code: 'timeout', providerId: provider.id, protocol: 'ecloud', taskId: submitted.taskId, error: '移动云 Seedance 视频生成轮询超时。' };
}

async function testProvider(provider, options = {}) {
  const validation = validateProvider(provider);
  if (!validation.ok) return validation;
  if (options.dryRun) return { ok: true, code: 'dry_run_ok', providerId: provider.id, protocol: 'ecloud', message: '移动云配置格式可用。' };
  try {
    const res = await fetchWithTimeout(endpoint(validation.baseUrl), {
      method: 'GET',
      headers: bearerHeaders(provider),
      timeoutMs: options.timeoutMs,
      fetchImpl: options.fetchImpl,
    });
    const raw = await responseJson(res);
    if (!res.ok) return { ok: false, code: 'http_error', providerId: provider.id, protocol: 'ecloud', error: `移动云连接测试失败：HTTP ${res.status} ${errorText(raw, '')}`.trim(), raw };
    return { ok: true, code: 'connected', providerId: provider.id, protocol: 'ecloud', message: '移动云 Seedance 连接成功。', raw };
  } catch (e) {
    return { ok: false, code: e?.name === 'AbortError' ? 'timeout' : 'network_error', providerId: provider?.id || '', protocol: 'ecloud', error: e?.name === 'AbortError' ? '移动云连接测试超时。' : (e?.message || '移动云连接测试失败。') };
  }
}

module.exports = {
  collectVideoUrls,
  contentFromInput,
  createVideoTask,
  generateVideo,
  normalizeStatus,
  queryVideoTask,
  resolveInputReferences,
  submitBody,
  testProvider,
  validateProvider,
};
