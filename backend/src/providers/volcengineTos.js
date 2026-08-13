'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { TosClient } = require('@volcengine/tos-sdk');

const DEFAULT_REGION = 'cn-beijing';
const DEFAULT_TOS_BUCKET = 'ruijiangshuzi';
const TOS_ALGORITHM = 'TOS4-HMAC-SHA256';

function cleanText(value, fallback = '') {
  return String(value || fallback).replace(/\s+/g, ' ').trim();
}

function cleanSecret(value) {
  return String(value || '').trim();
}

function normalizeRegion(value, fallback = DEFAULT_REGION) {
  const text = cleanText(value, fallback)
    .replace(/\s+/g, '')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .toLowerCase();
  if (!text) return fallback;
  if (text === 'cn-beijing' || text.includes('北京') || text.includes('beijing')) return 'cn-beijing';
  if (text === 'cn-shanghai' || text.includes('上海') || text.includes('shanghai')) return 'cn-shanghai';
  if (text === 'cn-guangzhou' || text.includes('广州') || text.includes('guangzhou')) return 'cn-guangzhou';
  return /^[a-z]+-[a-z0-9-]+$/.test(text) ? text : fallback;
}

function safePathPart(value, fallback = 'asset') {
  const text = cleanText(value, fallback)
    .replace(/\.[^.\\/]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return text || fallback;
}

function endpointForRegion(region) {
  return `tos-${region}.volces.com`;
}

function normalizeEndpoint(value, region) {
  const raw = cleanText(value, endpointForRegion(region))
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/\/+$/, '');
  return raw || endpointForRegion(region);
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function hmac(key, value, encoding) {
  return crypto.createHmac('sha256', key).update(value).digest(encoding);
}

function tosDate(date = new Date()) {
  const xDate = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  return { xDate, dateOnly: xDate.slice(0, 8) };
}

function tosSigningKey(secretAccessKey, dateOnly, region) {
  const kDate = hmac(secretAccessKey, dateOnly);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, 'tos');
  return hmac(kService, 'request');
}

function uriEncode(value) {
  return encodeURIComponent(String(value)).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

function encodeObjectKey(key) {
  return String(key || '')
    .replace(/^\/+/, '')
    .split('/')
    .map(uriEncode)
    .join('/');
}

function canonicalQueryString(params) {
  return Object.entries(params)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${uriEncode(key)}=${uriEncode(value)}`)
    .join('&');
}

function providerTosConfig(provider) {
  const cfg = provider?.volcengineConfig || {};
  const accessKeyId = cleanSecret(cfg.accessKeyId || cfg.accessKeyID || cfg.ak);
  const accessKeySecret = cleanSecret(cfg.secretAccessKey || cfg.secretKey || cfg.sk);
  if (!accessKeyId || !accessKeySecret) {
    throw new Error('请先在火山高级项填写 Access Key ID 和 Secret Access Key。');
  }
  const region = normalizeRegion(cfg.region, DEFAULT_REGION);
  const bucket = cleanText(
    cfg.tosBucket || cfg.assetBucket || cfg.volcTosBucket || cfg.project || cfg.projectName,
    DEFAULT_TOS_BUCKET,
  ) || DEFAULT_TOS_BUCKET;
  return {
    accessKeyId,
    accessKeySecret,
    region,
    bucket,
    endpoint: normalizeEndpoint(cfg.tosEndpoint || cfg.assetTosEndpoint || '', region),
  };
}

function createTosClient(cfg) {
  return new TosClient({
    accessKeyId: cfg.accessKeyId,
    accessKeySecret: cfg.accessKeySecret,
    region: cfg.region,
    endpoint: cfg.endpoint,
  });
}

function getPreSignedUrl(provider, key, options = {}) {
  const cfg = providerTosConfig(provider);
  const objectKey = String(key || '').replace(/^\/+/, '');
  if (!objectKey) throw new Error('TOS 预签名 URL 需要对象键。');

  const requestedExpires = Number(options.expires);
  const expires = Number.isFinite(requestedExpires)
    ? Math.max(1, Math.min(604800, Math.trunc(requestedExpires)))
    : 604800;
  return createTosClient(cfg).getPreSignedUrl({
    bucket: cfg.bucket,
    key: objectKey,
    method: 'GET',
    expires,
  });
}

function objectKeyForFile(filePath, options = {}) {
  const ext = path.extname(filePath || '').toLowerCase() || '.bin';
  const title = safePathPart(options.title || options.name || path.basename(filePath), 'asset');
  const kind = safePathPart(options.kind || 'image', 'image');
  const date = new Date().toISOString().slice(0, 10);
  const nonce = crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex');
  return `t8-canvas/${kind}/${date}/${title}-${nonce}${ext}`;
}

async function uploadVolcengineTosAsset(provider, options = {}) {
  const filePath = options.filePath;
  if (!filePath) throw new Error('TOS 上传需要本地文件路径。');
  const cfg = providerTosConfig(provider);
  const key = options.key || objectKeyForFile(filePath, options);
  const contentType = options.contentType || 'application/octet-stream';
  try {
    await createTosClient(cfg).putObjectFromFile({
      bucket: cfg.bucket,
      key: String(key || '').replace(/^\/+/, ''),
      filePath,
      contentType,
    });
  } catch (e) {
    const detail = e?.data ? JSON.stringify(e.data) : (e?.message || String(e));
    const err = new Error(`[volc-tos] PutObject 失败: ${detail.slice(0, 500)}`);
    err.statusCode = e?.statusCode || e?.status || 0;
    throw err;
  }
  const stat = await fs.promises.stat(filePath);
  return {
    provider: 'volcengine-tos',
    targetId: '',
    label: `Volcengine TOS/${cfg.bucket}`,
    bucket: cfg.bucket,
    key,
    tosUri: `tos://${cfg.bucket}/${key}`,
    url: `tos://${cfg.bucket}/${key}`,
    filename: path.basename(filePath),
    size: stat.size,
    mime: options.contentType || '',
    kind: options.kind || 'image',
  };
}

module.exports = {
  getPreSignedUrl,
  providerTosConfig,
  uploadVolcengineTosAsset,
};
