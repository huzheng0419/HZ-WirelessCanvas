import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createVideoTask, queryVideoTask, submitBody, testPrivateAssetChain } = require('../backend/src/providers/ctyun.js');
const { uploadOosAsset } = require('../backend/src/providers/ctyunOos.js');

const provider = {
  id: 'ctyun-seedance',
  protocol: 'ctyun',
  baseUrl: 'https://ai.ctaigw.cn/v1',
  apiKey: 'test-key',
  videoModels: ['cdance2.0-0813', 'cdance2.0-0611', 'cdance2.0-fast-0611'],
  defaults: { videoModel: 'cdance2.0-0813' },
};

const providerWithObs = {
  ...provider,
  ctyunOosConfig: {
    bucket: 'ruijiangshuzi',
    endpoint: 'obs.cn-ahwh1.ctyun.cn',
    region: 'cn-ahwh1',
    accessKeyId: 'ak',
    secretAccessKey: 'sk',
    presign: true,
  },
};

function mockResponse(status: number, body: unknown = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() { return typeof body === 'string' ? body : JSON.stringify(body); },
  };
}

test('ctyun OBS upload exposes XML error details', async () => {
  await assert.rejects(
    uploadOosAsset(providerWithObs, {
      buffer: Buffer.from('test'),
      contentType: 'text/plain',
      key: 'hz-canvas/test.txt',
      fetchImpl: async () => mockResponse(404, '<Error><Code>NoSuchBucket</Code><Message>The specified bucket does not exist</Message><RequestId>obs-request-id</RequestId></Error>'),
    }),
    (error: Error) => {
      assert.match(error.message, /天翼云 OBS 桶不存在/);
      assert.match(error.message, /NoSuchBucket/);
      assert.match(error.message, /RequestId=obs-request-id/);
      return true;
    },
  );
});

test('ctyun OBS stores new objects under the hz-canvas prefix', async () => {
  let requestUrl = '';
  const uploaded = await uploadOosAsset(providerWithObs, {
    buffer: Buffer.from('test'),
    contentType: 'image/png',
    filename: 'prefix-check.png',
    kind: 'image',
    fetchImpl: async (url: string) => {
      requestUrl = url;
      return mockResponse(200);
    },
  });

  assert.match(uploaded.key, /^hz-canvas\/image\/\d{4}-\d{2}-\d{2}\/prefix-check-/);
  assert.ok(requestUrl.includes(`/${uploaded.key}`));
});

test('ctyun submitBody builds content[] with URL and asset references', () => {
  const body = submitBody(provider, {
    model: 'cdance2.0-0813',
    prompt: '测试视频',
    ratio: '16:9',
    duration: 11,
    resolution: '720p',
    referenceImages: ['https://cdn.example.com/image.jpg'],
    referenceVideos: ['asset://asset-video-1'],
    referenceAudios: ['https://cdn.example.com/audio.mp3'],
    providerParams: { generate_audio: true, watermark: false },
  });

  assert.equal(body.model, 'cdance2.0-0813');
  assert.equal(body.ratio, '16:9');
  assert.equal(body.duration, 11);
  assert.equal(body.resolution, '720p');
  assert.equal(body.generate_audio, true);
  assert.equal(body.watermark, false);
  assert.deepEqual(body.content, [
    { type: 'text', text: '测试视频' },
    { type: 'image_url', image_url: { url: 'https://cdn.example.com/image.jpg' }, role: 'reference_image' },
    { type: 'video_url', video_url: { url: 'asset://asset-video-1' }, role: 'reference_video' },
    { type: 'audio_url', audio_url: { url: 'https://cdn.example.com/audio.mp3' }, role: 'reference_audio' },
  ]);
});

test('ctyun submitBody preserves explicit frame and media roles', () => {
  const body = submitBody(provider, {
    model: 'cdance2.0-0813',
    prompt: 'role test',
    referenceImages: [
      { url: 'https://cdn.example.com/first.jpg', role: 'first_frame' },
      { url: 'https://cdn.example.com/last.jpg', role: 'last_frame' },
    ],
    referenceVideos: [{ url: 'https://cdn.example.com/motion.mp4', role: 'video' }],
    referenceAudios: [{ url: 'https://cdn.example.com/voice.mp3', role: 'audio' }],
  });

  assert.equal(body.content[1].role, 'first_frame');
  assert.equal(body.content[2].role, 'last_frame');
  assert.equal(body.content[3].role, 'reference_video');
  assert.equal(body.content[4].role, 'reference_audio');
});

