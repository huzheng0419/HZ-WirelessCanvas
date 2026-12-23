// �������� CRUD ·��
const express = require("express");
const fsp = require("fs").promises;
const path = require("path");
const config = require("../config");

const router = express.Router();
let canvasWrites = Promise.resolve();
let canvasBackups = Promise.resolve();
const currentRevisions = new Map();

function serializeCanvasWrite(write) {
  const result = canvasWrites.then(write);
  canvasWrites = result.catch(() => {});
  return result;
}

// ���ߺ���
async function readJsonFile(file) {
  const raw = await fsp.readFile(file, "utf-8");
  return JSON.parse(raw.replace(/^\uFEFF/, ""));
}

const validGraph = (data) => Array.isArray(data?.nodes) && Array.isArray(data?.edges);
const validList = (data) => Array.isArray(data) && data.every((item) =>
  typeof item?.id === "string" && typeof item.name === "string");

async function readProtectedJson(file, validate) {
  let firstError;
  for (const candidate of [file, file + ".bak"]) {
    try {
      const data = await readJsonFile(candidate);
      if (!validate(data)) throw new Error("Invalid canvas data: " + candidate);
      return data;
    } catch (error) {
      firstError ||= error;
    }
  }
  throw firstError;
}

function canvasCreatedAtFromId(id, fallback) {
  const match = String(id || "").match(/^canvas-(\d+)-/);
  if (!match) return fallback;
  const parsed = Number(match[1]);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

async function recoverCanvasListFromFiles() {
  try { await fsp.access(config.DATA_DIR); } catch (_) { return []; }
  const items = [];
  const entries = await fsp.readdir(config.DATA_DIR, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!/^canvas_canvas-[\w-]+\.json(?:\.bak)?$/.test(entry.name)) continue;
    const id = entry.name.replace(/^canvas_/, "").replace(/\.json(?:\.bak)?$/, "");
    if (items.some((item) => item.id === id)) continue;
    const file = getCanvasFile(id);
    try {
      const data = await readProtectedJson(file, validGraph);
      const stat = await fsp.stat(file).catch(() => fsp.stat(file + ".bak"));
      const updatedAt = Math.max(1, Math.round(stat.mtimeMs));
      items.push({
        id,
        name: data.canvasName || id,
        nodeCount: data.nodes.length,
        createdAt: canvasCreatedAtFromId(id, updatedAt),
        updatedAt,
      });
    } catch {
      // �����𻵵Ļ����ļ�
    }
  }
  return items.sort((a, b) => a.createdAt - b.createdAt);
}

async function loadCanvasList() {
  try {
    return await readProtectedJson(config.CANVAS_FILE, validList);
  } catch (e) {
    console.warn("�����б���ȡʧ�ܣ����Դӵ������ļ��ָ�: " + (e?.message || e));
    return recoverCanvasListFromFiles();
  }
}

async function saveCanvasList(list) {
  await atomicWriteJson(config.CANVAS_FILE, list);
}

function getCanvasFile(id) {
  return path.join(config.DATA_DIR, `canvas_${id}.json`);
}

function safeFilename(input) {
  return String(input || "canvas")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, "_")
    .replace(/_+/g, "_")
    .slice(0, 80) || "canvas";
}

