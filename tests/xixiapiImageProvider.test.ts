import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { generateImage } = require('../backend/src/providers/xixiapi.js');

function mockResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body);
    },
  };
}

test('xixiapi image generation posts to v1 image endpoint and reads result_url', async () => {
  let calledUrl = '';
  let submittedBody: Record<string, unknown> | undefined;
  const result = await generateImage({
    id: 'xixiapi-test',
    protocol: 'xixiapi',
    baseUrl: 'https://xixiapi.com',
    apiKey: 'sk-test',
    imageModels: ['gpt-image-2'],
    defaults: {},
  }, {
    model: 'gpt-image-2',
    prompt: 'draw a cat',
    size: '1024x1024',
    n: 1,
  }, {
    fetchImpl: async (url: string, init: { body?: string }) => {
      calledUrl = url;
      submittedBody = JSON.parse(String(init.body || '{}'));
      return mockResponse(200, { data: { result_url: 'https://cdn.example.com/cat.png' } });
    },
  });

  assert.equal(result.ok, true);
  assert.equal(calledUrl, 'https://xixiapi.com/v1/images/generations');
  assert.equal(submittedBody?.model, 'gpt-image-2');
  assert.equal(submittedBody?.prompt, 'draw a cat');
  assert.deepEqual(result.imageUrls, ['https://cdn.example.com/cat.png']);
});

test('xixiapi image generation does not duplicate v1 in base url', async () => {
  let calledUrl = '';
  const result = await generateImage({
    id: 'xixiapi-test',
    protocol: 'xixiapi',
    baseUrl: 'https://xixiapi.com/v1',
    apiKey: 'sk-test',
    imageModels: ['gpt-image-1'],
    defaults: {},
  }, {
    prompt: 'draw a dog',
  }, {
    fetchImpl: async (url: string) => {
      calledUrl = url;
      return mockResponse(200, { data: [{ url: 'https://cdn.example.com/dog.png' }] });
    },
  });

  assert.equal(result.ok, true);
  assert.equal(calledUrl, 'https://xixiapi.com/v1/images/generations');
  assert.deepEqual(result.imageUrls, ['https://cdn.example.com/dog.png']);
});

test('xixiapi non-Gemini image references use multipart edits endpoint', async () => {
  let calledUrl = '';
  let submittedModel = '';
  let submittedPrompt = '';
  let submittedImageCount = 0;
  const result = await generateImage({
    id: 'xixiapi-test',
    protocol: 'xixiapi',
    baseUrl: 'https://xixiapi.com/v1',
    apiKey: 'sk-test',
    imageModels: ['gpt-image-2'],
    defaults: {},
  }, {
    model: 'gpt-image-2',
    prompt: '参考图片重新生成',
    size: '1024x1024',
    n: 1,
    quality: 'medium',
    images: ['data:image/png;base64,aGVsbG8='],
  }, {
    fetchImpl: async (url: string, init: { body?: FormData }) => {
      calledUrl = url;
      const body = init.body as FormData;
      assert.ok(body instanceof FormData);
      for (const [key, value] of body.entries()) {
        if (key === 'model') submittedModel = String(value);
        if (key === 'prompt') submittedPrompt = String(value);
        if (key === 'image') {
          submittedImageCount += 1;
          assert.equal((value as File).type, 'image/png');
        }
      }
      return mockResponse(200, { data: [{ url: 'https://cdn.example.com/edit.png' }] });
    },
  });

  assert.equal(result.ok, true);
  assert.equal(calledUrl, 'https://xixiapi.com/v1/images/edits');
  assert.equal(submittedModel, 'gpt-image-2');
  assert.equal(submittedPrompt, '参考图片重新生成');
  assert.equal(submittedImageCount, 1);
  assert.deepEqual(result.imageUrls, ['https://cdn.example.com/edit.png']);
});

