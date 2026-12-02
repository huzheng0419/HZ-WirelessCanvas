import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const express = require('../backend/node_modules/express');
const adapter = require('../backend/src/providers/aistarslab.js');
const settings = require('../backend/src/routes/settings.js');
const config = require('../backend/src/config.js');
const router = require('../backend/src/routes/externalProviders.js');

test('image routes acknowledge tasks immediately and retry/cache downloads without resubmitting', async (t) => {
  const temp = mkdtempSync(path.join(tmpdir(), 'aistarslab-image-test-'));
  const previousDir = config.OUTPUT_DIR;
  config.OUTPUT_DIR = temp;
  t.after(() => { config.OUTPUT_DIR = previousDir; rmSync(temp, { recursive: true, force: true }); });
  const provider = { id: 'aistarslab', protocol: 'aistarslab', enabled: true, apiKey: 'mock-only', baseUrl: 'https://provider.example/openapi', imageModels: ['image-a'] };
  t.mock.method(settings, 'loadSettings', () => ({ advancedProviders: [provider] }));
  let creates = 0, queries = 0, downloads = 0;
  t.mock.method(adapter, 'createImageTask', async () => { creates++; return { taskId: 'route-task', model: 'image-a' }; });
  t.mock.method(adapter, 'queryImageTask', async () => {
    queries++;
    return { ok: true, status: 'completed', taskId: 'route-task', imageUrls: ['https://cdn.example/output.png'] };
  });
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url: any, options: any) => {
    if (String(url).startsWith('http://127.0.0.1:')) return realFetch(url, options);
    assert.equal(String(url), 'https://cdn.example/output.png');
    assert.ok(options.signal);
    if (++downloads === 1) throw new TypeError('temporary download failure');
    return new Response(Buffer.from('mock-image'), { headers: { 'content-type': 'image/png' } });
  });
  const app = express();
  app.use(express.json());
  app.use('/external', router);
  const server: any = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
  const base = `http://127.0.0.1:${server.address().port}/external`;
  const submitted: any = await (await realFetch(`${base}/image`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ providerId: provider.id, async: true }),
  })).json();
  assert.equal(submitted.data.taskId, 'route-task');
  assert.equal(queries, 0);
  assert.ok(!JSON.stringify(submitted).includes('mock-only'));
  const url = `${base}/image/query?providerId=aistarslab&taskId=route-task`;
  const retry: any = await (await realFetch(url)).json();
  assert.equal(retry.data.code, 'output_download_retry');
  const completed: any = await (await realFetch(url)).json();
  assert.equal(completed.data.status, 'completed');
  assert.match(completed.data.imageUrls[0], /^\/files\/output\//);
  const cached: any = await (await realFetch(url)).json();
  assert.deepEqual(cached.data.imageUrls, completed.data.imageUrls);
  assert.equal(creates, 1);
  assert.equal(queries, 1);
  assert.equal(downloads, 2);
  await realFetch(`${base}/image/query?providerId=aistarslab&taskId=existing-after-restart`);
  assert.equal(queries, 2, 'unknown task resumes from persisted provider settings');
});
