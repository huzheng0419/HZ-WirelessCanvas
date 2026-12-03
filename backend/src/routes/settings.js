const express = require("express");
const fs = require("fs");
const path = require("path");
const multer = require("multer");
const config = require("../config");
const { getOutputDirectory, setOutputDirectory } = require('../utils/outputStorage');
const {
  ensureRequiredAdvancedProviders,
  maskAdvancedProviders,
  normalizeAdvancedProviders,
  summarizeAdvancedProviders,
} = require("../providers/registry");
const {
  maskCloudUploadTargets,
  normalizeCloudUploadTargets,
  summarizeCloudUploadTargets,
} = require("../cloudUploads/settings");

const router = express.Router();

const TASK_COMPLETION_SOUND_DEFAULT = {
  mode: "default",
  name: "",
  fileName: "",
  mimeType: "",
  size: 0,
  updatedAt: 0,
  url: "",
};
const TASK_COMPLETION_SOUND_DIRNAME = "task-completion-sound";
const TASK_COMPLETION_SOUND_ALLOWED_EXTENSIONS = new Set([".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac", ".webm"]);
const TASK_COMPLETION_SOUND_EXTENSION_BY_MIME = {
  "audio/mpeg": ".mp3",
  "audio/mp3": ".mp3",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "audio/ogg": ".ogg",
  "audio/mp4": ".m4a",
  "audio/aac": ".aac",
  "audio/flac": ".flac",
  "audio/webm": ".webm",
};

const DEFAULT_SETTINGS = {
  zhenzhenApiKey: "",
  zhenzhenBaseUrl: "",
  rhApiKey: "",
  rhBaseUrl: "",
  llmApiKey: "",
  llmBaseUrl: "",
  llmModels: [],
  agentApiKey: "",
  agentBaseUrl: "",
  agentModels: [],
  gptImageApiKey: "",
  nanoBananaApiKey: "",
  mjApiKey: "",
  veoApiKey: "",
  soraApiKey: "",
  grokApiKey: "",
  seedanceApiKey: "",
  sunoApiKey: "",
  fileSavePath: config.DEFAULT_LOCAL_SAVE_DIR,
  canvasAutoSavePath: config.DEFAULT_CANVAS_AUTO_SAVE_DIR,
  resourceLibraryPath: config.DEFAULT_RESOURCE_LIBRARY_DIR,
  themeTemplatePath: config.DEFAULT_THEME_TEMPLATE_DIR,
  eagleApiBase: config.DEFAULT_EAGLE_API_BASE,
  advancedProviders: ensureRequiredAdvancedProviders(),
  cloudUploadTargets: normalizeCloudUploadTargets(),
  taskCompletionSound: { ...TASK_COMPLETION_SOUND_DEFAULT },
  preferences: { theme: "dark", language: "zh-CN" },
};

const CURRENT_DEFAULT_PATHS = {
  fileSavePath: config.DEFAULT_LOCAL_SAVE_DIR,
  canvasAutoSavePath: config.DEFAULT_CANVAS_AUTO_SAVE_DIR,
  resourceLibraryPath: config.DEFAULT_RESOURCE_LIBRARY_DIR,
  themeTemplatePath: config.DEFAULT_THEME_TEMPLATE_DIR,
};

const LEGACY_DEFAULT_PATHS = {
  fileSavePath: config.LEGACY_WINDOWS_DEFAULT_ROOT,
  canvasAutoSavePath: config.LEGACY_WINDOWS_DEFAULT_ROOT,
  resourceLibraryPath: config.LEGACY_WINDOWS_DEFAULT_ROOT + "\\resources",
  themeTemplatePath: config.LEGACY_WINDOWS_DEFAULT_ROOT + "\\theme-templates",
};

const CLASSIFIED_KEY_FIELDS = [
  "gptImageApiKey", "nanoBananaApiKey", "mjApiKey", "veoApiKey", "soraApiKey",
  "grokApiKey", "seedanceApiKey", "sunoApiKey",
];

