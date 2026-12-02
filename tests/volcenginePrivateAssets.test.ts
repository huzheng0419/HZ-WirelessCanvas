import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { normalizeAdvancedProviders } = require('../backend/src/providers/registry.js');
const { getPreSignedUrl } = require('../backend/src/providers/volcengineTos.js');
const { authorizationHeader } = require('../backend/src/providers/volcengineAssets.js');
const {
  clearVolcenginePrivateMediaCaches,
  privatizeVolcengineMedia,
} = require('../backend/src/providers/volcenginePrivateMedia.js');
const { generateVideo } = require('../backend/src/providers/volcengine.js');
const { generateTestPng } = require('../backend/src/routes/volcengineAssets.js');
const OpenApiSigner = require('../backend/node_modules/@volcengine/openapi/lib/base/sign.js').default;

const provider = {
  volcengineConfig: {
    accessKeyId: 'AKIDEXAMPLE',
    secretAccessKey: 'secret-example',
    region: 'cn-beijing',
    project: 'ruijiangshuzi',
  },
};

test('TOS private asset URL is a seven-day pre-signed HTTPS URL', () => {
  const url = new URL(getPreSignedUrl(provider, 't8-canvas/image/test image.png', {
    expires: 604800,
    now: new Date('2026-08-01T06:00:00.000Z'),
  }));

  assert.equal(url.protocol, 'https:');
  assert.equal(url.hostname, 'ruijiangshuzi.tos-cn-beijing.volces.com');
  assert.equal(url.pathname, '/t8-canvas/image/test%20image.png');
  assert.equal(url.searchParams.get('X-Tos-Algorithm'), 'TOS4-HMAC-SHA256');
  assert.equal(url.searchParams.get('X-Tos-Content-Sha256'), 'UNSIGNED-PAYLOAD');
  assert.equal(url.searchParams.get('X-Tos-Expires'), '604800');
  assert.equal(url.searchParams.get('X-Tos-SignedHeaders'), 'host');
  assert.match(url.searchParams.get('X-Tos-Signature') || '', /^[a-f0-9]{64}$/);
  assert.equal(url.toString().includes('secret-example'), false);
});

