const openaiCompatible = require('./openaiCompatible');
const { resolveMediaRef } = require('./mediaResolver');
const sharp = require('sharp');

const GENERATION_TIMEOUT_MS = 60 * 60 * 1000;
const XIXIAPI_BASE_URL = 'https://xixiapi.com';
const XIXIAPI_MAX_PROMPT_CHARACTERS = 5000;

// xixiapi 中转站: POST /v1/videos (创建), GET /v1/videos/{task_id} (查询), GET /v1/videos/{task_id}/content (下载)

const IN_PROGRESS_STATUSES = new Set([
  'queued', 'pending', 'submitted', 'processing', 'running', 'in_progress', 'IN_PROGRESS',
  'unknown',
]);
const SUCCESS_STATUSES = new Set([
  'completed', 'succeeded', 'success', 'SUCCESS', 'done',
]);
const FAILURE_STATUSES = new Set([
  'failed', 'failure', 'FAILURE', 'error', 'rejected', 'cancelled', 'canceled',
]);

const RESULT_URL_KEYS = new Set([
  'result_url', 'video_url', 'url', 'content_url', 'download_url',
  'stable_video_url', 'final_video_url', 'output_url', 'file_url',
  'resultUrl', 'videoUrl', 'contentUrl', 'downloadUrl', 'outputUrl',
  'fileUrl', 'stableVideoUrl', 'finalVideoUrl', 'preview_url',
  'previewUrl', 'local_preview_url', 'localPreviewUrl', 'content',
  'output', 'result',
]);
const RESULT_URL_ARRAY_KEYS = new Set([
  'video_urls', 'videoUrls', 'result_urls', 'resultUrls', 'urls',
  'outputs', 'results',
]);

const TASK_ID_KEYS = ['task_id', 'id', 'request_id', 'video_id'];

function generationTimeoutMs(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return GENERATION_TIMEOUT_MS;
  return Math.max(GENERATION_TIMEOUT_MS, Math.round(n));
}

function cleanBaseUrl(value) {
  return String(value || '').trim().replace(/\/+$/, '') || XIXIAPI_BASE_URL;
}

function cleanApiKey(value) {
  return String(value || '').trim().replace(/^Bearer\s+/i, '').trim();
}

function validateProvider(provider) {
  const baseUrl = cleanBaseUrl(provider?.baseUrl);
  if (!baseUrl) {
    return { ok: false, code: 'missing_base_url', error: '请先填写 xixiapi Base URL。' };
  }
  const apiKey = cleanApiKey(provider?.apiKey);
  if (!apiKey) {
    return { ok: false, code: 'missing_api_key', error: '请先填写 xixiapi API Key。' };
  }
  return { ok: true, baseUrl, apiKey };
}

function bearerHeaders(provider) {
  return {
    Accept: 'application/json',
    Authorization: `Bearer ${cleanApiKey(provider?.apiKey)}`,
    'Content-Type': 'application/json',
  };
}

function uploadHeaders(provider) {
  return {
    Accept: 'application/json',
    Authorization: `Bearer ${cleanApiKey(provider?.apiKey)}`,
  };
}

function selectedModel(requested, models, fallback) {
  const fromList = Array.isArray(models) ? models.find((item) => String(item || '').trim()) : '';
  const model = String(requested || fromList || fallback || '').trim();
  if (!model) throw new Error('模型名称不能为空。');
  if (model.length > 240 || /[\x00-\x1f\x7f]/.test(model)) throw new Error('模型名称不合法。');
  return model;
}

function extractTaskId(raw) {
  if (!raw) return '';
  for (const key of TASK_ID_KEYS) {
    const value = raw[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  const data = raw?.data;
  if (data && typeof data === 'object') return extractTaskId(data);
  return '';
}

function extractStatus(raw) {
  const data = raw?.data && typeof raw.data === 'object' ? raw.data : raw;
  return String(data?.status || data?.task_status || raw?.status || raw?.task_status || '').trim().toLowerCase();
}

function normalizeResultUrl(value, provider) {
  const text = String(value || '').trim();
  if (!text) return '';
  if (/^https?:\/\//i.test(text)) return text;
  if (text.startsWith('/')) return `${cleanBaseUrl(provider?.baseUrl)}${text}`;
  return '';
}

function extractResultUrl(raw, provider, depth = 0) {
  if (!raw || depth > 6) return '';
  if (typeof raw === 'string') return normalizeResultUrl(raw, provider);
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const found = extractResultUrl(item, provider, depth + 1);
      if (found) return found;
    }
    return '';
  }
  if (typeof raw !== 'object') return '';
  for (const key of RESULT_URL_ARRAY_KEYS) {
    const found = extractResultUrl(raw[key], provider, depth + 1);
    if (found) return found;
  }
  for (const key of RESULT_URL_KEYS) {
    const found = normalizeResultUrl(raw[key], provider);
    if (found) return found;
  }
  for (const value of Object.values(raw)) {
    const found = extractResultUrl(value, provider, depth + 1);
    if (found) return found;
  }
  return '';
}

function xixiapiErrorMessage(raw) {
  const message = String(
    raw?.error?.message ||
    raw?.message ||
    raw?.detail ||
    raw?.error ||
    '',
  ).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  if (message) return message.slice(0, 300);
  return '';
}

function networkErrorMessage(error, fallback = 'xixiapi 调用失败。') {
  const parts = [];
  const append = (value) => {
    const text = String(value || '').trim();
    if (text && !parts.includes(text)) parts.push(text);
  };
  append(error?.message);
  append(error?.cause?.message);
  append(error?.cause?.code);
  append(error?.cause?.errno);
  const message = parts.join('：');
  return message || fallback;
}

function requestBodySizeLabel(bodyText) {
  const bytes = Buffer.byteLength(String(bodyText || ''), 'utf8');
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isSeedance25Model(model) {
  return /seedance[-_.\s]*2[-_.\s]*5/i.test(String(model || ''));
}

function isSeedanceVideoModel(model) {
  return /seedance/i.test(String(model || ''));
}

function isGrokVideoModel(model) {
  return /grok|imagine[-_.\s]*1\.?5/i.test(String(model || ''));
}

function seedanceModelGroup(model) {
  if (isGrokVideoModel(model)) return 'grok';
  return isSeedance25Model(model) ? 'seedance2.5' : 'seedance2.0';
}

function normalizeVideoPrompt(value) {
  const prompt = String(value || '').trim();
  const characters = Array.from(prompt);
  if (characters.length <= XIXIAPI_MAX_PROMPT_CHARACTERS) {
    return { prompt, originalLength: characters.length, truncated: false };
  }
  return {
    prompt: characters.slice(0, XIXIAPI_MAX_PROMPT_CHARACTERS).join(''),
    originalLength: characters.length,
    truncated: true,
  };
}

function xixiapiVideoDuration(value) {
  const n = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n)) return 5;
  if (n === -1) return -1;
  return Math.max(1, Math.min(60, n));
}