function normalizePathForCompare(value) {
  return String(value || "").trim().replace(/[\\/]+$/, "").replace(/\\/g, "/").toLowerCase();
}

function migrateLegacyDefaultPaths(settings) {
  if (process.platform === "win32") return { settings, changed: false };
  let changed = false;
  const next = { ...settings };
  for (const field of Object.keys(CURRENT_DEFAULT_PATHS)) {
    const current = String(next[field] || "").trim();
    if (!current) continue;
    if (normalizePathForCompare(current) === normalizePathForCompare(LEGACY_DEFAULT_PATHS[field])) {
      next[field] = CURRENT_DEFAULT_PATHS[field];
      changed = true;
    }
  }
  return { settings: next, changed };
}

function maskKey(k) { return k ? "****" + String(k).slice(-4) : ""; }

// 判断前端回传的 Key 是否为脱敏值（以 **** 开头），脱敏值不应覆盖真实 Key
function isMaskedKey(v) {
  return typeof v === "string" && v.startsWith("****");
}

function normalizeModelList(value) {
  const raw = Array.isArray(value)
    ? value
    : String(value || "").split(/[\n,]/);
  const out = [];
  for (const item of raw) {
    const model = String(item || "").trim();
    if (!model || model.length > 240 || /[\x00-\x1f\x7f]/.test(model)) continue;
    if (!out.includes(model)) out.push(model);
    if (out.length >= 500) break;
  }
  return out;
}

function modelsFromOpenAiModelsResponse(data) {
  const items = Array.isArray(data?.data)
    ? data.data
    : Array.isArray(data?.models)
      ? data.models
      : [];
  return normalizeModelList(items.map((item) => (
    typeof item === "string" ? item : (item?.id || item?.name || item?.model)
  )));
}

function normalizeTaskCompletionSoundSettings(raw) {
  const value = raw && typeof raw === "object" ? raw : {};
  const mode = value.mode === "custom" ? "custom" : "default";
  if (mode !== "custom") return { ...TASK_COMPLETION_SOUND_DEFAULT };
  const fileName = path.basename(String(value.fileName || ""));
  if (!fileName) return { ...TASK_COMPLETION_SOUND_DEFAULT };
  return {
    mode: "custom",
    name: String(value.name || fileName).slice(0, 240),
    fileName,
    mimeType: String(value.mimeType || "audio/mpeg").slice(0, 120),
    size: Number.isFinite(Number(value.size)) ? Number(value.size) : 0,
    updatedAt: Number.isFinite(Number(value.updatedAt)) ? Number(value.updatedAt) : 0,
    url: "",
  };
}

function getTaskCompletionSoundDir() {
  return path.join(path.dirname(config.SETTINGS_FILE), TASK_COMPLETION_SOUND_DIRNAME);
}

function getTaskCompletionSoundFilePath(settings) {
  const sound = normalizeTaskCompletionSoundSettings(settings?.taskCompletionSound);
  if (sound.mode !== "custom" || !sound.fileName) return "";
  const dir = getTaskCompletionSoundDir();
  const filePath = path.join(dir, sound.fileName);
  const resolvedDir = path.resolve(dir);
  const resolvedFile = path.resolve(filePath);
  if (!resolvedFile.startsWith(resolvedDir + path.sep)) return "";
  return resolvedFile;
}

function getTaskCompletionSoundPublic(settings) {
  const sound = normalizeTaskCompletionSoundSettings(settings?.taskCompletionSound);
  const filePath = getTaskCompletionSoundFilePath({ taskCompletionSound: sound });
  if (sound.mode !== "custom" || !filePath || !fs.existsSync(filePath)) {
    return { ...TASK_COMPLETION_SOUND_DEFAULT };
  }
  const stat = fs.statSync(filePath);
  const updatedAt = sound.updatedAt || Math.max(0, Math.floor(stat.mtimeMs));
  return {
    mode: "custom",
    name: sound.name || sound.fileName,
    fileName: sound.fileName,
    mimeType: sound.mimeType || "audio/mpeg",
    size: sound.size || stat.size,
    updatedAt,
    url: `/api/settings/task-completion-sound/file?v=${updatedAt}`,
  };
}

