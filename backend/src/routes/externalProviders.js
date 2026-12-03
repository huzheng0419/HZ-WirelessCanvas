const express = require('express');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const config = require('../config');
const { activeLocation, newOutputFile, resolveOutputPath } = require('../utils/outputStorage');
const { streamAssetResponse, withAssetDownload } = require('../utils/assetDownload');
const settingsRouter = require('./settings');
const { rememberExternalVideoSubmission, getExternalVideoSubmission } = require('./externalVideoSubmissions');
const { maskAdvancedProviders, normalizeAdvancedProviders } = require('../providers/registry');
const {
  createVideoTaskWithProvider,
  generateChatWithProvider,
  generateImageWithProvider,
  generateVideoWithProvider,
  queryVideoTaskWithProvider,
  testProviderConnection,
} = require('../providers/adapters');

const router = express.Router();
const EXTERNAL_GENERATION_TIMEOUT_MS = 60 * 60 * 1000;
const EXTERNAL_GENERATION_RESPONSE_TIMEOUT_MS = EXTERNAL_GENERATION_TIMEOUT_MS + 5 * 60 * 1000;
const savedVideoByRemoteKey = new Map();
const savedVideoByContentHash = new Map();
const savingVideoByRemoteKey = new Map();
const externalImageTasks = new Map();

