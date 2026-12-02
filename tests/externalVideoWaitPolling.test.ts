import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

async function listen(app: any) {
  return new Promise<any>((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
  });
}

test('video/query blocks with wait=true until the upstream task finishes', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 't8-video-wait-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  // mock 上游：每个 taskId 第一次 processing，之后 completed。
  const queryCount = new Map<string, number>();
  const upstream = express();
  upstream.get('/openapi/generation/status', (req, res) => {
    const id = String(req.query.taskId || '');
    const n = (queryCount.get(id) || 0) + 1;
    queryCount.set(id, n);
    const status = n === 1 ? 'processing' : 'completed';
    res.json({ code: 0, data: { status, progress: status === 'completed' ? 100 : 50 } });
  });
  const upstreamServer = await listen(upstream);
  t.after(() => upstreamServer.close());

  const config = require('../backend/src/config.js');
  const oldConfig = {
    SETTINGS_FILE: config.SETTINGS_FILE,
    OUTPUT_DIR: config.OUTPUT_DIR,
    DEFAULT_LOCAL_SAVE_DIR: config.DEFAULT_LOCAL_SAVE_DIR,
    DEFAULT_CANVAS_AUTO_SAVE_DIR: config.DEFAULT_CANVAS_AUTO_SAVE_DIR,
    DEFAULT_RESOURCE_LIBRARY_DIR: config.DEFAULT_RESOURCE_LIBRARY_DIR,
    DEFAULT_THEME_TEMPLATE_DIR: config.DEFAULT_THEME_TEMPLATE_DIR,
  };
  t.after(() => Object.assign(config, oldConfig));
  config.SETTINGS_FILE = path.join(tmpDir, 'settings.json');
  config.OUTPUT_DIR = path.join(tmpDir, 'output');
  config.DEFAULT_LOCAL_SAVE_DIR = path.join(tmpDir, 'save');
  config.DEFAULT_CANVAS_AUTO_SAVE_DIR = path.join(tmpDir, 'canvas');
  config.DEFAULT_RESOURCE_LIBRARY_DIR = path.join(tmpDir, 'resources');
  config.DEFAULT_THEME_TEMPLATE_DIR = path.join(tmpDir, 'themes');
  fs.mkdirSync(config.OUTPUT_DIR, { recursive: true });

  const settingsRouter = require('../backend/src/routes/settings.js');
  const externalProvidersRouter = require('../backend/src/routes/externalProviders.js');
  const app = express();
  app.use(express.json({ limit: '4mb' }));
  app.use('/api/settings', settingsRouter);
  app.use('/api/proxy/external', externalProvidersRouter);
  const server = await listen(app);
  t.after(() => server.close());

  const base = `http://127.0.0.1:${server.address().port}`;
  const upstreamBase = `http://127.0.0.1:${upstreamServer.address().port}`;
  await fetch(`${base}/api/settings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      advancedProviders: [{ id: 'aistarslab', protocol: 'aistarslab', enabled: true, baseUrl: upstreamBase, apiKey: 'sk-test' }],
    }),
  });

  // 非 wait：只查一次，立即返回 processing。
  const onceQ = new URLSearchParams({ taskId: 'task-once', providerId: 'aistarslab' });
  const onceRes = await fetch(`${base}/api/proxy/external/video/query?${onceQ}`);
  const onceBody = await onceRes.json();
  assert.equal(onceRes.status, 200);
  assert.equal(onceBody.data.status, 'processing');
  assert.equal(queryCount.get('task-once'), 1);

  // wait：阻塞到 completed，期间至少查询两次。
  const waitQ = new URLSearchParams({ taskId: 'task-wait', providerId: 'aistarslab', wait: 'true', intervalMs: '3000', timeoutMs: '30000' });
  const waitRes = await fetch(`${base}/api/proxy/external/video/query?${waitQ}`);
  const waitBody = await waitRes.json();
  assert.equal(waitRes.status, 200);
  assert.equal(waitBody.data.status, 'completed');
  assert.ok((queryCount.get('task-wait') || 0) >= 2, `wait 模式下应在完成前继续查询，实际 ${queryCount.get('task-wait')}`);
});