function deleteTaskCompletionSoundFiles() {
  const dir = getTaskCompletionSoundDir();
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (!entry.name.startsWith("task-completion-sound")) continue;
    fs.rmSync(path.join(dir, entry.name), { force: true });
  }
}

function isAllowedTaskCompletionSoundFile(file) {
  const ext = path.extname(String(file?.originalname || "")).toLowerCase();
  const mime = String(file?.mimetype || "").toLowerCase();
  return TASK_COMPLETION_SOUND_ALLOWED_EXTENSIONS.has(ext) || mime.startsWith("audio/");
}

function getTaskCompletionSoundFileExtension(file) {
  const ext = path.extname(String(file?.originalname || "")).toLowerCase();
  if (TASK_COMPLETION_SOUND_ALLOWED_EXTENSIONS.has(ext)) return ext;
  const mime = String(file?.mimetype || "").toLowerCase();
  return TASK_COMPLETION_SOUND_EXTENSION_BY_MIME[mime] || ".mp3";
}

const uploadTaskCompletionSoundFile = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (isAllowedTaskCompletionSoundFile(file)) {
      cb(null, true);
    } else {
      cb(new Error("仅支持音频文件：mp3 / wav / ogg / m4a / aac / flac / webm"));
    }
  },
}).single("audio");

function loadSettings({ persistMigrations = true } = {}) {
  if (!fs.existsSync(config.SETTINGS_FILE)) return { ...DEFAULT_SETTINGS };
  try {
    const data = JSON.parse(fs.readFileSync(config.SETTINGS_FILE, "utf-8"));
    const merged = { ...DEFAULT_SETTINGS, ...data,
      zhenzhenBaseUrl: data.zhenzhenBaseUrl || "",
      llmBaseUrl: data.llmBaseUrl || "",
      llmModels: normalizeModelList(data.llmModels || data.llm_models),
      agentBaseUrl: data.agentBaseUrl || "",
      agentModels: normalizeModelList(data.agentModels || data.agent_models),
      rhBaseUrl: data.rhBaseUrl || "",
    };
    if (typeof data.agentApiKey === "undefined" && typeof data.agentKey === "string") merged.agentApiKey = data.agentKey;
    if (data.advancedProviders) merged.advancedProviders = ensureRequiredAdvancedProviders(normalizeAdvancedProviders(data.advancedProviders, merged.advancedProviders));
    if (data.cloudUploadTargets) merged.cloudUploadTargets = normalizeCloudUploadTargets(data.cloudUploadTargets, merged.cloudUploadTargets);
    merged.taskCompletionSound = normalizeTaskCompletionSoundSettings(merged.taskCompletionSound);
    const migrated = migrateLegacyDefaultPaths(merged);
    if (migrated.changed && persistMigrations) saveSettings(migrated.settings);
    return migrated.settings;
  } catch { return { ...DEFAULT_SETTINGS }; }
}

function saveSettings(settings) {
  fs.writeFileSync(config.SETTINGS_FILE, JSON.stringify(settings, null, 2), "utf-8");
}

function ensureLocalSavePaths() {
  for (const p of [config.DATA_DIR, config.INPUT_DIR, config.OUTPUT_DIR, config.THUMBNAILS_DIR]) {
    if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
  }
}
ensureLocalSavePaths();

function isValidBaseUrl(url) {
  try { const u = new URL(String(url || "")); return u.protocol === "http:" || u.protocol === "https:"; } catch { return false; }
}