function generationTimeoutMs(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return EXTERNAL_GENERATION_TIMEOUT_MS;
  return Math.max(EXTERNAL_GENERATION_TIMEOUT_MS, Math.round(n));
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function extendGenerationResponseTimeout(req, res, timeoutMs) {
  const responseTimeoutMs = Math.max(EXTERNAL_GENERATION_RESPONSE_TIMEOUT_MS, Number(timeoutMs) + 5 * 60 * 1000);
  if (typeof req.setTimeout === 'function') req.setTimeout(responseTimeoutMs);
  if (typeof res.setTimeout === 'function') res.setTimeout(responseTimeoutMs);
}

function safeProviderForResponse(provider) {
  const masked = maskAdvancedProviders([provider]);
  const id = String(provider?.id || '').trim();
  const protocol = String(provider?.protocol || '').trim();
  return masked.find((item) => item.id === id && item.protocol === protocol) || masked[0] || null;
}

function resolveProvider(body, currentProviders) {
  if (body?.provider && typeof body.provider === 'object') {
    const normalized = normalizeAdvancedProviders([body.provider], currentProviders);
    const id = String(body.provider.id || '').trim();
    return normalized.find((provider) => provider.id === id) || normalized[0] || null;
  }
  const providerId = String(body?.providerId || '').trim();
  if (!providerId) return null;
  return currentProviders.find((provider) => provider.id === providerId) || null;
}

function resolveRunnableProvider(body, currentProviders) {
  const provider = resolveProvider(body, currentProviders);
  if (!provider) {
    return { ok: false, code: 'provider_not_found', error: '未找到扩展平台配置。' };
  }
  if (!provider.enabled) {
    return { ok: false, code: 'provider_disabled', error: '扩展平台未启用，请先在 API 设置中启用。', provider };
  }
  return { ok: true, provider };
}

function providerOutputAuthHeaders(provider) {
  const key = String(provider?.apiKey || '').replace(/^Bearer\s+/i, '').trim();
  if (!key) return undefined;
  // 这两个协议的结果地址可能受鉴权保护（中转站的 /content 下载口需要平台 Key），
  // 只在下载返回 401/403 时才会带上，普通 CDN 地址不会收到密钥。
  return (provider?.protocol === 'xixiapi' || provider?.protocol === 'openai-compatible')
    ? { Authorization: `Bearer ${key}` }
    : undefined;
}

function outputExtFromMime(mime, fallback = '.png') {
  const text = String(mime || '').toLowerCase();
  if (text.includes('mp4')) return '.mp4';
  if (text.includes('webm')) return '.webm';
  if (text.includes('quicktime')) return '.mov';
  if (text.includes('mpeg') || text.includes('mp3')) return '.mp3';
  if (text.includes('wav')) return '.wav';
  if (text.includes('ogg')) return '.ogg';
  if (text.includes('jpeg') || text.includes('jpg')) return '.jpg';
  if (text.includes('webp')) return '.webp';
  if (text.includes('gif')) return '.gif';
  if (text.includes('bmp')) return '.bmp';
  if (text.includes('png')) return '.png';
  return fallback;
}

function outputExtFromUrl(url, fallback = '.png') {
  try {
    const parsed = new URL(url);
    const ext = path.extname(parsed.pathname).toLowerCase();
    if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.mp4', '.webm', '.mov', '.m4v', '.mp3', '.wav', '.ogg'].includes(ext)) return ext;
  } catch {
    // ignore
  }
  return fallback;
}

async function writeOutputBuffer(buffer, ext, location) {
  const suffix = crypto.randomBytes(4).toString('hex');
  const filename = `external_${Date.now()}_${suffix}${ext || '.png'}`;
  const output = newOutputFile(filename, location);
  await fsp.mkdir(output.directory, { recursive: true });
  await fsp.writeFile(output.path, buffer);
  return output.url;
}

async function hashSavedOutput(url) {
  if (!url.startsWith('/files/output/')) return '';
  try {
    const hash = crypto.createHash('sha256');
    const file = resolveOutputPath(url, { existing: true });
    if (!file) return '';
    for await (const chunk of fs.createReadStream(file)) {
      hash.update(chunk);
    }
    return hash.digest('hex');
  } catch {
    return '';
  }
}

function defaultExtForKind(kind) {
  if (kind === 'video') return '.mp4';
  if (kind === 'audio') return '.mp3';
  return '.png';
}

async function saveOneMediaOutput(url, kind = 'image', options = {}) {
  const text = String(url || '').trim();
  if (!text) return '';
  const dataMatch = text.match(/^data:([^;,]+);base64,(.+)$/i);
  if (dataMatch) {
    const ext = outputExtFromMime(dataMatch[1], defaultExtForKind(kind));
    return await writeOutputBuffer(Buffer.from(dataMatch[2], 'base64'), ext, options.outputLocation);
  }
  if (/^https?:\/\//i.test(text)) {
    return withAssetDownload(async () => {
      const fetchImpl = options.fetchImpl || fetch;
      const signal = AbortSignal.timeout(options.timeoutMs || 5 * 60 * 1000);
      let res = await fetchImpl(text, { signal });
      // Only a protected result endpoint receives the provider key.
      if (!res.ok && (res.status === 401 || res.status === 403) && options.authHeaders) {
        await res.body?.cancel?.().catch(() => {});
        res = await fetchImpl(text, { signal, headers: options.authHeaders });
      }
      if (!res.ok) {
        await res.body?.cancel?.().catch(() => {});
        throw new Error(`下载扩展平台输出失败：HTTP ${res.status}`);
      }
      const ext = outputExtFromMime(res.headers?.get('content-type'), outputExtFromUrl(text, defaultExtForKind(kind)));
      const filename = `external_${Date.now()}_${crypto.randomBytes(4).toString('hex')}${ext}`;
      const output = newOutputFile(filename, options.outputLocation);
      await fsp.mkdir(output.directory, { recursive: true });
      await streamAssetResponse(res, output.path);
      return output.url;
    });
  }
  if (text.startsWith('/files/output/')) return text;
  return text;
}

async function saveImageOutputs(urls, options = {}) {
  const out = [];
  const seenRemote = new Set();
  const seenContent = new Set();
  for (const url of Array.isArray(urls) ? urls : []) {
    const raw = String(url || '').trim();
    if (!raw) continue;
    let remoteKey = raw;
    try {
      const parsed = new URL(raw);
      remoteKey = `${parsed.protocol}//${parsed.host}${decodeURIComponent(parsed.pathname)}`.toLowerCase();
    } catch {
      // data URLs and unknown local forms are handled by their exact value.
    }
    if (seenRemote.has(remoteKey)) continue;
    seenRemote.add(remoteKey);
    const saved = await saveOneMediaOutput(url, 'image', options);
    if (!saved) continue;
    const contentKey = await hashSavedOutput(saved);
    if (contentKey && seenContent.has(contentKey)) {
      const file = saved !== raw && resolveOutputPath(saved, { existing: true });
      if (file) await fsp.rm(file, { force: true }).catch(() => {});
      continue;
    }
    if (contentKey) seenContent.add(contentKey);
    out.push(saved);
  }
  return out;
}

async function saveOneVideoOutput(url, options = {}) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  let remoteKey = raw;
  try {
    const parsed = new URL(raw);
    remoteKey = `${parsed.protocol}//${parsed.host}${decodeURIComponent(parsed.pathname)}`.toLowerCase();
  } catch {
    // Keep data URLs and local paths keyed by their exact value.
  }
  const outputLocation = activeLocation();
  remoteKey = JSON.stringify([outputLocation.directory, remoteKey]);
  const cached = savedVideoByRemoteKey.get(remoteKey);
  if (cached) return cached;
  const activeSave = savingVideoByRemoteKey.get(remoteKey);
  if (activeSave) return activeSave;

  const savePromise = (async () => {
    let saved = await saveOneMediaOutput(raw, 'video', { ...options, outputLocation });
    if (!saved) return '';
    const hash = await hashSavedOutput(saved);
    const contentKey = hash ? JSON.stringify([outputLocation.directory, hash]) : '';
    const duplicate = contentKey ? savedVideoByContentHash.get(contentKey) : '';
    if (duplicate && duplicate !== saved && saved !== raw) {
      const file = resolveOutputPath(saved, { existing: true });
      if (file) await fsp.unlink(file).catch(() => {});
      saved = duplicate;
    }
    savedVideoByRemoteKey.set(remoteKey, saved);
    if (contentKey) savedVideoByContentHash.set(contentKey, saved);
    return saved;
  })().finally(() => {
    savingVideoByRemoteKey.delete(remoteKey);
  });
  savingVideoByRemoteKey.set(remoteKey, savePromise);
  return savePromise;
}

