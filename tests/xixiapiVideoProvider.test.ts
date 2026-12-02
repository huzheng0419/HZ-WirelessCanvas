import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createVideoTask, generateVideo, queryVideoTask } = require('../backend/src/providers/xixiapi.js');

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

function tinyWavDataUrl() {
  const sampleRate = 8000;
  const samples = 800;
  const dataSize = samples * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  return `data:audio/wav;base64,${buffer.toString('base64')}`;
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
  assert.deepEqual(submittedBody?.videos, ['https://cdn.example.com/ref.mp4']);
  assert.deepEqual(submittedBody?.audios, ['https://cdn.example.com/ref.mp3']);
  assert.equal('video_urls' in (submittedBody || {}), false);
  assert.equal('audio_urls' in (submittedBody || {}), false);
  assert.equal('content' in (submittedBody || {}), false);
});

test('xixiapi seedance 2.5 uses size plus images/video_urls/audio_urls arrays', async () => {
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
  assert.deepEqual(submittedBody?.videos, ['https://cdn.example.com/ref.mp4']);
  assert.deepEqual(submittedBody?.audios, ['https://cdn.example.com/ref.mp3']);
  assert.equal('video_urls' in (submittedBody || {}), false);
  assert.equal('audio_urls' in (submittedBody || {}), false);
  assert.equal('content' in (submittedBody || {}), false);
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

test('xixiapi does not auto retry a rejected seedance submit to avoid duplicate charges', async () => {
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
      return mockResponse(400, {
        code: 'fail_to_fetch_task',
        message: '{"error":{"message":"prompt is required","type":"invalid_request_error"}}',
      });
    },
  });

  assert.equal(result.ok, false);
  assert.equal(submittedBodies.length, 1);
  assert.equal(submittedBodies[0]?.model, 'seedance2.5');
});

test('xixiapi seedance 2.0 900 family omits unsupported resolution field', async () => {
  let submittedBody: Record<string, unknown> | undefined;
  const result = await generateVideo(provider, {
    model: 'seedance2.0-900-2',
    prompt: 'test prompt',
    duration: 15,
    ratio: '16:9',
    resolution: '720p',
    images: [{ url: 'https://cdn.example.com/ref.png' }],
  }, {
    fetchImpl: async (_url: string, init: { body?: string }) => {
      submittedBody = JSON.parse(String(init.body || '{}'));
      return mockResponse(200, { video_url: 'https://cdn.example.com/result.mp4' });
    },
  });

  assert.equal(result.ok, true);
  assert.equal(submittedBody?.model, 'seedance2.0-900-2');
  assert.equal(submittedBody?.seconds, '15');
  assert.equal(submittedBody?.duration, 15);
  assert.equal('resolution' in (submittedBody || {}), false);
  assert.deepEqual(submittedBody?.images, ['https://cdn.example.com/ref.png']);
});

