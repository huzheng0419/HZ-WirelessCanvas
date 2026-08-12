'use strict';

const crypto = require('crypto');

const DEFAULT_ARK_ACTION_ENDPOINT = 'https://ark.cn-beijing.volcengineapi.com';
const DEFAULT_ARK_ACTION_VERSION = '2024-01-01';
const DEFAULT_ARK_SERVICE = 'ark';
const DEFAULT_ARK_REGION = 'cn-beijing';
const DEFAULT_ASSET_GROUP_NAME = 't8-seedance-assets';
const SUCCESS_ASSET_STATUSES = new Set(['ACTIVE', 'SUCCESS', 'SUCCEED', 'SUCCEEDED', 'COMPLETED', 'COMPLETE', 'DONE', 'READY', 'AVAILABLE']);
const FAILURE_ASSET_STATUSES = new Set(['FAILURE', 'FAILED', 'FAIL', 'ERROR', 'ERRORED', 'CANCELED', 'CANCELLED', 'REJECTED', 'EXPIRED']);

function cleanText(value, fallback = '') {
  return String(value || fallback).replace(/\s+/g, ' ').trim();
}

function cleanSecret(value) {
  return String(value || '').trim();
}

function normalizeRegion(value, fallback = DEFAULT_ARK_REGION) {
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

function sanitizeAssetGroupName(value) {
  const text = cleanText(value, DEFAULT_ASSET_GROUP_NAME);
  return text.slice(0, 80) || DEFAULT_ASSET_GROUP_NAME;
}

function sanitizeAssetName(value, fallback = 'asset') {
  return cleanText(value, fallback).slice(0, 120) || fallback;
}

function normalizeAssetType(value) {
  const text = cleanText(value || 'Image').toLowerCase();
  if (text === 'video') return 'Video';
  if (text === 'audio') return 'Audio';
  return 'Image';
}

function normalizeEndpoint(value) {
  const raw = cleanText(value, DEFAULT_ARK_ACTION_ENDPOINT).replace(/\/+$/, '');
  return /^https?:\/\//i.test(raw) ? raw : DEFAULT_ARK_ACTION_ENDPOINT;
}

function endpointForProvider(provider, cfg) {
  return normalizeEndpoint(cfg.assetEndpoint || cfg.openApiEndpoint || DEFAULT_ARK_ACTION_ENDPOINT);
}

function actionUrl(endpoint, query) {
  const parsed = new URL(endpoint);
  const search = queryString(query);
  return {
    url: `${parsed.origin}/?${search}`,
    signUrl: `${parsed.origin}/`,
  };
}
function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function hmac(key, value, encoding) {
  return crypto.createHmac('sha256', key).update(value).digest(encoding);
}

function amzDate(date = new Date()) {
  return date.toISOString().replace(/[:-]|\.\d{3}/g, '');
}

function queryString(params) {
  return Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== null && String(value) !== '')
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('&');
}

