import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { advancedProvidersForNode } from '../src/utils/advancedProviders.ts';

const require = createRequire(import.meta.url);
const aistarslab = require('../backend/src/providers/aistarslab.js');

const provider = {
  id: 'aistarslab',
  protocol: 'aistarslab',
  baseUrl: 'https://api.video.aistarslab.com/openapi',
  apiKey: 'sk-test',
};

const config = {
  code: 0,
  data: {
    imageConfig: [{
      channel: '21',
      defaultOption: true,
      models: [{ model: 'image-a', qualities: [{ quality: '1K' }], aspectRatios: ['1:1'], n: { options: [1] }, inputImagesMax: 9 }],
    }],
    videoConfig: [{
      channel: '12',
      defaultOption: true,
      models: [{ model: 'seedance-a', qualities: [{ quality: '720p' }], modes: ['text2video', 'image2video'], aspectRatios: ['16:9'], duration: { options: [4, 8] }, inputImagesMax: 9, inputVideosMax: 0, inputAudiosMax: 0 }],
    }],
  },
};

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
}

test('AIStarsLab test connection returns dynamically discovered model options', async () => {
  const result = await aistarslab.testProvider(provider, {
    fetchImpl: async () => json(config),
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.imageModels, ['image-a']);
  assert.deepEqual(result.videoModels, ['seedance-a']);
});

test('AIStarsLab video submission auto uploads local references and submits their public URL', async () => {
  const calls: Array<{ url: string; init: any }> = [];
  const responses = [
    json(config),
    json({ code: 0, data: { fileKey: 'materials/images/a.png', uploadUrl: 'https://upload.example/a', method: 'PUT', headers: { 'Content-Type': 'image/png' } } }),
    new Response('', { status: 200 }),
    json({ code: 0, data: { url: 'https://cdn.example/a.png?sign=1' } }),
    json({ code: 0, data: { taskId: 'task-123', status: 1 } }),
  ];
  const fetchImpl = async (url: string, init: any = {}) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error('unexpected request');
    return next;
  };

  const created = await aistarslab.createVideoTask(provider, {
    model: 'seedance-a',
    prompt: '测试视频',
    duration: 4,
    ratio: '16:9',
    resolution: '720p',
    images: ['data:image/png;base64,aGVsbG8='],
  }, { fetchImpl });

  assert.equal(created.ok, true);
  assert.equal(created.taskId, 'task-123');
  assert.equal(calls[1].url, 'https://api.video.aistarslab.com/openapi/uploads/presign');
  const body = JSON.parse(calls[4].init.body);
  assert.deepEqual(body.inputImages, ['https://cdn.example/a.png?sign=1']);
  assert.equal(body.mode, 'image2video');
  assert.equal(body.duration, 4);
});

test('AIStarsLab video submission preserves requested duration even when config options are sparse', async () => {
  const calls: Array<{ url: string; init: any }> = [];
  const responses = [
    json(config),
    json({ code: 0, data: { taskId: 'task-15', status: 1 } }),
  ];
  const fetchImpl = async (url: string, init: any = {}) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error('unexpected request');
    return next;
  };

  const created = await aistarslab.createVideoTask(provider, {
    model: 'seedance-a',
    prompt: '测试 15 秒视频',
    duration: 15,
    ratio: '16:9',
    resolution: '720p',
  }, { fetchImpl });

  assert.equal(created.ok, true);
  assert.equal(created.taskId, 'task-15');
  const body = JSON.parse(calls[1].init.body);
  assert.equal(body.duration, 15);
});

