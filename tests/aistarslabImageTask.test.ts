import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ImageTaskError, submitAistarslabImage, waitForAistarslabImage } from '../src/services/aistarslabImageTask.ts';

test('async submission returns a resumable task ID before result retrieval', async (t) => {
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    assert.equal(JSON.parse(String(init.body)).async, true);
    return Response.json({ success: true, data: { taskId: 'submitted' } });
  });
  const task = await submitAistarslabImage({ providerId: 'p', prompt: 'test', providerParams: { sizeLevel: '2K' } });
  assert.equal(task.taskId, 'submitted');
  assert.equal(task.providerId, 'p');
});

test('polling retries temporary failures and shares the same task across remounts', async () => {
  let calls = 0;
  const task = { taskId: 'retry', providerId: 'p', prompt: 'test', submittedAt: Date.now() };
  const options = {
    sleep: async () => {},
    fetchImpl: (async (url: string, init?: RequestInit) => {
      assert.ok(url.includes('/image/query?'));
      assert.notEqual(init?.method, 'POST');
      if (++calls === 1) throw new TypeError('offline');
      if (calls === 2) return Response.json({}, { status: 503 });
      if (calls === 3) return Response.json({ success: true, data: { status: 'processing', code: 'output_download_retry' } });
      return Response.json({ success: true, data: { status: 'completed', imageUrls: ['/files/output/result.png'] } });
    }) as typeof fetch,
  };
  const first = waitForAistarslabImage(task, options);
  assert.equal(waitForAistarslabImage(task, options), first);
  assert.deepEqual((await first).imageUrls, ['/files/output/result.png']);
  assert.equal(calls, 4);
});

test('terminal failures stop while polling timeout allows recovery', async () => {
  const task = { taskId: 'failed', providerId: 'p', prompt: '', submittedAt: Date.now() };
  await assert.rejects(waitForAistarslabImage(task, { fetchImpl: async () => Response.json({ success: false, error: 'failed', data: { status: 'failed' } }) }),
    (error: any) => error instanceof ImageTaskError && error.terminal);
  await assert.rejects(waitForAistarslabImage({ ...task, taskId: 'timeout' }, { timeoutMs: 0 }),
    (error: any) => error instanceof ImageTaskError && !error.terminal);
});

test('image node saves task IDs early, resumes on reload and offers query-only recovery', () => {
  const source = readFileSync(new URL('../src/components/nodes/ImageV4Node.tsx', import.meta.url), 'utf8');
  assert.match(source, /update\(\{ taskId: task.taskId, externalImageTask: task \}\);\s+await finishExternalImageTask\(task\)/);
  assert.match(source, /status === 'generating' && d.externalImageTask\?\.taskId/);
  assert.match(source, /重新查询结果（不重新生成）/);
});
