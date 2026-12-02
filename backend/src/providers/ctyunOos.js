'use strict';

// 天翼云对象存储（OBS，S3 兼容）上传 + 预签名 URL（AWS SigV4）
// 参考 volcengineTos.js 的结构，但用标准 AWS4-HMAC-SHA256 签名（service = s3）。

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DEFAULT_REGION = 'cn-ahwh1';
const DEFAULT_SERVICE = 's3';
const AWS4_ALGORITHM = 'AWS4-HMAC-SHA256';
const OBJECT_KEY_PREFIX = 'hz-canvas';

function cleanText(value, fallback = '') {
  return String(value || fallback).replace(/\s+/g, ' ').trim();
}

function cleanSecret(value) {
  return String(value || '').trim().replace(/\s+/g, '');
}

function normalizeRegion(value, fallback = DEFAULT_REGION) {
  const text = cleanText(value, fallback)
    .replace(/\s+/g, '')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .toLowerCase();
  return text || fallback;
}

function normalizeEndpoint(value, region = DEFAULT_REGION) {
  const raw = cleanText(value, `obs.${region}.ctyun.cn`)
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/\/+$/, '');
  return raw || `obs.${region}.ctyun.cn`;
}

function safePathPart(value, fallback = 'asset') {
  const text = cleanText(value, fallback)
    .replace(/\.[^.\\/]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return text || fallback;
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function hmac(key, value, encoding) {
  return crypto.createHmac('sha256', key).update(value).digest(encoding);
}

function amzDate(date = new Date()) {
  const xAmzDate = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  return { xAmzDate, dateOnly: xAmzDate.slice(0, 8) };
}

function signingKey(secretAccessKey, dateOnly, region, service = DEFAULT_SERVICE) {
  const kDate = hmac(`AWS4${secretAccessKey}`, dateOnly);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  return hmac(kService, 'aws4_request');
}

function uriEncode(value) {
  return encodeURIComponent(String(value)).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

function encodeObjectKey(key) {
  return String(key || '')
    .replace(/^\/+/, '')
    .split('/')
    .map((part) => uriEncode(part))
    .join('/');
}

function canonicalQueryString(params) {
  return Object.entries(params)
    .filter(([, v]) => v != null && v !== '')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${uriEncode(key)}=${uriEncode(value)}`)
    .join('&');
}

// 配置解析：从 ctyun-seedance provider 的 ctyunOosConfig 或 options.ctyunOosConfig 读取
function providerOosConfig(provider, options = {}) {
  const cfg = options.ctyunOosConfig || provider?.ctyunOosConfig || {};
  const accessKeyId = cleanSecret(cfg.accessKeyId || cfg.ak || cfg.accessKeyID);
  const accessKeySecret = cleanSecret(cfg.secretAccessKey || cfg.sk || cfg.secretKey);
  if (!accessKeyId || !accessKeySecret) {
    throw new Error('请先在 API 设置 → 天翼云 Seedance → 天翼云 OBS 桶里填写 Access Key ID 和 Secret Access Key。');
  }
  const bucket = cleanText(cfg.bucket || cfg.bucketName, '');
  if (!bucket) throw new Error('请填写天翼云 OBS 桶名称。');
  const region = normalizeRegion(cfg.region, DEFAULT_REGION);
  const endpoint = normalizeEndpoint(cfg.endpoint, region);
  const presign = cfg.presign !== false; // 默认预签名 URL（桶无需公开读）
  return { accessKeyId, accessKeySecret, bucket, region, endpoint, presign };
}

function hostFor(cfg) {
  return `${cfg.bucket}.${cfg.endpoint}`;
}

function objectKeyForFile(filePath, options = {}) {
  const ext = path.extname(filePath || '').toLowerCase() || '.bin';
  const title = safePathPart(options.title || options.name || path.basename(filePath), 'asset');
  const kind = safePathPart(options.kind || 'image', 'image');
  const date = new Date().toISOString().slice(0, 10);
  const nonce = crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex');
  return `${OBJECT_KEY_PREFIX}/${kind}/${date}/${title}-${nonce}${ext}`;
}

// PUT 上传对象（支持 filePath 或直接 buffer）
async function uploadOosAsset(provider, options = {}) {
  const cfg = providerOosConfig(provider, options);
  let bytes = options.buffer;
  let filePath = options.filePath;
  if (!bytes) {
    if (!filePath) throw new Error('天翼云 OBS 上传需要本地文件路径或字节内容。');
    bytes = await fs.promises.readFile(filePath);
  }
  const key = options.key || objectKeyForFile(filePath || options.filename || 'upload.bin', options);
  const contentType = options.contentType || 'application/octet-stream';
  const host = hostFor(cfg);
  const { xAmzDate, dateOnly } = amzDate();
  const payloadHash = sha256Hex(Buffer.from(bytes));
  const headers = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': xAmzDate,
    'content-type': contentType,
    'content-length': String(Buffer.from(bytes).length),
  };
  const signedHeaderNames = Object.keys(headers).sort();
  const canonicalHeaders = `${signedHeaderNames.map((name) => `${name}:${headers[name]}`).join('\n')}\n`;
  const signedHeaders = signedHeaderNames.join(';');
  const canonicalRequest = ['PUT', `/${encodeObjectKey(key)}`, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const credentialScope = `${dateOnly}/${cfg.region}/s3/aws4_request`;
  const stringToSign = [AWS4_ALGORITHM, xAmzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');
  const signature = hmac(signingKey(cfg.accessKeySecret, dateOnly, cfg.region), stringToSign, 'hex');
  const authorization = `${AWS4_ALGORITHM} Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  const fetchImpl = options.fetchImpl || fetch;
  const res = await fetchImpl(`https://${host}/${encodeObjectKey(key)}`, {
    method: 'PUT',
    headers: { ...headers, Authorization: authorization },
    body: new Uint8Array(Buffer.from(bytes)),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    const err = new Error(friendlyOosUploadError(res.status, cfg, detail));
    err.statusCode = res.status;
    throw err;
  }
  const stat = filePath ? await fs.promises.stat(filePath).catch(() => null) : null;
  return {
    provider: 'ctyun-obs',
    bucket: cfg.bucket,
    key,
    url: `obs://${cfg.bucket}/${key}`,
    filename: options.filename || path.basename(filePath || 'upload.bin'),
    size: stat ? stat.size : Buffer.from(bytes).length,
    mime: contentType,
    kind: options.kind || 'image',
    publicUrl: publicObjectUrl(cfg, key, options),
    getPreSignedUrl: (opts = {}) => oosPreSignedUrl(cfg, key, opts),
  };
}

function publicObjectUrl(cfg, key, options = {}) {
  return `https://${hostFor(cfg)}/${encodeObjectKey(key)}`;
}

// 预签名 GET URL（供网关拉取对象）
function oosPreSignedUrl(cfg, key, options = {}) {
  const encodedKey = encodeObjectKey(key);
  if (!encodedKey) throw new Error('天翼云 OBS 预签名 URL 需要对象键。');
  const requestedExpires = Number(options.expires);
  const expires = Number.isFinite(requestedExpires)
    ? Math.max(1, Math.min(604800, Math.trunc(requestedExpires)))
    : 604800;
  const now = options.now instanceof Date ? options.now : new Date();
  const { xAmzDate, dateOnly } = amzDate(now);
  const host = hostFor(cfg);
  const credentialScope = `${dateOnly}/${cfg.region}/s3/aws4_request`;
  const query = {
    'X-Amz-Algorithm': AWS4_ALGORITHM,
    'X-Amz-Credential': `${cfg.accessKeyId}/${credentialScope}`,
    'X-Amz-Date': xAmzDate,
    'X-Amz-Expires': String(expires),
    'X-Amz-SignedHeaders': 'host',
  };
  const canonicalQuery = canonicalQueryString(query);
  const canonicalRequest = ['GET', `/${encodedKey}`, canonicalQuery, `host:${host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const stringToSign = [AWS4_ALGORITHM, xAmzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');
  query['X-Amz-Signature'] = hmac(signingKey(cfg.accessKeySecret, dateOnly, cfg.region), stringToSign, 'hex');
  return `https://${host}/${encodedKey}?${canonicalQueryString(query)}`;
}

function extractOosError(detail) {
  const text = String(detail || '').trim();
  if (!text) return {};
  try {
    const raw = JSON.parse(text);
    return { code: String(raw.Code || raw.code || '').trim(), message: String(raw.Message || raw.message || '').trim(), requestId: String(raw.RequestId || raw.requestId || '').trim() };
  } catch {
    const code = /"Code"\s*:\s*"([^"]+)"/i.exec(text)?.[1] || /<Code>([^<]+)<\/Code>/i.exec(text)?.[1] || '';
    const message = /"Message"\s*:\s*"([^"]+)"/i.exec(text)?.[1] || /<Message>([^<]+)<\/Message>/i.exec(text)?.[1] || '';
    const requestId = /"RequestId"\s*:\s*"([^"]+)"/i.exec(text)?.[1] || /<RequestId>([^<]+)<\/RequestId>/i.exec(text)?.[1] || '';
    return { code, message, requestId };
  }
}

function friendlyOosUploadError(status, cfg, detail) {
  const parsed = extractOosError(detail);
  const code = parsed.code || `HTTP_${status}`;
  let reason = parsed.message || String(detail || '').slice(0, 180);
  if (/InvalidAccessKeyId|SignatureDoesNotMatch|AccessDenied/i.test(code)) {
    reason = '天翼云 OBS AK/SK 无效或没有该桶的写权限，请核对对象存储 AccessKey。';
  } else if (/NoSuchBucket|BucketNotFound/i.test(code)) {
    reason = '天翼云 OBS 桶不存在，请检查桶名称、区域与 Endpoint。';
  } else if (!reason) {
    reason = '天翼云 OBS 上传失败。';
  }
  const requestId = parsed.requestId ? `，RequestId=${parsed.requestId}` : '';
  return `天翼云 OBS 上传失败：${reason}（${code}，HTTP ${status}，bucket=${cfg.bucket}，region=${cfg.region}，endpoint=${cfg.endpoint}${requestId}）`;
}

module.exports = {
  oosPreSignedUrl,
  providerOosConfig,
  publicObjectUrl,
  uploadOosAsset,
};