function xixiapiRequestDuration(model, value) {
  let duration = xixiapiVideoDuration(value);
  if (duration === -1) duration = 5;
  if (
    !isSeedanceVideoModel(model)
    &&
    /seedance2\.0-900-2|seedance2\.0-svip-900-720p/i.test(String(model || ''))
  ) {
    duration = Math.max(5, Math.min(15, duration));
  }
  return duration;
}

function xixiapiSizeFromRatio(value) {
  const ratio = String(value || '').trim();
  if (ratio === '9:16') return '720x1280';
  if (ratio === '1:1') return '1024x1024';
  return '1280x720';
}

function seedanceSubmitFallbackModel(provider, currentModel) {
  const current = String(currentModel || '').trim();
  const candidates = [];
  const append = (value) => {
    const model = String(value || '').trim();
    if (!model || model === current || !isSeedanceVideoModel(model) || candidates.includes(model)) return;
    candidates.push(model);
  };
  for (const model of Array.isArray(provider?.videoModels) ? provider.videoModels : []) append(model);
  append(provider?.defaults?.videoModel);
  return candidates.sort((a, b) => {
    const score = (value) => {
      const text = String(value || '').toLowerCase();
      if (/720p.*8.*14|8.*14.*720p/.test(text)) return 0;
      if (text.includes('720p')) return 1;
      if (text.includes('2.5') || text.includes('2-5')) return 2;
      return 3;
    };
    return score(a) - score(b);
  })[0] || '';
}

function shouldRetrySeedanceSubmit(res, raw) {
  if (!res || res.ok || res.status !== 400) return false;
  const text = `${xixiapiErrorMessage(raw)} ${JSON.stringify(raw || {})}`.toLowerCase();
  return text.includes('prompt is required')
    || text.includes('invalid request body')
    || text.includes('fail_to_fetch_task');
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

function xixiapiContentUrl(provider, taskId) {
  return `${cleanBaseUrl(provider?.baseUrl)}/v1/videos/${encodeURIComponent(taskId)}/content`;
}

function isProtectedContentUrl(url, provider, taskId) {
  const text = String(url || '').trim();
  if (!text) return false;
  try {
    const target = new URL(text);
    const content = new URL(xixiapiContentUrl(provider, taskId));
    return target.origin === content.origin && target.pathname === content.pathname;
  } catch {
    return false;
  }
}

async function extractVideoFromContentResponse(provider, taskId, options = {}) {
  const contentRes = await openaiCompatible.fetchWithTimeout(
    xixiapiContentUrl(provider, taskId),
    {
      method: 'GET',
      headers: bearerHeaders(provider),
      timeoutMs: generationTimeoutMs(options.timeoutMs),
      fetchImpl: options.fetchImpl,
      redirect: 'follow',
    },
  );
  if (!contentRes.ok) return null;

  const contentType = String(
    typeof contentRes.headers?.get === 'function' ? contentRes.headers.get('content-type') : '',
  ).toLowerCase();
  if (contentType.includes('application/json') || contentType.includes('text/json')) {
    const raw = await responseJson(contentRes);
    const videoUrl = extractResultUrl(raw, provider);
    if (videoUrl && !isProtectedContentUrl(videoUrl, provider, taskId)) {
      return { raw, videoUrls: [videoUrl] };
    }
    return null;
  }

  const buffer = Buffer.from(await contentRes.arrayBuffer());
  if (!buffer.length) return null;
  const mime = contentType.split(';')[0].trim();
  const videoMime = mime && (mime.startsWith('video/') || mime === 'application/octet-stream')
    ? mime
    : 'video/mp4';
  return {
    raw: { contentDownloaded: true, contentType: videoMime, bytes: buffer.length },
    videoUrls: [`data:${videoMime};base64,${buffer.toString('base64')}`],
  };
}

function dataUrlFileName(dataUrl, mediaType) {
  const mime = String(dataUrl || '').match(/^data:([^;,]+)/i)?.[1]?.toLowerCase() || '';
  const extByMime = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'audio/mpeg': 'mp3',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/mp4': 'm4a',
    'video/mp4': 'mp4',
    'video/quicktime': 'mov',
    'video/webm': 'webm',
  };
  return `reference-${Date.now()}.${extByMime[mime] || (mediaType === 'image' ? 'png' : mediaType === 'audio' ? 'mp3' : 'mp4')}`;
}

