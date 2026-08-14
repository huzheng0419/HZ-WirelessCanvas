import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { generateVideo } = require('../backend/src/providers/xixiapi.js');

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

test('xixiapi seedance 2.0 payload uses string seconds and media URL fields', async () => {
  let submittedBody: Record<string, unknown> | undefined;
  const result = await generateVideo(provider, {
    model: 'seedance2.0',
    prompt: 'test prompt',
    duration: 10,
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
  assert.equal(submittedBody?.duration, '10');
  assert.equal(submittedBody?.group, 'seedance2.0');
  assert.deepEqual(submittedBody?.image_urls, ['https://cdn.example.com/ref.png']);
  assert.equal('reference_images' in (submittedBody || {}), false);
  assert.deepEqual(submittedBody?.reference_videos, ['https://cdn.example.com/ref.mp4']);
  assert.deepEqual(submittedBody?.audio_urls, ['https://cdn.example.com/ref.mp3']);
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

test('xixiapi seedance 2.0 uploads inline audio before submitting a compact video request', async () => {
  const calledUrls: string[] = [];
  let submittedBody: Record<string, unknown> | undefined;
  const result = await generateVideo(provider, {
    model: 'seedance2.0',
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

test('xixiapi seedance 2.0 falls back to documented base64 fields when reference upload rejects the customer key', async () => {
  const calledUrls: string[] = [];
  let submittedBody: Record<string, unknown> | undefined;
  const imageDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const audioDataUrl = 'data:audio/mpeg;base64,QUJDRA==';
  const result = await generateVideo(provider, {
    model: 'seedance2.0',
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