async function loadSettings() {
  try {
    const raw = await fsp.readFile(config.SETTINGS_FILE, "utf-8");
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

async function getCanvasAutoSaveDir() {
  const settings = await loadSettings();
  const base = String(settings.canvasAutoSavePath || config.DEFAULT_CANVAS_AUTO_SAVE_DIR || "").trim();
  if (!base) return "";
  return path.join(base, "T8-penguin-canvas", "canvases");
}

async function atomicWriteJson(file, data) {
  await durableWriteJson(file, data);
  await durableWriteJson(file + ".bak", data);
}

async function durableWriteJson(file, data) {
  const dir = path.dirname(file);
  await fsp.mkdir(dir, { recursive: true });
  const tmp = file + ".tmp";
  const handle = await fsp.open(tmp, "w");
  try {
    await handle.writeFile(JSON.stringify(data, null, 2), "utf-8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  await fsp.rename(tmp, file);
  if (process.platform !== "win32") {
    const directory = await fsp.open(dir, "r");
    try { await directory.sync(); } finally { await directory.close(); }
  }
}

let initialization;
router.use((_req, _res, next) => {
  initialization ||= serializeCanvasWrite(async () => {
    const list = await loadCanvasList();
    for (const item of list) {
      const file = getCanvasFile(item.id);
      try {
        const data = await readProtectedJson(file, validGraph);
        const copy = await readJsonFile(file + ".bak").catch(() => null);
        const primary = await readJsonFile(file).catch(() => null);
        if (!validGraph(primary) || !validGraph(copy) ||
            primary.canvasName !== item.name || copy.revision !== data.revision ||
            copy.canvasName !== item.name) {
          await atomicWriteJson(file, { ...data, canvasName: item.name });
        }
      } catch (error) {
        console.warn("Cannot migrate canvas", item.id, error.message);
      }
    }
    await saveCanvasList(list);
  }).catch((error) => {
    initialization = undefined;
    throw error;
  });
  initialization.then(() => next(), next);
});

function parseNodeSerialId(value) {
  const raw = String(value ?? "").trim().replace(/^#/, "").trim();
  if (!/^\d+$/.test(raw)) return 0;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0;
}

function deriveNextNodeSerialId(nodes, incomingNext) {
  const requested = parseNodeSerialId(incomingNext);
  let maxSerial = 0;
  for (const node of Array.isArray(nodes) ? nodes : []) {
    maxSerial = Math.max(maxSerial, parseNodeSerialId(node?.data?.nodeSerialId));
  }
  return Math.max(1, requested || 1, maxSerial + 1);
}

// GET /api/canvas �� ��ȡ�����б�
router.get("/", async (_req, res) => {
  const list = await loadCanvasList();
  res.json({ success: true, data: list });
});

// POST /api/canvas �� ��������
router.post("/", (req, res, next) => serializeCanvasWrite(async () => {
    const list = await loadCanvasList();
    const id = `canvas-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const now = Date.now();
    const canvas = {
      id,
      name: req.body?.name || "画布1",
      nodeCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    list.push(canvas);
    await saveCanvasList(list);
    // ��ʼ���ջ�������
    await atomicWriteJson(getCanvasFile(id), { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, nextNodeSerialId: 1, canvasName: canvas.name });
    currentRevisions.set(id, 0);
    res.json({ success: true, data: canvas });
}).catch(next));

// GET /api/canvas/:id �� ��ȡ������������
router.get("/:id", async (req, res) => {
  const id = req.params.id;
  const afterRevision = req.query.afterRevision === undefined ? null : Number(req.query.afterRevision);
  if (afterRevision !== null) {
    res.set("Cache-Control", "no-store");
    if (!Number.isSafeInteger(afterRevision) || afterRevision < 0) {
      return res.status(400).json({ success: false, error: "画布版本必须是非负整数" });
    }
    if (currentRevisions.get(id) === afterRevision) return res.status(204).end();
  }
  const file = getCanvasFile(id);
  try { await fsp.access(file).catch(() => fsp.access(file + ".bak")); } catch (_) {
    return res.status(404).json({ success: false, error: "����������" });
  }
  try {
    const data = await readProtectedJson(file, validGraph);
    const revision = data.revision ?? 0;
    // A GET racing with a PUT can finish reading an earlier disk snapshot.
    currentRevisions.set(id, Math.max(revision, currentRevisions.get(id) ?? revision));
    if (afterRevision !== null && revision === afterRevision) return res.status(204).end();
    const minRevision = req.query.minRevision === undefined ? null : Number(req.query.minRevision);
    if (minRevision !== null && (!Number.isSafeInteger(minRevision) || minRevision < 0)) {
      return res.status(400).json({ success: false, error: "画布最低版本必须是非负整数" });
    }
    if (minRevision !== null && revision < minRevision) {
      return res.status(409).json({ success: false, revision, error: "画布尚未达到要求的保存版本" });
    }
    res.json({ success: true, data: { ...data, revision } });
  } catch (e) {
    res.status(500).json({ success: false, error: "��ȡʧ��: " + e.message });
  }
});

// PUT /api/canvas/:id �� ���»�������(�������ݸ���)
router.put("/:id", (req, res, next) => {
  const incoming = req.body;
  if (!Number.isSafeInteger(incoming?.revision) || incoming.revision < 0) {
    return res.status(428).json({ success: false, code: "CANVAS_REVISION_REQUIRED", error: "保存画布前请读取当前版本" });
  }
  if (!Array.isArray(incoming.nodes) || !Array.isArray(incoming.edges)) {
    return res.status(400).json({ success: false, error: "画布节点和连线必须是数组" });
  }
  return serializeCanvasWrite(async () => {
    const file = getCanvasFile(req.params.id);
    let existing;
    try {
      existing = await readProtectedJson(file, validGraph);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      return res.status(404).json({ success: false, error: "画布不存在" });
    }
    const revision = existing.revision ?? 0;
    if (incoming.revision !== revision) {
      return res.status(409).json({ success: false, code: "CANVAS_REVISION_CONFLICT", revision, error: "画布已有更新，本次旧版本未保存" });
    }
    const allowEmpty = req.query?.allowEmpty === "1" || incoming.allowEmpty === true;
    if (!allowEmpty && incoming.nodes.length === 0 && existing.nodes?.length > 0) {
      return res.status(400).json({ success: false, error: "拒绝空数据覆盖" });
    }
    const list = await loadCanvasList();
    const item = list.find((entry) => entry.id === req.params.id);
    const persisted = {
      canvasName: item?.name || existing.canvasName || req.params.id,
      nodes: incoming.nodes,
      edges: incoming.edges,
      viewport: incoming.viewport || { x: 0, y: 0, zoom: 1 },
      nextNodeSerialId: deriveNextNodeSerialId(incoming.nodes, incoming.nextNodeSerialId),
      revision: revision + 1,
    };
    await atomicWriteJson(file, persisted);
    currentRevisions.set(req.params.id, persisted.revision);
    if (item) {
      item.nodeCount = persisted.nodes.length;
      item.updatedAt = Date.now();
      await saveCanvasList(list).catch((error) => {
        console.warn("保存画布列表失败", error);
      });
    }
    res.json({ success: true, revision: persisted.revision });
  }).catch(next);
});

// POST /api/canvas/:id/auto-save �� ����ǰ�������񱣴浽�û����õı���Ŀ¼
router.post("/:id/auto-save", (req, res) => {
  const backup = canvasBackups.then(async () => {
    try {
      let incoming = req.body;
      if (Number.isSafeInteger(incoming?.revision)) {
        // An older tab can send its backup after a different editor has saved.
        // Versioned backups always export the latest committed snapshot.
        incoming = await readProtectedJson(getCanvasFile(req.params.id), validGraph);
      }
      if (!Array.isArray(incoming?.nodes) || !Array.isArray(incoming?.edges)) {
        return res.status(400).json({ success: false, error: "画布数据格式错误" });
      }
      const saveDir = await getCanvasAutoSaveDir();
      if (!saveDir) {
        return res.status(400).json({ success: false, error: "δ���� canvasAutoSavePath" });
      }

      const list = await loadCanvasList();
      const item = list.find((x) => x.id === req.params.id);
      const name = item?.name || req.params.id;
      const shortId = String(req.params.id).replace(/^canvas-/, "").slice(0, 24);
      const filename = `${safeFilename(name)}-${safeFilename(shortId)}.json`;
      const target = path.join(saveDir, filename);
      const now = Date.now();
      const payload = {
        schema: "t8-penguin-canvas-autosave",
        version: 1,
        autoSavedAt: new Date(now).toISOString(),
        canvas: {
          id: req.params.id,
          name,
          nodeCount: incoming.nodes.length,
          edgeCount: incoming.edges.length,
          createdAt: item?.createdAt || null,
          updatedAt: item?.updatedAt || now,
        },
        nodes: incoming.nodes,
        edges: incoming.edges,
        viewport: incoming.viewport || { x: 0, y: 0, zoom: 1 },
        nextNodeSerialId: deriveNextNodeSerialId(incoming.nodes, incoming.nextNodeSerialId),
      };

      await atomicWriteJson(target, payload);
      res.json({ success: true, data: { path: target, nodeCount: incoming.nodes.length, edgeCount: incoming.edges.length } });
    } catch (e) {
      res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });
  canvasBackups = backup.catch(() => {});
  return backup;
});

// DELETE /api/canvas/:id
router.delete("/:id", (req, res, next) => serializeCanvasWrite(async () => {
    const list = await loadCanvasList();
    const filtered = list.filter((x) => x.id !== req.params.id);
    await saveCanvasList(filtered);
    const file = getCanvasFile(req.params.id);
    await fsp.unlink(file + ".bak").catch((error) => { if (error.code !== "ENOENT") throw error; });
    await fsp.unlink(file).catch((error) => { if (error.code !== "ENOENT") throw error; });
    currentRevisions.delete(req.params.id);
    res.json({ success: true });
}).catch(next));

// PATCH /api/canvas/:id/name �� ������
router.patch("/:id/name", (req, res, next) => serializeCanvasWrite(async () => {
    const list = await loadCanvasList();
    const item = list.find((x) => x.id === req.params.id);
    if (!item) return res.status(404).json({ success: false, error: "����������" });
    item.name = req.body?.name || item.name;
    item.updatedAt = Date.now();
    const file = getCanvasFile(req.params.id);
    const data = await readProtectedJson(file, validGraph);
    await atomicWriteJson(file, { ...data, canvasName: item.name });
    await saveCanvasList(list);
    res.json({ success: true, data: item });
}).catch(next));

module.exports = router;