function normalizeBaseUrl(raw) {
  let s = String(raw || "").trim();
  const strip = ["/v1/chat/completions", "/v1/images/generations", "/v1/videos/generations", "/v1", "/"];
  let changed = true;
  while (changed) {
    changed = false;
    for (const suffix of strip) {
      if (s.length > suffix.length && s.endsWith(suffix)) {
        s = s.slice(0, -suffix.length);
        changed = true;
        break;
      }
    }
    if (!changed && s.endsWith("/")) {
      s = s.slice(0, -1);
      changed = true;
    }
  }
  return s;
}

function mergeBaseUrlField(target, source, field) {
  if (typeof source[field] !== "string") return;
  const value = source[field].trim();
  if (!value || isValidBaseUrl(value)) target[field] = value;
}

const TEST_KEY_CONFIG = {
  zhenzhenApiKey: { baseField: "zhenzhenBaseUrl", defaultBase: "", label: "贞贞工坊" },
  llmApiKey: { baseField: "llmBaseUrl", defaultBase: "", label: "LLM" },
  agentApiKey: { baseField: "agentBaseUrl", defaultBase: "", label: "智能体" },
  rhApiKey: { baseField: "rhBaseUrl", defaultBase: "", label: "RunningHub", runningHub: true },
};

async function testOpenAiCompatibleKey({ apiKey, baseUrl }) {
  const upstream = normalizeBaseUrl(baseUrl) + "/v1/models";
  const r = await fetch(upstream, {
    method: "GET",
    headers: { "Authorization": "Bearer " + apiKey },
  });
  const text = await r.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 300) }; }
  const message = data?.error?.message || data?.message || data?.error || `HTTP ${r.status}`;
  const models = r.ok ? modelsFromOpenAiModelsResponse(data) : [];
  return {
    ok: r.ok,
    status: r.status,
    url: upstream,
    message: r.ok ? "Base URL 和 API Key 可用" : message,
    models,
  };
}

async function testRunningHubKey({ apiKey, baseUrl }) {
  const upstream = normalizeBaseUrl(baseUrl) + "/api/runninghub/app-info?webappId=__t8_key_test__";
  const r = await fetch(upstream, { headers: { "Authorization": "Bearer " + apiKey } });
  const text = await r.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 300) }; }
  const message = data?.error || data?.message || data?.msg || `HTTP ${r.status}`;
  const unauthorized = r.status === 401 || r.status === 403 || /unauthor|invalid.*key|api.?key/i.test(String(message));
  return {
    ok: !unauthorized,
    status: r.status,
    url: upstream,
    message: unauthorized ? message : "鉴权请求已到达 RunningHub，Key/Base 可用",
  };
}

// GET /api/settings - masked
router.get("/", (_req, res) => {
  const settings = loadSettings();
  const masked = { ...settings };
  masked.zhenzhenApiKey = maskKey(settings.zhenzhenApiKey);
  masked.rhApiKey = maskKey(settings.rhApiKey);
  masked.llmApiKey = maskKey(settings.llmApiKey);
  masked.agentApiKey = maskKey(settings.agentApiKey);
  for (const f of CLASSIFIED_KEY_FIELDS) masked[f] = maskKey(settings[f]);
  if (masked.advancedProviders) masked.advancedProviders = maskAdvancedProviders(masked.advancedProviders);
  if (masked.cloudUploadTargets) masked.cloudUploadTargets = maskCloudUploadTargets(masked.cloudUploadTargets);
  masked.taskCompletionSound = getTaskCompletionSoundPublic(settings);
  res.json({ success: true, data: masked });
});

// GET /api/settings/raw - unmasked
router.get("/raw", (_req, res) => {
  const settings = loadSettings();
  res.json({ success: true, data: settings });
});

function localOutputSettings(req, res, next) {
  const origin = req.get('Origin');
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
    || (origin && !/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(origin))) {
    return res.status(403).json({ success: false, error: '请在服务器本机打开画布修改生成结果目录。' });
  }
  next();
}