async function prepareInlineReference(dataUrl, mediaType) {
  if (mediaType !== 'image') return dataUrl;
  const match = String(dataUrl || '').match(/^data:([^;,]+);base64,(.+)$/is);
  if (!match) throw new Error('图片无法转换为完整 data URL。');
  try {
    const output = await sharp(Buffer.from(match[2], 'base64'))
      .rotate()
      .resize({ width: 1080, height: 1080, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 90 })
      .toBuffer();
    return `data:image/webp;base64,${output.toString('base64')}`;
  } catch (e) {
    throw new Error(`图片压缩到 1080 以内失败：${e?.message || e}`);
  }
}

async function uploadReferenceMedia(provider, dataUrl, mediaType, options = {}) {
  const match = String(dataUrl || '').match(/^data:([^;,]+);base64,(.+)$/is);
  if (!match) throw new Error('本地素材无法转换为可上传文件。');
  const mime = match[1] || 'application/octet-stream';
  const bytes = Buffer.from(match[2], 'base64');
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: mime }), dataUrlFileName(dataUrl, mediaType));
  form.append('type', mediaType);

  const res = await openaiCompatible.fetchWithTimeout(
    `${cleanBaseUrl(provider?.baseUrl)}/api/reference/upload`,
    {
      method: 'POST',
      headers: uploadHeaders(provider),
      body: form,
      timeoutMs: generationTimeoutMs(options.timeoutMs),
      fetchImpl: options.fetchImpl,
    },
  );
  const raw = await responseJson(res);
  if (!res.ok) {
    const error = new Error();
    error.status = res.status;
    if (res.status === 413) {
      error.message = `xixiapi 素材上传失败：HTTP 413，${mediaType === 'image' ? '图片' : mediaType === 'audio' ? '音频' : '视频'}文件过大，请先压缩素材。`;
      throw error;
    }
    const message = xixiapiErrorMessage(raw);
    error.message = `xixiapi 素材上传失败：HTTP ${res.status}${message ? `，${message}` : ''}`;
    throw error;
  }
  const url = String(raw?.url || raw?.data?.url || '').trim();
  if (!/^https:\/\//i.test(url)) throw new Error('xixiapi 素材上传成功但没有返回 HTTPS URL。');
  return url;
}