async function saveVideoOutputs(urls, options = {}) {
  const out = [];
  for (const url of Array.isArray(urls) ? urls : []) {
    const saved = await saveOneVideoOutput(url, options);
    if (saved && !out.includes(saved)) out.push(saved);
    if (out.length >= 1) break;
  }
  return out;
}

const externalVideoTasks = new Map();
function rememberExternalVideoTask(taskId, provider, meta = {}) {
  const id = String(taskId || '').trim();
  if (!id) return;
  externalVideoTasks.set(id, {
    provider,
    meta,
    createdAt: Date.now(),
  });
  setTimeout(() => externalVideoTasks.delete(id), 2 * 60 * 60 * 1000);
}

function resultResponse(res, result, provider, dataPatch = {}) {
  const payload = {
    ...result,
    ...dataPatch,
    provider: safeProviderForResponse(provider),
  };
  return res.json({
    success: !!result.ok,
    code: result.code,
    error: result.ok ? undefined : result.error,
    data: payload,
  });
}

router.post('/test-provider', async (req, res) => {
  try {
    const settings = settingsRouter.loadSettings({ persistMigrations: false });
    const currentProviders = normalizeAdvancedProviders(settings.advancedProviders);
    const provider = resolveProvider(req.body || {}, currentProviders);
    if (!provider) {
      return res.json({
        success: false,
        code: 'provider_not_found',
        error: '未找到扩展平台配置。',
      });
    }

    const result = await testProviderConnection(provider, {
      dryRun: !!req.body?.dryRun,
      timeoutMs: Number(req.body?.timeoutMs) || undefined,
    });
    const data = {
      ...result,
      provider: safeProviderForResponse(provider),
    };
    return res.json({
      success: !!result.ok,
      code: result.code,
      error: result.ok ? undefined : result.error,
      data,
    });
  } catch (e) {
    return res.status(500).json({
      success: false,
      code: 'provider_test_failed',
      error: e?.message || String(e),
    });
  }
});