router.get("/output-directory", localOutputSettings, (_req, res) => {
  try {
    res.json({ success: true, data: getOutputDirectory() });
  } catch {
    res.status(500).json({ success: false, error: '无法读取生成结果目录设置。' });
  }
});

router.put("/output-directory", localOutputSettings, (req, res) => {
  if (!req.is('application/json') || typeof req.body?.selectedFolder !== 'string') {
    return res.status(400).json({ success: false, error: '请输入生成结果目录。' });
  }
  try {
    res.json({ success: true, data: setOutputDirectory(req.body.selectedFolder) });
  } catch (error) {
    res.status(400).json({ success: false, error: error.code ? '无法写入该目录，请检查路径、磁盘和权限。' : error.message });
  }
});

router.get("/task-completion-sound", (_req, res) => {
  const settings = loadSettings();
  res.json({ success: true, data: getTaskCompletionSoundPublic(settings) });
});

router.get("/task-completion-sound/file", (_req, res) => {
  const settings = loadSettings();
  const sound = normalizeTaskCompletionSoundSettings(settings.taskCompletionSound);
  const filePath = getTaskCompletionSoundFilePath({ taskCompletionSound: sound });
  if (!filePath || !fs.existsSync(filePath)) return res.status(404).json({ success: false, error: "Task completion sound not found" });
  res.setHeader("Content-Type", sound.mimeType || "audio/mpeg");
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(filePath);
});

