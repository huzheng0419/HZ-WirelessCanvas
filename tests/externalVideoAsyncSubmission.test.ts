import test from 'node:test';
import assert from 'node:assert/strict';
import { generateExternalVideo } from '../src/services/generation.ts';

const request = { providerId: 'openai-compatible', prompt: '海边日落' };

test('前端先通知任务号，再查询结果', async (t) => {
  const events: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.endsWith('/submit')) {
      events.push('submit');
      return Response.json({ success: true, data: { taskId: 'task-1', videoUrls: [] } });
    }
    events.push('query');
    assert.match(url, /taskId=task-1/);
    return Response.json({ success: true, data: { taskId: 'task-1', status: 'completed', videoUrls: ['https://cdn.example.com/out.mp4'] } });
  });
  const result = await generateExternalVideo(request, {
    signal: new AbortController().signal,
    onSubmitted: (taskId) => events.push(taskId),
  });
  assert.deepEqual(events, ['submit', 'task-1', 'query']);
  assert.equal(result.videoUrls.length, 1);
});

test('提交阶段停止后忽略迟到的任务响应，不开始查询', async (t) => {
  const controller = new AbortController();
  let finish!: (value: Response) => void;
  let count = 0;
  t.mock.method(globalThis, 'fetch', () => {
    count += 1;
    return new Promise<Response>((resolve) => { finish = resolve; });
  });
  const pending = generateExternalVideo(request, {
    signal: controller.signal,
    onSubmitted: () => assert.fail('停止后不得更新节点状态'),
  });
  controller.abort();
  finish(Response.json({ success: true, data: { taskId: 'late-task' } }));
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(count, 1);
});

test('查询失败向调用方报告，不重新发送生成请求', async (t) => {
  let count = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    count += 1;
    return count === 1
      ? Response.json({ success: true, data: { taskId: 'failed-task' } })
      : Response.json({ success: false, error: '上游任务失败' });
  });
  await assert.rejects(generateExternalVideo(request, {
    signal: new AbortController().signal, onSubmitted: () => {},
  }), /上游任务失败/);
  assert.equal(count, 2);
});
