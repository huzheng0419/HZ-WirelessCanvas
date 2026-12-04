import test from 'node:test';
import assert from 'node:assert/strict';

import {
  generateExternalImage,
  generateExternalVideo,
  generateExternalLlm,
} from '../src/services/generation.ts';
import { advancedProviderModelOptions, canvasImageProviders, imageProviderModelLabel, resolveAdvancedProviderSelection } from '../src/utils/advancedProviders.ts';

function jsonResponse(body: any, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return body;
    },
    async text() {
      return JSON.stringify(body);
    },
  } as any;
}

test('generateExternalImage posts to external image route and returns normalized image urls', async () => {
  const calls: any[] = [];
  const oldFetch = globalThis.fetch;
  (globalThis as any).fetch = async (url: string, init: any) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return jsonResponse({
      success: true,
      data: {
        imageUrls: ['/files/output/external_1.png'],
        remoteImageUrls: ['https://cdn.example.com/raw.png'],
        provider: { id: 'modelscope', protocol: 'modelscope' },
      },
    });
  };
  try {
    const result = await generateExternalImage({
      providerId: 'modelscope',
      prompt: 'draw',
      model: 'flux-dev',
      size: '1024x1024',
      images: ['/files/input/a.png'],
    });

    assert.equal(calls[0].url, '/api/proxy/external/image');
    assert.equal(calls[0].body.providerId, 'modelscope');
    assert.equal(calls[0].body.model, 'flux-dev');
    assert.deepEqual(result.imageUrls, ['/files/output/external_1.png']);
    assert.deepEqual(result.remoteImageUrls, ['https://cdn.example.com/raw.png']);
  } finally {
    globalThis.fetch = oldFetch;
  }
});

test('saved CLI image selections route to their native image endpoints', async () => {
  const providers = canvasImageProviders([]);
  const oldFetch = globalThis.fetch;
  try {
    for (const runtime of ['codex', 'doubao', 'antigravity']) {
      const providerId = `${runtime}-image-cli`;
      const provider = providers.find((item) => item.id === providerId);
      assert.ok(provider);
      const saved = resolveAdvancedProviderSelection(providers, 'image', { providerId, providerSource: provider.protocol });
      assert.equal(saved.available, true);
      assert.equal(saved.providerModel, provider.imageModels?.[0]);
      globalThis.fetch = async (url, init) => {
        assert.equal(url, `/api/mcp/agent/cli/${runtime}/image`);
        assert.equal(JSON.parse(String(init?.body)).canvasId, runtime === 'doubao' ? 'canvas-image-scope' : undefined);
        return jsonResponse({ success: true, data: { imageUrls: [`/files/output/${runtime}.png`] } });
      };
      const result = await generateExternalImage({ providerId: saved.providerId, model: saved.providerModel, prompt: 'draw' }, 'canvas-image-scope');
      assert.deepEqual(result.imageUrls, [`/files/output/${runtime}.png`]);
    }
  } finally {
    globalThis.fetch = oldFetch;
  }
});

test('Codex blocks seven reference images before fetch and preserves five in request order', async (t) => {
  const images = Array.from({ length: 7 }, (_, index) => `/files/input/image-${index + 1}.png`);
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url, init) => {
    const expected = url === '/api/mcp/agent/cli/codex/image' ? images.slice(0, 5) : images;
    assert.deepEqual(JSON.parse(String(init?.body)).images, expected);
    return jsonResponse({ success: true, data: { imageUrls: ['/files/output/result.png'] } });
  });

  await assert.rejects(generateExternalImage({ providerId: 'codex-image-cli', prompt: 'draw', images }), /最多支持 5 张参考图，当前有 7 张/);
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.deepEqual((await generateExternalImage({ providerId: 'codex-image-cli', prompt: 'draw', images: images.slice(0, 5) })).imageUrls, ['/files/output/result.png']);
  await generateExternalImage({ providerId: 'doubao-image-cli', prompt: 'draw', images });
  assert.equal(fetchMock.mock.callCount(), 2);
});

test('Ark image selections expose both Seedream versions and retain a saved model', () => {
  const oldModel = 'doubao-seedream-4-0-250828';
  const model = 'doubao-seedream-5-5-261028';
  const providers = canvasImageProviders([{ id: 'volcengine', protocol: 'volcengine', enabled: true, imageModels: [oldModel] }]);
  const selection = { providerId: 'volcengine', providerSource: 'volcengine' } as const;
  const active = resolveAdvancedProviderSelection(providers, 'image', selection);
  assert.equal(active.providerModel, model);
  assert.deepEqual(advancedProviderModelOptions(active.provider!, 'image').map(imageProviderModelLabel), ['Seedream 5.5', 'Seedream 4.0']);
  assert.equal(resolveAdvancedProviderSelection(providers, 'image', { ...selection, providerModel: oldModel }).providerModel, oldModel);
});

