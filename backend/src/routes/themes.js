const express = require('express');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const config = require('../config');

const router = express.Router();
const SCHEMA = 't8-theme-template';
const VERSION = 2;
const VISUAL_STYLES = new Set([
  'plain',
  'tech',
  'pixel',
  'op',
  'rh',
  'fluent',
  'naruto',
  'eva',
  'yyh',
  'slamdunk',
  'soccer-hero',
  'dragon-ball',
  'romantic-comic',
  'neumorphism',
]);
const INTENSITIES = new Set(['subtle', 'medium', 'strong']);
const ICON_PACKS = new Set(['default', 'op', 'naruto', 'eva', 'yyh', 'slamdunk', 'soccer', 'dragon-ball']);
const CANVAS_PATTERNS = new Set([
  'none',
  'dots',
  'map',
  'circuit',
  'confetti',
  'hub',
  'chakra',
  'eva-grid',
  'spirit-map',
  'court',
  'pitch',
  'dragon-radar',
  'mica',
  'screentone',
  'soft-dots',
]);
const NODE_FRAMES = new Set([
  'plain',
  'glass',
  'sticker',
  'wanted',
  'hub-card',
  'shinobi-scroll',
  'eva-panel',
  'spirit-case',
  'scoreboard-card',
  'match-card',
  'capsule-card',
  'acrylic',
  'lace-panel',
  'soft-embossed',
]);
const MUSIC_PRESETS = new Set([
  'tech-pulse',
  'pixel-pop',
  'grand-line-adventure',
  'rh-pulse',
  'shinobi-flame',
  'eva-sync',
  'spirit-gun',
  'buzzer-beater',
  'golden-goal',
  'ki-burst',
  'fluent-focus',
  'soft-drift',
]);
const MUSIC_SOURCES = new Set(['synth', 'url', 'upload']);

