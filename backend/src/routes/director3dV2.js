const express = require('express');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const multer = require('multer');
const config = require('../config');

const router = express.Router();

const SEED_PUBLIC_PREFIX = '/asset-files/director3d-v2';
const USER_PUBLIC_PREFIX = '/asset-files/director3d-v2/user';
const MAX_GLB_BYTES = 80 * 1024 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

const MODEL_LABELS = {
  'adult-male': '成年男性',
  'adult-female': '成年女性',
  'teen-male': '少年男性',
  'teen-female': '少年女性',
  child: '儿童',
  baby: '婴儿',
};

const ATTACHABLE_LABELS = {
  hair: '短发',
  'hair-curly': '卷发',
  glasses: '眼镜',
  mask: '面具',
  moustache: '胡子',
  backpack: '背包',
  'object-pistol': '手枪',
};

const CATEGORY_META = {
  dummies: { kind: 'model', group: 'characters', label: '角色' },
  objects: { kind: 'model', group: 'props', label: '道具' },
  attachables: { kind: 'model', group: 'attachables', label: '配件' },
  emotions: { kind: 'image', group: 'emotions', label: '表情' },
};

const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: MAX_GLB_BYTES },
});
const uploadImage = multer({
  storage,
  limits: { fileSize: MAX_IMAGE_BYTES },
});

function seedRoot() {
  if (config.IS_PACKAGED && config.FRONTEND_DIST) {
    return path.join(config.FRONTEND_DIST, 'asset-files', 'director3d-v2');
  }
  return path.join(config.BASE_DIR, 'public', 'asset-files', 'director3d-v2');
}

function userRoot() {
  return path.join(config.DATA_DIR, 'director3d-v2', 'user');
}

async function ensureDir(dir) {
  await fsp.mkdir(dir, { recursive: true });
}

function safeSlug(value, fallback = 'asset') {
  const raw = String(value || '').trim();
  const ascii = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return ascii || fallback;
}

function fileUrlFrom(rootType, relParts) {
  const clean = relParts.map((part) => encodeURIComponent(part)).join('/');
  return `${rootType === 'user' ? USER_PUBLIC_PREFIX : SEED_PUBLIC_PREFIX}/${clean}`;
}

function statMtime(filePath) {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return 0;
  }
}

function thumbnailFor(dir, baseName, rootType, relPrefix) {
  for (const ext of ['jpg', 'jpeg', 'png', 'webp']) {
    const candidate = path.join(dir, `${baseName}.${ext}`);
    if (fs.existsSync(candidate)) return fileUrlFrom(rootType, [...relPrefix, `${baseName}.${ext}`]);
  }
  return '';
}

function displayName(baseName, category) {
  if (category === 'dummies') return MODEL_LABELS[baseName] || baseName;
  if (category === 'attachables') return ATTACHABLE_LABELS[baseName] || baseName;
  return baseName.replace(/[-_]+/g, ' ');
}