test('AIStarsLab query maps terminal status and output URLs', async () => {
  const result = await aistarslab.queryVideoTask(provider, 'task-123', {
    fetchImpl: async () => json({ code: 0, data: { taskId: 'task-123', status: 3, progress: 100, outputs: ['https://cdn.example/result.mp4'] } }),
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.videoUrls, ['https://cdn.example/result.mp4']);
});

test('AIStarsLab query accepts string status and nested output URL objects', async () => {
  const result = await aistarslab.queryVideoTask(provider, 'task-nested', {
    fetchImpl: async () => json({
      code: 0,
      data: {
        taskId: 'task-nested',
        status: 'succeeded',
        progress: 100,
        outputs: [{ videoUrl: 'https://cdn.example/nested-result.mp4' }],
      },
    }),
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.videoUrls, ['https://cdn.example/nested-result.mp4']);
});

test('AIStarsLab image generation truncates prompts longer than 5000 characters', async () => {
  const calls: Array<{ url: string; init: any }> = [];
  const responses = [
    json(config),
    json({ code: 0, data: { taskId: 'task-long', status: 1 } }),
    json({ code: 0, data: { taskId: 'task-long', status: 3, outputs: ['https://cdn.example/long.png'] } }),
  ];
  const fetchImpl = async (url: string, init: any = {}) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error('unexpected request');
    return next;
  };

  const longPrompt = '分镜静帧'.repeat(2000); // 8000 code points
  const result = await aistarslab.generateImage(provider, {
    model: 'image-a',
    prompt: longPrompt,
    ratio: '1:1',
  }, { fetchImpl });

  assert.equal(result.ok, true);
  const body = JSON.parse(calls.find((c) => c.url.includes('/generation/create/image')).init.body);
  assert.equal(Array.from(body.prompt).length, 5000);
  assert.equal(body.prompt.startsWith('分镜静帧'), true);
});

test('AIStarsLab is available to image and video provider pickers, including Seedance and CD video nodes', () => {
  const providerConfig = {
    id: 'aistarslab', protocol: 'aistarslab', enabled: true,
    imageModels: ['image-a'], videoModels: ['seedance-a'],
  } as any;
  assert.equal(advancedProvidersForNode([providerConfig], 'image')[0]?.id, 'aistarslab');
  assert.equal(advancedProvidersForNode([providerConfig], 'video')[0]?.id, 'aistarslab');
  const seedanceSource = fs.readFileSync('src/components/nodes/SeedanceNode.tsx', 'utf8');
  assert.match(seedanceSource, /provider\.protocol === 'aistarslab'/);
  assert.match(seedanceSource, /isXixiapiSelected \|\| isCtyunSelected \|\| isAistarslabSelected/);
});

test('AIStarsLab submits 1K/2K/4K from sizeLevel rather than low/medium/high quality', async () => {
  for (const size of ['1K', '2K', '4K']) {
    let body: any;
    const custom = structuredClone(config);
    custom.data.imageConfig[0].models[0].qualities = ['1K', '2K', '4K'].map((quality) => ({ quality }));
    await aistarslab.createImageTask(provider, {
      model: 'image-a', prompt: 'test', providerParams: { sizeLevel: size.toLowerCase(), quality: 'medium' },
    }, { fetchImpl: async (url: string, init: any) => {
      if (url.endsWith('/generation/config')) return json(custom);
      body = JSON.parse(init.body);
      return json({ code: 0, data: { taskId: 'test' } });
    } });
    assert.equal(body.quality, size);
  }
});

test('unsupported resolution is rejected before upload or task creation', async () => {
  let requests = 0;
  await assert.rejects(aistarslab.createImageTask(provider, {
    model: 'image-a', prompt: 'test', images: ['data:image/png;base64,aGVsbG8='], providerParams: { sizeLevel: '4K' },
  }, { fetchImpl: async () => { requests++; return json(config); } }), /不支持分辨率 4K/);
  assert.equal(requests, 1);
});

test('image query accepts image URL fields and waits for late outputs without returning references', async () => {
  for (const outputs of [{ imageUrl: 'https://cdn.example/a.png' }, { image_url: 'https://cdn.example/a.png' }, { imageUrls: ['https://cdn.example/a.png'] }, { result_url: 'https://cdn.example/a.png' }]) {
    const result = await aistarslab.queryImageTask(provider, 'test', {
      fetchImpl: async () => json({ code: 0, data: { status: 3, outputs, inputImages: ['https://cdn.example/reference.png'] } }),
    });
    assert.deepEqual(result.imageUrls, ['https://cdn.example/a.png']);
  }
  const pending = await aistarslab.queryImageTask(provider, 'test', { fetchImpl: async () => json({ code: 0, data: { status: 3, outputs: [] } }) });
  assert.equal(pending.status, 'processing');
});

test('image generation retries status transport failures without resubmitting and preserves failed task IDs', async () => {
  let submissions = 0, queries = 0;
  const result = await aistarslab.generateImage(provider, { model: 'image-a', prompt: 'test' }, {
    pollIntervalMs: 0,
    fetchImpl: async (url: string) => {
      if (url.endsWith('/config')) return json(config);
      if (url.endsWith('/create/image')) { submissions++; return json({ code: 0, data: { taskId: 'retry-task' } }); }
      if (++queries === 1) throw new TypeError('temporary network error');
      if (queries === 2) return json({ code: 1, msg: 'busy' }, 503);
      return json({ code: 0, data: { status: 3, outputs: [{ imageUrl: 'https://cdn.example/a.png' }] } });
    },
  });
  assert.equal(result.ok, true);
  assert.equal(submissions, 1);
  assert.equal(queries, 3);
  const failed = await aistarslab.generateImage(provider, { model: 'image-a', prompt: 'test' }, {
    fetchImpl: async (url: string) => url.endsWith('/config') ? json(config)
      : url.endsWith('/create/image') ? json({ code: 0, data: { taskId: 'failed-task' } })
      : json({ code: 0, data: { status: 4, errorMessage: 'upstream failed' } }),
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.taskId, 'failed-task');
});

test('query retries throttling but stops on invalid credentials', async () => {
  const retry = await aistarslab.queryImageTask(provider, 'test', { fetchImpl: async () => json({ code: 1 }, 429) });
  assert.equal(retry.status, 'processing');
  const rejected = await aistarslab.queryImageTask(provider, 'test', { fetchImpl: async () => json({ code: 1 }, 401) });
  assert.equal(rejected.status, 'failed');
});
