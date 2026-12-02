'use strict';

const crypto = require('crypto');
const path = require('path');
const { mimeFromPath, resolveUploadSource } = require('../cloudUploads/uploader');
const { createAsset, createAssetGroup, getAsset, providerAssetConfig } = require('./volcengineAssets');
const { getPreSignedUrl, uploadVolcengineTosAsset } = require('./volcengineTos');

const GROUP_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MEDIA_CACHE_TTL_MS = 60 * 60 * 1000;
const groupCache = new Map();
const mediaCache = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function clean(value) {
  return String(value || '').trim();
}

function truncate(value, max = 180) {
  const text = clean(value).replace(/\s+/g, ' ');
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

function mediaValue(item) {
  if (typeof item === 'string') return clean(item);
  return clean(item?.source || item?.xixiReferenceSource || item?.url || item?.imageUrl || item?.videoUrl || item?.audioUrl || item?.value);
}

function mediaRole(item) {
  return typeof item === 'object' && item ? clean(item.role || item.mediaRole) : '';
}

function redactUrl(value) {
  const text = clean(value);
  if (!text) return '';
  if (/^data:/i.test(text)) return `${text.slice(0, 48)}...(${text.length} chars)`;
  try {
    const parsed = new URL(text);
    if (/x-tos-|signature|credential|algorithm|expires|signedheaders|content-sha256/i.test(parsed.search)) {
      parsed.search = '';
    }
    return parsed.toString();
  } catch {
    return text;
  }
}

function rawValueAt(raw, pathParts) {
  let current = raw;
  for (const part of pathParts) {
    if (!current || typeof current !== 'object') return '';
    current = current[part];
  }
  if (current == null || typeof current === 'object') return '';
  return clean(current);
}

function assetRawReason(raw) {
  const paths = [
    ['ResponseMetadata', 'Error', 'Message'],
    ['ResponseMetadata', 'Error', 'Code'],
    ['error', 'message'],
    ['error', 'code'],
    ['Result', 'Message'],
    ['Result', 'Reason'],
    ['Result', 'StatusMessage'],
    ['Result', 'StatusReason'],
    ['Result', 'FailReason'],
    ['Result', 'ErrorMessage'],
    ['Data', 'Message'],
    ['Data', 'Reason'],
    ['Data', 'StatusMessage'],
    ['Data', 'StatusReason'],
    ['Data', 'FailReason'],
    ['Data', 'ErrorMessage'],
    ['data', 'message'],
    ['data', 'reason'],
    ['data', 'statusMessage'],
    ['data', 'status_reason'],
    ['data', 'fail_reason'],
    ['message'],
    ['reason'],
    ['statusMessage'],
    ['status_reason'],
    ['fail_reason'],
    ['ErrorMessage'],
  ];
  const found = [];
  for (const pathParts of paths) {
    const value = rawValueAt(raw, pathParts);
    if (value && !found.includes(value)) found.push(value);
  }
  return truncate(found.join(' / '), 260);
}

function assetRequestId(raw) {
  return clean(
    raw?.requestId
      || raw?.request_id
      || raw?.ResponseMetadata?.RequestId
      || raw?.Result?.RequestId
      || raw?.Data?.RequestId
      || '',
  );
}

function materialContext(item, options = {}) {
  const kind = clean(item?.kind || options.kind || 'image').toLowerCase();
  const index = Number(options.materialIndex || item?.materialIndex || 0);
  const total = Number(options.materialTotal || item?.materialTotal || 0);
  const source = mediaValue(item);
  const title = clean(item?.title || item?.name || item?.filename || item?.label || '');
  const order = index > 0 ? `#${index}${total > 0 ? `/${total}` : ''}` : '';
  return {
    kind,
    index,
    total,
    order,
    title,
    source,
    sourceForMessage: truncate(redactUrl(source), 220),
  };
}

function materialContextText(context) {
  return [
    context.order ? `素材${context.order}` : '素材',
    context.kind ? `类型=${context.kind}` : '',
    context.title ? `名称=${truncate(context.title, 80)}` : '',
    context.sourceForMessage ? `来源=${context.sourceForMessage}` : '',
  ].filter(Boolean).join('，');
}

function decorateMaterialError(error, context, extra = {}) {
  const err = error instanceof Error ? error : new Error(String(error || '火山素材处理失败'));
  if (err.volcengineMaterialDecorated) return err;
  const step = clean(extra.step || '');
  const original = clean(err.message || '火山素材处理失败');
  const detail = materialContextText(context);
  err.message = [original, step ? `步骤=${step}` : '', detail ? `素材信息：${detail}` : '']
    .filter(Boolean)
    .join('；');
  err.volcengineMaterialDecorated = true;
  err.materialContext = context;
  if (extra.assetId) err.assetId = extra.assetId;
  if (extra.assetStatus) err.assetStatus = extra.assetStatus;
  if (extra.raw && !err.raw) err.raw = extra.raw;
  return err;
}

function shouldUseVolcenginePrivateMedia(provider) {
  return provider?.volcengineConfig?.premiumCreativePackEnabled === true;
}

function cacheGet(cache, key, now) {
  const hit = cache.get(key);
  if (!hit || hit.expiresAt <= now) {
    if (hit) cache.delete(key);
    return null;
  }
  return hit.value;
}

function cacheSet(cache, key, value, ttlMs, now) {
  cache.set(key, { value, expiresAt: now + ttlMs });
  return value;
}

function providerCacheKey(provider) {
  const cfg = providerAssetConfig(provider);
  return crypto
    .createHash('sha256')
    .update(`${cfg.accessKeyId}\n${cfg.projectName}\n${cfg.region}`)
    .digest('hex');
}

function sourceCacheKey(provider, source, kind) {
  return crypto
    .createHash('sha256')
    .update(`${providerCacheKey(provider)}\n${kind}\n${source}`)
    .digest('hex');
}

async function getOrCreateAssetGroup(provider, options = {}) {
  const cfg = providerAssetConfig(provider);
  if (cfg.assetGroupId) return cfg.assetGroupId;
  const now = Number(options.now?.() ?? Date.now());
  const key = providerCacheKey(provider);
  const cached = cacheGet(groupCache, key, now);
  if (cached) return cached;
  const createGroupImpl = options.createAssetGroupImpl || createAssetGroup;
  const group = await createGroupImpl(provider, {
    groupName: options.groupName || 't8-seedance-assets',
    description: 'T8 Penguin Canvas Seedance private assets',
  });
  if (!group?.assetGroupId) throw new Error('CreateAssetGroup 没有返回 AssetGroupId。');
  return cacheSet(groupCache, key, group.assetGroupId, GROUP_CACHE_TTL_MS, now);
}

async function waitForAssetActive(provider, asset, options = {}) {
  if (!asset?.assetId) throw new Error('CreateAsset 没有返回 AssetId。');
  const getAssetImpl = options.getAssetImpl || getAsset;
  const sleepImpl = options.sleepImpl || sleep;
  const attempts = Math.max(1, Math.min(20, Number(options.pollAttempts ?? 8)));
  const intervalMs = Math.max(0, Math.min(5000, Number(options.pollIntervalMs ?? 1500)));
  const context = materialContext(options.materialItem || {}, options);
  let latest = asset;
  for (let index = 0; index < attempts; index += 1) {
    if (latest?.succeeded) return latest;
    if (latest?.failed) {
      const reason = assetRawReason(latest.raw);
      const requestId = assetRequestId(latest.raw || latest);
      const details = [
        `状态=${latest.status || 'FAILED'}`,
        `assetId=${latest.assetId || asset.assetId}`,
        requestId ? `requestId=${requestId}` : '',
        reason ? `原因=${reason}` : '',
        materialContextText(context),
      ].filter(Boolean).join('；');
      const err = new Error(`火山素材处理失败：${details}`);
      err.raw = latest.raw;
      err.assetId = latest.assetId || asset.assetId;
      err.assetStatus = latest.status || '';
      err.materialContext = context;
      err.volcengineMaterialDecorated = true;
      throw err;
    }
    if (index > 0 && intervalMs > 0) await sleepImpl(intervalMs);
    try {
      latest = await getAssetImpl(provider, asset.assetId);
    } catch (e) {
      throw decorateMaterialError(e, context, {
        step: 'GetAsset',
        assetId: asset.assetId,
        raw: e?.raw,
      });
    }
  }
  if (latest?.succeeded) return latest;
  const reason = assetRawReason(latest?.raw);
  const requestId = assetRequestId(latest?.raw || latest);
  const details = [
    `状态=${latest?.status || 'UNKNOWN'}`,
    `assetId=${latest?.assetId || asset.assetId}`,
    requestId ? `requestId=${requestId}` : '',
    reason ? `原因=${reason}` : '',
    materialContextText(context),
  ].filter(Boolean).join('；');
  const err = new Error(`火山素材等待可用超时：${details}`);
  err.raw = latest?.raw;
  err.assetId = latest?.assetId || asset.assetId;
  err.assetStatus = latest?.status || '';
  err.materialContext = context;
  err.volcengineMaterialDecorated = true;
  throw err;
}

async function uploadPrivateMedia(provider, item, options = {}) {
  const source = mediaValue(item);
  const kind = clean(item?.kind || options.kind || 'image').toLowerCase();
  const context = materialContext({ ...item, kind }, options);
  if (!source) throw new Error(`缺少${kind}素材地址。`);
  if (source.startsWith('asset://')) {
    if (kind !== 'image') throw new Error('asset:// 仅支持图片素材，音频和视频会自动改用私有签名 URL。');
    return { ...item, url: source, kind, assetUri: source };
  }

  const now = Number(options.now?.() ?? Date.now());
  const key = sourceCacheKey(provider, source, kind);
  const cached = cacheGet(mediaCache, key, now);
  if (cached) return { ...cached, role: mediaRole(item) || cached.role };

  const resolveSourceImpl = options.resolveUploadSourceImpl || resolveUploadSource;
  const uploadImpl = options.uploadImpl || uploadVolcengineTosAsset;
  const preSignImpl = options.getPreSignedUrlImpl || getPreSignedUrl;
  let filePath = '';
  try {
    filePath = await resolveSourceImpl(source);
  } catch (e) {
    throw decorateMaterialError(e, context, { step: '读取本地素材' });
  }
  const contentType = (options.mimeFromPathImpl || mimeFromPath)(filePath);
  let uploaded;
  try {
    uploaded = await uploadImpl(provider, {
      filePath,
      contentType,
      kind,
      title: clean(item?.title || path.basename(filePath)) || `${kind}-reference`,
    });
  } catch (e) {
    throw decorateMaterialError(e, context, { step: '上传到火山 TOS' });
  }
  if (!uploaded?.key) {
    throw decorateMaterialError(new Error('火山 TOS 上传成功，但没有返回对象键。'), context, { step: '上传到火山 TOS' });
  }
  const signedUrl = preSignImpl(provider, uploaded.key, { expires: 604800 });

  let result;
  if (kind === 'image') {
    let assetGroupId = '';
    try {
      assetGroupId = await getOrCreateAssetGroup(provider, options);
    } catch (e) {
      throw decorateMaterialError(e, context, { step: 'CreateAssetGroup' });
    }
    const createAssetImpl = options.createAssetImpl || createAsset;
    const title = clean(item?.title || uploaded.filename || path.basename(filePath));
    let created;
    try {
      created = await createAssetImpl(provider, {
        url: signedUrl,
        assetGroupId,
        name: title,
        contentType,
        assetType: 'Image',
      });
    } catch (e) {
      throw decorateMaterialError(e, context, { step: 'CreateAsset', raw: e?.raw });
    }
    const active = await waitForAssetActive(provider, created, {
      ...options,
      materialItem: { ...item, kind, title, url: source },
    });
    const assetUri = active.assetUri || `asset://${active.assetId}`;
    result = { ...item, url: assetUri, kind, role: mediaRole(item), assetUri, assetId: active.assetId, assetGroupId };
  } else {
    result = { ...item, url: signedUrl, kind, role: mediaRole(item), tosKey: uploaded.key };
  }
  return cacheSet(mediaCache, key, result, MEDIA_CACHE_TTL_MS, now);
}

async function privatizeVolcengineMedia(provider, items, options = {}) {
  if (!shouldUseVolcenginePrivateMedia(provider)) return items;
  providerAssetConfig(provider);
  const output = [];
  const list = Array.isArray(items) ? items : [];
  for (const [index, item] of list.entries()) {
    if (!mediaValue(item)) continue;
    output.push(await uploadPrivateMedia(provider, item, {
      ...options,
      materialIndex: index + 1,
      materialTotal: list.length,
    }));
  }
  return output;
}

function clearVolcenginePrivateMediaCaches() {
  groupCache.clear();
  mediaCache.clear();
}

module.exports = {
  clearVolcenginePrivateMediaCaches,
  getOrCreateAssetGroup,
  privatizeVolcengineMedia,
  shouldUseVolcenginePrivateMedia,
  uploadPrivateMedia,
  waitForAssetActive,
};