router.post('/ctyun-private-assets/test-chain', async (req, res) => {
  try {
    const settings = settingsRouter.loadSettings({ persistMigrations: false });
    const currentProviders = normalizeAdvancedProviders(settings.advancedProviders);
    const provider = resolveProvider(req.body || {}, currentProviders);
    if (!provider || provider.protocol !== 'ctyun') {
      return res.status(400).json({
        success: false,
        code: 'ctyun_provider_not_found',
        error: '请先配置天翼云 Seedance 服务商。',
      });
    }
    const adapter = require('../providers/ctyun');
    const result = await adapter.testPrivateAssetChain(provider, {
      timeoutMs: Number(req.body?.timeoutMs) || undefined,
    });
    return resultResponse(res, result, provider);
  } catch (e) {
    return res.status(500).json({
      success: false,
      code: 'ctyun_private_asset_chain_failed',
      error: e?.message || String(e),
    });
  }
});

router.post('/llm', async (req, res) => {
  try {
    const settings = settingsRouter.loadSettings({ persistMigrations: false });
    const currentProviders = normalizeAdvancedProviders(settings.advancedProviders);
    const resolved = resolveRunnableProvider(req.body || {}, currentProviders);
    if (!resolved.ok) {
      return res.json({
        success: false,
        code: resolved.code,
        error: resolved.error,
        data: resolved.provider ? { provider: safeProviderForResponse(resolved.provider) } : undefined,
      });
    }
    const result = await generateChatWithProvider(resolved.provider, req.body || {}, {
      timeoutMs: Number(req.body?.timeoutMs) || undefined,
      baseUrl: `http://127.0.0.1:${config.PORT}`,
    });
    return resultResponse(res, result, resolved.provider);
  } catch (e) {
    return res.status(500).json({
      success: false,
      code: 'external_llm_failed',
      error: e?.message || String(e),
    });
  }
});

router.post('/image', async (req, res) => {
  try {
    const timeoutMs = generationTimeoutMs(req.body?.timeoutMs);
    extendGenerationResponseTimeout(req, res, timeoutMs);
    const settings = settingsRouter.loadSettings({ persistMigrations: false });
    const currentProviders = normalizeAdvancedProviders(settings.advancedProviders);
    const resolved = resolveRunnableProvider(req.body || {}, currentProviders);
    if (!resolved.ok) {
      return res.json({
        success: false,
        code: resolved.code,
        error: resolved.error,
        data: resolved.provider ? { provider: safeProviderForResponse(resolved.provider) } : undefined,
      });
    }
    if (req.body?.async === true && resolved.provider.protocol === 'aistarslab') {
      const created = await require('../providers/aistarslab').createImageTask(resolved.provider, req.body, {
        timeoutMs: 120000, baseUrl: `http://127.0.0.1:${config.PORT}`,
      });
      if (!created.taskId) return res.json({ success: false, error: 'AIStarsLab 未返回任务 ID，未自动重提，请检查平台任务列表。' });
      const key = `${resolved.provider.id}:${created.taskId}`;
      externalImageTasks.set(key, { provider: resolved.provider });
      setTimeout(() => externalImageTasks.delete(key), 2 * 60 * 60 * 1000).unref();
      return resultResponse(res, { ok: true, status: 'queued', code: 'submitted', taskId: created.taskId, model: created.model }, resolved.provider);
    }
    const result = await generateImageWithProvider(resolved.provider, req.body || {}, {
      timeoutMs,
      baseUrl: `http://127.0.0.1:${config.PORT}`,
    });
    if (!result.ok) return resultResponse(res, result, resolved.provider);
    const remoteImageUrls = Array.isArray(result.imageUrls) ? result.imageUrls : [];
    const imageUrls = await saveImageOutputs(remoteImageUrls, {
      authHeaders: providerOutputAuthHeaders(resolved.provider),
    });
    return resultResponse(res, result, resolved.provider, {
      remoteImageUrls,
      imageUrls,
    });
  } catch (e) {
    return res.status(500).json({
      success: false,
      code: 'external_image_failed',
      error: e?.message || String(e),
    });
  }
});

