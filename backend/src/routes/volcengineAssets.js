'use strict';

const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { loadSettings } = require('./settings');
const { normalizeAdvancedProviders } = require('../providers/registry');
const { normalizeCloudUploadTargets, targetHasCredentials } = require('../cloudUploads/settings');
const { mimeFromPath, resolveUploadSource, uploadCloudAsset } = require('../cloudUploads/uploader');
const { getPreSignedUrl, uploadVolcengineTosAsset } = require('../providers/volcengineTos');
const {
  createAsset,
  createAssetGroup,
  getAsset,
} = require('../providers/volcengineAssets');

const router = express.Router();

function configuredVolcengineProvider(settings) {
  const providers = normalizeAdvancedProviders(settings?.advancedProviders || []);
  return providers.find((provider) => provider.protocol === 'volcengine') || null;
}

function defaultCloudUploadTarget(settings, targetId) {
  const targets = normalizeCloudUploadTargets(settings?.cloudUploadTargets || []);
  const requestedId = String(targetId || '').trim();
  if (requestedId) {
    return targets.find((target) => target.id === requestedId) || null;
  }
  return targets.find((target) => target.isDefault && target.enabled && targetHasCredentials(target) && ['tencent-cos', 'aliyun-oss'].includes(target.provider))
    || targets.find((target) => target.enabled && targetHasCredentials(target) && ['tencent-cos', 'aliyun-oss'].includes(target.provider))
    || null;
}

function normalizeAssetGroupId(value) {
  const text = String(value || '').trim();
  return /^(group|ag)-[a-z0-9_-]+$/i.test(text) ? text : '';
}

function credentialFingerprint(value) {
  const text = String(value || '').trim();
  return {
    present: !!text,
    length: text.length,
    start: text ? text.slice(0, 4) : '',
    end: text ? text.slice(-4) : '',
  };
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (const byte of buf) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 0);
  return Buffer.concat([length, typeBytes, data, checksum]);
}