test('ctyun submitBody derives first and last frames from frameMode', () => {
  const body = submitBody(provider, {
    model: 'cdance2.0-0813',
    prompt: 'frame mode test',
    referenceImages: [
      'https://cdn.example.com/first.jpg',
      'https://cdn.example.com/last.jpg',
      'https://cdn.example.com/ref.jpg',
    ],
    providerParams: { frameMode: 'firstlast' },
  });

  assert.equal(body.content[1].role, 'first_frame');
  assert.equal(body.content[2].role, 'last_frame');
  assert.equal(body.content[3].role, 'reference_image');
});

test('ctyun registers a public image URL and submits asset URI', async () => {
  const calls: Array<{ url: string; method: string; body?: any }> = [];
  const fetchImpl = async (url: string, init: { method?: string; body?: string } = {}) => {
    calls.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : undefined });
    if (/\/api\/assets\/upload$/.test(url) && init.method === 'POST') return mockResponse(200, { code: 0, data: { Id: 'asset-public-image' } });
    if (/\/contents\/generations\/tasks$/.test(url) && init.method === 'POST') return mockResponse(200, { id: 'cgt-public-url' });
    return mockResponse(404);
  };

  const result = await createVideoTask(provider, {
    prompt: '测试',
    images: [{ url: 'https://cdn.example.com/p1.jpg', role: 'reference_image' }],
  }, { fetchImpl });

  assert.equal(result.ok, true);
  const assetCall = calls.find((call) => /\/api\/assets\/upload$/.test(call.url));
  assert.equal(assetCall?.body.asset_type, 'Image');
  assert.equal(assetCall?.body.url, 'https://cdn.example.com/p1.jpg');
  const submitCall = calls.find((call) => /\/contents\/generations\/tasks$/.test(call.url));
  assert.equal(submitCall?.body.content[1].image_url.url, 'asset://asset-public-image');
});

test('ctyun explains missing asset-upload order permission', async () => {
  const result = await createVideoTask(provider, {
    prompt: 'permission test',
    images: [{ url: 'https://cdn.example.com/p1.jpg', role: 'reference_image' }],
  }, {
    fetchImpl: async (url: string, init: { method?: string } = {}) => (
      /\/api\/assets\/upload$/.test(url) && init.method === 'POST'
        ? mockResponse(403, { code: 'order_not_found', message: '订单不存在' })
        : mockResponse(404)
    ),
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, 'ctyun_asset_order_not_found');
  assert.match(result.error, /未绑定可用的素材上传\/Seedance 订单权限/);
  assert.match(result.error, /order_not_found/);
});

test('ctyun registers public video and audio URLs before task submission', async () => {
  const calls: Array<{ url: string; method: string; body?: any }> = [];
  const fetchImpl = async (url: string, init: { method?: string; body?: string } = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, method: init.method || 'GET', body });
    if (/\/api\/assets\/upload$/.test(url) && init.method === 'POST') {
      return mockResponse(200, { data: { Id: `asset-public-${String(body.asset_type).toLowerCase()}` } });
    }
    if (/\/contents\/generations\/tasks$/.test(url) && init.method === 'POST') {
      return mockResponse(200, { data: { Id: 'task-public-media' } });
    }
    return mockResponse(404);
  };

  const result = await createVideoTask(provider, {
    prompt: 'public media',
    videos: [{ url: 'https://cdn.example.com/reference.mp4', name: 'reference.mp4' }],
    audios: [{ url: 'https://cdn.example.com/reference.mp3', name: 'reference.mp3' }],
  }, { fetchImpl });

  assert.equal(result.ok, true);
  const assetCalls = calls.filter((call) => /\/api\/assets\/upload$/.test(call.url));
  assert.deepEqual(assetCalls.map((call) => call.body.asset_type), ['Video', 'Audio']);
  const submitCall = calls.find((call) => /\/contents\/generations\/tasks$/.test(call.url));
  assert.equal(submitCall?.body.content[1].video_url.url, 'asset://asset-public-video');
  assert.equal(submitCall?.body.content[2].audio_url.url, 'asset://asset-public-audio');
  assert.ok(!calls.some((call) => /\/api\/assets\/(?!upload)/.test(call.url)));
});