router.post("/task-completion-sound", (req, res) => {
  uploadTaskCompletionSoundFile(req, res, (err) => {
    try {
      if (err) return res.status(400).json({ success: false, error: err.message || "上传提示音失败" });
      const file = req.file;
      if (!file) return res.status(400).json({ success: false, error: "请选择音频文件" });
      const dir = getTaskCompletionSoundDir();
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      deleteTaskCompletionSoundFiles();
      const ext = getTaskCompletionSoundFileExtension(file);
      const fileName = `task-completion-sound${ext}`;
      fs.writeFileSync(path.join(dir, fileName), file.buffer);
      const current = loadSettings();
      const next = {
        ...current,
        taskCompletionSound: {
          mode: "custom",
          name: String(file.originalname || fileName),
          fileName,
          mimeType: String(file.mimetype || "audio/mpeg"),
          size: file.size,
          updatedAt: Date.now(),
        },
      };
      saveSettings(next);
      res.json({ success: true, data: getTaskCompletionSoundPublic(next) });
    } catch (e) {
      res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });
});

router.delete("/task-completion-sound", (_req, res) => {
  try {
    deleteTaskCompletionSoundFiles();
    const current = loadSettings();
    const next = { ...current, taskCompletionSound: { ...TASK_COMPLETION_SOUND_DEFAULT } };
    saveSettings(next);
    res.json({ success: true, data: getTaskCompletionSoundPublic(next) });
  } catch (e) {
    res.status(500).json({ success: false, error: e?.message || String(e) });
  }
});

router.post("/test-key", async (req, res) => {
  try {
    const settings = loadSettings();
    const incoming = req.body || {};
    const keyField = String(incoming.keyField || "");
    const testConfig = TEST_KEY_CONFIG[keyField];
    if (!testConfig) return res.status(400).json({ success: false, error: "Unsupported key field" });
    const apiKey = typeof incoming.apiKey === "string" && incoming.apiKey.trim()
      ? incoming.apiKey.trim()
      : String(settings[keyField] || "").trim();
    const baseUrl = isValidBaseUrl(incoming.baseUrl)
      ? String(incoming.baseUrl).trim()
      : (settings[testConfig.baseField] || testConfig.defaultBase);
    if (!apiKey) return res.json({ success: true, data: { ok: false, message: `${testConfig.label} API Key 未设置` } });
    const result = testConfig.runningHub
      ? await testRunningHubKey({ apiKey, baseUrl })
      : await testOpenAiCompatibleKey({ apiKey, baseUrl });
    res.json({ success: true, data: { keyField, baseUrl, ...result } });
  } catch (e) {
    res.status(500).json({ success: false, error: e?.message || String(e) });
  }
});

// POST /api/settings - save
router.post("/", (req, res) => {
  try {
    const current = loadSettings();
    const incoming = req.body || {};
    const merged = { ...current };
    const stringFields = ["zhenzhenApiKey", "rhApiKey", "llmApiKey", "agentApiKey", "fileSavePath", "canvasAutoSavePath", "resourceLibraryPath", "themeTemplatePath", "eagleApiBase"];
    for (const f of stringFields) {
      if (typeof incoming[f] === "string" && !isMaskedKey(incoming[f])) merged[f] = incoming[f].trim();
    }
    for (const f of CLASSIFIED_KEY_FIELDS) {
      if (typeof incoming[f] === "string" && !isMaskedKey(incoming[f])) merged[f] = incoming[f].trim();
    }
    mergeBaseUrlField(merged, incoming, "zhenzhenBaseUrl");
    mergeBaseUrlField(merged, incoming, "llmBaseUrl");
    mergeBaseUrlField(merged, incoming, "agentBaseUrl");
    mergeBaseUrlField(merged, incoming, "rhBaseUrl");
    if (Array.isArray(incoming.llmModels) || typeof incoming.llmModels === "string") merged.llmModels = normalizeModelList(incoming.llmModels);
    if (Array.isArray(incoming.agentModels) || typeof incoming.agentModels === "string") merged.agentModels = normalizeModelList(incoming.agentModels);
    if (incoming.preferences && typeof incoming.preferences === "object") merged.preferences = { ...current.preferences, ...incoming.preferences };
    const hasAdvancedProviders = incoming.advancedProviders && typeof incoming.advancedProviders === "object";
    if (hasAdvancedProviders) merged.advancedProviders = ensureRequiredAdvancedProviders(normalizeAdvancedProviders(incoming.advancedProviders, current.advancedProviders));
    const hasCloudUploadTargets = incoming.cloudUploadTargets && typeof incoming.cloudUploadTargets === "object";
    if (hasCloudUploadTargets) merged.cloudUploadTargets = normalizeCloudUploadTargets(incoming.cloudUploadTargets, current.cloudUploadTargets);
    merged.taskCompletionSound = normalizeTaskCompletionSoundSettings(current.taskCompletionSound);
    saveSettings(merged);
    const masked = { ...merged };
    masked.zhenzhenApiKey = maskKey(merged.zhenzhenApiKey);
    masked.rhApiKey = maskKey(merged.rhApiKey);
    masked.llmApiKey = maskKey(merged.llmApiKey);
    masked.agentApiKey = maskKey(merged.agentApiKey);
    for (const f of CLASSIFIED_KEY_FIELDS) masked[f] = maskKey(merged[f]);
    if (masked.advancedProviders) masked.advancedProviders = maskAdvancedProviders(masked.advancedProviders);
    if (masked.cloudUploadTargets) masked.cloudUploadTargets = maskCloudUploadTargets(masked.cloudUploadTargets);
    masked.taskCompletionSound = getTaskCompletionSoundPublic(merged);
    res.json({ success: true, data: masked });
  } catch (e) { res.status(500).json({ success: false, error: e?.message || String(e) }); }
});

// RH Tool helpers
function loadJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  try { return JSON.parse(fs.readFileSync(file, "utf-8")); } catch { return fallback; }
}
function saveJson(file, data) {
  const dir = path.dirname(file);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), "utf-8");
}