router.get('/image/query', async (req, res) => {
  try {
    const taskId = String(req.query?.taskId || '').trim();
    const providerId = String(req.query?.providerId || '').trim();
    if (!taskId || !providerId) return res.status(400).json({ success: false, error: '缺少平台或图片任务 ID。' });
    const key = `${providerId}:${taskId}`;
    let task = externalImageTasks.get(key);
    const provider = task?.provider || normalizeAdvancedProviders(settingsRouter.loadSettings({ persistMigrations: false }).advancedProviders)
      .find((item) => item.id === providerId);
    if (!provider || provider.protocol !== 'aistarslab') return res.status(400).json({ success: false, error: '未找到 AIStarsLab 图片任务的平台配置。' });
    if (!task) {
      task = { provider };
      externalImageTasks.set(key, task);
      setTimeout(() => externalImageTasks.delete(key), 2 * 60 * 60 * 1000).unref();
    }
    if (task.result) return resultResponse(res, task.result, provider);
    const result = task.remoteResult || await require('../providers/aistarslab').queryImageTask(provider, taskId);
    if (result.status !== 'completed') {
      return resultResponse(res, { ...result, ok: result.status !== 'failed' }, provider);
    }
    task.remoteResult = result;
    try {
      // Concurrent resume/poll requests share the same download, and failures remain retryable.
      if (!task.saving) {
        task.saving = saveImageOutputs(result.imageUrls, { timeoutMs: 45000 })
          .then((imageUrls) => {
            task.result = { ...result, remoteImageUrls: result.imageUrls, imageUrls };
            return task.result;
          })
          .finally(() => { task.saving = null; });
      }
      return resultResponse(res, await task.saving, provider);
    } catch {
      return resultResponse(res, { ok: true, taskId, status: 'processing', code: 'output_download_retry', imageUrls: [], error: '图片已生成，正在重试下载结果。' }, provider);
    }
  } catch (e) {
    return res.status(500).json({ success: false, code: 'image_query_error', error: e?.message || String(e) });
  }
});

router.post('/video', async (req, res) => {
  try {
    const timeoutMs = generationTimeoutMs(req.body?.timeoutMs);
    extendGenerationResponseTimeout(req, res, timeoutMs);
    const settings = settingsRouter.loadSettings({ persistMigrations: false });
    const currentProviders = normalizeAdvancedProviders(settings.advancedProviders);
    const resolved = resolveRunnableProvider(req.body || {}, currentProviders);
    if (!resolved.ok) {
      return res.json({
        success: false,
        code: resolved.code,
        error: resolved.error,
        data: resolved.provider ? { provider: safeProviderForResponse(resolved.provider) } : undefined,
      });
    }
    const result = await generateVideoWithProvider(resolved.provider, req.body || {}, {
      timeoutMs,
      baseUrl: `http://127.0.0.1:${config.PORT}`,
      providers: currentProviders,
    });
    if (!result.ok) return resultResponse(res, result, resolved.provider);
    const remoteVideoUrls = Array.isArray(result.videoUrls) ? result.videoUrls : [];
    const videoUrls = await saveVideoOutputs(remoteVideoUrls, {
      authHeaders: providerOutputAuthHeaders(resolved.provider),
    });
    return resultResponse(res, result, resolved.provider, {
      remoteVideoUrls,
      videoUrls,
    });
  } catch (e) {
    return res.status(500).json({
      success: false,
      code: 'external_video_failed',
      error: e?.message || String(e),
    });
  }
});

router.get('/video/submission', getExternalVideoSubmission);

