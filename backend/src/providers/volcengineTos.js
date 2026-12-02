'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DEFAULT_REGION = 'cn-beijing';
const DEFAULT_TOS_BUCKET = 'ruijiangshuzi';
const TOS_ALGORITHM = 'TOS4-HMAC-SHA256';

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
  const rawBucket = cleanText(
    cfg.tosBucket || cfg.assetBucket || cfg.volcTosBucket || cfg.project || cfg.projectName,
    '',
  );
  if (!rawBucket || rawBucket.toLowerCase() === 'default') {
    throw new Error('请先在 API 设置 → 火山引擎高级项里填写真实的 TOS 桶名称，不要使用 default。');
  }
  const bucket = rawBucket;
  return {
    accessKeyId,
    accessKeySecret,
    region,
    bucket,
    endpoint: normalizeEndpoint(cfg.tosEndpoint || cfg.assetTosEndpoint || '', region),
  };
}

function extractTosError(detail) {
  const text = String(detail || '').trim();
  if (!text) return {};
  try {
    const raw = JSON.parse(text);
    return {
      code: String(raw.Code || raw.code || '').trim(),
      message: String(raw.Message || raw.message || '').trim(),
      requestId: String(raw.RequestId || raw.requestId || '').trim(),
    };
  } catch {
    const code = /"Code"\s*:\s*"([^"]+)"/i.exec(text)?.[1] || '';
    const message = /"Message"\s*:\s*"([^"]+)"/i.exec(text)?.[1] || '';
    const requestId = /"RequestId"\s*:\s*"([^"]+)"/i.exec(text)?.[1] || '';
    return { code, message, requestId };
  }
}

function friendlyTosUploadError(status, cfg, detail) {
  const parsed = extractTosError(detail);
  const code = parsed.code || `HTTP_${status}`;
  let reason = parsed.message || String(detail || '').slice(0, 180);
  if (/InvalidAccessKeyId/i.test(code) || /access key/i.test(reason)) {
    reason = '火山 Access Key ID 无效，或者这台电脑没有填写正确的火山 AK/SK。';
  } else if (/SignatureDoesNotMatch/i.test(code)) {
    reason = '火山 Secret Access Key、区域或桶配置不匹配，签名校验失败。';
  } else if (/NoSuchBucket|BucketNotFound/i.test(code)) {
    reason = '火山 TOS 桶不存在，请检查桶名称和区域。';
  } else if (!reason) {
    reason = '火山 TOS 上传失败。';
  }
  const requestId = parsed.requestId ? `，RequestId=${parsed.requestId}` : '';
  return `火山 TOS 上传失败：${reason}（${code}，HTTP ${status}，bucket=${cfg.bucket}，region=${cfg.region}，endpoint=${cfg.endpoint}${requestId}）`;
}

function getPreSignedUrl(provider, key, options = {}) {
  const cfg = providerTosConfig(provider);
  const encodedKey = encodeObjectKey(key);
  if (!encodedKey) throw new Error('TOS 预签名 URL 需要对象键。');

  const requestedExpires = Number(options.expires);
  const expires = Number.isFinite(requestedExpires)
    ? Math.max(1, Math.min(604800, Math.trunc(requestedExpires)))
    : 604800;
  const now = options.now instanceof Date ? options.now : new Date();
  const { xDate, dateOnly } = tosDate(now);
  const host = `${cfg.bucket}.${cfg.endpoint}`;
  const credentialScope = `${dateOnly}/${cfg.region}/tos/request`;
  const signedHeaders = 'host';
  const payloadHash = 'UNSIGNED-PAYLOAD';
  const query = {
    'X-Tos-Algorithm': TOS_ALGORITHM,
    'X-Tos-Content-Sha256': payloadHash,
    'X-Tos-Credential': `${cfg.accessKeyId}/${credentialScope}`,
    'X-Tos-Date': xDate,
    'X-Tos-Expires': String(expires),
    'X-Tos-SignedHeaders': signedHeaders,
  };
  const canonicalQuery = canonicalQueryString(query);
  const canonicalRequest = [
    'GET',
    `/${encodedKey}`,
    canonicalQuery,
    `host:${host}\n`,
    signedHeaders,
    payloadHash,
  ].join('\n');
  const stringToSign = [
    TOS_ALGORITHM,
    xDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');
  query['X-Tos-Signature'] = hmac(
    tosSigningKey(cfg.accessKeySecret, dateOnly, cfg.region),
    stringToSign,
    'hex',
  );

  return `https://${host}/${encodedKey}?${canonicalQueryString(query)}`;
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
  const bytes = await fs.promises.readFile(filePath);
  const contentType = options.contentType || 'application/octet-stream';
  const host = `${cfg.bucket}.${cfg.endpoint}`;
  const { xDate, dateOnly } = tosDate();
  const payloadHash = sha256Hex(bytes);
  const headersToSign = {
    host,
    'x-tos-date': xDate,
    'x-tos-content-sha256': payloadHash,
    'content-type': contentType,
    'content-length': String(bytes.length),
  };
  const signedHeaderNames = Object.keys(headersToSign).sort();
  const canonicalHeaders = `${signedHeaderNames.map((name) => `${name}:${headersToSign[name]}`).join('\n')}\n`;
  const signedHeaders = signedHeaderNames.join(';');
  const canonicalRequest = [
    'PUT',
    `/${encodeObjectKey(key)}`,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');
  const credentialScope = `${dateOnly}/${cfg.region}/tos/request`;
  const stringToSign = [
    TOS_ALGORITHM,
    xDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');
  const signature = hmac(tosSigningKey(cfg.accessKeySecret, dateOnly, cfg.region), stringToSign, 'hex');
  const authorization = `${TOS_ALGORITHM} Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  const res = await fetch(`https://${host}/${encodeObjectKey(key)}`, {
    method: 'PUT',
    headers: {
      ...headersToSign,
      Authorization: authorization,
    },
    body: new Uint8Array(bytes),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    const err = new Error(friendlyTosUploadError(res.status, cfg, detail));
    err.statusCode = res.status;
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
