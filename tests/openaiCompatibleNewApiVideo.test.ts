import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const {
  generateVideo,
  createVideoTask,
  queryVideoTask,
  testProvider,
} = require('../backend/src/providers/openaiCompatible.js');

type FetchImpl = (url: string, init?: any) => Promise<Response>;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function htmlResponse(status = 405): Response {
  return new Response('<html><head><title>405 Not Allowed</title></head><body>nginx</body></html>', {
    status,
    headers: { 'content-type': 'text/html' },
  });
}

const NGWINX_405 = () => htmlResponse(405);

test('504 提示上游超时与受理状态未知，不重试提交、不误报基址错误', async () => {
  let calls = 0;
  const result = await createVideoTask(baseProvider('https://timeout.example.com/v1'), { prompt: '海边日落' }, {
    fetchImpl: async () => {
      calls += 1;
      return new Response('<html><h1>504 Gateway Time-out</h1><hr>nginx</html>', { status: 504 });
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.code, 'upstream_timeout');
  assert.match(result.error, /任务可能已被受理/);
  assert.doesNotMatch(result.error, /Base URL/);
});

test('异步提交收到任务号立即返回，查询独立执行且不重复提交', async () => {
  const provider = baseProvider('https://async-submit.example.com/v1');
  const methods: string[] = [];
  let status = 'processing';
  const fetchImpl: FetchImpl = async (url, init) => {
    methods.push(init.method);
    if (init.method === 'POST') return jsonResponse({ task_id: 'task_async', status: 'queued' });
    assert.equal(url, 'https://async-submit.example.com/v1/video/generations/task_async');
    return jsonResponse({ data: { status, ...(status === 'SUCCESS' ? { url: 'https://cdn.example.com/async.mp4' } : {}) } });
  };
  const submitted = await createVideoTask(provider, { prompt: '海边日落' }, { fetchImpl });
  assert.equal(submitted.code, 'submitted');
  assert.equal(submitted.taskId, 'task_async');
  assert.deepEqual(methods, ['POST']);
  const pending = await queryVideoTask(provider, submitted.taskId, { fetchImpl, submitUrl: submitted.submitUrl });
  assert.equal(pending.status, 'processing');
  assert.deepEqual(pending.videoUrls, []);
  status = 'SUCCESS';
  const completed = await queryVideoTask(provider, submitted.taskId, { fetchImpl, submitUrl: submitted.submitUrl });
  assert.equal(completed.status, 'completed');
  assert.deepEqual(completed.videoUrls, ['https://cdn.example.com/async.mp4']);
  assert.deepEqual(methods, ['POST', 'GET', 'GET']);
});

test('独立查询保留提交地址且返回失败原因', async () => {
  const result = await queryVideoTask(baseProvider('https://query.example.com/v1'), 'failed/id', {
    submitUrl: 'https://query.example.com/v1/videos/generations',
    fetchImpl: async (url: string, init: any) => {
      assert.equal(init.method, 'GET');
      assert.equal(url, 'https://query.example.com/v1/videos/generations/failed%2Fid');
      return jsonResponse({ data: { status: 'FAILURE', fail_reason: 'upstream rejected' } });
    },
  });
  assert.equal(result.code, 'task_failed');
  assert.match(result.error, /upstream rejected/);
});

for (const baseUrl of [
  'https://full-address.example.com/v1',
  'https://full-address.example.com/v1/video/generations/',
  'https://full-address.example.com/v1/videos/generations',
]) {
  test(`完整地址与 API 基址均可提交视频且测试连接不重复拼接：${baseUrl}`, async () => {
    const provider = baseProvider(baseUrl);
    const endpoint = baseUrl.includes('/videos/') ? 'videos' : 'video';
    const calls: string[] = [];
    const fetchImpl: FetchImpl = async (url, init) => {
      calls.push(url);
      if (init?.method === 'GET') {
        assert.equal(url, 'https://full-address.example.com/v1/models');
        return jsonResponse({ data: [{ id: 'wan3.0-video' }] });
      }
      assert.equal(url, `https://full-address.example.com/v1/${endpoint}/generations`);
      const body = JSON.parse(init.body);
      assert.equal(body.size, '720P');
      assert.equal(body.seconds, '5');
      return jsonResponse({ video_url: 'https://cdn.example.com/out.mp4' });
    };
    assert.equal((await testProvider(provider, { fetchImpl })).ok, true);
    const result = await generateVideo(provider, {
      prompt: '海边日落', size: '720P', seconds: '5',
    }, { fetchImpl });
    assert.equal(result.ok, true, result.error);
    assert.equal(calls.length, 2);
  });
}

function baseProvider(baseUrl: string) {
  return {
    id: 'openai-compatible',
    protocol: 'openai-compatible',
    baseUrl,
    apiKey: 'sk-test',
    enabled: true,
    imageModels: [],
    videoModels: ['wan3.0-video'],
    chatModels: [],
    defaults: {},
  };
}

test('Lumux 自动补 /v1，并按完整文档发送 size/seconds', async () => {
  const calls: Array<{ url: string; method: string; body: any }> = [];
  let submitted = false;
  let polled = false;

  const fetchImpl: FetchImpl = async (url, init) => {
    const method = String(init?.method || 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url, method, body });

    if (url === 'https://api.lumux.cn/video/generations') return NGWINX_405();
    if (url === 'https://api.lumux.cn/v1/video/generations' && method === 'POST') {
      submitted = true;
      return jsonResponse({ id: 'task_1', task_id: 'task_1', status: 'queued' });
    }
    if (url === 'https://api.lumux.cn/v1/video/generations/task_1' && method === 'GET') {
      polled = true;
      return jsonResponse({
        code: 'success',
        data: { status: 'SUCCESS', url: '/v1/videos/task_1/content' },
      });
    }
    throw new Error(`unexpected request: ${method} ${url}`);
  };

  const result = await generateVideo(baseProvider('https://api.lumux.cn'), {
    prompt: '海边日落',
    duration: 5,
    resolution: '720p',
  }, { fetchImpl, videoPollIntervalMs: 1, timeoutMs: 5000 });

  assert.equal(result.ok, true, result.error);
  assert.equal(submitted, true);
  assert.equal(polled, true);
  assert.deepEqual(result.videoUrls, ['https://api.lumux.cn/v1/videos/task_1/content']);

  const post = calls.find((call) => call.method === 'POST' && call.url.endsWith('/v1/video/generations'));
  assert.ok(post);
  assert.equal(post!.body.model, 'wan3.0-video');
  assert.equal(post!.body.prompt, '海边日落');
  assert.equal(post!.body.size, '720P');
  assert.equal(post!.body.seconds, '5');
  assert.equal(post!.body.resolution, undefined);
  assert.equal(post!.body.duration, undefined);
});

test('Lumux Prime 保留智能时长 -1，并转换节点的分辨率字段', async () => {
  const result = await createVideoTask(baseProvider('https://api.lumux.cn/v1'), {
    model: 'wan3.0-video-prime', prompt: '海边日落', resolution: '1080p', duration: -1,
  }, {
    fetchImpl: async (_url: string, init: any) => {
      assert.deepEqual(JSON.parse(init.body), {
        model: 'wan3.0-video-prime', prompt: '海边日落', size: '1080P', seconds: '-1',
      });
      return jsonResponse({ task_id: 'smart-duration', status: 'queued' });
    },
  });
  assert.equal(result.code, 'submitted');
});

test('generateVideo 兼容同步返回视频地址的接口', async () => {
  const fetchImpl: FetchImpl = async (url) => {
    if (url === 'https://sync.example.com/v1/video/generations') {
      return jsonResponse({ data: [{ url: 'https://cdn.example.com/out.mp4' }] });
    }
    return NGWINX_405();
  };

  const result = await generateVideo(baseProvider('https://sync.example.com'), {
    prompt: '测试',
  }, { fetchImpl, timeoutMs: 5000 });

  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.videoUrls, ['https://cdn.example.com/out.mp4']);
});