test('Volcengine asset OpenAPI authorization matches the official signer', () => {
  const body = {
    Name: 't8-private-check',
    GroupType: 'AIGC',
    ProjectName: 'ruijiangshuzi',
  };
  const now = new Date('2026-08-01T06:00:00.000Z');
  const actual = authorizationHeader({
    method: 'POST',
    url: 'https://ark.cn-beijing.volcengineapi.com/',
    query: { Action: 'CreateAssetGroup', Version: '2024-01-01' },
    body,
    accessKeyId: 'AKIDEXAMPLE',
    secretAccessKey: 'secret-example',
    region: 'cn-beijing',
    service: 'ark',
    now,
  });

  const request = {
    method: 'POST',
    pathname: '/',
    params: { Action: 'CreateAssetGroup', Version: '2024-01-01' },
    region: 'cn-beijing',
    headers: {
      Host: 'ark.cn-beijing.volcengineapi.com',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  };
  const signer = new OpenApiSigner(request, 'ark');
  signer.addAuthorization({ accessKeyId: 'AKIDEXAMPLE', secretKey: 'secret-example' }, now);

  assert.equal(actual.headers.Authorization, request.headers.Authorization);
  assert.equal(actual.headers['X-Date'], request.headers['X-Date']);
  assert.equal(actual.headers['X-Content-Sha256'], request.headers['X-Content-Sha256']);
  assert.match(actual.headers.Authorization, /SignedHeaders=host;x-content-sha256;x-date/);
});

test('Volcengine settings preserve TOS bucket and allow AssetGroupId to be cleared', () => {
  const current = normalizeAdvancedProviders([{
    id: 'volcengine',
    protocol: 'volcengine',
    volcengineConfig: {
      tosBucket: 'ruijiangshuzi',
      assetGroupId: 'group-existing',
    },
  }]);
  const next = normalizeAdvancedProviders([{
    id: 'volcengine',
    protocol: 'volcengine',
    volcengineConfig: {
      tosBucket: 'private-materials',
      assetGroupId: '',
    },
  }], current);
  const config = next.find((item: any) => item.id === 'volcengine')?.volcengineConfig;

  assert.equal(config?.tosBucket, 'private-materials');
  assert.equal(config?.assetGroupId, '');
});

test('private-chain test image is a 300 by 300 PNG', () => {
  const png = generateTestPng(300, 300);

  assert.deepEqual(png.subarray(0, 8), Buffer.from('89504e470d0a1a0a', 'hex'));
  assert.equal(png.readUInt32BE(16), 300);
  assert.equal(png.readUInt32BE(20), 300);
  assert.equal(png.subarray(-8, -4).toString('ascii'), 'IEND');
});

test('automatic private media creates asset:// for images', async () => {
  clearVolcenginePrivateMediaCaches();
  const privateProvider = {
    ...provider,
    volcengineConfig: {
      ...provider.volcengineConfig,
      premiumCreativePackEnabled: true,
    },
  };
  let createAssetCalls = 0;
  const result = await privatizeVolcengineMedia(privateProvider, [{
    url: '/files/input/reference.png',
    role: 'reference_image',
    kind: 'image',
  }], {
    resolveUploadSourceImpl: async () => 'C:/temp/reference.png',
    mimeFromPathImpl: () => 'image/png',
    uploadImpl: async () => ({ key: 'private/reference.png', filename: 'reference.png' }),
    getPreSignedUrlImpl: () => 'https://private.example/reference.png?signature=one',
    createAssetGroupImpl: async () => ({ assetGroupId: 'group-test' }),
    createAssetImpl: async (_provider: unknown, input: any) => {
      createAssetCalls += 1;
      assert.equal(input.url, 'https://private.example/reference.png?signature=one');
      assert.equal(input.assetType, 'Image');
      return { assetId: 'asset-test', assetUri: 'asset://asset-test', status: 'CREATED' };
    },
    getAssetImpl: async () => ({
      assetId: 'asset-test',
      assetUri: 'asset://asset-test',
      status: 'ACTIVE',
      succeeded: true,
    }),
    pollIntervalMs: 0,
  });

  assert.equal(createAssetCalls, 1);
  assert.equal(result[0].url, 'asset://asset-test');
  assert.equal(result[0].assetGroupId, 'group-test');
  assert.equal(result[0].role, 'reference_image');
});

test('automatic private media keeps audio out of CreateAsset and returns signed TOS URL', async () => {
  clearVolcenginePrivateMediaCaches();
  const privateProvider = {
    ...provider,
    volcengineConfig: {
      ...provider.volcengineConfig,
      premiumCreativePackEnabled: true,
    },
  };
  let createAssetCalls = 0;
  const result = await privatizeVolcengineMedia(privateProvider, [{
    url: '/files/input/voice.wav',
    role: 'reference_audio',
    kind: 'audio',
  }], {
    resolveUploadSourceImpl: async () => 'C:/temp/voice.wav',
    mimeFromPathImpl: () => 'audio/wav',
    uploadImpl: async (_provider: unknown, input: any) => {
      assert.equal(input.kind, 'audio');
      return { key: 'private/voice.wav', filename: 'voice.wav' };
    },
    getPreSignedUrlImpl: () => 'https://private.example/voice.wav?X-Tos-Signature=signed',
    createAssetImpl: async () => {
      createAssetCalls += 1;
      return {};
    },
  });

  assert.equal(createAssetCalls, 0);
  assert.equal(result[0].url, 'https://private.example/voice.wav?X-Tos-Signature=signed');
  assert.equal(result[0].role, 'reference_audio');
});

test('automatic private media reports failed image index, source and upstream reason', async () => {
  clearVolcenginePrivateMediaCaches();
  const privateProvider = {
    ...provider,
    volcengineConfig: {
      ...provider.volcengineConfig,
      premiumCreativePackEnabled: true,
    },
  };
  let createAssetCalls = 0;
  await assert.rejects(
    () => privatizeVolcengineMedia(privateProvider, [
      {
        url: '/files/input/good.png',
        role: 'reference_image',
        kind: 'image',
        title: 'good-ref',
      },
      {
        url: '/files/input/bad.png',
        role: 'reference_image',
        kind: 'image',
        title: 'bad-ref',
      },
    ], {
      resolveUploadSourceImpl: async (source: string) => source.includes('bad')
        ? 'C:/temp/bad.png'
        : 'C:/temp/good.png',
      mimeFromPathImpl: () => 'image/png',
      uploadImpl: async (_provider: unknown, input: any) => ({
        key: input.filePath.includes('bad') ? 'private/bad.png' : 'private/good.png',
        filename: input.filePath.includes('bad') ? 'bad.png' : 'good.png',
      }),
      getPreSignedUrlImpl: (_provider: unknown, key: string) => `https://private.example/${key}?X-Tos-Signature=secret`,
      createAssetGroupImpl: async () => ({ assetGroupId: 'group-test' }),
      createAssetImpl: async () => {
        createAssetCalls += 1;
        const assetId = createAssetCalls === 1 ? 'asset-good' : 'asset-bad';
        return { assetId, assetUri: `asset://${assetId}`, status: 'CREATED' };
      },
      getAssetImpl: async (_provider: unknown, assetId: string) => assetId === 'asset-good'
        ? {
          assetId,
          assetUri: `asset://${assetId}`,
          status: 'ACTIVE',
          succeeded: true,
        }
        : {
          assetId,
          assetUri: `asset://${assetId}`,
          status: 'FAILED',
          failed: true,
          raw: {
            ResponseMetadata: { RequestId: 'req-failed-image' },
            Result: { Reason: 'invalid image format' },
          },
        },
      pollIntervalMs: 0,
    }),
    (error: any) => {
      assert.match(error.message, /火山素材处理失败/);
      assert.match(error.message, /素材#2\/2/);
      assert.match(error.message, /名称=bad-ref/);
      assert.match(error.message, /来源=\/files\/input\/bad\.png/);
      assert.match(error.message, /assetId=asset-bad/);
      assert.match(error.message, /requestId=req-failed-image/);
      assert.match(error.message, /原因=invalid image format/);
      return true;
    },
  );
});

test('Volcengine video task automatically submits private image and audio references', async () => {
  const bodies: any[] = [];
  const privateProvider = {
    id: 'volcengine',
    protocol: 'volcengine',
    label: 'Volcengine',
    apiKey: 'ark-api-key',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    videoModels: ['doubao-seedance-2-0-fast-260128'],
    volcengineConfig: {
      ...provider.volcengineConfig,
      premiumCreativePackEnabled: true,
    },
  };
  const result = await generateVideo(privateProvider, {
    prompt: 'test private media',
    images: [{ url: '/files/input/reference.png', role: 'reference_image' }],
    audios: [{ url: '/files/input/voice.wav', role: 'reference_audio' }],
  }, {
    privateMediaImpl: async (_provider: unknown, items: any[]) => items.map((item) => ({
      ...item,
      url: item.kind === 'image'
        ? 'asset://asset-auto'
        : 'https://private.example/voice.wav?X-Tos-Signature=signed',
    })),
    fetchImpl: async (_url: string, init: any) => {
      bodies.push(JSON.parse(init.body));
      return new Response(JSON.stringify({
        id: 'task-private-test',
        content: { video_url: 'https://private.example/output.mp4' },
      }), { status: 200 });
    },
  });

  assert.equal(result.ok, true);
  const imagePart = bodies[0].content.find((item: any) => item.type === 'image_url');
  const audioPart = bodies[0].content.find((item: any) => item.type === 'audio_url');
  assert.equal(imagePart.image_url.url, 'asset://asset-auto');
  assert.equal(audioPart.audio_url.url, 'https://private.example/voice.wav?X-Tos-Signature=signed');
  assert.equal(audioPart.role, 'reference_audio');
});