// RH Tool Categories
router.get("/rh-tool-categories", (_req, res) => {
  res.json({ success: true, data: loadJson(config.RH_TOOL_CATEGORIES_FILE, []) });
});
router.post("/rh-tool-categories", (req, res) => {
  const { name } = req.body || {};
  if (!name || !String(name).trim()) return res.json({ success: false, error: "name is required" });
  const list = loadJson(config.RH_TOOL_CATEGORIES_FILE, []);
  const id = "rhcat_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);
  const cat = { id, name: String(name).trim(), order: list.length, createdAt: Date.now() };
  list.push(cat);
  saveJson(config.RH_TOOL_CATEGORIES_FILE, list);
  res.json({ success: true, data: cat });
});
router.put("/rh-tool-categories/:id", (req, res) => {
  const list = loadJson(config.RH_TOOL_CATEGORIES_FILE, []);
  const target = list.find((c) => c.id === req.params.id);
  if (!target) return res.json({ success: false, error: "not found" });
  const { name } = req.body || {};
  if (typeof name === "string" && name.trim()) target.name = String(name).trim();
  saveJson(config.RH_TOOL_CATEGORIES_FILE, list);
  res.json({ success: true, data: target });
});
router.delete("/rh-tool-categories/:id", (req, res) => {
  let list = loadJson(config.RH_TOOL_CATEGORIES_FILE, []);
  const target = list.find((c) => c.id === req.params.id);
  if (!target) return res.json({ success: false, error: "not found" });
  list = list.filter((c) => c.id !== req.params.id);
  const tools = loadJson(config.RH_TOOL_APPS_FILE, []);
  let changed = false;
  for (const t of tools) { if (t.categoryId === req.params.id) { t.categoryId = ""; changed = true; } }
  if (changed) saveJson(config.RH_TOOL_APPS_FILE, tools);
  saveJson(config.RH_TOOL_CATEGORIES_FILE, list);
  res.json({ success: true });
});
router.post("/rh-tool-categories/reorder", (req, res) => {
  const { ids } = req.body || {};
  if (!Array.isArray(ids)) return res.json({ success: false, error: "invalid ids" });
  const list = loadJson(config.RH_TOOL_CATEGORIES_FILE, []);
  const map = new Map(list.map((c) => [c.id, c]));
  const reordered = [];
  ids.forEach((id, idx) => { const c = map.get(id); if (c) { c.order = idx; reordered.push(c); map.delete(id); } });
  for (const c of map.values()) { c.order = reordered.length; reordered.push(c); }
  saveJson(config.RH_TOOL_CATEGORIES_FILE, reordered);
  res.json({ success: true, data: reordered });
});

// RH Tool Apps
router.get("/rh-tool-apps", (_req, res) => {
  res.json({ success: true, data: loadJson(config.RH_TOOL_APPS_FILE, []) });
});
router.post("/rh-tool-apps", (req, res) => {
  const { webappId, title, description, categoryId, coverUrl } = req.body || {};
  if (!webappId || !String(webappId).trim()) return res.json({ success: false, error: "webappId is required" });
  const list = loadJson(config.RH_TOOL_APPS_FILE, []);
  const id = "rhtool_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);
  const app = { id, webappId: String(webappId).trim(), title: String(title || "").trim() || "unnamed", description: String(description || ""), categoryId: String(categoryId || ""), coverUrl: String(coverUrl || ""), order: list.length, createdAt: Date.now() };
  list.push(app);
  saveJson(config.RH_TOOL_APPS_FILE, list);
  res.json({ success: true, data: app });
});
router.put("/rh-tool-apps/:id", (req, res) => {
  const list = loadJson(config.RH_TOOL_APPS_FILE, []);
  const app = list.find((a) => a.id === req.params.id);
  if (!app) return res.json({ success: false, error: "not found" });
  const { webappId, title, description, categoryId, coverUrl } = req.body || {};
  if (typeof webappId === "string" && webappId.trim()) app.webappId = webappId.trim();
  if (typeof title === "string" && title.trim()) app.title = title.trim();
  if (typeof description === "string") app.description = description;
  if (typeof categoryId === "string") app.categoryId = categoryId;
  if (typeof coverUrl === "string") app.coverUrl = coverUrl;
  saveJson(config.RH_TOOL_APPS_FILE, list);
  res.json({ success: true, data: app });
});
router.delete("/rh-tool-apps/:id", (req, res) => {
  let list = loadJson(config.RH_TOOL_APPS_FILE, []);
  const len = list.length;
  list = list.filter((a) => a.id !== req.params.id);
  if (list.length === len) return res.json({ success: false, error: "not found" });
  saveJson(config.RH_TOOL_APPS_FILE, list);
  res.json({ success: true });
});
router.post("/rh-tool-apps/reorder", (req, res) => {
  const { ids } = req.body || {};
  if (!Array.isArray(ids)) return res.json({ success: false, error: "invalid ids" });
  const list = loadJson(config.RH_TOOL_APPS_FILE, []);
  const map = new Map(list.map((a) => [a.id, a]));
  const reordered = [];
  ids.forEach((id, idx) => { const a = map.get(id); if (a) { a.order = idx; reordered.push(a); map.delete(id); } });
  for (const a of map.values()) { a.order = reordered.length; reordered.push(a); }
  saveJson(config.RH_TOOL_APPS_FILE, reordered);
  res.json({ success: true, data: reordered });
});