async function uploadReferenceFromSource(provider, source, mediaType, options = {}) {
  const validation = validateProvider(provider);
  if (!validation.ok) throw new Error(validation.error);
  const cleanSource = String(source || '').trim();
  const cleanType = String(mediaType || '').trim().toLowerCase();
  if (!cleanSource) throw new Error('缺少参考素材。');
  if (!['image', 'audio', 'video'].includes(cleanType)) throw new Error('unsupported_type');
  if (/^https:\/\/xixiapi\.com\/reference\//i.test(cleanSource)) return cleanSource;
  const resolved = await resolveMediaRef(cleanSource, {
    target: 'data-url',
    baseUrl: options.baseUrl,
  });
  if (resolved.dataUrl) {
    return uploadReferenceMedia(provider, resolved.dataUrl, cleanType, options);
  }
  if (resolved.url && /^https:\/\//i.test(resolved.url)) {
    return resolved.url;
  }
  throw new Error('参考素材不是可上传的本地素材，也不是公网 HTTPS URL。');
}

async function deleteUploadedReferences(provider, urls, options = {}) {
  const cleanUrls = [...new Set((Array.isArray(urls) ? urls : []).filter((url) => /^https:\/\//i.test(String(url || ''))))];
  if (!cleanUrls.length) return;
  try {
    await openaiCompatible.fetchWithTimeout(
      `${cleanBaseUrl(provider?.baseUrl)}/api/reference/delete`,
      {
        method: 'POST',
        headers: bearerHeaders(provider),
        body: JSON.stringify({ urls: cleanUrls }),
        timeoutMs: Math.min(generationTimeoutMs(options.timeoutMs), 30000),
        fetchImpl: options.fetchImpl,
      },
    );
  } catch (e) {
    console.warn('[xixiapi] reference cleanup failed:', e?.message || e);
  }
}

async function resolveMediaItems(provider, refs, mediaType, uploadedUrls, uploadState, options = {}) {
  const out = [];
  const seen = new Set();
  const append = (value) => {
    const cleanValue = String(value || '').trim();
    if (!cleanValue || seen.has(cleanValue)) return;
    seen.add(cleanValue);
    out.push(cleanValue);
  };
  for (const ref of Array.isArray(refs) ? refs : []) {
    const value = typeof ref === 'string'
      ? ref
      : ref?.xixiReferenceUrl || ref?.url || ref?.imageUrl || ref?.videoUrl || ref?.audioUrl || ref?.value;
    if (!value) continue;
    try {
      if (String(value).trim().startsWith('asset://')) {
        append(value);
        continue;
      }
      const resolved = await resolveMediaRef(value, {
        target: 'data-url',
        baseUrl: options.baseUrl,
      });
      if (resolved.url && /^https:\/\//i.test(resolved.url)) {
        append(resolved.url);
        continue;
      }
      if (resolved.dataUrl) {
        if (!uploadState.unavailable) {
          try {
            const uploadedUrl = await uploadReferenceMedia(provider, resolved.dataUrl, mediaType, options);
            uploadedUrls.push(uploadedUrl);
            append(uploadedUrl);
            continue;
          } catch (e) {
            if (e?.status !== 401 && e?.status !== 403) throw e;
            uploadState.unavailable = true;
            console.warn('[xixiapi] reference upload rejected customer API key; falling back to documented data URL fields.');
          }
        }
        append(await prepareInlineReference(resolved.dataUrl, mediaType));
        continue;
      }
      throw new Error('素材既不是公网 HTTPS URL，也无法上传。');
    } catch (e) {
      throw new Error(`${mediaType === 'image' ? '图片' : mediaType === 'audio' ? '音频' : '视频'}参考素材处理失败：${e?.message || e}`);
    }
  }
  return out;
}

async function pollVideoTask(provider, taskId, options = {}) {
  const pollUrl = `${cleanBaseUrl(provider?.baseUrl)}/v1/videos/${encodeURIComponent(taskId)}`;
  const interval = Number(options.pollIntervalMs || 5000);
  const requestedMaxPoll = Math.max(1, Number(options.maxPoll || 600));
  const minMaxPoll = Math.ceil(GENERATION_TIMEOUT_MS / Math.max(1, interval));
  const maxPoll = Math.max(requestedMaxPoll, minMaxPoll);
  let lastRaw = null;

  for (let i = 0; i < maxPoll; i += 1) {
    if (i > 0 && interval > 0) await new Promise((resolve) => setTimeout(resolve, interval));
    let res;
    let raw;
    try {
      res = await openaiCompatible.fetchWithTimeout(pollUrl, {
        method: 'GET',
        headers: bearerHeaders(provider),
        timeoutMs: generationTimeoutMs(options.timeoutMs),
        fetchImpl: options.fetchImpl,
      });
      raw = await responseJson(res);
    } catch (e) {
      lastRaw = { transientNetworkError: networkErrorMessage(e, 'xixiapi 视频任务查询网络波动。') };
      if (i >= maxPoll - 1) throw e;
      console.warn('[xixiapi/video] poll transient error:', lastRaw.transientNetworkError);
      continue;
    }
    lastRaw = raw;
    if (!res.ok) throw new Error(`xixiapi 视频任务查询失败：HTTP ${res.status}`);

    const status = extractStatus(raw);
    if (SUCCESS_STATUSES.has(status)) {
      const videoUrl = extractResultUrl(raw, provider);
      if (videoUrl && !isProtectedContentUrl(videoUrl, provider, taskId)) return { raw, videoUrls: [videoUrl] };
      // Try content download endpoint
      try {
        const contentResult = await extractVideoFromContentResponse(provider, taskId, options);
        if (contentResult?.videoUrls?.length) return contentResult;
      } catch {
        // content download failed, continue polling
      }
      // If we still don't have a URL, throw
      if (i < maxPoll - 3) continue; // give a few more polls
      throw new Error('xixiapi 视频任务完成但未返回视频地址。');
    }

    if (FAILURE_STATUSES.has(status)) {
      const data = raw?.data && typeof raw.data === 'object' ? raw.data : raw;
      throw new Error(data?.message || data?.error?.message || raw?.message || 'xixiapi 视频任务失败。');
    }

    // If not in any known status set and we have a result URL, treat as success
    if (!IN_PROGRESS_STATUSES.has(status)) {
      const videoUrl = extractResultUrl(raw, provider);
      if (videoUrl && !isProtectedContentUrl(videoUrl, provider, taskId)) return { raw, videoUrls: [videoUrl] };
    }
  }

  throw new Error(`xixiapi 视频任务超时：${JSON.stringify(lastRaw || taskId).slice(0, 500)}`);
}

async function createVideoTask(provider, input = {}, options = {}) {
  const validation = validateProvider(provider);
  if (!validation.ok) return validation;

  const normalizedPrompt = normalizeVideoPrompt(input.prompt);
  const prompt = normalizedPrompt.prompt;
  if (!prompt) {
    return { ok: false, code: 'missing_prompt', providerId: provider.id, protocol: 'xixiapi', error: '请输入视频提示词。' };
  }
  if (normalizedPrompt.truncated) {
    console.warn(
      '[xixiapi/video] prompt truncated from %d to %d characters',
      normalizedPrompt.originalLength,
      XIXIAPI_MAX_PROMPT_CHARACTERS,
    );
  }

  let model;
  try {
    model = selectedModel(input.model || input.providerModel, provider.videoModels, provider.defaults?.videoModel || 'seedance2.0');
  } catch (e) {
    return { ok: false, code: 'invalid_model', providerId: provider.id, protocol: 'xixiapi', error: e.message };
  }

  const isUnifiedSeedance = isSeedanceVideoModel(model);
  const isSeedance25 = isUnifiedSeedance || isSeedance25Model(model);
  let imageUrls = [];
  let audioUrls = [];
  let videoUrls = [];
  const uploadedReferenceUrls = [];
  const uploadState = { unavailable: false };
  try {
    const imageInputs = [
      ...(Array.isArray(input.assetImages) ? input.assetImages : []),
      ...(Array.isArray(input.images || input.referenceImages || input.reference_images)
        ? (input.images || input.referenceImages || input.reference_images)
        : []),
    ];
    const videoInputs = isUnifiedSeedance ? [] : (input.videos || input.referenceVideos || input.reference_videos || input.videoUrls || []);
    const audioInputs = isUnifiedSeedance ? [] : (input.audios || input.referenceAudios || input.reference_audios || input.audioUrls || input.audio_urls || []);

    imageUrls = await resolveMediaItems(provider, imageInputs, 'image', uploadedReferenceUrls, uploadState, options);
    videoUrls = await resolveMediaItems(provider, videoInputs, 'video', uploadedReferenceUrls, uploadState, options);
    audioUrls = await resolveMediaItems(provider, audioInputs, 'audio', uploadedReferenceUrls, uploadState, options);
  } catch (e) {
    await deleteUploadedReferences(provider, uploadedReferenceUrls, options);
    return { ok: false, code: 'invalid_reference', providerId: provider.id, protocol: 'xixiapi', error: e?.message || '参考素材解析失败。' };
  }

  const providerParams = input.providerParams && typeof input.providerParams === 'object' ? input.providerParams : {};
  const submitModel = model;
  const body = isUnifiedSeedance ? { model: submitModel, prompt } : {
    group: seedanceModelGroup(model),
    model: submitModel,
    prompt,
  };

  const rawDuration = input.duration ?? providerParams.duration;
  const duration = xixiapiRequestDuration(model, rawDuration);
  body.seconds = String(duration);
  body.duration = isSeedance25 ? duration : String(duration);

  const inputRatio = input.aspect_ratio || input.ratio || providerParams.aspect_ratio || providerParams.ratio;
  if (isUnifiedSeedance) {
    body.size = String(input.size || providerParams.size || '').trim() || xixiapiSizeFromRatio(inputRatio);
  } else if (inputRatio) {
    body.aspect_ratio = String(input.aspect_ratio || input.ratio || providerParams.aspect_ratio || providerParams.ratio);
  }

  let resolution = String(input.resolution || providerParams.resolution || '').trim().toLowerCase();
  if (/seedance2\.0-900-2|seedance2\.0-svip-900-720p/i.test(model)) resolution = '720p';
  if (isUnifiedSeedance && !/^(480p|720p)$/i.test(resolution)) resolution = '720p';
  if (resolution) body.resolution = resolution;
  if (isGrokVideoModel(model)) {
    const ratio = String(body.aspect_ratio || input.ratio || providerParams.ratio || '16:9');
    const size = String(input.size || providerParams.size || '').trim()
      || (ratio === '9:16' ? '720x1280' : ratio === '1:1' ? '1024x1024' : '1280x720');
    body.size = size;
    if (resolution) body.resolution_name = resolution;
  }

  if (!isUnifiedSeedance && input.seed != null && Number(input.seed) >= 0) body.seed = Number(input.seed);

  const imageLimit = isSeedance25 ? 30 : 9;
  if (imageUrls.length) {
    const base64Images = imageUrls.filter((u) => /^data:image\//i.test(u)).slice(0, imageLimit);
    const httpImages = imageUrls.filter((u) => /^https?:\/\//i.test(u)).slice(0, imageLimit);
    if (isUnifiedSeedance) {
      const images = [...httpImages, ...base64Images].slice(0, imageLimit);
      if (images.length) body.images = images;
    } else {
      if (base64Images.length) body.images_base64 = base64Images;
      if (httpImages.length) body.image_urls = httpImages;
      if (!base64Images.length && !httpImages.length) body.image_urls = imageUrls.slice(0, imageLimit);
    }
  }

  const videoLimit = isSeedance25 ? 10 : 3;
  if (!isUnifiedSeedance && videoUrls.length) {
    const httpVideos = videoUrls.filter((u) => /^https?:\/\//i.test(u)).slice(0, videoLimit);
    const inlineVideos = videoUrls.filter((u) => /^data:video\//i.test(u)).slice(0, videoLimit);
    if (httpVideos.length) body.reference_videos = httpVideos;
    if (inlineVideos.length) body.video_urls = inlineVideos;
  }

  const audioLimit = isSeedance25 ? 10 : 3;
  if (!isUnifiedSeedance && audioUrls.length) {
    const httpAudios = audioUrls.filter((u) => /^https?:\/\//i.test(u)).slice(0, audioLimit);
    const inlineAudios = audioUrls.filter((u) => /^data:audio\//i.test(u)).slice(0, audioLimit);
    if (httpAudios.length) body.audio_urls = httpAudios;
    if (inlineAudios.length) body.audios_base64 = inlineAudios;
  }

  const frameMode = String(providerParams.frameMode || input.frameMode || 'auto').trim().toLowerCase();
  if (!isUnifiedSeedance && imageUrls.length > 0) {
    if (frameMode === 'first') {
      body.start_frame = imageUrls[0];
    } else if (frameMode === 'firstlast' && imageUrls.length >= 2) {
      body.start_frame = imageUrls[0];
      body.end_frame = imageUrls[1];
    }
  }

  console.log('[xixiapi/video] group=%s model=%s image=%d video=%d audio=%d duration=%d',
    body.group, submitModel, imageUrls.length, videoUrls.length, audioUrls.length, duration);

  try {
    const createUrl = `${cleanBaseUrl(provider?.baseUrl)}/v1/videos`;
    let requestBody = JSON.stringify(body);
    let res = await openaiCompatible.fetchWithTimeout(createUrl, {
      method: 'POST',
      headers: bearerHeaders(provider),
      body: requestBody,
      timeoutMs: generationTimeoutMs(options.timeoutMs),
      fetchImpl: options.fetchImpl,
    });
    let raw = await responseJson(res);
    if (!res.ok && isUnifiedSeedance && shouldRetrySeedanceSubmit(res, raw)) {
      const fallbackModel = seedanceSubmitFallbackModel(provider, body.model);
      if (fallbackModel) {
        console.warn('[xixiapi/video] seedance submit rejected for model=%s, retrying with model=%s',
          body.model, fallbackModel);
        body.model = fallbackModel;
        requestBody = JSON.stringify(body);
        res = await openaiCompatible.fetchWithTimeout(createUrl, {
          method: 'POST',
          headers: bearerHeaders(provider),
          body: requestBody,
          timeoutMs: generationTimeoutMs(options.timeoutMs),
          fetchImpl: options.fetchImpl,
        });
        raw = await responseJson(res);
      }
    }
    if (!res.ok) {
      const upstreamMessage = xixiapiErrorMessage(raw);
      const requestTooLarge = res.status === 413;
      return {
        ok: false,
        code: requestTooLarge ? 'request_too_large' : 'http_error',
        providerId: provider.id,
        protocol: 'xixiapi',
        error: requestTooLarge
          ? `xixiapi 视频提交失败：HTTP 413，请求体过大（${requestBodySizeLabel(requestBody)}）。请减少或压缩本地参考素材，或改用可公网访问的素材 URL。`
          : `xixiapi 视频提交失败：HTTP ${res.status}${upstreamMessage ? `，${upstreamMessage}` : ''}`,
        raw,
      };
    }

    const taskId = extractTaskId(raw);
    if (!taskId) {
      const directUrl = extractResultUrl(raw, provider);
      if (directUrl) {
        return {
          ok: true, kind: 'video', code: 'completed',
          providerId: provider.id, protocol: 'xixiapi', model,
          taskId: '', videoUrls: [directUrl], raw,
        };
      }
      return {
        ok: false, code: 'missing_task_id',
        providerId: provider.id, protocol: 'xixiapi',
        error: 'xixiapi 视频提交后未返回 task_id。', raw,
      };
    }

    return {
      ok: true, kind: 'video', code: 'submitted',
      providerId: provider.id, protocol: 'xixiapi', model,
      taskId, videoUrls: [], raw,
      uploadedReferenceUrls,
    };
  } catch (e) {
    await deleteUploadedReferences(provider, uploadedReferenceUrls, options);
    return {
      ok: false,
      code: e?.name === 'AbortError' ? 'timeout' : 'network_error',
      providerId: provider.id, protocol: 'xixiapi',
      error: networkErrorMessage(e, 'xixiapi 视频调用失败。'),
    };
  }
}

async function queryVideoTask(provider, taskId, options = {}) {
  const validation = validateProvider(provider);
  if (!validation.ok) return validation;
  const id = String(taskId || '').trim();
  if (!id) return { ok: false, code: 'missing_task_id', providerId: provider.id, protocol: 'xixiapi', error: '缺少 xixiapi task_id。' };
  try {
    const pollUrl = `${cleanBaseUrl(provider?.baseUrl)}/v1/videos/${encodeURIComponent(id)}`;
    const res = await openaiCompatible.fetchWithTimeout(pollUrl, {
      method: 'GET',
      headers: bearerHeaders(provider),
      timeoutMs: Math.min(generationTimeoutMs(options.timeoutMs), 30000),
      fetchImpl: options.fetchImpl,
    });
    const raw = await responseJson(res);
    if (!res.ok) {
      const upstreamMessage = xixiapiErrorMessage(raw);
      return {
        ok: false,
        code: 'http_error',
        providerId: provider.id,
        protocol: 'xixiapi',
        status: 'failed',
        error: `xixiapi 视频任务查询失败：HTTP ${res.status}${upstreamMessage ? `，${upstreamMessage}` : ''}`,
        raw,
      };
    }
    const status = extractStatus(raw);
    if (SUCCESS_STATUSES.has(status)) {
      const videoUrl = extractResultUrl(raw, provider);
      if (videoUrl && !isProtectedContentUrl(videoUrl, provider, id)) {
        return { ok: true, code: 'completed', providerId: provider.id, protocol: 'xixiapi', status: 'completed', taskId: id, raw, videoUrls: [videoUrl] };
      }
      const contentResult = await extractVideoFromContentResponse(provider, id, options);
      if (contentResult?.videoUrls?.length) {
        return { ok: true, code: 'completed', providerId: provider.id, protocol: 'xixiapi', status: 'completed', taskId: id, raw: contentResult.raw || raw, videoUrls: contentResult.videoUrls };
      }
      return { ok: false, code: 'empty_video', providerId: provider.id, protocol: 'xixiapi', status: 'failed', taskId: id, error: 'xixiapi 视频任务完成但没有返回视频。', raw };
    }
    if (FAILURE_STATUSES.has(status)) {
      const data = raw?.data && typeof raw.data === 'object' ? raw.data : raw;
      return { ok: false, code: 'task_failed', providerId: provider.id, protocol: 'xixiapi', status: 'failed', taskId: id, error: data?.message || data?.error?.message || raw?.message || 'xixiapi 视频任务失败。', raw };
    }
    return { ok: true, code: 'processing', providerId: provider.id, protocol: 'xixiapi', status: status || 'processing', taskId: id, progress: raw?.progress || raw?.data?.progress || raw?.progress_text || raw?.data?.progress_text, raw, videoUrls: [] };
  } catch (e) {
    return {
      ok: false,
      code: e?.name === 'AbortError' ? 'timeout' : 'network_error',
      providerId: provider.id,
      protocol: 'xixiapi',
      status: 'processing',
      taskId: id,
      error: networkErrorMessage(e, 'xixiapi 视频任务查询网络波动。'),
    };
  }
}

async function generateVideo(provider, input = {}, options = {}) {
  const validation = validateProvider(provider);
  if (!validation.ok) return validation;

  const normalizedPrompt = normalizeVideoPrompt(input.prompt);
  const prompt = normalizedPrompt.prompt;
  if (!prompt) {
    return { ok: false, code: 'missing_prompt', providerId: provider.id, protocol: 'xixiapi', error: '请输入视频提示词。' };
  }
  if (normalizedPrompt.truncated) {
    console.warn(
      '[xixiapi/video] prompt truncated from %d to %d characters',
      normalizedPrompt.originalLength,
      XIXIAPI_MAX_PROMPT_CHARACTERS,
    );
  }

  let model;
  try {
    model = selectedModel(input.model || input.providerModel, provider.videoModels, provider.defaults?.videoModel || 'seedance2.0');
  } catch (e) {
    return { ok: false, code: 'invalid_model', providerId: provider.id, protocol: 'xixiapi', error: e.message };
  }

  // Collect media references
  const isUnifiedSeedance = isSeedanceVideoModel(model);
  const isSeedance25 = isUnifiedSeedance || isSeedance25Model(model);
  let imageUrls = [];
  let audioUrls = [];
  let videoUrls = [];
  const uploadedReferenceUrls = [];
  const uploadState = { unavailable: false };
  try {
    const imageInputs = [
      ...(Array.isArray(input.assetImages) ? input.assetImages : []),
      ...(Array.isArray(input.images || input.referenceImages || input.reference_images)
        ? (input.images || input.referenceImages || input.reference_images)
        : []),
    ];
    const videoInputs = isUnifiedSeedance ? [] : (input.videos || input.referenceVideos || input.reference_videos || input.videoUrls || []);
    const audioInputs = isUnifiedSeedance ? [] : (input.audios || input.referenceAudios || input.reference_audios || input.audioUrls || input.audio_urls || []);

    imageUrls = await resolveMediaItems(provider, imageInputs, 'image', uploadedReferenceUrls, uploadState, options);
    videoUrls = await resolveMediaItems(provider, videoInputs, 'video', uploadedReferenceUrls, uploadState, options);
    audioUrls = await resolveMediaItems(provider, audioInputs, 'audio', uploadedReferenceUrls, uploadState, options);
  } catch (e) {
    await deleteUploadedReferences(provider, uploadedReferenceUrls, options);
    return { ok: false, code: 'invalid_reference', providerId: provider.id, protocol: 'xixiapi', error: e?.message || '参考素材解析失败。' };
  }

  const providerParams = input.providerParams && typeof input.providerParams === 'object' ? input.providerParams : {};

  // Build request body per xixiapi API spec
  const submitModel = model;
  const body = isUnifiedSeedance ? { model: submitModel, prompt } : {
    group: seedanceModelGroup(model),
    model: submitModel,
    prompt,
  };

  const duration = xixiapiRequestDuration(model, input.duration ?? providerParams.duration);
  // xixiapi's /v1/videos endpoint follows the OpenAI video schema here: seconds is a string.
  // Sending a JSON number makes its Go request decoder fail before the task is created.
  body.seconds = String(duration);
  body.duration = isSeedance25 ? duration : String(duration);

  const inputRatio = input.aspect_ratio || input.ratio || providerParams.aspect_ratio || providerParams.ratio;
  if (isUnifiedSeedance) {
    body.size = String(input.size || providerParams.size || '').trim() || xixiapiSizeFromRatio(inputRatio);
  } else if (inputRatio) {
    body.aspect_ratio = String(input.aspect_ratio || input.ratio || providerParams.aspect_ratio || providerParams.ratio);
  }

  let resolution = String(input.resolution || providerParams.resolution || '').trim().toLowerCase();
  if (isUnifiedSeedance && !/^(480p|720p)$/i.test(resolution)) resolution = '720p';
  if (resolution) body.resolution = resolution;
  if (isGrokVideoModel(model)) {
    const ratio = String(body.aspect_ratio || input.ratio || providerParams.ratio || '16:9');
    const size = String(input.size || providerParams.size || '').trim()
      || (ratio === '9:16' ? '720x1280' : ratio === '1:1' ? '1024x1024' : '1280x720');
    body.size = size;
    if (resolution) body.resolution_name = resolution;
  }

  if (!isUnifiedSeedance && input.seed != null && Number(input.seed) >= 0) body.seed = Number(input.seed);

  // Reference images
  const imageLimit = isSeedance25 ? 30 : 9;
  if (imageUrls.length) {
    const base64Images = imageUrls.filter((u) => /^data:image\//i.test(u)).slice(0, imageLimit);
    const httpImages = imageUrls.filter((u) => /^https?:\/\//i.test(u)).slice(0, imageLimit);
    if (isUnifiedSeedance) {
      const images = [...httpImages, ...base64Images].slice(0, imageLimit);
      if (images.length) body.images = images;
    } else {
      if (base64Images.length) body.images_base64 = base64Images;
      if (httpImages.length) body.image_urls = httpImages;
      // If neither fits the split, put all in image_urls (fallback)
      if (!base64Images.length && !httpImages.length) body.image_urls = imageUrls.slice(0, imageLimit);
    }
  }

  // Reference videos
  const videoLimit = isSeedance25 ? 10 : 3;
  if (!isUnifiedSeedance && videoUrls.length) {
    const httpVideos = videoUrls.filter((u) => /^https?:\/\//i.test(u)).slice(0, videoLimit);
    const inlineVideos = videoUrls.filter((u) => /^data:video\//i.test(u)).slice(0, videoLimit);
    if (httpVideos.length) body.reference_videos = httpVideos;
    if (inlineVideos.length) body.video_urls = inlineVideos;
  }

  // Reference audios
  const audioLimit = isSeedance25 ? 10 : 3;
  if (!isUnifiedSeedance && audioUrls.length) {
    const httpAudios = audioUrls.filter((u) => /^https?:\/\//i.test(u)).slice(0, audioLimit);
    const inlineAudios = audioUrls.filter((u) => /^data:audio\//i.test(u)).slice(0, audioLimit);
    if (httpAudios.length) body.audio_urls = httpAudios;
    if (inlineAudios.length) body.audios_base64 = inlineAudios;
  }

  // First/last frame handling
  const frameMode = String(providerParams.frameMode || input.frameMode || 'auto').trim().toLowerCase();
  if (!isUnifiedSeedance && imageUrls.length > 0) {
    if (frameMode === 'first') {
      body.start_frame = imageUrls[0];
    } else if (frameMode === 'firstlast' && imageUrls.length >= 2) {
      body.start_frame = imageUrls[0];
      body.end_frame = imageUrls[1];
    }
  }

  console.log('[xixiapi/video] group=%s model=%s image=%d video=%d audio=%d duration=%d',
    body.group, submitModel, imageUrls.length, videoUrls.length, audioUrls.length, duration);

  try {
    const createUrl = `${cleanBaseUrl(provider?.baseUrl)}/v1/videos`;
    let requestBody = JSON.stringify(body);
    let res = await openaiCompatible.fetchWithTimeout(createUrl, {
      method: 'POST',
      headers: bearerHeaders(provider),
      body: requestBody,
      timeoutMs: generationTimeoutMs(options.timeoutMs),
      fetchImpl: options.fetchImpl,
    });
    let raw = await responseJson(res);
    if (!res.ok && isUnifiedSeedance && shouldRetrySeedanceSubmit(res, raw)) {
      const fallbackModel = seedanceSubmitFallbackModel(provider, body.model);
      if (fallbackModel) {
        console.warn('[xixiapi/video] seedance submit rejected for model=%s, retrying with model=%s',
          body.model, fallbackModel);
        body.model = fallbackModel;
        requestBody = JSON.stringify(body);
        res = await openaiCompatible.fetchWithTimeout(createUrl, {
          method: 'POST',
          headers: bearerHeaders(provider),
          body: requestBody,
          timeoutMs: generationTimeoutMs(options.timeoutMs),
          fetchImpl: options.fetchImpl,
        });
        raw = await responseJson(res);
      }
    }
    if (!res.ok) {
      const upstreamMessage = xixiapiErrorMessage(raw);
      const requestTooLarge = res.status === 413;
      return {
        ok: false,
        code: requestTooLarge ? 'request_too_large' : 'http_error',
        providerId: provider.id,
        protocol: 'xixiapi',
        error: requestTooLarge
          ? `xixiapi 视频提交失败：HTTP 413，请求体过大（${requestBodySizeLabel(requestBody)}）。请减少或压缩本地参考素材，或改用可公网访问的素材 URL。`
          : `xixiapi 视频提交失败：HTTP ${res.status}${upstreamMessage ? `，${upstreamMessage}` : ''}`,
        raw,
      };
    }

    const taskId = extractTaskId(raw);
    if (!taskId) {
      // Check if we got a direct result URL (sync response)
      const directUrl = extractResultUrl(raw);
      if (directUrl) {
        return {
          ok: true, kind: 'video', code: 'completed',
          providerId: provider.id, protocol: 'xixiapi', model,
          taskId: '', videoUrls: [directUrl], raw,
        };
      }
      return {
        ok: false, code: 'missing_task_id',
        providerId: provider.id, protocol: 'xixiapi',
        error: 'xixiapi 视频提交后未返回 task_id。', raw,
      };
    }

    const polled = await pollVideoTask(provider, taskId, options);
    if (!polled.videoUrls.length) {
      return {
        ok: false, code: 'empty_video',
        providerId: provider.id, protocol: 'xixiapi',
        error: 'xixiapi 视频任务完成但没有返回视频。', raw: polled.raw,
      };
    }
    return {
      ok: true, kind: 'video', code: 'completed',
      providerId: provider.id, protocol: 'xixiapi', model,
      taskId, videoUrls: polled.videoUrls, raw: polled.raw,
    };
  } catch (e) {
    return {
      ok: false,
      code: e?.name === 'AbortError' ? 'timeout' : 'network_error',
      providerId: provider.id, protocol: 'xixiapi',
      error: networkErrorMessage(e, 'xixiapi 视频调用失败。'),
    };
  } finally {
    await deleteUploadedReferences(provider, uploadedReferenceUrls, options);
  }
}

async function testProvider(provider, options = {}) {
  const validation = validateProvider(provider);
  if (!validation.ok) return { ...validation, providerId: provider.id, protocol: 'xixiapi' };

  if (options.dryRun) {
    return {
      ok: true,
      code: 'dry_run_ok',
      providerId: provider.id,
      protocol: 'xixiapi',
      message: 'xixiapi 配置格式可用，已跳过真实网络请求。',
    };
  }

  const url = `${validation.baseUrl}/v1/models`;
  try {
    const res = await openaiCompatible.fetchWithTimeout(url, {
      method: 'GET',
      headers: bearerHeaders(provider),
      timeoutMs: options.timeoutMs,
      fetchImpl: options.fetchImpl,
    });
    const text = await res.text();
    let raw;
    try { raw = JSON.parse(text); } catch { raw = { message: text.slice(0, 500) }; }

    if (res.ok) {
      return {
        ok: true,
        code: 'connected',
        providerId: provider.id,
        protocol: 'xixiapi',
        message: 'xixiapi API Key 可用，模型列表接口可达。',
      };
    }

    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        code: 'auth_failed',
        providerId: provider.id,
        protocol: 'xixiapi',
        error: `xixiapi API Key 鉴权失败：HTTP ${res.status}。请检查 API Key 是否正确。`,
        raw,
      };
    }

    return {
      ok: false,
      code: 'http_error',
      providerId: provider.id,
      protocol: 'xixiapi',
      error: `测试连接失败：HTTP ${res.status}${raw?.message ? ` ${String(raw.message).slice(0, 200)}` : ''}`,
      raw,
    };
  } catch (e) {
    return {
      ok: false,
      code: e?.name === 'AbortError' ? 'timeout' : 'network_error',
      providerId: provider.id,
      protocol: 'xixiapi',
      error: e?.name === 'AbortError' ? '测试连接超时。' : (e?.message || '测试连接失败。'),
    };
  }
}

module.exports = {
  generateVideo,
  createVideoTask,
  uploadReferenceFromSource,
  deleteUploadedReferences,
  queryVideoTask,
  testProvider,
};
