import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const {
  createVideoTask,
  queryVideoTask,
  resolveInputReferences,
  submitBody,
} = require('../backend/src/providers/ecloud.js');
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const provider = {
  id: 'ecloud-seedance',
  protocol: 'ecloud',
  baseUrl: 'https://zhenze-huhehaote.cmecloud.cn/api/v3',
  apiKey: 'test-key',
  videoModels: ['doubao-seedance-2.0'],
  defaults: { videoModel: 'doubao-seedance-2.0' },
};

function mockResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body);
    },
  };
}

test('ecloud payload follows the documented non-encrypted Seedance format', () => {
  const body = submitBody(provider, {
    prompt: '果茶宣传广告',
    ratio: '16:9',
    duration: 11,
    resolution: '720p',
    seed: 1234,
    images: [{ url: 'https://cdn.example.com/pic1.jpg', role: 'first_frame' }],
    videos: [{ url: 'https://cdn.example.com/video1.mp4', role: 'reference_video' }],
    audios: [{ url: 'https://cdn.example.com/audio1.mp3', role: 'reference_audio' }],
    providerParams: { generate_audio: true, return_last_frame: true, watermark: false },
  });

  assert.equal(body.model, 'doubao-seedance-2.0');
  assert.equal(body.ratio, '16:9');
  assert.equal(body.duration, 11);
  assert.equal(body.generate_audio, true);
  assert.equal(body.watermark, false);
  assert.equal('resolution' in body, false);
  assert.equal('return_last_frame' in body, false);
  assert.equal('seed' in body, false);
  assert.deepEqual(body.content, [
    { type: 'text', text: '果茶宣传广告' },
    { type: 'image_url', image_url: { url: 'https://cdn.example.com/pic1.jpg' }, role: 'reference_image' },
    { type: 'video_url', video_url: { url: 'https://cdn.example.com/video1.mp4' }, role: 'reference_video' },
    { type: 'audio_url', audio_url: { url: 'https://cdn.example.com/audio1.mp3' }, role: 'reference_audio' },
  ]);
});

test('ecloud keeps documented duration for text-only generation', () => {
  const body = submitBody(provider, {
    prompt: '果茶宣传广告',
    ratio: '16:9',
    duration: 11,
    providerParams: { generate_audio: true, watermark: false },
  });

  assert.equal(body.duration, 11);
  assert.deepEqual(body.content, [
    { type: 'text', text: '果茶宣传广告' },
  ]);
});

test('ecloud uploads local references to public URLs before submitting', async () => {
  const resolved = await resolveInputReferences({
    images: [
      { url: 'D:/tmp/pic1.jpg', role: 'first_frame' },
      { url: 'http://127.0.0.1:18766/files/input/pic2.jpg', role: 'reference_image' },
    ],
    videos: [{ url: 'D:/tmp/video1.mp4', role: 'reference_video' }],
    audios: [{ url: 'D:/tmp/audio1.mp3', role: 'reference_audio' }],
  }, {
    volcengineProvider: {
      id: 'volcengine',
      protocol: 'volcengine',
      volcengineConfig: {
        accessKeyId: 'ak',
        secretAccessKey: 'sk',
      },
    },
    resolveUploadSourceImpl: async (source: string) => source,
    mimeFromPathImpl: (filePath: string) => filePath.endsWith('.mp4') ? 'video/mp4' : filePath.endsWith('.mp3') ? 'audio/mpeg' : 'image/jpeg',
    uploadVolcengineTosImpl: async (_provider: unknown, input: { filePath: string }) => ({
      key: `ecloud/${input.filePath.split('/').pop()}`,
      filename: input.filePath.split('/').pop(),
      size: 10,
    }),
    getVolcenginePreSignedUrlImpl: (_provider: unknown, key: string) => `https://tos.example.com/${key}`,
  });

  assert.deepEqual(resolved.input.images, [
    { url: 'https://tos.example.com/ecloud/pic1.jpg', role: 'first_frame' },
    { url: 'https://tos.example.com/ecloud/pic2.jpg', role: 'reference_image' },
  ]);
  assert.deepEqual(resolved.input.videos, [{ url: 'https://tos.example.com/ecloud/video1.mp4', role: 'reference_video' }]);
  assert.deepEqual(resolved.input.audios, [{ url: 'https://tos.example.com/ecloud/audio1.mp3', role: 'reference_audio' }]);
  assert.equal(resolved.uploadedReferenceUrls.length, 4);

  const body = submitBody(provider, {
    prompt: '果茶宣传广告',
    duration: 11,
    images: resolved.input.images,
  });
  assert.equal(body.duration, 11);
  assert.deepEqual(body.content, [
    { type: 'text', text: '果茶宣传广告' },
    { type: 'image_url', image_url: { url: 'https://tos.example.com/ecloud/pic1.jpg' }, role: 'reference_image' },
    { type: 'image_url', image_url: { url: 'https://tos.example.com/ecloud/pic2.jpg' }, role: 'reference_image' },
  ]);
});

