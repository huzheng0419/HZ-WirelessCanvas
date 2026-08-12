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

function mediaValue(item) {
  if (typeof item === 'string') return clean(item);
  return clean(item?.url || item?.imageUrl || item?.videoUrl || item?.audioUrl || item?.value);
}

function mediaRole(item) {
  return typeof item === 'object' && item ? clean(item.role || item.mediaRole) : '';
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
  let latest = asset;
  for (let index = 0; index < attempts; index += 1) {
    if (latest?.succeeded) return latest;
    if (latest?.failed) throw new Error(`火山素材处理失败：${latest.status || latest.assetId}`);
    if (index > 0 && intervalMs > 0) await sleepImpl(intervalMs);
    latest = await getAssetImpl(provider, asset.assetId);
  }
  if (latest?.succeeded) return latest;
  throw new Error(`火山素材等待可用超时：${latest?.status || asset.assetId}`);
}

async function uploadPrivateMedia(provider, item, options = {}) {
  const source = mediaValue(item);
  const kind = clean(item?.kind || options.kind || 'image').toLowerCase();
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
  const filePath = await resolveSourceImpl(source);
  const contentType = (options.mimeFromPathImpl || mimeFromPath)(filePath);
  const uploaded = await uploadImpl(provider, {
    filePath,
    contentType,
    kind,
    title: clean(item?.title || path.basename(filePath)) || `${kind}-reference`,
  });
  if (!uploaded?.key) throw new Error('火山 TOS 上传成功，但没有返回对象键。');
  const signedUrl = preSignImpl(provider, uploaded.key, { expires: 604800 });

  let result;
  if (kind === 'image') {
    const assetGroupId = await getOrCreateAssetGroup(provider, options);
    const createAssetImpl = options.createAssetImpl || createAsset;
    const created = await createAssetImpl(provider, {
      url: signedUrl,
      assetGroupId,
      name: clean(item?.title || uploaded.filename || path.basename(filePath)),
      contentType,
      assetType: 'Image',
    });
    const active = await waitForAssetActive(provider, created, options);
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
  for (const item of Array.isArray(items) ? items : []) {
    if (!mediaValue(item)) continue;
    output.push(await uploadPrivateMedia(provider, item, options));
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