function authorizationHeader({ method, url, query, body, accessKeyId, secretAccessKey, region, service, now = new Date() }) {
  const parsed = new URL(url);
  const payload = typeof body === 'string' ? body : JSON.stringify(body || {});
  const payloadHash = sha256Hex(payload);
  const xDate = amzDate(now);
  const shortDate = xDate.slice(0, 8);
  const canonicalUri = parsed.pathname || '/';
  const canonicalQueryString = queryString(query);
  const host = parsed.host;
  const signedHeaders = 'host;x-content-sha256;x-date';
  const canonicalHeaders = [
    `host:${host}`,
    `x-content-sha256:${payloadHash}`,
    `x-date:${xDate}`,
    '',
  ].join('\n');
  const canonicalRequest = [
    method.toUpperCase(),
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');
  const credentialScope = `${shortDate}/${region}/${service}/request`;
  const stringToSign = [
    'HMAC-SHA256',
    xDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');
  const kDate = hmac(secretAccessKey, shortDate);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'request');
  const signature = hmac(kSigning, stringToSign, 'hex');
  return {
    headers: {
      Host: host,
      'Content-Type': 'application/json',
      'X-Content-Sha256': payloadHash,
      'X-Date': xDate,
      Authorization: `HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
    payload,
  };
}

function providerAssetConfig(provider) {
  const cfg = provider?.volcengineConfig || {};
  const accessKeyId = cleanSecret(cfg.accessKeyId || cfg.accessKeyID || cfg.ak);
  const secretAccessKey = cleanSecret(cfg.secretAccessKey || cfg.secretKey || cfg.sk);
  if (!accessKeyId || !secretAccessKey) {
    throw new Error('请先在火山高级项填写 Access Key ID 和 Secret Access Key。');
  }
  return {
    accessKeyId,
    secretAccessKey,
    projectName: cleanText(cfg.project || cfg.projectName, 'default') || 'default',
    assetGroupId: cleanText(cfg.assetGroupId || cfg.asset_group_id || ''),
    region: normalizeRegion(cfg.region, DEFAULT_ARK_REGION),
    service: cleanText(cfg.service, DEFAULT_ARK_SERVICE) || DEFAULT_ARK_SERVICE,
    endpoint: endpointForProvider(provider, cfg),
    version: cleanText(cfg.assetVersion, DEFAULT_ARK_ACTION_VERSION) || DEFAULT_ARK_ACTION_VERSION,
    enabled: cfg.premiumCreativePackEnabled !== false,
  };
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

function upstreamError(raw, fallback) {
  return cleanText(
    raw?.ResponseMetadata?.Error?.Message
      || raw?.error?.message
      || raw?.message
      || raw?.Msg
      || fallback,
    fallback,
  );
}

function extractRequestId(raw) {
  return cleanText(raw?.ResponseMetadata?.RequestId || raw?.request_id || raw?.requestId || '');
}

function unwrapResult(raw) {
  return raw?.Result || raw?.result || raw?.Data || raw?.data || raw;
}

async function callArkAssetAction(provider, action, body = {}, options = {}) {
  const cfg = providerAssetConfig(provider);
  const query = {
    Action: action,
    Version: options.version || cfg.version,
  };
  const { url: requestUrl, signUrl } = actionUrl(cfg.endpoint || DEFAULT_ARK_ACTION_ENDPOINT, query);
  const finalBody = { ...body };
  if (cfg.projectName) finalBody.ProjectName = cfg.projectName;
  const { headers, payload } = authorizationHeader({
    method: 'POST',
    url: signUrl,
    query,
    body: finalBody,
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
    region: cfg.region,
    service: cfg.service,
  });
  const res = await fetch(requestUrl, {
    method: 'POST',
    headers,
    body: payload,
  });
  const raw = await responseJson(res);
  if (!res.ok || raw?.ResponseMetadata?.Error || raw?.error) {
    const err = new Error(upstreamError(raw, `火山素材接口调用失败：${action} HTTP ${res.status}`));
    err.statusCode = res.status;
    err.raw = raw;
    err.requestId = extractRequestId(raw);
    err.signedHeaders = headers.Authorization.match(/SignedHeaders=([^,]+)/)?.[1] || '';
    throw err;
  }
  return {
    ok: true,
    action,
    requestId: extractRequestId(raw),
    raw,
    result: unwrapResult(raw),
  };
}

function extractGroupId(raw) {
  const result = unwrapResult(raw);
  return cleanText(
    result?.AssetGroupId
      || result?.asset_group_id
      || result?.AssetGroup?.AssetGroupId
      || result?.asset_group?.asset_group_id
      || result?.AssetGroups?.[0]?.AssetGroupId
      || result?.asset_groups?.[0]?.asset_group_id
      || result?.GroupId
      || result?.group_id
      || result?.Id
      || result?.id
      || raw?.AssetGroupId
      || raw?.asset_group_id
      || '',
  );
}

function extractAssetId(raw) {
  const result = unwrapResult(raw);
  return cleanText(
    result?.AssetId
      || result?.asset_id
      || result?.Asset?.AssetId
      || result?.asset?.asset_id
      || result?.Assets?.[0]?.AssetId
      || result?.assets?.[0]?.asset_id
      || result?.Id
      || result?.id
      || raw?.AssetId
      || raw?.asset_id
      || '',
  );
}

function extractAssetStatus(raw) {
  const result = unwrapResult(raw);
  return cleanText(
    result?.Status
      || result?.status
      || result?.Asset?.Status
      || result?.asset?.status
      || raw?.Status
      || raw?.status
      || '',
  ).toUpperCase();
}

function normalizeAssetUri(assetId) {
  const id = cleanText(assetId);
  if (!id) return '';
  return id.startsWith('asset://') ? id : `asset://${id}`;
}

async function createAssetGroup(provider, options = {}) {
  const groupName = sanitizeAssetGroupName(options.groupName || options.name);
  const requestBody = {
    Name: groupName,
    GroupType: cleanText(options.groupType || 'AIGC'),
  };
  const description = cleanText(options.description || '').slice(0, 240);
  if (description) requestBody.Description = description;
  const response = await callArkAssetAction(provider, 'CreateAssetGroup', requestBody);
  const assetGroupId = extractGroupId(response.raw);
  return { ...response, assetGroupId, groupName };
}

async function createAsset(provider, options = {}) {
  const url = cleanText(options.url || options.Url);
  if (!/^(https?:\/\/|tos:\/\/|data:)/i.test(url)) {
    throw new Error('CreateAsset 需要 http/https URL、tos:// URI 或本地直传 data URL。');
  }
  const assetName = sanitizeAssetName(options.name || options.assetName || options.title);
  const assetGroupId = cleanText(options.assetGroupId || options.AssetGroupId || options.GroupId);
  if (!assetGroupId) throw new Error('CreateAsset 需要 GroupId。请先创建或填写 AssetGroupId。');
  const requestBody = {
    GroupId: assetGroupId,
    URL: url,
    AssetType: normalizeAssetType(options.assetType),
  };
  if (assetName) requestBody.Name = assetName;
  const response = await callArkAssetAction(provider, 'CreateAsset', requestBody);
  const assetId = extractAssetId(response.raw);
  const status = extractAssetStatus(response.raw);
  return {
    ...response,
    assetId,
    assetUri: normalizeAssetUri(assetId),
    status,
    assetName,
    assetGroupId,
  };
}

async function getAsset(provider, assetId) {
  const id = cleanText(assetId).replace(/^asset:\/\//i, '');
  if (!id) throw new Error('assetId required');
  const response = await callArkAssetAction(provider, 'GetAsset', { Id: id });
  const resolvedAssetId = extractAssetId(response.raw) || id;
  const status = extractAssetStatus(response.raw);
  return {
    ...response,
    assetId: resolvedAssetId,
    assetUri: normalizeAssetUri(resolvedAssetId),
    status,
    succeeded: SUCCESS_ASSET_STATUSES.has(status),
    failed: FAILURE_ASSET_STATUSES.has(status),
  };
}

module.exports = {
  authorizationHeader,
  callArkAssetAction,
  createAsset,
  createAssetGroup,
  getAsset,
  normalizeAssetUri,
  providerAssetConfig,
};