test('Doubao CLI offers the skill on its existing signed-in image endpoint', async () => {
  const providers = canvasImageProviders([]);
  const provider = providers.find(({ id }) => id === 'doubao-image-cli')!;
  assert.deepEqual(advancedProviderModelOptions(provider, 'image').map(imageProviderModelLabel), ['豆包内置生图', 'Seedream 5.5 技能']);
  const saved = resolveAdvancedProviderSelection(providers, 'image', { providerId: provider.id, providerSource: 'doubao-cli', providerModel: 'seedream-55' });
  assert.equal(saved.providerModel, 'seedream-55');
  const oldFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url, init) => {
      assert.equal(url, '/api/mcp/agent/cli/doubao/image');
      const body = JSON.parse(String(init?.body));
      assert.equal(body.model, 'seedream-55');
      assert.equal(body.canvasId, 'canvas-skill-scope');
      return jsonResponse({ success: true, data: { imageUrls: ['/files/output/skill.png'] } });
    };
    const result = await generateExternalImage({ providerId: saved.providerId, model: saved.providerModel, prompt: 'draw' }, 'canvas-skill-scope');
    assert.deepEqual(result.imageUrls, ['/files/output/skill.png']);
  } finally {
    globalThis.fetch = oldFetch;
  }
});

test('CLI image requests explain a stale backend while preserving JSON generation errors', async () => {
  const oldFetch = globalThis.fetch;
  const request = () => generateExternalImage({ providerId: 'codex-image-cli', prompt: 'draw' });
  try {
    for (const status of [200, 404]) {
      globalThis.fetch = async () => new Response('<!DOCTYPE html><title>Canvas</title>', { status });
      await assert.rejects(request, /缺少Codex CLI 生图接口.*重启画布服务/);
    }
    globalThis.fetch = async () => jsonResponse({ success: false, code: 'cli_route_not_found' }, 404);
    await assert.rejects(request, /重启画布服务/);
    globalThis.fetch = async () => jsonResponse({ success: false, error: '请先在终端运行 codex login。' }, 401);
    await assert.rejects(request, /codex login/);
    globalThis.fetch = async () => new Response('<html>Gateway error</html>', { status: 502 });
    await assert.rejects(request, /生图接口返回异常（HTTP 502）/);
  } finally {
    globalThis.fetch = oldFetch;
  }
});

test('generateExternalLlm posts to external llm route and maps text to content', async () => {
  const oldFetch = globalThis.fetch;
  (globalThis as any).fetch = async (url: string, init: any) => {
    assert.equal(url, '/api/proxy/external/llm');
    const body = JSON.parse(init.body);
    assert.equal(body.providerId, 'openai-compatible');
    assert.equal(body.model, 'gpt-4o-mini');
    assert.equal(body.llmVideoMode, 'url');
    assert.equal(body.messages[0].content[1].type, 'video_url');
    return jsonResponse({
      success: true,
      data: {
        text: 'hello external',
        raw: { ok: true },
        provider: { id: 'openai-compatible', protocol: 'openai-compatible' },
      },
    });
  };
  try {
    const result = await generateExternalLlm({
      providerId: 'openai-compatible',
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }, { type: 'video_url', video_url: { url: '/files/output/demo.mp4' } }] }],
      llmVideoMode: 'url',
    });

    assert.equal(result.content, 'hello external');
    assert.deepEqual(result.raw, { ok: true });
  } finally {
    globalThis.fetch = oldFetch;
  }
});

test('generateExternalVideo posts to external video route and returns normalized video urls', async () => {
  const calls: any[] = [];
  const oldFetch = globalThis.fetch;
  (globalThis as any).fetch = async (url: string, init: any) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return jsonResponse({
      success: true,
      data: {
        videoUrls: ['/files/output/external_1.mp4'],
        remoteVideoUrls: ['https://cdn.example.com/raw.mp4'],
        taskId: 'vid-1',
        provider: { id: 'volcengine', protocol: 'volcengine' },
      },
    });
  };
  try {
    const result = await generateExternalVideo({
      providerId: 'volcengine',
      prompt: 'pass',
      model: 'seedance',
      aspect_ratio: '16:9',
      duration: 5,
      resolution: '720p',
      images: ['/files/input/a.png'],
    });

    assert.equal(calls[0].url, '/api/proxy/external/video');
    assert.equal(calls[0].body.providerId, 'volcengine');
    assert.equal(calls[0].body.model, 'seedance');
    assert.deepEqual(result.videoUrls, ['/files/output/external_1.mp4']);
    assert.deepEqual(result.remoteVideoUrls, ['https://cdn.example.com/raw.mp4']);
    assert.equal(result.taskId, 'vid-1');
  } finally {
    globalThis.fetch = oldFetch;
  }
});
