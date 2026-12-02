const path = require('path');
const fs = require('fs');
const sharp = require('sharp');
const { mimeFromPath, resolveUploadSource } = require('../cloudUploads/uploader');
const { getPreSignedUrl, uploadVolcengineTosAsset } = require('./volcengineTos');
const { uploadOosAsset } = require('./ctyunOos');

const DEFAULT_BASE_URL = 'https://ai.ctaigw.cn/v1';
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_POLL_INTERVAL_MS = 10000;
const DEFAULT_POLL_TIMEOUT_MS = 60 * 60 * 1000;
const ASSET_UPLOAD_PATH = '/api/assets/upload';
const ASSET_TYPE_BY_KIND = { image: 'Image', video: 'Video', audio: 'Audio' };

// 视频生成：POST /contents/generations/tasks 创建，GET /contents/generations/tasks/{id} 查询
const VIDEO_GEN_PATH = '/contents/generations/tasks';
const VIDEO_TASK_PATH = '/contents/generations/tasks';

function cleanBaseUrl(value) {
  return String(value || DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
}

function validateProvider(provider) {
  const baseUrl = cleanBaseUrl(provider?.baseUrl);
  if (!baseUrl) return { ok: false, code: 'missing_base_url', error: '请先填写天翼云 AI 网关 Base URL。' };
  if (!String(provider?.apiKey || '').trim()) {
    return { ok: false, code: 'missing_api_key', error: '请先在 API 设置中填写天翼云 AI 网关 API Key。' };
  }
  return { ok: true, baseUrl };
}

function selectedModel(provider, input = {}) {
  const models = Array.isArray(provider?.videoModels) ? provider.videoModels : [];
  const model = String(
    input.providerModel || input.model || provider?.defaults?.videoModel || models[0] || 'cdance2.0-0813',
  ).trim();
  if (!model) throw new Error('天翼云 Seedance 模型 ID 不能为空。');
  if (model.length > 240 || /[\x00-\x1f\x7f]/.test(model)) throw new Error('天翼云 Seedance 模型 ID 不合法。');
  return model;
}

function bearerHeaders(provider, includeContentType = true) {
  const headers = {
    Accept: 'application/json',
    Authorization: `Bearer ${String(provider.apiKey || '').trim()}`,
    'User-Agent': 'RUIJIANG-Canvas/1.0',
  };
  if (includeContentType) headers['Content-Type'] = 'application/json';
  return headers;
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
  try { return JSON.parse(text); }
  catch { return { message: text }; }
}

function ctyunContentIndexHint(message) {
  const match = String(message || '').match(/content\[(\d+)\]/i);
  if (!match) return '';
  const index = Number(match[1]);
  if (index === 1) return 'content[1]（第一张输入图，通常是首帧/第一张参考图）';
  if (Number.isFinite(index) && index > 1) return `content[${index}]（第 ${index} 个输入素材）`;
  return match[0];
}

function friendlyCtyunError(code, message, requestId) {
  const combined = `${code} ${message}`;
  if (/InputImageSensitiveContentDetected|PrivacyInformation|may contain real person/i.test(combined)) {
    const target = ctyunContentIndexHint(message) || '输入图';
    const suffix = [
      code,
      requestId ? `request_id=${requestId}` : '',
    ].filter(Boolean).join(' ');
    return `输入图触发天翼云内容安全拦截：${target} 可能包含真实人物或隐私信息。请更换为不含真人隐私的参考图、使用非真实/合成角色图，或先移除该图后再提交。${suffix ? ` ${suffix}` : ''}`;
  }
  return '';
}

function errorText(raw, fallback) {
  const code = String(
    raw?.error?.code ||
    raw?.code ||
    raw?.error_code ||
    raw?.data?.code ||
    raw?.ResponseMetadata?.Error?.Code ||
    '',
  ).trim();
  const message = String(
    raw?.error?.message ||
    raw?.error_description ||
    raw?.message ||
    raw?.msg ||
    raw?.data?.message ||
    raw?.ResponseMetadata?.Error?.Message ||
    '',
  ).replace(/\s+/g, ' ').trim();
  const requestId = String(
    raw?.request_id ||
    raw?.requestId ||
    raw?.RequestId ||
    raw?.data?.request_id ||
    raw?.ResponseMetadata?.RequestId ||
    '',
  ).trim();
  const parts = [code, message].filter(Boolean);
  if (requestId) parts.push(`request_id=${requestId}`);
  if (parts.length) return parts.join(' ');
  const value = raw?.error;
  if (typeof value === 'string' && value.trim()) return value.trim();
  return fallback;
}

// ---- Asset (素材) ----

function isAssetUri(value) {
  return /^asset:\/\//i.test(String(value || '').trim());
}

function assetUri(id) {
  return `asset://${String(id || '').trim()}`;
}

function assetIdFrom(raw) {
  const asId = (value) => (
    typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
  );
  const data = raw?.data;
  const candidates = [
    data,
    data?.Id, data?.id, data?.assetId, data?.asset_id,
    data?.asset?.Id, data?.asset?.id, data?.asset?.assetId, data?.asset?.asset_id,
    raw?.Id, raw?.id, raw?.assetId, raw?.asset_id,
    raw?.result?.Id, raw?.result?.id, raw?.result?.assetId, raw?.result?.asset_id,
  ];
  for (const candidate of candidates) {
    const id = asId(candidate);
    if (id) return id;
  }
  return '';
}

async function registerAsset(publicUrl, kind, item, options = {}) {
  const assetType = ASSET_TYPE_BY_KIND[kind];
  if (!assetType) {
    return { ok: false, code: 'unsupported_asset_type', error: `Unsupported asset kind: ${kind}` };
  }
  let response;
  try {
    response = await fetchWithTimeout(`${cleanBaseUrl(options.provider?.baseUrl)}${ASSET_UPLOAD_PATH}`, {
      method: 'POST',
      headers: bearerHeaders(options.provider),
      body: JSON.stringify({
        url: publicUrl,
        asset_type: assetType,
        name: String(item?.name || item?.filename || item?.title || `ctyun-${kind}`).trim(),
      }),
      timeoutMs: options.timeoutMs,
      fetchImpl: options.fetchImpl,
    });
  } catch (e) {
    return {
      ok: false,
      code: e?.name === 'AbortError' ? 'timeout' : 'network_error',
      error: e?.name === 'AbortError' ? '天翼云素材注册超时。' : (e?.message || '天翼云素材注册失败。'),
    };
  }
  const raw = await responseJson(response);
  if (!response.ok) {
    const detail = errorText(raw, '');
    if (/order_not_found|订单不存在/i.test(detail)) {
      return {
        ok: false,
        code: 'ctyun_asset_order_not_found',
        error: `天翼云素材注册失败：当前 AI 网关 API Key 未绑定可用的素材上传/Seedance 订单权限（HTTP ${response.status} ${detail}）。请在天翼云 AI 网关确认该 Key 已开通 Seedance 素材上传权限。`,
        raw,
      };
    }
    return {
      ok: false,
      code: 'http_error',
      error: `天翼云素材注册失败：HTTP ${response.status} ${detail}`.trim(),
      raw,
    };
  }
  const assetId = assetIdFrom(raw);
  if (!assetId) {
    return { ok: false, code: 'missing_asset_id', error: '天翼云素材注册成功但未返回 ASSET ID。', raw };
  }
  return { ok: true, assetId, assetUri: assetUri(assetId), raw };
}

function refSource(item, nestedKey) {
  if (typeof item === 'string') return item.trim();
  if (!item || typeof item !== 'object') return '';
  const nested = item[nestedKey];
  return String(
    item.url || item.value || item.src ||
    (typeof nested === 'string' ? nested : nested?.url) || '',
  ).trim();
}

function refRole(item) {
  if (!item || typeof item !== 'object') return '';
  return String(item.role || item.mediaRole || '').trim();
}

function refUrl(item) {
  return String(typeof item === 'string' ? item : item?.url || item?.value || '').trim();
}

function validContentRole(role, kind = 'image') {
  const value = String(role || '').trim().toLowerCase();
  const allowed = new Set([
    'first_frame',
    'last_frame',
    'reference_image',
    'reference_video',
    'reference_audio',
    'image',
    'video',
    'audio',
  ]);
  if (allowed.has(value)) {
    if (kind === 'audio' && value === 'audio') return 'reference_audio';
    if (kind === 'video' && value === 'video') return 'reference_video';
    if (kind === 'image' && value === 'image') return 'reference_image';
    return value;
  }
  if (kind === 'audio') return 'reference_audio';
  if (kind === 'video') return 'reference_video';
  return '';
}

function imageRoleForFrameMode(index, explicitRole, frameMode) {
  const role = validContentRole(explicitRole, 'image');
  if (role) return role;
  const mode = String(frameMode || 'auto').trim().toLowerCase();
  if (mode === 'first' && index === 0) return 'first_frame';
  if (mode === 'firstlast' && index === 0) return 'first_frame';
  if (mode === 'firstlast' && index === 1) return 'last_frame';
  return 'reference_image';
}

// 公网 / asset:// 直接返回；本地、Base64、/files/* 先转成公网 URL（火山 TOS）
function findVolcengineTosProvider(options = {}) {
  if (options.volcengineProvider?.protocol === 'volcengine') return options.volcengineProvider;
  const providers = Array.isArray(options.providers) ? options.providers : [];
  return providers.find((item) => item?.id === 'volcengine' && item?.protocol === 'volcengine')
    || providers.find((item) => item?.protocol === 'volcengine')
    || null;
}

function ctyunTosConfigError() {
  return '人像/参考素材包含本地文件或 Base64，需要先自动上传到火山 TOS 拿到公网 URL。请在 API 设置里配置“火山引擎”的 TOS 桶、Access Key ID 和 Secret Access Key；或改用公网可访问的素材 URL。';
}

const isPublicHttpUrl = (value) => /^https?:\/\//i.test(String(value || '').trim());

async function uploadLocalToTosPublicUrl(source, kind, options = {}) {
  const volcProvider = findVolcengineTosProvider(options);
  if (!volcProvider?.volcengineConfig?.accessKeyId || !volcProvider?.volcengineConfig?.secretAccessKey) {
    throw new Error(ctyunTosConfigError());
  }
  let filePath = '';
  try {
    filePath = await (options.resolveUploadSourceImpl || resolveUploadSource)(source);
  } catch (e) {
    throw new Error(`天翼云参考素材上传前读取失败：${e?.message || e}`);
  }
  const contentType = (options.mimeFromPathImpl || mimeFromPath)(filePath);
  let uploaded;
  try {
    uploaded = await (options.uploadVolcengineTosImpl || uploadVolcengineTosAsset)(volcProvider, {
      filePath,
      contentType,
      kind,
      title: path.basename(filePath) || `${kind}-reference`,
    });
  } catch (e) {
    throw new Error(`天翼云参考素材上传火山 TOS 失败：${e?.message || e}`);
  }
  if (!uploaded?.key) throw new Error('天翼云参考素材上传火山 TOS 成功，但没有返回对象 key。');
  const publicUrl = (options.getVolcenginePreSignedUrlImpl || getPreSignedUrl)(volcProvider, uploaded.key, { expires: 604800 });
  return { url: publicUrl, uploaded: { kind, source, url: publicUrl, tosKey: uploaded.key, filename: uploaded.filename || path.basename(filePath), size: uploaded.size, mime: uploaded.mime || contentType } };
}

function extFromMime(mime) {
  const map = {
    'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
    'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm',
    'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg',
  };
  return map[String(mime || '').toLowerCase()] || 'bin';
}

function filenameForMime(value, mime, fallback = 'upload') {
  const original = path.basename(String(value || fallback)).replace(/\.[^.]+$/, '') || fallback;
  const extension = extFromMime(mime);
  return `${original}.${extension}`;
}

async function normalizeImageForAsset(info) {
  const mime = String(info?.mime || '').toLowerCase();
  if (!mime.startsWith('image/')) return info;
  try {
    const image = sharp(info.buffer, { limitInputPixels: false });
    await image.metadata();
    const buffer = await image.png().toBuffer();
    return {
      ...info,
      buffer,
      mime: 'image/png',
      filename: filenameForMime(info.filename, 'image/png'),
    };
  } catch (error) {
    throw new Error(`天翼云参考图片无法解析或格式不受支持：${error?.message || error}`);
  }
}

function dataUriParts(dataUri) {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(String(dataUri || '').trim());
  if (!m) return null;
  const mime = m[1] || 'application/octet-stream';
  const isB64 = !!m[2];
  const payload = m[3] || '';
  const buffer = isB64 ? Buffer.from(payload, 'base64') : Buffer.from(decodeURIComponent(payload), 'utf8');
  return { buffer, mime, filename: `upload.${extFromMime(mime)}` };
}

// 把来源（base64 data URL 或 /files/* 本地路径）解析成字节
async function sourceToBuffer(source, options = {}) {
  const s = String(source || '').trim();
  const fromDataUri = dataUriParts(s);
  if (fromDataUri) return fromDataUri;
  const filePath = await (options.resolveUploadSourceImpl || resolveUploadSource)(s);
  const buf = await (options.readFileImpl || ((p) => fs.promises.readFile(p)))(filePath);
  const mime = (options.mimeFromPathImpl || mimeFromPath)(filePath) || 'application/octet-stream';
  return { buffer: buf, mime, filename: path.basename(filePath) };
}

// 本地文件（/files/* 或物理路径）→ base64 data URL（无 OOS 时的兜底直传）
async function localSourceToDataUrl(source, options = {}) {
  const info = await sourceToBuffer(source, options);
  return { dataUrl: `data:${info.mime};base64,${info.buffer.toString('base64')}`, mime: info.mime };
}

// 所有图片、视频、音频在进入生成接口前统一转换为 asset://。
async function toReferenceValue(source, kind, item, options = {}) {
  const s = String(source || '').trim();
  if (!s) return { ok: false, error: '参考素材资源为空。' };
  if (isAssetUri(s)) return { ok: true, value: s, uploaded: false };
  if (isPublicHttpUrl(s)) {
    const registered = await registerAsset(s, kind, item, options);
    if (!registered.ok) return registered;
    return {
      ok: true,
      value: registered.assetUri,
      uploaded: true,
      assetId: registered.assetId,
      publicUrl: s,
    };
  }

  const oosConfig = options.ctyunOosConfig || {};
  const oosReady = !!(oosConfig.accessKeyId && oosConfig.secretAccessKey && oosConfig.bucket);

  // 本地/Base64 先上传到天翼云 OOS/OBS，再用预签名 URL 注册成天翼云素材。
  if (oosReady) {
    try {
      const info = await normalizeImageForAsset(await sourceToBuffer(s, options));
      const uploadFilename = filenameForMime(
        item?.name || item?.filename || info.filename,
        info.mime,
        `${kind}-${Date.now()}`,
      );
      const up = await (options.uploadOosAssetImpl || uploadOosAsset)(options.provider || {}, {
        buffer: info.buffer,
        contentType: info.mime,
        kind,
        filename: uploadFilename,
        title: item?.name || item?.filename || info.filename,
        ctyunOosConfig: oosConfig,
        fetchImpl: options.fetchImpl,
      });
      const url = oosConfig.presign !== false ? up.getPreSignedUrl({ expires: 604800 }) : up.publicUrl;
      const registered = await registerAsset(
        url,
        kind,
        item?.name || item?.filename || info.filename
          ? { ...item, name: item?.name || item?.filename || info.filename }
          : item,
        options,
      );
      if (!registered.ok) return registered;
      return {
        ok: true,
        value: registered.assetUri,
        uploaded: true,
        assetId: registered.assetId,
        oosKey: up.key,
        publicUrl: url,
      };
    } catch (e) {
      return { ok: false, error: e?.message || String(e) };
    }
  }

  return {
    ok: false,
    code: 'missing_obs_config',
    error: `天翼云 Seedance 的本地 ${kind} 素材必须先上传到天翼云 OOS/OBS 并注册为 asset://。请配置桶、Access Key 和 Secret Key。`,
  };
}

async function resolveReferences(items, kind, nestedKey, options = {}) {
  const values = [];
  const uploaded = [];
  const warns = [];
  for (const item of Array.isArray(items) ? items : []) {
    const source = refSource(item, nestedKey);
    if (!source) continue;
    const r = await toReferenceValue(source, kind, item, options);
    if (!r.ok) return { ok: false, code: r.code, error: r.error };
    values.push({ url: r.value, role: refRole(item) });
    if (r.uploaded) uploaded.push({ value: r.value, assetId: r.assetId, oosKey: r.oosKey, publicUrl: r.publicUrl });
    if (r.warn) warns.push(r.warn);
  }
  return { ok: true, values, uploaded, warns };
}

async function resolveInputReferences(input = {}, options = {}) {
  const images = await resolveReferences(input.images, 'image', 'image_url', options);
  if (!images.ok) return { ok: false, code: images.code, error: images.error };
  const videos = await resolveReferences(input.videos, 'video', 'video_url', options);
  if (!videos.ok) return { ok: false, code: videos.code, error: videos.error };
  const audios = await resolveReferences(input.audios, 'audio', 'audio_url', options);
  if (!audios.ok) return { ok: false, code: audios.code, error: audios.error };
  for (const w of [...images.warns, ...videos.warns, ...audios.warns]) console.warn('[ctyun]', w);
  return { ok: true, referenceImages: images.values, referenceVideos: videos.values, referenceAudios: audios.values, uploadedAssets: [...images.uploaded, ...videos.uploaded, ...audios.uploaded] };
}

// 生成 body：content[]（文本 + 素材引用）+ 顶层生成参数
function submitBody(provider, input = {}) {
  const params = input.providerParams && typeof input.providerParams === 'object' ? input.providerParams : {};
  const frameMode = String(params.frameMode || input.frameMode || 'auto').trim().toLowerCase();
  const body = { model: selectedModel(provider, input) };
  const content = [];
  const prompt = String(input.prompt || input.text || '').trim();
  if (prompt) content.push({ type: 'text', text: prompt });
  for (const [index, item] of (Array.isArray(input.referenceImages) ? input.referenceImages : []).entries()) {
    const url = refUrl(item);
    if (!url) continue;
    content.push({
      type: 'image_url',
      image_url: { url },
      role: imageRoleForFrameMode(index, refRole(item), frameMode),
    });
  }
  for (const item of Array.isArray(input.referenceVideos) ? input.referenceVideos : []) {
    const url = refUrl(item);
    if (!url) continue;
    content.push({ type: 'video_url', video_url: { url }, role: validContentRole(refRole(item), 'video') });
  }
  for (const item of Array.isArray(input.referenceAudios) ? input.referenceAudios : []) {
    const url = refUrl(item);
    if (!url) continue;
    content.push({ type: 'audio_url', audio_url: { url }, role: validContentRole(refRole(item), 'audio') });
  }
  body.content = content;
  if (input.ratio || input.aspect_ratio) body.ratio = String(input.ratio || input.aspect_ratio);
  if (input.duration != null) body.duration = Number(input.duration);
  if (input.resolution) body.resolution = String(input.resolution);
  if (params.generate_audio != null) body.generate_audio = params.generate_audio !== false;
  if (params.watermark != null) body.watermark = params.watermark === true;
  if (input.seed != null && Number(input.seed) >= 0) body.seed = Number(input.seed);
  return body;
}

function taskIdFrom(raw) {
  return String(
    raw?.id || raw?.Id || raw?.task_id || raw?.taskId
    || raw?.data?.id || raw?.data?.Id || raw?.data?.task_id || raw?.data?.taskId || '',
  ).trim();
}

function isAssetStillProcessingResponse(status, raw) {
  if (Number(status) !== 400) return false;
  const message = errorText(raw, '');
  return /asset\s+is\s+still\s+processing|asset.*not\s+available\s+yet|素材.*处理中|素材.*尚未.*可用/i.test(message);
}

function normalizeStatus(raw) {
  const value = String(raw?.status || raw?.data?.status || '').trim().toLowerCase();
  if (['succeeded', 'success', 'completed', 'done'].includes(value)) return 'completed';
  if (['failed', 'failure', 'error', 'cancelled', 'canceled', 'expired'].includes(value)) return 'failed';
  if (['running', 'processing', 'in_progress', 'queued'].includes(value)) return 'processing';
  return value || 'pending';
}

function collectVideoUrls(raw) {
  const out = [];
  const seen = new Set();
  const push = (value) => {
    if (Array.isArray(value)) { for (const item of value) push(item); return; }
    if (value && typeof value === 'object') {
      push(value.video_url); push(value.videoUrl); push(value.url); push(value.output_url); push(value.outputUrl);
      return;
    }
    const text = String(value || '').trim();
    if (!/^https?:\/\//i.test(text) && !/^data:video\//i.test(text)) return;
    if (seen.has(text)) return;
    seen.add(text);
    out.push(text);
  };
  push(raw?.content); push(raw?.video_url); push(raw?.videoUrl); push(raw?.output_url); push(raw?.outputUrl);
  push(raw?.result); push(raw?.results); push(raw?.outputs);
  push(raw?.data?.content); push(raw?.data?.video_url); push(raw?.data?.videoUrl); push(raw?.data?.output_url); push(raw?.data?.outputUrl);
  push(raw?.data?.result); push(raw?.data?.results); push(raw?.data?.outputs);
  return out;
}

function lastFrameUrlFrom(raw) {
  return String(raw?.content?.last_frame_url || raw?.content?.lastFrameUrl || raw?.last_frame_url || raw?.lastFrameUrl
    || raw?.data?.content?.last_frame_url || raw?.data?.content?.lastFrameUrl || raw?.data?.last_frame_url || raw?.data?.lastFrameUrl || '').trim();
}

async function createVideoTask(provider, input = {}, options = {}) {
  const validation = validateProvider(provider);
  if (!validation.ok) return validation;
  let body;
  let uploadedAssets = [];
  try {
    const resolved = await resolveInputReferences(input, { ...options, provider, ctyunOosConfig: provider?.ctyunOosConfig || options.ctyunOosConfig });
    if (!resolved.ok) return { ok: false, code: resolved.code || 'invalid_request', providerId: provider?.id || '', protocol: 'ctyun', error: resolved.error };
    uploadedAssets = resolved.uploadedAssets || [];
    body = submitBody(provider, { ...input, referenceImages: resolved.referenceImages, referenceVideos: resolved.referenceVideos, referenceAudios: resolved.referenceAudios });
  } catch (e) {
    return { ok: false, code: 'invalid_request', providerId: provider?.id || '', protocol: 'ctyun', error: e.message };
  }

  const configuredDelay = Number(options.assetProcessingRetryMs);
  const retryDelayMs = Number.isFinite(configuredDelay) && configuredDelay >= 0 ? configuredDelay : 5000;
  const configuredRetries = Number(options.assetProcessingMaxRetries);
  const maxRetries = Number.isFinite(configuredRetries) && configuredRetries >= 0
    ? Math.min(60, Math.trunc(configuredRetries))
    : 24;
  const sleepImpl = options.sleepImpl || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  let assetProcessingRetries = 0;

  try {
    while (true) {
    const res = await fetchWithTimeout(`${validation.baseUrl}${VIDEO_GEN_PATH}`, {
      method: 'POST',
      headers: bearerHeaders(provider),
      body: JSON.stringify(body),
      timeoutMs: options.timeoutMs,
      fetchImpl: options.fetchImpl,
    });
    const raw = await responseJson(res);
    if (!res.ok) {
      if (isAssetStillProcessingResponse(res.status, raw) && assetProcessingRetries < maxRetries) {
        assetProcessingRetries += 1;
        await sleepImpl(retryDelayMs);
        continue;
      }
      return { ok: false, code: 'http_error', providerId: provider.id, protocol: 'ctyun', error: `天翼云 Seedance 提交失败：HTTP ${res.status} ${errorText(raw, '')}`.trim(), raw };
    }
    const taskId = taskIdFrom(raw);
    if (!taskId) return { ok: false, code: 'missing_task_id', providerId: provider.id, protocol: 'ctyun', error: '天翼云没有返回视频任务 ID。', raw };
    return { ok: true, kind: 'video', code: 'submitted', providerId: provider.id, protocol: 'ctyun', model: body.model, taskId, assetProcessingRetries, uploadedAssets, uploadedReferenceUrls: uploadedAssets, raw };
    }
  } catch (e) {
    return { ok: false, code: e?.name === 'AbortError' ? 'timeout' : 'network_error', providerId: provider?.id || '', protocol: 'ctyun', error: e?.name === 'AbortError' ? '天翼云 Seedance 提交超时。' : (e?.message || '天翼云 Seedance 提交失败。') };
  }
}

async function queryVideoTask(provider, taskId, options = {}) {
  const validation = validateProvider(provider);
  if (!validation.ok) return validation;
  const id = String(taskId || '').trim();
  if (!id) return { ok: false, code: 'missing_task_id', error: 'taskId required' };
  try {
    const res = await fetchWithTimeout(`${validation.baseUrl}${VIDEO_TASK_PATH}/${encodeURIComponent(id)}`, {
      method: 'GET',
      headers: bearerHeaders(provider),
      timeoutMs: options.timeoutMs,
      fetchImpl: options.fetchImpl,
    });
    const raw = await responseJson(res);
    if (!res.ok) return { ok: false, code: 'http_error', providerId: provider.id, protocol: 'ctyun', error: `天翼云 Seedance 查询失败：HTTP ${res.status} ${errorText(raw, '')}`.trim(), raw };
    const status = normalizeStatus(raw);
    const videoUrls = status === 'completed' ? collectVideoUrls(raw) : [];
    const lastFrameUrl = lastFrameUrlFrom(raw);
    if (status === 'failed') return { ok: false, code: 'task_failed', status, providerId: provider.id, protocol: 'ctyun', error: errorText(raw, '天翼云视频任务失败。'), raw };
    return { ok: true, kind: 'video', code: status, status, providerId: provider.id, protocol: 'ctyun', taskId: id, videoUrls, lastFrameUrl, raw };
  } catch (e) {
    return { ok: false, code: e?.name === 'AbortError' ? 'timeout' : 'network_error', status: 'processing', providerId: provider?.id || '', protocol: 'ctyun', error: e?.name === 'AbortError' ? '天翼云 Seedance 查询超时。' : (e?.message || '天翼云 Seedance 查询失败。') };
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
  return { ok: false, code: 'timeout', providerId: provider.id, protocol: 'ctyun', taskId: submitted.taskId, error: '天翼云 Seedance 视频生成轮询超时。' };
}

async function testProvider(provider, options = {}) {
  const validation = validateProvider(provider);
  if (!validation.ok) return validation;
  if (options.dryRun) return { ok: true, code: 'dry_run_ok', providerId: provider.id, protocol: 'ctyun', message: '天翼云配置格式可用。' };
  try {
    const res = await fetchWithTimeout(`${validation.baseUrl}/models`, { method: 'GET', headers: bearerHeaders(provider), timeoutMs: options.timeoutMs, fetchImpl: options.fetchImpl });
    const raw = await responseJson(res);
    if (!res.ok) return { ok: false, code: 'http_error', providerId: provider.id, protocol: 'ctyun', error: `天翼云连接测试失败：HTTP ${res.status} ${errorText(raw, '')}`.trim(), raw };
    return { ok: true, code: 'connected', providerId: provider.id, protocol: 'ctyun', message: '天翼云 AI 网关连接成功。', raw };
  } catch (e) {
    return { ok: false, code: e?.name === 'AbortError' ? 'timeout' : 'network_error', providerId: provider?.id || '', protocol: 'ctyun', error: e?.name === 'AbortError' ? '天翼云连接测试超时。' : (e?.message || '天翼云连接测试失败。') };
  }
}

async function testPrivateAssetChain(provider, options = {}) {
  const validation = validateProvider(provider);
  if (!validation.ok) return validation;

  const testName = `t8-private-check-${Date.now()}.png`;
  const testImage = await sharp({
    create: {
      width: 64,
      height: 64,
      channels: 4,
      background: { r: 38, g: 91, b: 140, alpha: 1 },
    },
  }).png().toBuffer();
  const result = await resolveInputReferences({
    images: [{
      image_url: `data:image/png;base64,${testImage.toString('base64')}`,
      name: testName,
    }],
  }, {
    ...options,
    provider,
    ctyunOosConfig: provider?.ctyunOosConfig || options.ctyunOosConfig,
  });
  if (!result.ok) {
    return {
      ok: false,
      code: result.code || 'private_asset_chain_failed',
      providerId: provider?.id || '',
      protocol: 'ctyun',
      error: result.error || '天翼云私域链路验证失败。',
    };
  }

  const uploaded = result.uploadedAssets?.[0];
  const objectKey = uploaded?.oosKey || uploaded?.assetId || '';
  const objectUrl = uploaded?.publicUrl || '';
  if (!objectKey || !isPublicHttpUrl(objectUrl)) {
    return {
      ok: false,
      code: 'private_asset_chain_incomplete',
      providerId: provider?.id || '',
      protocol: 'ctyun',
      error: '天翼云 OBS 上传成功，但没有返回可供 Seedance 读取的对象 URL。',
    };
  }
  try {
    const response = await fetchWithTimeout(objectUrl, {
      method: 'GET',
      timeoutMs: options.timeoutMs,
      fetchImpl: options.fetchImpl,
    });
    if (!response.ok) {
      return {
        ok: false,
        code: 'obs_object_unreadable',
        providerId: provider?.id || '',
        protocol: 'ctyun',
        error: `天翼云 OBS 上传成功，但预签名 URL 读取失败：HTTP ${response.status}。`,
      };
    }
  } catch (e) {
    return {
      ok: false,
      code: e?.name === 'AbortError' ? 'timeout' : 'network_error',
      providerId: provider?.id || '',
      protocol: 'ctyun',
      error: e?.name === 'AbortError' ? '天翼云 OBS 预签名 URL 读取超时。' : `天翼云 OBS 预签名 URL 读取失败：${e?.message || e}`,
    };
  }
  return {
    ok: true,
    code: 'private_asset_chain_connected',
    providerId: provider?.id || '',
    protocol: 'ctyun',
    objectKey,
    objectUrl,
    message: '天翼云 OBS 上传和预签名 URL 读取均可用。',
  };
}

module.exports = {
  collectVideoUrls,
  contentFromInput: (input = {}) => {
    const prompt = String(input.prompt || input.text || '').trim();
    return [{ type: 'text', text: prompt || ' ' }];
  },
  createVideoTask,
  generateVideo,
  normalizeStatus,
  queryVideoTask,
  resolveInputReferences,
  submitBody,
  testPrivateAssetChain,
  testProvider,
  validateProvider,
};