function generateTestPng(width = 300, height = 300) {
  const safeWidth = Math.max(1, Math.min(2048, Math.trunc(Number(width) || 300)));
  const safeHeight = Math.max(1, Math.min(2048, Math.trunc(Number(height) || 300)));
  const header = Buffer.alloc(13);
  header.writeUInt32BE(safeWidth, 0);
  header.writeUInt32BE(safeHeight, 4);
  header[8] = 8;
  header[9] = 6;
  const stride = 1 + safeWidth * 4;
  const pixels = Buffer.alloc(stride * safeHeight);
  for (let y = 0; y < safeHeight; y += 1) {
    const row = y * stride;
    pixels[row] = 0;
    for (let x = 0; x < safeWidth; x += 1) {
      const offset = row + 1 + x * 4;
      pixels[offset] = 35;
      pixels[offset + 1] = 112;
      pixels[offset + 2] = 220;
      pixels[offset + 3] = 255;
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    pngChunk('IHDR', header),
    pngChunk('IDAT', zlib.deflateSync(pixels)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function uploadConfigError() {
  return '上传到火山私域素材库前，需要先在 API 设置的“云端上传目标”中启用并配置腾讯 COS 或阿里 OSS，并设置可公开访问的域名或 Bucket 策略。';
}

async function sourceToVolcengineTos(provider, sourceUrl, options = {}) {
  const filePath = await resolveUploadSource(sourceUrl);
  const mime = mimeFromPath(filePath);
  return uploadVolcengineTosAsset(provider, {
    filePath,
    contentType: mime,
    kind: options.kind || 'image',
    title: options.title || options.filename,
    name: options.name,
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForAssetReady(provider, asset, options = {}) {
  if (!asset?.assetId) return asset;
  const maxAttempts = Math.max(0, Math.min(20, Number(options.maxAttempts ?? 6)));
  const intervalMs = Math.max(500, Math.min(5000, Number(options.intervalMs ?? 1500)));
  let latest = asset;
  for (let i = 0; i < maxAttempts; i += 1) {
    if (latest?.succeeded || latest?.failed) return latest;
    if (i > 0) await sleep(intervalMs);
    try {
      latest = await getAsset(provider, asset.assetId);
    } catch {
      return latest;
    }
  }
  return latest;
}

function errorResponse(res, e) {
  const status = e?.statusCode && Number(e.statusCode) >= 400 ? Number(e.statusCode) : 400;
  res.status(status).json({
    success: false,
    error: e?.message || '火山素材操作失败',
    data: {
      step: e?.step || '',
      requestId: e?.requestId || '',
      signedHeaders: e?.signedHeaders || '',
      raw: e?.raw,
    },
  });
}

router.get('/status', (req, res) => {
  try {
    const settings = loadSettings({ persistMigrations: false });
    const provider = configuredVolcengineProvider(settings);
    const cfg = provider?.volcengineConfig || {};
    const target = defaultCloudUploadTarget(settings);
    res.json({
      success: true,
      data: {
        enabled: !!cfg.premiumCreativePackEnabled,
        projectName: cfg.project || 'default',
        region: cfg.region || 'cn-beijing',
        assetGroupId: normalizeAssetGroupId(cfg.assetGroupId),
        hasAkSk: !!(cfg.accessKeyId && cfg.secretAccessKey),
        akFingerprint: credentialFingerprint(cfg.accessKeyId),
        skFingerprint: credentialFingerprint(cfg.secretAccessKey),
        directUploadSupported: true,
        hasCloudUploadTarget: !!target,
        cloudUploadTargetId: target?.id || '',
        cloudUploadTargetLabel: target?.label || '',
      },
    });
  } catch (e) {
    errorResponse(res, e);
  }
});

router.post('/test-chain', async (req, res) => {
  let tempFile = '';
  let step = '读取火山 AK/SK';
  try {
    const settings = loadSettings({ persistMigrations: false });
    const provider = configuredVolcengineProvider(settings);
    if (!provider) return res.status(400).json({ success: false, error: '请先启用火山引擎高级平台。' });
    const providerCfg = provider.volcengineConfig || {};
    let assetGroupId = normalizeAssetGroupId(req.body?.assetGroupId)
      || normalizeAssetGroupId(providerCfg.assetGroupId);
    let createdGroup = null;

    if (!assetGroupId) {
      step = 'CreateAssetGroup';
      createdGroup = await createAssetGroup(provider, {
        groupName: req.body?.groupName || `t8-private-check-${Date.now()}`,
        description: 'T8 Penguin Canvas private asset credential check',
      });
      assetGroupId = createdGroup.assetGroupId;
    }
    if (!assetGroupId) throw new Error('CreateAssetGroup 没有返回 AssetGroupId。');

    step = '上传测试图到火山 TOS';
    tempFile = path.join(os.tmpdir(), `t8-volcengine-private-check-${Date.now()}.png`);
    const pngBytes = generateTestPng(300, 300);
    await fs.promises.writeFile(tempFile, pngBytes);
    const uploaded = await uploadVolcengineTosAsset(provider, {
      filePath: tempFile,
      contentType: 'image/png',
      kind: 'image',
      title: 't8-private-check',
    });

    step = 'CreateAsset';
    const presignedUrl = getPreSignedUrl(provider, uploaded.key, { expires: 604800 });
    const createdAsset = await createAsset(provider, {
      url: presignedUrl,
      assetGroupId,
      name: 't8-private-check',
      contentType: 'image/png',
      assetType: 'Image',
    });
    const asset = await waitForAssetReady(provider, createdAsset, {
      maxAttempts: req.body?.pollAttempts ?? 4,
      intervalMs: req.body?.pollIntervalMs ?? 1200,
    });

    res.json({
      success: true,
      data: {
        ok: true,
        assetGroupId,
        createdGroupId: createdGroup?.assetGroupId || '',
        assetId: asset.assetId,
        assetUri: asset.assetUri,
        status: asset.status,
        steps: {
          createAssetGroup: !!(createdGroup?.assetGroupId || normalizeAssetGroupId(req.body?.assetGroupId) || normalizeAssetGroupId(providerCfg.assetGroupId)),
          uploadTos: !!uploaded.tosUri,
          createAsset: !!asset.assetId,
        },
      },
    });
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e || '火山私域链路验证失败'));
    err.step = err.step || step;
    errorResponse(res, err);
  } finally {
    if (tempFile) {
      fs.promises.unlink(tempFile).catch(() => {});
    }
  }
});

router.post('/asset-groups', async (req, res) => {
  try {
    const settings = loadSettings({ persistMigrations: false });
    const provider = configuredVolcengineProvider(settings);
    if (!provider) return res.status(400).json({ success: false, error: '请先启用火山引擎高级平台。' });
    const result = await createAssetGroup(provider, {
      groupName: req.body?.groupName || req.body?.name,
      description: req.body?.description,
    });
    res.json({ success: true, data: result });
  } catch (e) {
    errorResponse(res, e);
  }
});

router.post('/assets', async (req, res) => {
  try {
    const settings = loadSettings({ persistMigrations: false });
    const provider = configuredVolcengineProvider(settings);
    if (!provider) return res.status(400).json({ success: false, error: '请先启用火山引擎高级平台。' });
    const result = await createAsset(provider, {
      url: req.body?.url,
      assetGroupId: normalizeAssetGroupId(req.body?.assetGroupId) || normalizeAssetGroupId(provider.volcengineConfig?.assetGroupId),
      name: req.body?.name || req.body?.title,
      contentType: req.body?.contentType || req.body?.mime,
      assetType: req.body?.assetType || 'IMAGE',
    });
    res.json({ success: true, data: result });
  } catch (e) {
    errorResponse(res, e);
  }
});

router.get('/assets/:assetId', async (req, res) => {
  try {
    const settings = loadSettings({ persistMigrations: false });
    const provider = configuredVolcengineProvider(settings);
    if (!provider) return res.status(400).json({ success: false, error: '请先启用火山引擎高级平台。' });
    const result = await getAsset(provider, req.params.assetId);
    res.json({ success: true, data: result });
  } catch (e) {
    errorResponse(res, e);
  }
});

router.post('/upload-and-create', async (req, res) => {
  try {
    const settings = loadSettings({ persistMigrations: false });
    const provider = configuredVolcengineProvider(settings);
    if (!provider) return res.status(400).json({ success: false, error: '请先启用火山引擎高级平台。' });
    let assetGroupId = normalizeAssetGroupId(req.body?.assetGroupId)
      || normalizeAssetGroupId(provider.volcengineConfig?.assetGroupId);
    let createdGroupId = '';
    if (!assetGroupId) {
      const group = await createAssetGroup(provider, {
        groupName: req.body?.groupName || `t8-seedance-assets-${Date.now()}`,
        description: 'T8 Penguin Canvas Seedance private assets',
      });
      assetGroupId = group.assetGroupId;
      createdGroupId = group.assetGroupId;
    }
    if (!assetGroupId) throw new Error('CreateAssetGroup 没有返回 AssetGroupId。');
    const sourceUrl = req.body?.url || req.body?.sourceUrl;
    const target = defaultCloudUploadTarget(settings, req.body?.targetId);
    let uploaded;
    let assetSourceUrl;
    if (target && target.enabled && targetHasCredentials(target)) {
      uploaded = await uploadCloudAsset(target, {
        url: sourceUrl,
        sourceUrl: req.body?.sourceUrl,
        kind: req.body?.kind || 'image',
        filename: req.body?.filename,
        title: req.body?.title || 'seedance-private-asset',
        sourceNodeId: req.body?.sourceNodeId,
        sourceCanvasId: req.body?.sourceCanvasId,
      });
      if (!uploaded?.url || !/^https?:\/\//i.test(uploaded.url)) {
        return res.status(400).json({ success: false, error: '云端上传成功，但没有得到公网 URL，无法注册火山素材。' });
      }
      assetSourceUrl = uploaded.url;
    } else {
      const direct = await sourceToVolcengineTos(provider, sourceUrl, {
        kind: req.body?.kind || 'image',
        title: req.body?.title || req.body?.filename || 'seedance-private-asset',
        filename: req.body?.filename,
      });
      uploaded = direct;
      assetSourceUrl = getPreSignedUrl(provider, direct.key, { expires: 604800 });
    }
    const createdAsset = await createAsset(provider, {
      url: assetSourceUrl,
      assetGroupId,
      name: req.body?.name || req.body?.title || uploaded.filename,
      contentType: uploaded.mime,
      assetType: req.body?.assetType || 'Image',
    });
    const asset = req.body?.waitUntilReady === false
      ? createdAsset
      : await waitForAssetReady(provider, createdAsset, {
        maxAttempts: req.body?.pollAttempts,
        intervalMs: req.body?.pollIntervalMs,
      });
    res.json({
      success: true,
      data: {
        uploaded,
        asset,
        assetGroupId,
        createdGroupId,
        assetId: asset.assetId,
        assetUri: asset.assetUri,
        status: asset.status,
      },
    });
  } catch (e) {
    errorResponse(res, e);
  }
});

module.exports = router;
module.exports.generateTestPng = generateTestPng;