function scanSeedCategory(category) {
  const meta = CATEGORY_META[category];
  const dir = path.join(seedRoot(), category);
  if (!meta || !fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name);
  const out = [];

  if (meta.kind === 'model') {
    for (const name of files.filter((file) => file.toLowerCase().endsWith('.glb')).sort()) {
      const base = path.basename(name, '.glb');
      out.push({
        id: `seed-${category}-${base}`,
        source: 'seed',
        kind: 'model',
        group: meta.group,
        category,
        name: displayName(base, category),
        fileUrl: fileUrlFrom('seed', [category, name]),
        thumbnailUrl: thumbnailFor(dir, base, 'seed', [category]),
        createdAt: statMtime(path.join(dir, name)),
      });
    }
    return out;
  }

  const grouped = new Map();
  for (const name of files.filter((file) => /\.(png|jpe?g|webp)$/i.test(file)).sort()) {
    const base = path.basename(name, path.extname(name));
    const assetBase = base.replace(/-(texture|thumbnail)$/i, '');
    if (!grouped.has(assetBase)) grouped.set(assetBase, []);
    grouped.get(assetBase).push(name);
  }
  for (const [base, names] of grouped.entries()) {
    const texture = names.find((name) => /-texture\.png$/i.test(name)) || names.find((name) => /\.png$/i.test(name)) || names[0];
    const thumb = names.find((name) => /-thumbnail\.(jpe?g|png|webp)$/i.test(name)) || names.find((name) => /\.(jpe?g|webp)$/i.test(name)) || texture;
    out.push({
      id: `seed-${category}-${base}`,
      source: 'seed',
      kind: 'image',
      group: meta.group,
      category,
      name: base === 'emotions-none' ? '无表情' : `表情 ${out.length + 1}`,
      fileUrl: fileUrlFrom('seed', [category, texture]),
      thumbnailUrl: fileUrlFrom('seed', [category, thumb]),
      createdAt: statMtime(path.join(dir, texture)),
    });
  }
  return out;
}

function scanUserModels(category) {
  const dir = path.join(userRoot(), category);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.glb'))
    .map((entry) => {
      const base = path.basename(entry.name, '.glb');
      return {
        id: `user-${category}-${base}`,
        source: 'user',
        kind: 'model',
        group: category === 'hair' ? 'attachables' : 'uploads',
        category,
        name: base.replace(/^\d+-/, '').replace(/[-_]+/g, ' '),
        fileUrl: fileUrlFrom('user', [category, entry.name]),
        thumbnailUrl: '',
        createdAt: statMtime(path.join(dir, entry.name)),
      };
    })
    .sort((a, b) => b.createdAt - a.createdAt);
}

function scanUserEmotions() {
  const dir = path.join(userRoot(), 'emotions');
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name);
  return files
    .filter((name) => /\.(png|jpe?g|webp)$/i.test(name) && !/-thumb\./i.test(name))
    .map((name) => {
      const base = path.basename(name, path.extname(name));
      const thumb = files.find((candidate) => candidate.startsWith(`${base}-thumb.`)) || name;
      return {
        id: `user-emotions-${base}`,
        source: 'user',
        kind: 'image',
        group: 'emotions',
        category: 'emotions',
        name: base.replace(/^\d+-/, '').replace(/[-_]+/g, ' '),
        fileUrl: fileUrlFrom('user', ['emotions', name]),
        thumbnailUrl: fileUrlFrom('user', ['emotions', thumb]),
        createdAt: statMtime(path.join(dir, name)),
      };
    })
    .sort((a, b) => b.createdAt - a.createdAt);
}

function libraryPayload() {
  const seed = ['dummies', 'objects', 'attachables', 'emotions'].flatMap(scanSeedCategory);
  const user = [
    ...scanUserModels('models'),
    ...scanUserModels('hair'),
    ...scanUserEmotions(),
  ];
  return {
    categories: [
      { id: 'characters', label: '角色' },
      { id: 'props', label: '道具' },
      { id: 'attachables', label: '配件' },
      { id: 'emotions', label: '表情' },
      { id: 'uploads', label: '我的模型' },
    ],
    items: [...seed, ...user],
  };
}

function validateGlb(file) {
  if (!file) throw new Error('缺少 GLB 文件');
  if (!file.originalname.toLowerCase().endsWith('.glb')) throw new Error('只支持 .glb 模型文件');
  if (file.buffer.length < 4 || file.buffer.slice(0, 4).toString('utf8') !== 'glTF') throw new Error('不是有效的 GLB 文件');
}

function validateImage(file) {
  if (!file) throw new Error('缺少图片文件');
  if (!/\.(png|jpe?g|webp)$/i.test(file.originalname)) throw new Error('只支持 PNG/JPG/WebP 图片');
  if (!/^image\/(png|jpeg|webp)$/i.test(file.mimetype || '')) throw new Error('图片格式不合法');
}

