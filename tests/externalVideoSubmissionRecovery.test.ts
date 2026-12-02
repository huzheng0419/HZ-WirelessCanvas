import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  createVideoSubmission,
  recoverExternalVideoSubmission,
  validVideoSubmission,
  VIDEO_SUBMISSION_HEADER,
} from '../src/services/externalVideoSubmissionRecovery.ts';
import { submitExternalVideo } from '../src/services/generation.ts';

const require = createRequire(import.meta.url);
const express = require('../backend/node_modules/express');
const { createExternalVideoSubmissionHandlers } = require('../backend/src/routes/externalVideoSubmissions');
const route = '/api/proxy/external/video';

test('刷新断开提交连接后仍能恢复原视频任务号', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'video-receipt-'));
  const { rememberExternalVideoSubmission } = createExternalVideoSubmissionHandlers(dir);
  const restartedHandlers = createExternalVideoSubmissionHandlers(dir);
  const app = express();
  let upstreamCalls = 0;
  const started = Promise.withResolvers<void>();
  const disconnected = Promise.withResolvers<void>();
  const finishSubmit = Promise.withResolvers<void>();
  const replyRecorded = Promise.withResolvers<void>();

  app.get(route + '/submission', restartedHandlers.getExternalVideoSubmission);
  app.post(route + '/restart-submit', restartedHandlers.rememberExternalVideoSubmission, (_req, res) => {
    upstreamCalls++;
    res.json({ success: true, data: { taskId: 'duplicate-task' } });
  });
  app.post(route + '/submit', rememberExternalVideoSubmission, async (_req, res) => {
    upstreamCalls++;
    res.once('close', disconnected.resolve);
    started.resolve();
    await finishSubmit.promise;
    res.json({ success: true, data: { taskId: 'aistarslab-task-1', videoUrls: [] } });
    replyRecorded.resolve();
  });

  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    finishSubmit.resolve();
    server.closeAllConnections();
    server.close();
    await rm(dir, { recursive: true, force: true });
  });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = `http://127.0.0.1:${address.port}`;
  const ticket = createVideoSubmission('canvas-1:video-1', 'aistarslab', Date.now());
  const headers = { [VIDEO_SUBMISSION_HEADER]: ticket.id };
  const page = new AbortController();
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url: string, init: RequestInit) => {
    if (url === route + '/submit') {
      assert.equal(init.method, 'POST');
      return realFetch(base + url, { ...init, signal: page.signal });
    }
    assert.equal(url, route + '/submission');
    assert.equal(init.method, undefined);
    return realFetch(base + url, init);
  });
  const submission = submitExternalVideo({ providerId: ticket.providerId, prompt: '海边日落' }, ticket.id);
  await started.promise;

  page.abort();
  await assert.rejects(submission, { name: 'AbortError' });
  await disconnected.promise;
  const receipt = await realFetch(base + route + '/submission', { headers });
  assert.deepEqual((await receipt.json()).data, { state: 'pending' });

  finishSubmit.resolve();
  await replyRecorded.promise;
  const recovered = await recoverExternalVideoSubmission(ticket, new AbortController().signal);
  assert.deepEqual(recovered, { taskId: 'aistarslab-task-1', videoUrls: [] });

  const duplicate = await realFetch(base + route + '/restart-submit', { method: 'POST', headers });
  assert.equal(duplicate.status, 409);
  await duplicate.json();
  assert.equal(upstreamCalls, 1);
});

test('恢复时显示平台失败原因', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    success: true,
    data: { state: 'failed', error: '平台额度不足' },
  }));
  const ticket = createVideoSubmission('canvas-1:video-1', 'aistarslab', Date.now());
  await assert.rejects(recoverExternalVideoSubmission(ticket, new AbortController().signal), /平台额度不足/);
});

test('复制节点时不会带走原节点的任务恢复回执', () => {
  const ticket = createVideoSubmission('canvas-1:video-1', 'aistarslab', Date.now());
  assert.equal(validVideoSubmission(ticket, 'canvas-1:video-1'), ticket);
  assert.equal(validVideoSubmission(ticket, 'canvas-1:video-2'), null);
});