test('ctyun private chain validates OBS upload and presigned URL reading', async () => {
  const objectUrl = 'https://ruijiangshuzi.obs.cn-ahwh1.ctyun.cn/hz-canvas/image/private-check.png?X-Amz-Signature=sig';
  const calls: Array<{ url: string; method: string }> = [];
  const result = await testPrivateAssetChain(providerWithObs, {
    uploadOosAssetImpl: async () => ({
      key: 'hz-canvas/image/private-check.png',
      publicUrl: objectUrl.split('?')[0],
      getPreSignedUrl: () => objectUrl,
    }),
    fetchImpl: async (url: string, init: { method?: string } = {}) => {
      calls.push({ url, method: init.method || 'GET' });
      if (/\/api\/assets\/upload$/.test(url)) return mockResponse(200, { data: { Id: 'asset-private-check' } });
      return url === objectUrl ? mockResponse(200, 'png') : mockResponse(404);
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.objectKey, 'hz-canvas/image/private-check.png');
  assert.equal(result.objectUrl, objectUrl);
  assert.deepEqual(calls.map((call) => call.method), ['POST', 'GET']);
});

test('ctyun private chain reports an unreadable OBS presigned URL', async () => {
  const result = await testPrivateAssetChain(providerWithObs, {
    uploadOosAssetImpl: async () => ({
      key: 'hz-canvas/image/private-check.png',
      publicUrl: 'https://ruijiangshuzi.obs.cn-ahwh1.ctyun.cn/private-check.png',
      getPreSignedUrl: () => 'https://ruijiangshuzi.obs.cn-ahwh1.ctyun.cn/private-check.png?bad-signature',
    }),
    fetchImpl: async (url: string) => /\/api\/assets\/upload$/.test(url)
      ? mockResponse(200, { data: { Id: 'asset-private-check' } })
      : mockResponse(403),
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, 'obs_object_unreadable');
  assert.match(result.error, /HTTP 403/);
});

test('ctyun uploads and registers local image video audio then submits asset URIs', async () => {
  const calls: Array<{ url: string; method: string; body?: any }> = [];
  const uploadedKinds: string[] = [];
  const fetchImpl = async (url: string, init: { method?: string; body?: string } = {}) => {
    calls.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : undefined });
    if (/\/api\/assets\/upload$/.test(url) && init.method === 'POST') {
      return mockResponse(200, { data: { Id: `asset-${String(init.body && JSON.parse(init.body).asset_type).toLowerCase()}` } });
    }
    if (/\/contents\/generations\/tasks$/.test(url) && init.method === 'POST') return mockResponse(200, { id: 'cgt-asset-uris' });
    return mockResponse(404);
  };

  const result = await createVideoTask(providerWithObs, {
    prompt: 'test',
    images: [{ url: '/files/output/reference.png', name: 'reference.png' }],
    videos: [{ url: '/files/output/reference.mp4', name: 'reference.mp4' }],
    audios: [{ url: '/files/output/reference.mp3', name: 'reference.mp3' }],
  }, {
    fetchImpl,
    resolveUploadSourceImpl: async (source: string) => `C:/temp/${source.split('/').pop()}`,
    mimeFromPathImpl: (filePath: string) => filePath.endsWith('.png') ? 'image/png' : filePath.endsWith('.mp4') ? 'video/mp4' : 'audio/mpeg',
    readFileImpl: async () => Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
    uploadOosAssetImpl: async (_provider: any, options: any) => {
      uploadedKinds.push(options.kind);
      return {
        key: `hz-canvas/${options.kind}/reference`,
        publicUrl: `https://ruijiangshuzi.example/${options.kind}/reference`,
        getPreSignedUrl: () => `https://ruijiangshuzi.example/${options.kind}/reference?signature=test`,
      };
    },
  });

  assert.equal(result.ok, true);
  assert.deepEqual(uploadedKinds, ['image', 'video', 'audio']);
  const assetCalls = calls.filter((call) => /\/api\/assets\/upload$/.test(call.url));
  assert.deepEqual(assetCalls.map((call) => call.body.asset_type), ['Image', 'Video', 'Audio']);
  const submitCall = calls.find((call) => /\/contents\/generations\/tasks$/.test(call.url));
  assert.equal(submitCall?.body.content[1].image_url.url, 'asset://asset-image');
  assert.equal(submitCall?.body.content[1].role, 'reference_image');
  assert.equal(submitCall?.body.content[2].video_url.url, 'asset://asset-video');
  assert.equal(submitCall?.body.content[2].role, 'reference_video');
  assert.equal(submitCall?.body.content[3].audio_url.url, 'asset://asset-audio');
  assert.equal(submitCall?.body.content[3].role, 'reference_audio');
});

test('ctyun normalizes unsupported local image formats before OBS upload', async () => {
  const uploaded: any[] = [];
  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const result = await createVideoTask(providerWithObs, {
    prompt: 'webp normalization test',
    images: [{ url: '/files/output/reference.webp', name: 'reference.webp' }],
  }, {
    resolveUploadSourceImpl: async () => 'C:/temp/reference.webp',
    mimeFromPathImpl: () => 'image/webp',
    readFileImpl: async () => pngBytes,
    uploadOosAssetImpl: async (_provider: any, options: any) => {
      uploaded.push(options);
      return {
        key: 'hz-canvas/image/reference.png',
        publicUrl: 'https://ruijiangshuzi.example/image/reference.png',
        getPreSignedUrl: () => 'https://ruijiangshuzi.example/image/reference.png?signature=test',
      };
    },
    fetchImpl: async (url: string, init: { method?: string } = {}) => {
      if (/\/api\/assets\/upload$/.test(url)) return mockResponse(200, { data: { Id: 'asset-normalized-image' } });
      if (/\/contents\/generations\/tasks$/.test(url) && init.method === 'POST') return mockResponse(200, { id: 'task-normalized-image' });
      return mockResponse(404);
    },
  });

  assert.equal(result.ok, true);
  assert.equal(uploaded[0].contentType, 'image/png');
  assert.equal(uploaded[0].filename, 'reference.png');
  assert.deepEqual([...uploaded[0].buffer.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
});

test('ctyun preserves image frame roles after OBS upload', async () => {
  const calls: Array<{ body?: any }> = [];
  const result = await createVideoTask(providerWithObs, {
    prompt: 'role upload test',
    images: [
      { url: '/files/output/first.png', name: 'first.png', role: 'first_frame' },
      { url: '/files/output/last.png', name: 'last.png', role: 'last_frame' },
    ],
  }, {
    resolveUploadSourceImpl: async (source: string) => `C:/temp/${source.split('/').pop()}`,
    mimeFromPathImpl: () => 'image/png',
    readFileImpl: async () => Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
    uploadOosAssetImpl: async (_provider: any, options: any) => ({
      key: `hz-canvas/${options.kind}/${options.filename}`,
      publicUrl: `https://ruijiangshuzi.example/${options.filename}`,
      getPreSignedUrl: () => `https://ruijiangshuzi.example/${options.filename}?signature=test`,
    }),
    fetchImpl: async (url: string, init: { body?: string } = {}) => {
      calls.push({ body: init.body ? JSON.parse(init.body) : undefined });
      if (/\/api\/assets\/upload$/.test(url)) {
        const index = calls.length;
        return mockResponse(200, { data: { Id: `asset-frame-${index}` } });
      }
      return mockResponse(200, { id: 'cgt-role-upload' });
    },
  });

  assert.equal(result.ok, true);
  const submitCall = calls.find((call) => Array.isArray(call.body?.content));
  assert.equal(submitCall?.body.content[1].role, 'first_frame');
  assert.equal(submitCall?.body.content[2].role, 'last_frame');
});

test('ctyun requires OOS or OBS before registering a local image', async () => {
  const calls: Array<{ url: string; body?: any }> = [];
  const result = await createVideoTask(provider, {
    prompt: '测试',
    images: [{ url: '/files/output/local.png' }],
  }, {
    resolveUploadSourceImpl: async () => 'C:/temp/local.png',
    mimeFromPathImpl: () => 'image/png',
    readFileImpl: async () => Buffer.from('fakeimagebytes'),
    fetchImpl: async (url: string, init: { body?: string } = {}) => {
      calls.push({ url, body: init.body ? JSON.parse(init.body) : undefined });
      return mockResponse(200, { id: 'cgt-base64' });
    },
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /asset:\/\//);
  assert.equal(calls.length, 0);
});

test('ctyun submit 403 exposes upstream code message and request id', async () => {
  const result = await createVideoTask(provider, {
    prompt: 'forbidden test',
    model: 'cdance2.0-0813',
  }, {
    fetchImpl: async () => mockResponse(403, {
      error: { code: 'Forbidden', message: 'model permission denied' },
      request_id: 'req-403',
    }),
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, 'http_error');
  assert.match(result.error, /HTTP 403/);
  assert.match(result.error, /Forbidden/);
  assert.match(result.error, /model permission denied/);
  assert.match(result.error, /request_id=req-403/);
});

test('ctyun requires OBS configuration for local video references', async () => {
  let submitted = false;
  const result = await createVideoTask(provider, {
    prompt: '测试',
    videos: [{ url: '/files/output/local.mp4' }],
  }, {
    fetchImpl: async () => {
      submitted = true;
      return mockResponse(200, { id: 'unexpected' });
    },
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /OOS\/OBS/);
  assert.equal(submitted, false);
});

test('ctyun keeps an already-resolved asset:// reference without re-upload', async () => {
  const calls: Array<{ url: string; method: string; body?: any }> = [];
  const fetchImpl = async (url: string, init: { method?: string; body?: string } = {}) => {
    calls.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : undefined });
    if (/\/contents\/generations\/tasks$/.test(url) && init.method === 'POST') return mockResponse(200, { id: 'cgt-asset' });
    return mockResponse(404);
  };

  const result = await createVideoTask(provider, {
    prompt: '测试',
    images: [{ url: 'asset://asset-existing', role: 'reference_image' }],
  }, { fetchImpl });

  assert.equal(result.ok, true);
  assert.ok(!calls.some((call) => /\/api\/assets\//.test(call.url)));
  const submitCall = calls.find((call) => /\/contents\/generations\/tasks$/.test(call.url));
  assert.equal(submitCall?.body.content[1].image_url.url, 'asset://asset-existing');
});

test('ctyun retries task submission when an asset is still processing', async () => {
  let attempts = 0;
  let sleeps = 0;
  const result = await createVideoTask(provider, {
    prompt: 'processing retry',
    videos: [{ url: 'asset://asset-video-processing', role: 'reference_video' }],
  }, {
    assetProcessingRetryMs: 0,
    assetProcessingMaxRetries: 3,
    sleepImpl: async () => { sleeps += 1; },
    fetchImpl: async () => {
      attempts += 1;
      if (attempts < 3) {
        return mockResponse(400, {
          message: 'The asset is still processing and is not available yet.',
        });
      }
      return mockResponse(200, { data: { Id: 'task-after-processing' } });
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.taskId, 'task-after-processing');
  assert.equal(result.assetProcessingRetries, 2);
  assert.equal(attempts, 3);
  assert.equal(sleeps, 2);
});

test('ctyun submits and queries the documented task endpoints', async () => {
  const calls: Array<{ url: string; method: string }> = [];
  const fetchImpl = async (url: string, init: { method?: string } = {}) => {
    calls.push({ url, method: init.method || 'GET' });
    if (/\/contents\/generations\/tasks$/.test(url) && init.method === 'POST') return mockResponse(200, { id: 'cgt-4' });
    if (/\/contents\/generations\/tasks\//.test(url)) return mockResponse(200, { id: 'cgt-4', status: 'succeeded', content: { video_url: 'https://cdn.example.com/r4.mp4' } });
    return mockResponse(404);
  };

  const submitted = await createVideoTask(provider, { prompt: '测试', model: 'cdance2.0-0813' }, { fetchImpl });
  assert.equal(submitted.ok, true);
  assert.equal(submitted.taskId, 'cgt-4');

  const queried = await queryVideoTask(provider, submitted.taskId, { fetchImpl });
  assert.equal(queried.ok, true);
  assert.equal(queried.status, 'completed');
  assert.deepEqual(calls.map((call) => [call.method, call.url]), [
    ['POST', 'https://ai.ctaigw.cn/v1/contents/generations/tasks'],
    ['GET', 'https://ai.ctaigw.cn/v1/contents/generations/tasks/cgt-4'],
  ]);
});

test('ctyun query accepts nested output URL shapes', async () => {
  const queried = await queryVideoTask(provider, 'cgt-output-shape', {
    fetchImpl: async () => mockResponse(200, {
      data: { id: 'cgt-output-shape', status: 'succeeded', outputs: [{ videoUrl: 'https://cdn.example.com/nested-result.mp4' }], lastFrameUrl: 'https://cdn.example.com/nested-last.png' },
    }),
  });

  assert.equal(queried.ok, true);
  assert.equal(queried.status, 'completed');
  assert.deepEqual(queried.videoUrls, ['https://cdn.example.com/nested-result.mp4']);
  assert.equal(queried.lastFrameUrl, 'https://cdn.example.com/nested-last.png');
});
