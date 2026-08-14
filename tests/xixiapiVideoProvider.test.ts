import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createVideoTask, generateVideo } = require('../backend/src/providers/xixiapi.js');

const provider = {
  id: 'xixiapi-test',
  protocol: 'xixiapi',
  baseUrl: 'https://xixiapi.com',
  apiKey: 'test-key',
  videoModels: ['doubao-seedance-2-5-260628'],
};

function mockResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    url: 'https://xixiapi.com/v1/videos',
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body);
    },
  };
}

test('xixiapi seedance family payload keeps selected model and uses size plus images format', async () => {
  let submittedBody: Record<string, unknown> | undefined;
  const result = await generateVideo(provider, {
    model: 'seedance-2.5-720p-8-14',
    prompt: 'test prompt',
    duration: 10,
    ratio: '16:9',
    resolution: '720p',
    images: [
      { url: 'https://cdn.example.com/ref.png' },
      { url: 'https://cdn.example.com/ref.png' },
    ],
    videos: [{ url: 'https://cdn.example.com/ref.mp4' }],
    audios: [{ url: 'https://cdn.example.com/ref.mp3' }],
  }, {
    fetchImpl: async (_url: string, init: { body?: string }) => {
      submittedBody = JSON.parse(String(init.body || '{}'));
      return mockResponse(200, { video_url: 'https://cdn.example.com/result.mp4' });
    },
  });

  assert.equal(result.ok, true);
  assert.equal(submittedBody?.seconds, '10');
  assert.equal(typeof submittedBody?.seconds, 'string');
  assert.equal(submittedBody?.duration, 10);
  assert.equal(submittedBody?.model, 'seedance-2.5-720p-8-14');
  assert.equal(submittedBody?.size, '1280x720');
  assert.equal(submittedBody?.resolution, '720p');
  assert.deepEqual(submittedBody?.images, ['https://cdn.example.com/ref.png']);
  assert.equal('group' in (submittedBody || {}), false);
  assert.equal('aspect_ratio' in (submittedBody || {}), false);
  assert.equal('format' in (submittedBody || {}), false);
  assert.equal('output_format' in (submittedBody || {}), false);
  assert.equal('watermark' in (submittedBody || {}), false);
  assert.equal('image_urls' in (submittedBody || {}), false);
  assert.equal('images_base64' in (submittedBody || {}), false);
  assert.equal('reference_images' in (submittedBody || {}), false);
  assert.equal('reference_videos' in (submittedBody || {}), false);
  assert.equal('audio_urls' in (submittedBody || {}), false);
  assert.equal('video_urls' in (submittedBody || {}), false);
  assert.equal('audios' in (submittedBody || {}), false);
});

test('xixiapi seedance 2.5 uses size plus images array and ignores audio/video references', async () => {
  let submittedBody: Record<string, unknown> | undefined;
  const result = await generateVideo(provider, {
    model: 'seedance2.5',
    prompt: 'test prompt',
    duration: 29,
    ratio: '9:16',
    resolution: '720p',
    images: [{ url: 'https://cdn.example.com/ref.png' }],
    videos: [{ url: 'https://cdn.example.com/ref.mp4' }],
    audios: [{ url: 'https://cdn.example.com/ref.mp3' }],
  }, {
    fetchImpl: async (_url: string, init: { body?: string }) => {
      submittedBody = JSON.parse(String(init.body || '{}'));
      return mockResponse(200, { video_url: 'https://cdn.example.com/result.mp4' });
    },
  });

  assert.equal(result.ok, true);
  assert.equal(submittedBody?.model, 'seedance2.5');
  assert.equal('group' in (submittedBody || {}), false);
  assert.equal(submittedBody?.seconds, '29');
  assert.equal(submittedBody?.duration, 29);
  assert.equal(submittedBody?.size, '720x1280');
  assert.equal(submittedBody?.resolution, '720p');
  assert.deepEqual(submittedBody?.images, ['https://cdn.example.com/ref.png']);
  assert.equal('aspect_ratio' in (submittedBody || {}), false);
  assert.equal('format' in (submittedBody || {}), false);
  assert.equal('image_urls' in (submittedBody || {}), false);
  assert.equal('images_base64' in (submittedBody || {}), false);
  assert.equal('reference_videos' in (submittedBody || {}), false);
  assert.equal('audio_urls' in (submittedBody || {}), false);
});