test('generateVideo 在路径全错时给出 Base URL 提示', async () => {
  const fetchImpl: FetchImpl = async () => NGWINX_405();

  const result = await generateVideo(baseProvider('https://bad-path.example.com'), {
    prompt: '测试',
  }, { fetchImpl, timeoutMs: 5000 });

  assert.equal(result.ok, false);
  assert.equal(result.code, 'http_error');
  assert.match(String(result.error), /HTTP 405/);
  assert.match(String(result.error), /Base URL/);
});

test('generateVideo 识别异步任务失败状态', async () => {
  const fetchImpl: FetchImpl = async (url, init) => {
    const method = String(init?.method || 'GET').toUpperCase();
    if (url === 'https://fail-task.example.com/video/generations') return NGWINX_405();
    if (url === 'https://fail-task.example.com/v1/video/generations' && method === 'POST') {
      return jsonResponse({ task_id: 'task_bad', status: 'queued' });
    }
    return jsonResponse({
      code: 'success',
      data: { status: 'FAILURE', fail_reason: 'upstream rejected' },
    });
  };

  const result = await generateVideo(baseProvider('https://fail-task.example.com'), {
    prompt: '测试',
  }, { fetchImpl, videoPollIntervalMs: 1, timeoutMs: 5000 });

  assert.equal(result.ok, false);
  assert.equal(result.code, 'task_failed');
  assert.match(String(result.error), /FAILURE/);
});

test('testProvider 只把 JSON /v1/models 当作连接成功，网页 200 不再误判', async () => {
  const okFetch: FetchImpl = async (url) => {
    if (url === 'https://api.lumux.cn/models') {
      return new Response('<!doctype html><html>web</html>', { status: 200, headers: { 'content-type': 'text/html' } });
    }
    if (url === 'https://api.lumux.cn/v1/models') {
      return jsonResponse({ data: [{ id: 'wan3.0-video' }], object: 'list' });
    }
    return new Response('not found', { status: 404 });
  };

  const ok = await testProvider(baseProvider('https://api.lumux.cn'), { fetchImpl: okFetch });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.models, ['wan3.0-video']);

  const badFetch: FetchImpl = async () => new Response('<!doctype html><html>web</html>', { status: 200 });
  const bad = await testProvider(baseProvider('https://web-only.example.com'), { fetchImpl: badFetch });
  assert.equal(bad.ok, false);
});