test('ecloud parses UI-style duration suffix for text-only generation', () => {
  for (const value of [4, '4', '4s', '4秒']) {
    const body = submitBody(provider, {
      prompt: '测试',
      duration: value,
    });
    assert.equal(body.duration, 4);
    assert.equal(typeof body.duration, 'number');
  }
});

test('ecloud keeps requested durations through 60 seconds and clamps outliers', () => {
  for (const value of [3, '3', '3s', '3秒']) {
    const body = submitBody(provider, {
      prompt: '测试',
      duration: value,
      images: [{ url: 'https://cdn.example.com/pic1.jpg' }],
    });
    assert.equal(body.duration, 4);
    assert.equal(typeof body.duration, 'number');
  }
  for (const duration of [16, 30, 31, 59, 60, 61]) {
    assert.equal(submitBody(provider, { prompt: '测试', duration }).duration, Math.min(duration, 60));
  }
  assert.equal(submitBody(provider, { prompt: '测试', duration: -1 }).duration, -1);
});

test('ecloud submits and queries the documented task endpoint', async () => {
  const calls: Array<{ url: string; method: string; body?: any }> = [];
  const fetchImpl = async (url: string, init: { method?: string; body?: string } = {}) => {
    calls.push({
      url,
      method: init.method || 'GET',
      body: init.body ? JSON.parse(init.body) : undefined,
    });
    if ((init.method || 'GET') === 'POST') return mockResponse(200, { id: 'cgt-20260810111537-s92q8', model: 'doubao-seedance-2-0-260128' });
    return mockResponse(200, {
      id: 'cgt-20260810111537-s92q8',
      status: 'succeeded',
      content: { video_url: 'https://cdn.example.com/result.mp4' },
    });
  };

  const submitted = await createVideoTask(provider, { prompt: '测试' }, { fetchImpl });
  assert.equal(submitted.ok, true);
  assert.equal(submitted.taskId, 'cgt-20260810111537-s92q8');

  const queried = await queryVideoTask(provider, submitted.taskId, { fetchImpl });
  assert.equal(queried.ok, true);
  assert.equal(queried.status, 'completed');
  assert.deepEqual(queried.videoUrls, ['https://cdn.example.com/result.mp4']);
  assert.deepEqual(calls.map((item) => [item.method, item.url]), [
    ['POST', 'https://zhenze-huhehaote.cmecloud.cn/api/v3/contents/generations/tasks'],
    ['GET', 'https://zhenze-huhehaote.cmecloud.cn/api/v3/contents/generations/tasks/cgt-20260810111537-s92q8'],
  ]);
});

test('ecloud retries reference generation without duration when r2v rejects duration', async () => {
  const calls: Array<{ url: string; method: string; body?: any }> = [];
  const fetchImpl = async (url: string, init: { method?: string; body?: string } = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({
      url,
      method: init.method || 'GET',
      body,
    });
    if (calls.length === 1) {
      return mockResponse(400, {
        message: 'the parameter duration specified in the request is not valid for model doubao-seedance-2-0 in r2v',
      });
    }
    return mockResponse(200, { id: 'cgt-r2v-retry-ok', model: 'doubao-seedance-2-0-260128' });
  };

  const submitted = await createVideoTask(provider, {
    prompt: '测试',
    duration: 5,
    images: [{ url: 'https://cdn.example.com/pic1.jpg' }],
  }, { fetchImpl });

  assert.equal(submitted.ok, true);
  assert.equal(submitted.taskId, 'cgt-r2v-retry-ok');
  assert.equal(submitted.durationOmittedForReference, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.duration, 5);
  assert.equal('duration' in calls[1].body, false);
});

test('SD2.0 node exposes ecloud as a video advanced provider path', () => {
  const types = read('../src/types/canvas.ts');
  const providers = read('../src/utils/advancedProviders.ts');
  const settings = read('../src/components/ApiSettings.tsx');
  const node = read('../src/components/nodes/SeedanceNode.tsx');
  const registry = read('../backend/src/providers/registry.js');
  const adapters = read('../backend/src/providers/adapters.js');

  assert.match(types, /\|\s*'ecloud'/);
  assert.match(providers, /VIDEO_PROTOCOLS[\s\S]*'ecloud'/);
  assert.match(settings, /ecloud:\s*'移动云 Seedance'/);
  assert.match(registry, /id:\s*'ecloud-seedance'/);
  assert.match(adapters, /const ecloud = require\('\.\/ecloud'\)/);
  assert.match(node, /isEcloudSelected/);
  assert.match(node, /isXixiapiSelected \|\| isCtyunSelected \|\| isEcloudSelected \|\| isAistarslabSelected/);
});