test('xixiapi keeps any configured seedance upstream model while using the same payload shape', async () => {
  const modelNames = [
    'seedance2.0',
    'seedance2.5',
    'doubao-seedance-2-0-260128',
    'doubao-seedance-2-5-260628',
    'seedance-2.5-720p-8-14',
    'custom-seedance-mini',
  ];

  for (const configuredModel of modelNames) {
    let submittedBody: Record<string, unknown> | undefined;
    const result = await generateVideo(provider, {
      model: configuredModel,
      prompt: 'test prompt',
      duration: 4,
      ratio: '1:1',
      resolution: '480p',
      images: [{ url: 'https://cdn.example.com/ref.png' }],
    }, {
      fetchImpl: async (_url: string, init: { body?: string }) => {
        submittedBody = JSON.parse(String(init.body || '{}'));
        return mockResponse(200, { video_url: 'https://cdn.example.com/result.mp4' });
      },
    });

    assert.equal(result.ok, true, configuredModel);
    assert.equal(submittedBody?.model, configuredModel, configuredModel);
    assert.equal(submittedBody?.seconds, '4', configuredModel);
    assert.equal(submittedBody?.duration, 4, configuredModel);
    assert.equal(submittedBody?.size, '1024x1024', configuredModel);
    assert.equal(submittedBody?.resolution, '480p', configuredModel);
    assert.deepEqual(submittedBody?.images, ['https://cdn.example.com/ref.png'], configuredModel);
    assert.equal('image_urls' in (submittedBody || {}), false, configuredModel);
    assert.equal('audio_urls' in (submittedBody || {}), false, configuredModel);
    assert.equal('reference_videos' in (submittedBody || {}), false, configuredModel);
  }
});