router.post('/video/submit', rememberExternalVideoSubmission, async (req, res) => {
  try {
    const timeoutMs = generationTimeoutMs(req.body?.timeoutMs);
    extendGenerationResponseTimeout(req, res, timeoutMs);
    const settings = settingsRouter.loadSettings({ persistMigrations: false });
    const currentProviders = normalizeAdvancedProviders(settings.advancedProviders);
    const resolved = resolveRunnableProvider(req.body || {}, currentProviders);
    if (!resolved.ok) {
      return res.json({
        success: false,
        code: resolved.code,
        error: resolved.error,
        data: resolved.provider ? { provider: safeProviderForResponse(resolved.provider) } : undefined,
      });
    }
    const result = await createVideoTaskWithProvider(resolved.provider, req.body || {}, {
      timeoutMs,
      baseUrl: `http://127.0.0.1:${config.PORT}`,
      providers: currentProviders,
    });
    if (!result) {
      return res.status(400).json({
        success: false,
        code: 'unsupported_async_video',
        error: '该扩展平台暂不支持异步视频生成。',
      });
    }
    if (!result.ok) return resultResponse(res, result, resolved.provider);
    const remoteVideoUrls = Array.isArray(result.videoUrls) ? result.videoUrls : [];
    const videoUrls = remoteVideoUrls.length
      ? await saveVideoOutputs(remoteVideoUrls, { authHeaders: providerOutputAuthHeaders(resolved.provider) })
      : [];
    if (result.taskId) {
      rememberExternalVideoTask(result.taskId, resolved.provider, {
        model: result.model,
        submitUrl: result.submitUrl,
        uploadedReferenceUrls: Array.isArray(result.uploadedReferenceUrls) ? result.uploadedReferenceUrls : [],
      });
    }
    return resultResponse(res, result, resolved.provider, {
      remoteVideoUrls,
      videoUrls,
    });
  } catch (e) {
    return res.status(500).json({
      success: false,
      code: 'external_video_submit_failed',
      error: e?.message || String(e),
    });
  }
});

router.post('/xixiapi/reference/upload', async (req, res) => {
  try {
    const settings = settingsRouter.loadSettings({ persistMigrations: false });
    const currentProviders = normalizeAdvancedProviders(settings.advancedProviders);
    const resolved = resolveRunnableProvider(req.body || {}, currentProviders);
    if (!resolved.ok) {
      return res.json({
        success: false,
        code: resolved.code,
        error: resolved.error,
        data: resolved.provider ? { provider: safeProviderForResponse(resolved.provider) } : undefined,
      });
    }
    if (resolved.provider.protocol !== 'xixiapi') {
      return res.status(400).json({
        success: false,
        code: 'invalid_provider',
        error: '参考素材预上传只支持 xixiapi 中转站。',
      });
    }
    const kind = String(req.body?.kind || req.body?.type || '').trim().toLowerCase();
    if (!['image', 'audio', 'video'].includes(kind)) {
      return res.status(400).json({ success: false, code: 'unsupported_type', error: 'unsupported_type' });
    }
    const source = String(req.body?.source || req.body?.url || '').trim();
    if (!source) {
      return res.status(400).json({ success: false, code: 'missing_source', error: '缺少参考素材。' });
    }
    const adapter = require('../providers/xixiapi');
    const referenceUrl = await adapter.uploadReferenceFromSource(resolved.provider, source, {
      image: 'image',
      audio: 'audio',
      video: 'video',
    }[kind], {
      timeoutMs: Number(req.body?.timeoutMs) || 10 * 60 * 1000,
      baseUrl: `http://127.0.0.1:${config.PORT}`,
    });
    return res.json({
      success: true,
      data: {
        xixiReferenceUrl: referenceUrl,
        xixiReferenceSource: source,
        xixiReferenceKind: kind,
        xixiReferenceProvider: resolved.provider.id,
        xixiReferenceUploadedAt: new Date().toISOString(),
        provider: safeProviderForResponse(resolved.provider),
      },
    });
  } catch (e) {
    return res.status(500).json({
      success: false,
      code: e?.message === 'unsupported_type' ? 'unsupported_type' : 'xixi_reference_upload_failed',
      error: e?.message || String(e),
    });
  }
});