async function loadSettings() {
  try {
    try { await fsp.access(config.SETTINGS_FILE); } catch (_) { return {}; }
    const raw = await fsp.readFile(config.SETTINGS_FILE, 'utf-8');
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

async function getThemeDir(options = {}) {
  const settings = await loadSettings();
  const raw = String(settings.themeTemplatePath || config.DEFAULT_THEME_TEMPLATE_DIR || '').trim();
  const dir = raw || config.DEFAULT_THEME_TEMPLATE_DIR;
  try {
    await fsp.mkdir(dir, { recursive: true });
  } catch (e) {
    if (options.required) throw e;
    console.warn('[themes] theme template directory is not writable, built-in templates only:', dir, e?.message || e);
  }
  return dir;
}

// ===== 内置主题定时解锁 =====
// 应用前台累计使用达到阈值后永久解锁该内置主题；状态保存在独立文件，独立于 settings.json。
const THEME_UNLOCK_THRESHOLD_SECONDS = Number(config.THEME_UNLOCK_THRESHOLD_SECONDS) || 10 * 60;
const GATED_THEME_IDS = new Set((config.GATED_THEME_IDS || []).map(safeId));

async function loadThemeUnlockState() {
  try {
    try { await fsp.access(config.THEME_UNLOCK_FILE); } catch (_) { return {}; }
    const raw = await fsp.readFile(config.THEME_UNLOCK_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function saveThemeUnlockState(state) {
  try {
    await fsp.mkdir(path.dirname(config.THEME_UNLOCK_FILE), { recursive: true });
    await fsp.writeFile(config.THEME_UNLOCK_FILE, JSON.stringify(state, null, 2), 'utf-8');
  } catch (e) {
    console.warn('[themes] theme unlock state is not writable:', config.THEME_UNLOCK_FILE, e?.message || e);
  }
}

function unlockRecordView(record = {}) {
  const usageSeconds = Math.max(0, Math.floor(Number(record.usageSeconds) || 0));
  const unlocked = Boolean(record.unlocked) || usageSeconds >= THEME_UNLOCK_THRESHOLD_SECONDS;
  return {
    unlocked,
    usageSeconds,
    thresholdSeconds: THEME_UNLOCK_THRESHOLD_SECONDS,
    remainingSeconds: unlocked ? 0 : Math.max(0, THEME_UNLOCK_THRESHOLD_SECONDS - usageSeconds),
  };
}

function unlockStateView(state) {
  const view = {};
  for (const id of GATED_THEME_IDS) view[id] = unlockRecordView(state[id]);
  return view;
}

// 汇报应用前台累计使用的增量秒数，达到阈值后永久解锁。
router.post('/unlock/report', async (req, res) => {
  try {
    const id = safeId(req.body?.id || '');
    if (!GATED_THEME_IDS.has(id)) return res.status(400).json({ success: false, error: 'Unknown gated theme id' });
    const delta = Math.max(0, Math.floor(Number(req.body?.deltaSeconds) || 0));
    const state = await loadThemeUnlockState();
    const prev = unlockRecordView(state[id]);
    const usageSeconds = prev.usageSeconds + delta;
    const unlocked = Boolean(prev.unlocked) || usageSeconds >= THEME_UNLOCK_THRESHOLD_SECONDS;
    state[id] = { usageSeconds, unlocked };
    await saveThemeUnlockState(state);
    res.json({ success: true, data: unlockRecordView(state[id]) });
  } catch (e) {
    res.status(500).json({ success: false, error: e?.message || String(e) });
  }
});

// 读取所有门控主题的解锁状态（供前端初始化隐藏/展示）。
router.get('/unlock', async (_req, res) => {
  try {
    res.json({ success: true, data: unlockStateView(await loadThemeUnlockState()) });
  } catch (e) {
    res.status(500).json({ success: false, error: e?.message || String(e) });
  }
});

function safeId(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
}

async function templateFile(id) {
  const clean = safeId(id);
  if (!clean) throw new Error('Theme template ID cannot be empty');
  return path.join(await getThemeDir({ required: true }), `${clean}.json`);
}

function defaultIconPack(style) {
  if (style === 'op') return 'op';
  if (style === 'naruto') return 'naruto';
  if (style === 'eva') return 'eva';
  if (style === 'yyh') return 'yyh';
  if (style === 'slamdunk') return 'slamdunk';
  if (style === 'soccer-hero') return 'soccer';
  if (style === 'dragon-ball') return 'dragon-ball';
  return 'default';
}

function defaultCanvasPattern(style) {
  if (style === 'op') return 'map';
  if (style === 'rh') return 'hub';
  if (style === 'fluent') return 'mica';
  if (style === 'naruto') return 'chakra';
  if (style === 'eva') return 'eva-grid';
  if (style === 'yyh') return 'spirit-map';
  if (style === 'slamdunk') return 'court';
  if (style === 'soccer-hero') return 'pitch';
  if (style === 'dragon-ball') return 'dragon-radar';
  if (style === 'romantic-comic') return 'screentone';
  if (style === 'neumorphism') return 'soft-dots';
  if (style === 'tech') return 'circuit';
  return 'dots';
}

function defaultNodeFrame(style) {
  if (style === 'op') return 'wanted';
  if (style === 'rh') return 'hub-card';
  if (style === 'fluent') return 'acrylic';
  if (style === 'naruto') return 'shinobi-scroll';
  if (style === 'eva') return 'eva-panel';
  if (style === 'yyh') return 'spirit-case';
  if (style === 'slamdunk') return 'scoreboard-card';
  if (style === 'soccer-hero') return 'match-card';
  if (style === 'dragon-ball') return 'capsule-card';
  if (style === 'romantic-comic') return 'lace-panel';
  if (style === 'neumorphism') return 'soft-embossed';
  if (style === 'tech') return 'glass';
  return 'sticker';
}

function normalizeVisuals(raw, legacyStyle) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const fallbackStyle = legacyStyle === 'tech' ? 'tech' : 'pixel';
  const style = VISUAL_STYLES.has(source.style) ? source.style : fallbackStyle;
  return {
    style,
    intensity: INTENSITIES.has(source.intensity) ? source.intensity : 'medium',
    iconPack: ICON_PACKS.has(source.iconPack) ? source.iconPack : defaultIconPack(style),
    canvasPattern: CANVAS_PATTERNS.has(source.canvasPattern) ? source.canvasPattern : defaultCanvasPattern(style),
    nodeFrame: NODE_FRAMES.has(source.nodeFrame) ? source.nodeFrame : defaultNodeFrame(style),
    headerMark: typeof source.headerMark === 'string' ? source.headerMark.slice(0, 40) : '',
  };
}

function defaultMusicFor(legacyStyle, visuals) {
  const style = visuals?.style;
  if (style === 'op') {
    return {
      title: 'Grand Line Adventure Loop',
      preset: 'grand-line-adventure',
      source: 'synth',
      volume: 0.16,
      bpm: 96,
      copyrightNote: 'Original synth loop; replace with licensed audio URL if needed.',
    };
  }
  if (style === 'rh') {
    return {
      title: 'RH Pulse',
      preset: 'rh-pulse',
      source: 'synth',
      volume: 0.14,
      bpm: 104,
      copyrightNote: 'Original synth loop; replace with licensed audio URL if needed.',
    };
  }
  if (style === 'fluent') {
    return {
      title: 'Fluent Focus',
      preset: 'fluent-focus',
      source: 'synth',
      volume: 0.12,
      bpm: 96,
      copyrightNote: 'Original synth loop; replace with licensed audio URL if needed.',
    };
  }
  if (style === 'naruto') {
    return {
      title: 'Shinobi Flame Loop',
      preset: 'shinobi-flame',
      source: 'synth',
      volume: 0.16,
      bpm: 146,
      copyrightNote: 'Original synth loop; replace with licensed audio URL if needed.',
    };
  }
  if (style === 'eva') {
    return {
      title: 'MAGI Sync Loop',
      preset: 'eva-sync',
      source: 'synth',
      volume: 0.16,
      bpm: 152,
      copyrightNote: 'Original synth loop; replace with licensed audio URL if needed.',
    };
  }
  if (style === 'yyh') {
    return {
      title: 'Spirit Gun Pulse',
      preset: 'spirit-gun',
      source: 'synth',
      volume: 0.16,
      bpm: 138,
      copyrightNote: 'Original synth loop; replace with licensed audio URL if needed.',
    };
  }
  if (style === 'slamdunk') {
    return {
      title: 'Buzzer Beater Warmup',
      preset: 'buzzer-beater',
      source: 'synth',
      volume: 0.16,
      bpm: 104,
      copyrightNote: 'Original synth loop; replace with licensed audio URL if needed.',
    };
  }
  if (style === 'soccer-hero') {
    return {
      title: 'Golden Goal Loop',
      preset: 'golden-goal',
      source: 'synth',
      volume: 0.16,
      bpm: 150,
      copyrightNote: 'Original synth loop; replace with licensed audio URL if needed.',
    };
  }
  if (style === 'dragon-ball') {
    return {
      title: 'Ki Burst Radar Loop',
      preset: 'ki-burst',
      source: 'synth',
      volume: 0.16,
      bpm: 156,
      copyrightNote: 'Original synth loop; replace with licensed audio URL if needed.',
    };
  }
  if (style === 'romantic-comic') {
    return {
      title: 'Petal Sparkle Loop',
      preset: 'fluent-focus',
      source: 'synth',
      volume: 0.10,
      bpm: 88,
      copyrightNote: 'Original synth loop; replace with licensed audio URL if needed.',
    };
  }
  if (style === 'neumorphism') {
    return {
      title: 'Soft Drift Loop',
      preset: 'soft-drift',
      source: 'synth',
      volume: 0.10,
      bpm: 82,
      copyrightNote: 'Original synth loop; replace with licensed audio URL if needed.',
    };
  }
  if (legacyStyle === 'tech' || style === 'tech') {
    return {
      title: 'Neon Circuit Pulse',
      preset: 'tech-pulse',
      source: 'synth',
      volume: 0.16,
      bpm: 112,
      copyrightNote: 'Original synth loop.',
    };
  }
  return {
    title: 'Candy Bit Bounce',
    preset: 'pixel-pop',
    source: 'synth',
    volume: 0.15,
    bpm: 128,
    copyrightNote: 'Original synth loop.',
  };
}

function normalizeMusic(raw, legacyStyle, visuals) {
  const fallback = defaultMusicFor(legacyStyle, visuals);
  const source = raw && typeof raw === 'object' ? raw : {};
  const volume = Number(source.volume);
  const bpm = Number(source.bpm);
  const rawUrl = typeof source.url === 'string' ? source.url.trim() : '';
  const safeUrl = rawUrl.startsWith('data:audio/') || /^https?:\/\//i.test(rawUrl) ? rawUrl.slice(0, 45000000) : '';
  const rawHiddenUrl = typeof source.hiddenUrl === 'string' ? source.hiddenUrl.trim() : '';
  const safeHiddenUrl = rawHiddenUrl.startsWith('data:audio/') || /^https?:\/\//i.test(rawHiddenUrl)
    ? rawHiddenUrl.slice(0, 45000000)
    : '';
  const hiddenVolume = Number(source.hiddenVolume);
  return {
    title: typeof source.title === 'string' && source.title.trim()
      ? source.title.trim().slice(0, 80)
      : fallback.title,
    preset: MUSIC_PRESETS.has(source.preset) ? source.preset : fallback.preset,
    source: MUSIC_SOURCES.has(source.source) ? source.source : fallback.source,
    url: safeUrl,
    hiddenTitle: typeof source.hiddenTitle === 'string' && source.hiddenTitle.trim()
      ? source.hiddenTitle.trim().slice(0, 80)
      : '',
    hiddenUrl: safeHiddenUrl,
    hiddenVolume: Number.isFinite(hiddenVolume) ? Math.max(0, Math.min(hiddenVolume, 0.5)) : undefined,
    volume: Number.isFinite(volume) ? Math.max(0, Math.min(volume, 0.5)) : fallback.volume,
    bpm: Number.isFinite(bpm) ? Math.max(40, Math.min(Math.round(bpm), 220)) : fallback.bpm,
    copyrightNote: typeof source.copyrightNote === 'string'
      ? source.copyrightNote.trim().slice(0, 200)
      : fallback.copyrightNote,
  };
}

function normalizeTemplate(raw, fallbackId) {
  if (!raw || typeof raw !== 'object') throw new Error('Theme template must be a JSON object');
  const id = safeId(raw.id || fallbackId);
  if (!id) throw new Error('Theme template is missing id');
  const name = String(raw.name || '').trim().slice(0, 80);
  if (!name) throw new Error('Theme template is missing name');
  const legacyStyle = raw.legacyStyle === 'tech' ? 'tech' : 'pixel';
  const modes = raw.modes && typeof raw.modes === 'object' ? raw.modes : {};
  for (const mode of ['light', 'dark']) {
    if (!modes[mode] || typeof modes[mode] !== 'object' || !modes[mode].tokens) {
      throw new Error(`Theme template is missing ${mode} tokens`);
    }
  }
  const visuals = normalizeVisuals(raw.visuals, legacyStyle);
  return {
    schema: SCHEMA,
    version: VERSION,
    id,
    name,
    description: typeof raw.description === 'string' ? raw.description.slice(0, 300) : '',
    author: typeof raw.author === 'string' ? raw.author.slice(0, 80) : '',
    builtIn: false,
    legacyStyle,
    visuals,
    music: normalizeMusic(raw.music, legacyStyle, visuals),
    modes: {
      light: { tokens: modes.light.tokens },
      dark: { tokens: modes.dark.tokens },
    },
  };
}

async function readTemplateFile(file) {
  const raw = JSON.parse(await fsp.readFile(file, 'utf-8'));
  return normalizeTemplate(raw, path.basename(file, '.json'));
}

async function listTemplates() {
  const dir = await getThemeDir();
  if (!fs.existsSync(dir)) return [];
  const entries = await fsp.readdir(dir);
  const templates = [];
  for (const name of entries) {
    if (!name.toLowerCase().endsWith('.json')) continue;
    try {
      const tmpl = await readTemplateFile(path.join(dir, name));
      if (tmpl) templates.push(tmpl);
    } catch (e) {
      console.warn('[themes] skipping invalid template:', name, e?.message || e);
    }
  }
  return templates;
}

router.get('/templates', async (_req, res) => {
  try {
    res.json({ success: true, data: { path: await getThemeDir(), templates: await listTemplates() } });
  } catch (e) {
    res.status(500).json({ success: false, error: e?.message || String(e) });
  }
});

router.post('/templates/import', async (req, res) => {
  try {
    const template = normalizeTemplate(req.body?.template || req.body);
    const file = await templateFile(template.id);
    await fsp.writeFile(file, JSON.stringify(template, null, 2), 'utf-8');
    res.json({ success: true, data: template });
  } catch (e) {
    res.status(400).json({ success: false, error: e?.message || String(e) });
  }
});

router.put('/templates/:id', async (req, res) => {
  try {
    const id = safeId(req.params.id);
    const template = normalizeTemplate({ ...req.body, id }, id);
    await fsp.writeFile(await templateFile(id), JSON.stringify(template, null, 2), 'utf-8');
    res.json({ success: true, data: template });
  } catch (e) {
    res.status(400).json({ success: false, error: e?.message || String(e) });
  }
});

router.get('/templates/:id/export', async (req, res) => {
  try {
    const file = await templateFile(req.params.id);
    if (!fs.existsSync(file)) return res.status(404).json({ success: false, error: 'Theme template does not exist' });
    res.json({ success: true, data: await readTemplateFile(file) });
  } catch (e) {
    res.status(400).json({ success: false, error: e?.message || String(e) });
  }
});

router.delete('/templates/:id', async (req, res) => {
  try {
    const file = await templateFile(req.params.id);
    if (!fs.existsSync(file)) return res.status(404).json({ success: false, error: 'Theme template does not exist' });
    await fsp.unlink(file);
    res.json({ success: true });
  } catch (e) {
    res.status(400).json({ success: false, error: e?.message || String(e) });
  }
});

module.exports = router;
