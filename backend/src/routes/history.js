'use strict';

const express = require('express');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const config = require('../config');

const router = express.Router();

const MIME_BY_EXT = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  avif: 'image/avif',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  m4v: 'video/x-m4v',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  aac: 'audio/aac',
};

const KINDS = new Set(['image', 'video', 'audio', 'panorama']);
const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v', 'mkv', 'avi']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac']);
const PANORAMA_RE = /(panorama|pano|全景|720|vr|director-stage|stage-v)/i;

function normalizeExt(filePath) {
  return String(path.extname(filePath) || '').replace(/^\./, '').toLowerCase();
}

function mimeFromExt(ext) {
  return MIME_BY_EXT[String(ext || '').toLowerCase()] || 'application/octet-stream';
}

function kindFromFile(filePath) {
  const ext = normalizeExt(filePath);
  const name = path.basename(filePath);
  if (IMAGE_EXTS.has(ext)) return PANORAMA_RE.test(name) ? 'panorama' : 'image';
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  return '';
}

function encodeRelUrl(rel) {
  return String(rel || '')
    .split(/[\\/]+/)
    .filter(Boolean)
    .map((part) => encodeURIComponent(part))
    .join('/');
}

async function walkFiles(root, limit = 2000) {
  const out = [];
  async function walk(dir) {
    if (out.length >= limit) return;
    let entries = [];
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= limit) break;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.')) continue;
        await walk(full);
      } else if (entry.isFile()) {
        out.push(full);
      }
    }
  }
  await walk(root);
  return out;
}

router.get('/items', async (req, res) => {
  try {
    const requestedKind = String(req.query.kind || '').toLowerCase();
    const kind = KINDS.has(requestedKind) ? requestedKind : '';
    const q = String(req.query.q || '').trim().toLowerCase();
    const limit = Math.min(1000, Math.max(1, Number(req.query.limit) || 300));
    const root = config.OUTPUT_DIR;
    await fsp.mkdir(root, { recursive: true });
    const rootResolved = path.resolve(root);
    const files = await walkFiles(rootResolved, 5000);
    const items = [];

    for (const filePath of files) {
      const itemKind = kindFromFile(filePath);
      if (!itemKind) continue;
      if (kind && itemKind !== kind) continue;
      const rel = path.relative(rootResolved, filePath);
      if (rel.startsWith('..') || path.isAbsolute(rel)) continue;
      const title = path.basename(filePath);
      if (q && !title.toLowerCase().includes(q) && !rel.toLowerCase().includes(q)) continue;
      const stat = await fsp.stat(filePath);
      const encodedRel = encodeRelUrl(rel);
      const url = `/files/output/${encodedRel}`;
      items.push({
        id: Buffer.from(rel).toString('base64url'),
        kind: itemKind,
        title,
        originalName: title,
        relPath: rel.replace(/\\/g, '/'),
        fileUrl: url,
        thumbUrl: itemKind === 'image' || itemKind === 'panorama' ? url : '',
        mime: mimeFromExt(normalizeExt(filePath)),
        size: stat.size,
        createdAt: stat.birthtimeMs || stat.ctimeMs || stat.mtimeMs,
        updatedAt: stat.mtimeMs,
      });
    }

    items.sort((a, b) => b.updatedAt - a.updatedAt);
    res.json({ success: true, data: items.slice(0, limit) });
  } catch (error) {
    res.status(500).json({ success: false, error: error?.message || '读取历史记录失败' });
  }
});

module.exports = router;