async function writeUpload(category, file, name, extOverride) {
  const dir = path.join(userRoot(), category);
  await ensureDir(dir);
  const ext = extOverride || path.extname(file.originalname).toLowerCase();
  const filename = `${Date.now()}-${safeSlug(name || path.basename(file.originalname, path.extname(file.originalname)))}${ext}`;
  const filePath = path.join(dir, filename);
  await fsp.writeFile(filePath, file.buffer);
  return filename;
}

router.get('/library', (_req, res) => {
  try {
    res.json({ success: true, data: libraryPayload() });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message || '素材库读取失败' });
  }
});

router.get('/models', async (_req, res) => {
  try {
    const data = libraryPayload().items.filter((item) => item.group === 'characters' || item.group === 'uploads');
    res.json({ success: true, data });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message || '模型读取失败' });
  }
});

router.post('/models/upload', upload.single('file'), async (req, res) => {
  try {
    validateGlb(req.file);
    const filename = await writeUpload('models', req.file, req.body?.name, '.glb');
    res.json({ success: true, data: { fileUrl: fileUrlFrom('user', ['models', filename]), filename } });
  } catch (error) {
    res.status(400).json({ success: false, error: error.message || '上传失败' });
  }
});

router.get('/hair', async (_req, res) => {
  try {
    const data = libraryPayload().items.filter((item) => item.group === 'attachables');
    res.json({ success: true, data });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message || '配件读取失败' });
  }
});

router.post('/hair/upload', upload.single('file'), async (req, res) => {
  try {
    validateGlb(req.file);
    const filename = await writeUpload('hair', req.file, req.body?.name, '.glb');
    res.json({ success: true, data: { fileUrl: fileUrlFrom('user', ['hair', filename]), filename } });
  } catch (error) {
    res.status(400).json({ success: false, error: error.message || '上传失败' });
  }
});

router.get('/emotions', (_req, res) => {
  try {
    const data = libraryPayload().items.filter((item) => item.group === 'emotions');
    res.json({ success: true, data });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message || '表情读取失败' });
  }
});

router.post('/emotions/upload', uploadImage.fields([{ name: 'texture', maxCount: 1 }, { name: 'thumbnail', maxCount: 1 }]), async (req, res) => {
  try {
    const texture = req.files?.texture?.[0];
    const thumbnail = req.files?.thumbnail?.[0];
    validateImage(texture);
    if (thumbnail) validateImage(thumbnail);
    const filename = await writeUpload('emotions', texture, req.body?.name);
    let thumbnailUrl = fileUrlFrom('user', ['emotions', filename]);
    if (thumbnail) {
      const base = path.basename(filename, path.extname(filename));
      const thumbName = await writeUpload('emotions', thumbnail, `${base}-thumb`);
      thumbnailUrl = fileUrlFrom('user', ['emotions', thumbName]);
    }
    res.json({ success: true, data: { fileUrl: fileUrlFrom('user', ['emotions', filename]), thumbnailUrl, filename } });
  } catch (error) {
    res.status(400).json({ success: false, error: error.message || '上传失败' });
  }
});

router.delete('/:category/:id', async (req, res) => {
  try {
    const category = String(req.params.category || '');
    if (!['models', 'hair', 'emotions'].includes(category)) return res.status(400).json({ success: false, error: '分类无效' });
    const id = path.basename(String(req.params.id || ''));
    const dir = path.join(userRoot(), category);
    try { await fsp.access(dir); } catch (_) { return res.json({ success: true }); }
    const entries = await fsp.readdir(dir);
    for (const file of entries) {
      const base = path.basename(file, path.extname(file));
      if (file === id || base === id || base.startsWith(`${id}-thumb`)) {
        await fsp.unlink(path.join(dir, file));
      }
    }
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message || '删除失败' });
  }
});

module.exports = router;