test('xixiapi zhi168 1080p models use clean documented fields only', async () => {
  let submittedBody: Record<string, unknown> | undefined;
  const result = await generateVideo(provider, {
    model: 'kling-o3-1080p-15s',
    prompt: 'test prompt',
    duration: 15,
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
  assert.equal(submittedBody?.model, 'kling-o3-1080p-15s');
  assert.equal(submittedBody?.aspect_ratio, '9:16');
  assert.equal(submittedBody?.resolution, '1080p');
  assert.equal(submittedBody?.seconds, '15');
  assert.equal(submittedBody?.duration, 15);
  assert.deepEqual(submittedBody?.images, ['https://cdn.example.com/ref.png']);
  assert.deepEqual(submittedBody?.video_urls, ['https://cdn.example.com/ref.mp4']);
  assert.deepEqual(submittedBody?.audio_urls, ['https://cdn.example.com/ref.mp3']);
  assert.equal('group' in (submittedBody || {}), false);
  assert.equal('image_urls' in (submittedBody || {}), false);
  assert.equal('images_base64' in (submittedBody || {}), false);
  assert.equal('reference_videos' in (submittedBody || {}), false);
  assert.equal('audios' in (submittedBody || {}), false);
  assert.equal('reference_image_urls' in (submittedBody || {}), false);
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

test('xixiapi seedance uploads inline audio and submits it as audios per current xixiapi docs', async () => {
  const calledUrls: string[] = [];
  let submittedBody: Record<string, unknown> | undefined;
  const result = await generateVideo(provider, {
    model: 'seedance2.5',
    prompt: 'test prompt',
    duration: 4,
    ratio: '16:9',
    resolution: '720p',
    images: [{ url: 'https://cdn.example.com/ref.png' }],
    videos: [{ url: 'https://cdn.example.com/ref.mp4' }],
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
  assert.deepEqual(submittedBody?.images, ['https://cdn.example.com/ref.png']);
  assert.deepEqual(submittedBody?.audios, ['https://xixiapi.com/reference/audio/ref.mp3']);
  assert.deepEqual(submittedBody?.videos, ['https://cdn.example.com/ref.mp4']);
  assert.equal('content' in (submittedBody || {}), false);
  assert.equal('audio_urls' in (submittedBody || {}), false);
  assert.equal('reference_videos' in (submittedBody || {}), false);
  assert.equal('audios_base64' in (submittedBody || {}), false);
  assert.equal(calledUrls.filter((url) => url.endsWith('/api/reference/upload')).length, 1);
  assert.equal(calledUrls.filter((url) => url.endsWith('/api/reference/delete')).length, 1);
});

test('xixiapi reference audio upload keeps the original audio file format like the reference implementation', async () => {
  let uploadedFileName = '';
  let uploadedMime = '';
  let uploadedBytes = 0;
  const result = await generateVideo(provider, {
    model: 'seedance2.5',
    prompt: 'test prompt',
    duration: 4,
    images: [{ url: 'https://cdn.example.com/ref.png' }],
    audios: [{ url: tinyWavDataUrl() }],
  }, {
    fetchImpl: async (url: string, init: { body?: unknown }) => {
      if (url.endsWith('/api/reference/upload')) {
        const file = Array.from((init.body as FormData).entries())
          .find(([key]) => key === 'file')?.[1] as File;
        uploadedFileName = String(file?.name || '');
        uploadedMime = String(file?.type || '');
        uploadedBytes = file ? (await file.arrayBuffer()).byteLength : 0;
        return mockResponse(200, { success: true, url: 'https://xixiapi.com/reference/audio/ref.mp3' });
      }
      if (url.endsWith('/api/reference/delete')) return mockResponse(200, { success: true });
      return mockResponse(200, { video_url: 'https://cdn.example.com/result.mp4' });
    },
  });

  assert.equal(result.ok, true);
  assert.match(uploadedFileName, /\.wav$/);
  assert.equal(uploadedMime, 'audio/wav');
  assert.ok(uploadedBytes > 0);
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

test('xixiapi async query falls back to status payload URL when content download is unavailable', async () => {
  const calls: string[] = [];
  const result = await queryVideoTask(provider, 'task-with-status-url', {
    fetchImpl: async (url: string) => {
      calls.push(url);
      if (url.endsWith('/content')) {
        return mockResponse(404, { error: 'content not ready' });
      }
      return mockResponse(200, {
        status: 'completed',
        video_url: 'https://cdn.example.com/status-result.mp4',
      });
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.videoUrls, ['https://cdn.example.com/status-result.mp4']);
  assert.equal(calls.length, 2);
});

test('xixiapi sync polling falls back to status payload URL when content download is unavailable', async () => {
  const calls: string[] = [];
  const result = await generateVideo(provider, {
    model: 'seedance2.5',
    prompt: 'test prompt',
    duration: 4,
  }, {
    fetchImpl: async (url: string) => {
      calls.push(url);
      if (url.endsWith('/v1/videos')) {
        return mockResponse(200, { task_id: 'task-sync-status-url' });
      }
      if (url.endsWith('/content')) {
        return mockResponse(404, { error: 'content not ready' });
      }
      return mockResponse(200, {
        status: 'completed',
        video_url: 'https://cdn.example.com/sync-status-result.mp4',
      });
    },
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.videoUrls, ['https://cdn.example.com/sync-status-result.mp4']);
  assert.equal(calls.length, 3);
});