test('xixiapi retries seedance submit with another configured seedance model when selected alias is rejected', async () => {
  const submittedBodies: Record<string, unknown>[] = [];
  const retryProvider = {
    ...provider,
    videoModels: ['seedance2.5', 'seedance-2.5-720p-8-14'],
  };
  const result = await createVideoTask(retryProvider, {
    model: 'seedance2.5',
    prompt: 'test prompt',
    duration: 4,
    ratio: '16:9',
    resolution: '720p',
    images: [{ url: 'https://cdn.example.com/ref.png' }],
  }, {
    fetchImpl: async (_url: string, init: { body?: string }) => {
      const body = JSON.parse(String(init.body || '{}'));
      submittedBodies.push(body);
      if (body.model === 'seedance2.5') {
        return mockResponse(400, {
          code: 'fail_to_fetch_task',
          message: '{"error":{"message":"prompt is required","type":"invalid_request_error"}}',
        });
      }
      return mockResponse(200, { task_id: 'task-ok' });
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.taskId, 'task-ok');
  assert.equal(submittedBodies.length, 2);
  assert.equal(submittedBodies[0]?.model, 'seedance2.5');
  assert.equal(submittedBodies[1]?.model, 'seedance-2.5-720p-8-14');
  assert.equal(submittedBodies[1]?.prompt, 'test prompt');
  assert.deepEqual(submittedBodies[1]?.images, ['https://cdn.example.com/ref.png']);
  assert.equal('aspect_ratio' in (submittedBodies[1] || {}), false);
  assert.equal('image_urls' in (submittedBodies[1] || {}), false);
  assert.equal('audio_urls' in (submittedBodies[1] || {}), false);
  assert.equal('reference_videos' in (submittedBodies[1] || {}), false);
});

test('xixiapi seedance 2.5 automatic duration falls back to 5s number duration', async () => {
  let submittedBody: Record<string, unknown> | undefined;
  const result = await generateVideo(provider, {
    model: 'doubao-seedance-2-5-260628',
    prompt: 'test prompt',
    duration: -1,
  }, {
    fetchImpl: async (_url: string, init: { body?: string }) => {
      submittedBody = JSON.parse(String(init.body || '{}'));
      return mockResponse(200, { video_url: 'https://cdn.example.com/result.mp4' });
    },
  });

  assert.equal(result.ok, true);
  assert.equal(submittedBody?.seconds, '5');
  assert.equal(submittedBody?.duration, 5);
  assert.equal(submittedBody?.size, '1280x720');
});

test('xixiapi truncates an oversized prompt to 5000 Unicode characters', async () => {
  let submittedBody: Record<string, unknown> | undefined;
  const oversizedPrompt = `${'中'.repeat(4999)}😀尾部不应提交`;
  const result = await generateVideo(provider, {
    model: 'seedance2.5-720p',
    prompt: oversizedPrompt,
    duration: 4,
  }, {
    fetchImpl: async (_url: string, init: { body?: string }) => {
      submittedBody = JSON.parse(String(init.body || '{}'));
      return mockResponse(200, { video_url: 'https://cdn.example.com/result.mp4' });
    },
  });

  assert.equal(result.ok, true);
  assert.equal(Array.from(String(submittedBody?.prompt || '')).length, 5000);
  assert.equal(String(submittedBody?.prompt || '').endsWith('😀'), true);
  assert.equal(String(submittedBody?.prompt || '').includes('尾部'), false);
});

test('xixiapi non-seedance model uploads inline audio before submitting a compact video request', async () => {
  const calledUrls: string[] = [];
  let submittedBody: Record<string, unknown> | undefined;
  const result = await generateVideo(provider, {
    model: 'video-generic',
    prompt: 'test prompt',
    duration: 10,
    audios: [{ url: 'data:audio/mpeg;base64,QUJDRA==' }],
  }, {
    fetchImpl: async (url: string, init: { body?: unknown }) => {
      calledUrls.push(url);
      if (url.endsWith('/api/reference/upload')) {
        assert.ok(init.body instanceof FormData);
        return mockResponse(200, { success: true, url: 'https://xixiapi.com/reference/audio/ref.mp3' });
      }
      if (url.endsWith('/api/reference/delete')) return mockResponse(200, { success: true });
      submittedBody = JSON.parse(String(init.body || '{}'));
      return mockResponse(200, { video_url: 'https://cdn.example.com/result.mp4' });
    },
  });

  assert.equal(result.ok, true);
  assert.deepEqual(submittedBody?.audio_urls, ['https://xixiapi.com/reference/audio/ref.mp3']);
  assert.equal(JSON.stringify(submittedBody).includes('data:audio'), false);
  assert.equal(calledUrls.filter((url) => url.endsWith('/api/reference/upload')).length, 1);
  assert.equal(calledUrls.filter((url) => url.endsWith('/api/reference/delete')).length, 1);
});

test('xixiapi non-seedance model falls back to documented base64 fields when reference upload rejects the customer key', async () => {
  const calledUrls: string[] = [];
  let submittedBody: Record<string, unknown> | undefined;
  const imageDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const audioDataUrl = 'data:audio/mpeg;base64,QUJDRA==';
  const result = await generateVideo(provider, {
    model: 'video-generic',
    prompt: 'test prompt',
    duration: 10,
    images: [{ url: imageDataUrl }],
    audios: [{ url: audioDataUrl }],
  }, {
    fetchImpl: async (url: string, init: { body?: unknown }) => {
      calledUrls.push(url);
      if (url.endsWith('/api/reference/upload')) return mockResponse(401, { success: false, error: 'unauthorized' });
      submittedBody = JSON.parse(String(init.body || '{}'));
      return mockResponse(200, { video_url: 'https://cdn.example.com/result.mp4' });
    },
  });

  assert.equal(result.ok, true);
  assert.equal(Array.isArray(submittedBody?.images_base64), true);
  assert.match(String((submittedBody?.images_base64 as string[])[0]), /^data:image\/webp;base64,/);
  assert.deepEqual(submittedBody?.audios_base64, [audioDataUrl]);
  assert.equal('audio_urls' in (submittedBody || {}), false);
  assert.equal(calledUrls.filter((url) => url.endsWith('/api/reference/upload')).length, 1);
});

test('xixiapi returns a concise actionable message for HTTP 413', async () => {
  const result = await generateVideo(provider, {
    model: 'doubao-seedance-2-5-260628',
    prompt: 'test prompt',
    duration: 10,
    audios: [{ url: 'https://cdn.example.com/ref.mp3' }],
  }, {
    fetchImpl: async () => mockResponse(
      413,
      '<html><head><title>413 Request Entity Too Large</title></head><body>nginx</body></html>',
    ),
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, 'request_too_large');
  assert.match(result.error, /HTTP 413/);
  assert.match(result.error, /请求体过大/);
  assert.doesNotMatch(result.error, /<html>/i);
});