// RH Tools export/import
router.get("/rh-tools/export", (_req, res) => {
  const categories = loadJson(config.RH_TOOL_CATEGORIES_FILE, []).sort((a, b) => (a.order || 0) - (b.order || 0));
  const tools = loadJson(config.RH_TOOL_APPS_FILE, []).sort((a, b) => (a.order || 0) - (b.order || 0));
  res.json({ success: true, data: { schema: "t8-rh-tools", version: 1, exportedAt: new Date().toISOString(), categories, tools } });
});

function normalizeRhToolsBackup(raw) {
  if (!raw || typeof raw !== "object") throw new Error("invalid backup");
  const categories = Array.isArray(raw.categories) ? raw.categories : [];
  const tools = Array.isArray(raw.tools) ? raw.tools : [];
  return { categories, tools };
}

router.post("/rh-tools/import", (req, res) => {
  try {
    const mode = req.body?.mode === "merge" ? "merge" : "replace";
    const normalized = normalizeRhToolsBackup(req.body || {});
    let categories = normalized.categories;
    let tools = normalized.tools;
    if (mode === "merge") {
      const existingCategories = loadJson(config.RH_TOOL_CATEGORIES_FILE, []);
      const existingTools = loadJson(config.RH_TOOL_APPS_FILE, []);
      const catByName = new Map(existingCategories.map((c) => [String(c.name || "").trim(), c]));
      const mergedCategories = [...existingCategories];
      const catIdMap = new Map();
      for (const c of normalized.categories) {
        const existing = catByName.get(c.name);
        if (existing) { catIdMap.set(c.id, existing.id); continue; }
        c.order = mergedCategories.length; mergedCategories.push(c); catIdMap.set(c.id, c.id);
      }
      const toolByWebapp = new Map(existingTools.map((t) => [String(t.webappId || "").trim(), t]));
      const mergedTools = [...existingTools];
      for (const t of normalized.tools) {
        const mappedCategory = catIdMap.get(t.categoryId) || t.categoryId || "";
        const existing = toolByWebapp.get(t.webappId);
        if (existing) { Object.assign(existing, { ...t, id: existing.id, categoryId: mappedCategory }); }
        else { t.categoryId = mappedCategory; t.order = mergedTools.length; mergedTools.push(t); }
      }
      categories = mergedCategories.map((c, idx) => ({ ...c, order: idx }));
      tools = mergedTools.map((t, idx) => ({ ...t, order: idx }));
    }
    saveJson(config.RH_TOOL_CATEGORIES_FILE, categories);
    saveJson(config.RH_TOOL_APPS_FILE, tools);
    res.json({ success: true, data: { categories, tools, categoryCount: categories.length, toolCount: tools.length } });
  } catch (e) { res.status(500).json({ success: false, error: e?.message || String(e) }); }
});

module.exports = router;
module.exports.loadSettings = loadSettings;
module.exports.saveSettings = saveSettings;
