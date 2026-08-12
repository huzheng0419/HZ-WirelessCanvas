const fs = require('fs');
const path = require('path');

const originalFetch = globalThis.fetch;
const rootDir = path.resolve(__dirname, '..');
const logFile = path.join(rootDir, 'tmp', 'proxy-compat.log');

try {
  const express = require('express');
  const originalJson = express.response.json;
  express.response.json = function patchedJson(body) {
    try {
      const url = String(this.req?.originalUrl || this.req?.url || '');
      if (
        url.startsWith('/api/proxy/image/submit') &&
        body?.success === true &&
        body?.data &&
        Array.isArray(body.data.urls) &&
        body.data.urls.length > 0 &&
        !body.data.taskId &&
        body.data.sync !== true
      ) {
        body = {
          ...body,
          data: {
            ...body.data,
            sync: true,
            status: body.data.status || 'completed',
            progress: body.data.progress || '100%',
          },
        };
        log('patched image submit response with sync=true');
      }
    } catch (error) {
      log('express json patch error', error?.message || String(error));
    }
    return originalJson.call(this, body);
  };
  log('express response patch loaded');
} catch (error) {
  log('express response patch failed', error?.message || String(error));
}

function log(message, detail) {
  try {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    const line = `[${new Date().toISOString()}] ${message}${detail ? ` ${detail}` : ''}\n`;
    fs.appendFileSync(logFile, line);
  } catch {}
}

function requestUrl(input) {
  if (typeof input === 'string') return input;
  if (input && typeof input.url === 'string') return input.url;
  return '';
}

function isImageSubmitUrl(url) {
  return /\/v1\/images\/(generations|edits)(?:\?|$)/i.test(String(url || ''));
}

function asDataImage(value) {
  if (typeof value !== 'string' || !value) return '';
  if (/^https?:\/\//i.test(value) || value.startsWith('/files/') || value.startsWith('data:image/')) return value;
  if (/^[a-z0-9+/=\s]{80,}$/i.test(value)) return `data:image/png;base64,${value.replace(/\s+/g, '')}`;
  return '';
}

function extractImageValue(item, depth = 0) {
  if (depth > 8) return '';
  const directString = asDataImage(item);
  if (directString) return directString;
  if (!item || typeof item !== 'object') return '';

  const directKeys = [
    'url', 'image_url', 'imageUrl', 'image', 'src', 'result', 'output_url', 'outputUrl',
    'b64_json', 'base64', 'image_base64', 'imageBase64',
  ];
  for (const key of directKeys) {
    const value = asDataImage(item[key]);
    if (value) return value;
  }

  for (const key of ['data', 'output', 'outputs', 'images', 'results', 'result']) {
    const value = item[key];
    if (Array.isArray(value)) {
      for (const child of value) {
        const found = extractImageValue(child, depth + 1);
        if (found) return found;
      }
    } else if (value && typeof value === 'object') {
      const found = extractImageValue(value, depth + 1);
      if (found) return found;
    }
  }

  return '';
}

function extractTaskId(data, depth = 0) {
  if (!data || typeof data !== 'object' || depth > 6) return '';
  const id = data.task_id || data.taskId || data.id || data.request_id || data.requestId;
  if (typeof id === 'string' && id) return id;
  for (const key of ['data', 'result', 'output']) {
    if (data[key] && typeof data[key] === 'object' && !Array.isArray(data[key])) {
      const found = extractTaskId(data[key], depth + 1);
      if (found) return found;
    }
  }
  return '';
}

function topLevelItems(data) {
  if (!data || typeof data !== 'object') return [];
  for (const key of ['data', 'images', 'results', 'output', 'outputs']) {
    if (Array.isArray(data[key])) return data[key];
  }
  const single = extractImageValue(data);
  return single ? [data] : [];
}

function hasProjectImageResult(data) {
  if (extractTaskId(data)) return true;
  return !!extractImageValue(data);
}

function normalizeImagePayload(data) {
  if (!data || typeof data !== 'object') return { data, changed: false };

  const taskId = extractTaskId(data);
  const items = topLevelItems(data);
  const urls = items.map((item) => extractImageValue(item)).filter(Boolean);

  if (!urls.length) return { data, changed: false };

  const next = { ...data };
  next.data = urls.map((url, index) => ({
    ...(typeof items[index] === 'object' && items[index] ? items[index] : {}),
    url,
  }));
  if (taskId && !next.taskId) next.taskId = taskId;
  return { data: next, changed: true };
}

function jsonResponseLike(original, data) {
  const headers = new Headers(original.headers);
  headers.set('content-type', 'application/json; charset=utf-8');
  return new Response(JSON.stringify(data), {
    status: original.status,
    statusText: original.statusText,
    headers,
  });
}

async function readJson(response) {
  const text = await response.clone().text();
  try {
    return JSON.parse(text);
  } catch {
    log('image response was not JSON', text.slice(0, 300));
    return null;
  }
}

function summarize(data) {
  if (!data || typeof data !== 'object') return typeof data;
  const keys = Object.keys(data).slice(0, 20).join(',');
  const nested = data.data && typeof data.data === 'object'
    ? ` dataKeys=${Object.keys(data.data).slice(0, 12).join(',')}`
    : '';
  return `keys=${keys}${nested}`;
}

globalThis.fetch = async function patchedFetch(input, init) {
  const url = requestUrl(input);
  const response = await originalFetch(input, init);

  if (!isImageSubmitUrl(url)) return response;

  const data = await readJson(response);
  if (!data) return response;

  const normalized = normalizeImagePayload(data);
  if (normalized.changed) {
    log('normalized image response', summarize(data));
    return jsonResponseLike(response, normalized.data);
  }

  const isAsync = String(url).includes('async=true');
  if (response.ok && isAsync && !hasProjectImageResult(data)) {
    const retryUrl = String(url)
      .replace(/[?&]async=true(?=&|$)/i, '')
      .replace(/\?&/, '?')
      .replace(/[?&]$/, '');
    log('retrying image request without async=true', summarize(data));
    const retryResponse = await originalFetch(retryUrl, init);
    const retryData = await readJson(retryResponse);
    if (!retryData) return retryResponse;
    const retryNormalized = normalizeImagePayload(retryData);
    if (retryNormalized.changed) log('normalized sync retry response', summarize(retryData));
    return jsonResponseLike(retryResponse, retryNormalized.data);
  }

  log('image response not normalized', summarize(data));
  return response;
};

log('proxy compat patch loaded');