test('xixiapi Gemini image models use native generateContent and parse inlineData', async () => {
  let calledUrl = '';
  let submittedBody: any;
  const result = await generateImage({
    id: 'xixiapi-test',
    protocol: 'xixiapi',
    baseUrl: 'https://xixiapi.com',
    apiKey: 'sk-test',
    imageModels: ['gemini-3-pro-image-preview'],
    defaults: {},
  }, {
    model: 'gemini-3-pro-image-preview',
    prompt: '生成一张16:9电影感古风角色图',
    providerParams: {
      sizeLevel: '4K',
      aspectRatio: '16:9',
    },
  }, {
    fetchImpl: async (url: string, init: { body?: string }) => {
      calledUrl = url;
      submittedBody = JSON.parse(String(init.body || '{}'));
      return mockResponse(200, {
        candidates: [{
          content: {
            role: 'model',
            parts: [{
              inlineData: {
                mimeType: 'image/png',
                data: 'iVBORw0KGgo=',
              },
            }],
          },
          finishReason: 'STOP',
        }],
      });
    },
  });

  assert.equal(result.ok, true);
  assert.equal(calledUrl, 'https://xixiapi.com/v1beta/models/gemini-3-pro-image-preview:generateContent');
  assert.deepEqual(submittedBody.generationConfig.responseModalities, ['TEXT', 'IMAGE']);
  assert.deepEqual(submittedBody.generationConfig.imageConfig, { imageSize: '4K', aspectRatio: '16:9' });
  assert.match(submittedBody.contents[0].parts[0].text, /必须在响应中返回图片数据/);
  assert.deepEqual(result.imageUrls, ['data:image/png;base64,iVBORw0KGgo=']);
});

test('xixiapi Gemini image references are submitted as inlineData without data URL prefix', async () => {
  let submittedBody: any;
  const result = await generateImage({
    id: 'xixiapi-test',
    protocol: 'xixiapi',
    baseUrl: 'https://xixiapi.com/v1',
    apiKey: 'sk-test',
    imageModels: ['gemini-3.1-flash-image-preview'],
    defaults: {},
  }, {
    model: 'gemini-3.1-flash-image-preview',
    prompt: '严格参考图片生成',
    images: ['data:image/png;base64,aGVsbG8='],
    providerParams: {
      sizeLevel: '2K',
      aspectRatio: '9:16',
    },
  }, {
    fetchImpl: async (_url: string, init: { body?: string }) => {
      submittedBody = JSON.parse(String(init.body || '{}'));
      return mockResponse(200, {
        candidates: [{
          content: {
            parts: [{
              inline_data: {
                mime_type: 'image/webp',
                data: 'UklGRg==',
              },
            }],
          },
        }],
      });
    },
  });

  assert.equal(result.ok, true);
  assert.equal(submittedBody.contents[0].parts[1].inlineData.mimeType, 'image/png');
  assert.equal(submittedBody.contents[0].parts[1].inlineData.data, 'aGVsbG8=');
  assert.deepEqual(submittedBody.generationConfig.imageConfig, { imageSize: '2K', aspectRatio: '9:16' });
  assert.deepEqual(result.imageUrls, ['data:image/webp;base64,UklGRg==']);
});

test('xixiapi Gemini image parser accepts image_base64 and plain image URLs in text', async () => {
  const baseProvider = {
    id: 'xixiapi-test',
    protocol: 'xixiapi',
    baseUrl: 'https://xixiapi.com',
    apiKey: 'sk-test',
    imageModels: ['gemini-3-pro-image-preview'],
    defaults: {},
  };
  const fromBase64 = await generateImage(baseProvider, {
    model: 'gemini-3-pro-image-preview',
    prompt: 'draw',
  }, {
    fetchImpl: async () => mockResponse(200, {
      candidates: [{
        content: { parts: [{ image_base64: 'QUJDRA==', mime_type: 'image/jpeg' }] },
      }],
    }),
  });
  const fromTextUrl = await generateImage(baseProvider, {
    model: 'gemini-3-pro-image-preview',
    prompt: 'draw',
  }, {
    fetchImpl: async () => mockResponse(200, {
      candidates: [{
        content: { parts: [{ text: '图片地址：https://cdn.example.com/result.png?sign=1' }] },
      }],
    }),
  });

  assert.deepEqual(fromBase64.imageUrls, ['data:image/jpeg;base64,QUJDRA==']);
  assert.deepEqual(fromTextUrl.imageUrls, ['https://cdn.example.com/result.png?sign=1']);
});