async function queryExternalVideoOnce(taskId, provider, task, options = {}) {
  const result = await queryVideoTaskWithProvider(provider, taskId, options);
  if (!result) return { unsupported: true };
  if (!result.ok && result.code !== 'network_error' && result.code !== 'timeout') {
    return { result, videoUrls: [], remoteVideoUrls: [], finished: true };
  }
  const remoteVideoUrls = Array.isArray(result.videoUrls) ? result.videoUrls : [];
  const videoUrls = remoteVideoUrls.length
    ? await saveVideoOutputs(remoteVideoUrls, { authHeaders: providerOutputAuthHeaders(provider) })
    : [];
  const finished = result.status === 'completed' || result.status === 'failed' || result.status === 'success'
    || result.code === 'completed' || result.code === 'task_failed';
  return { result, videoUrls, remoteVideoUrls, finished };
}

router.get('/video/query', async (req, res) => {
  try {
    const taskId = String(req.query?.taskId || '').trim();
    if (!taskId) {
      return res.status(400).json({ success: false, code: 'missing_task_id', error: 'taskId required' });
    }
    const task = externalVideoTasks.get(taskId);
    let provider = task?.provider || null;
    if (!provider) {
      const providerId = String(req.query?.providerId || '').trim();
      const settings = settingsRouter.loadSettings({ persistMigrations: false });
      const currentProviders = normalizeAdvancedProviders(settings.advancedProviders);
      provider = currentProviders.find((item) => item.id === providerId) || null;
    }
    if (!provider) {
      return res.status(404).json({ success: false, code: 'provider_not_found', error: '未找到该视频任务的平台配置。' });
    }
    const wait = req.query?.wait === 'true' || req.query?.wait === '1';
    const timeoutMs = Number(req.query?.timeoutMs) || (wait ? 30 * 60 * 1000 : 30000);
    const intervalMs = Math.max(3000, Number(req.query?.intervalMs) || 5000);
    if (wait) extendGenerationResponseTimeout(req, res, timeoutMs);
    const deadline = Date.now() + timeoutMs;

    let once = null;
    let finished = false;
    do {
      once = await queryExternalVideoOnce(taskId, provider, task, {
        submitUrl: task?.meta?.submitUrl,
        timeoutMs: Math.min(60000, Math.max(30000, deadline - Date.now())),
        baseUrl: `http://127.0.0.1:${config.PORT}`,
      });
      if (once.unsupported) {
        return res.status(400).json({
          success: false,
          code: 'unsupported_async_video',
          error: '该扩展平台暂不支持异步视频查询。',
        });
      }
      finished = Boolean(once.finished);
      if (wait && !finished && Date.now() < deadline) await sleep(intervalMs);
    } while (wait && !finished && Date.now() < deadline);

    const result = once.result;
    if (!result.ok && result.code !== 'network_error' && result.code !== 'timeout') {
      return resultResponse(res, result, provider);
    }
    if (finished && task?.meta?.uploadedReferenceUrls?.length && provider?.protocol === 'xixiapi') {
      try {
        const adapter = require('../providers/xixiapi');
        if (typeof adapter.deleteUploadedReferences === 'function') {
          await adapter.deleteUploadedReferences(provider, task.meta.uploadedReferenceUrls, { timeoutMs: 30000 });
        }
      } catch (e) {
        console.warn('[external/video] xixiapi reference cleanup failed:', e?.message || e);
      } finally {
        externalVideoTasks.delete(taskId);
      }
    }
    return resultResponse(res, { ...result, ok: result.ok || result.code === 'network_error' || result.code === 'timeout' }, provider, {
      remoteVideoUrls: once.remoteVideoUrls || [],
      videoUrls: once.videoUrls || [],
    });
  } catch (e) {
    return res.status(500).json({
      success: false,
      code: 'external_video_query_failed',
      error: e?.message || String(e),
    });
  }
});

module.exports = router;
