// �������� CRUD ·��
const express = require("express");
const fsp = require("fs").promises;
const path = require("path");
const config = require("../config");

const router = express.Router();

// ���ߺ���
async function readJsonFile(file) {
  const raw = await fsp.readFile(file, "utf-8");
  return JSON.parse(raw.replace(/^\uFEFF/, "").replace(/\0/g, ""));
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
    if (!/^canvas_canvas-[\w-]+\.json$/.test(entry.name)) continue;
    const id = entry.name.replace(/^canvas_/, "").replace(/\.json$/, "");
    const file = path.join(config.DATA_DIR, entry.name);
    try {
      const data = await readJsonFile(file);
      if (!Array.isArray(data?.nodes) || !Array.isArray(data?.edges)) continue;
      const stat = await fsp.stat(file);
      const updatedAt = Math.max(1, Math.round(stat.mtimeMs));
      items.push({
        id,
        name: id,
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
  try { await fsp.access(config.CANVAS_FILE); } catch (_) { return await recoverCanvasListFromFiles(); }
  try {
    const list = await readJsonFile(config.CANVAS_FILE);
    return Array.isArray(list) ? list : await recoverCanvasListFromFiles();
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
  const dir = path.dirname(file);
  await fsp.mkdir(dir, { recursive: true });
  const tmp = file + ".tmp";
  await fsp.writeFile(tmp, JSON.stringify(data, null, 2), "utf-8");
  await fsp.rename(tmp, file);
}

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
router.post("/", async (req, res) => {
  const list = await loadCanvasList();
  const id = `canvas-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const now = Date.now();
  const canvas = {
    id,
    name: req.body?.name || "δ��������",
    nodeCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  list.push(canvas);
  await saveCanvasList(list);
  // ��ʼ���ջ�������
  await atomicWriteJson(getCanvasFile(id), { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, nextNodeSerialId: 1 });
  res.json({ success: true, data: canvas });
});

// GET /api/canvas/:id �� ��ȡ������������
router.get("/:id", async (req, res) => {
  const file = getCanvasFile(req.params.id);
  try { await fsp.access(file); } catch (_) {
    return res.status(404).json({ success: false, error: "����������" });
  }
  try {
    const data = await readJsonFile(file);
    res.json({ success: true, data });
  } catch (e) {
    res.status(500).json({ success: false, error: "��ȡʧ��: " + e.message });
  }
});

// PUT /api/canvas/:id �� ���»�������(�������ݸ���)
router.put("/:id", async (req, res) => {
  const file = getCanvasFile(req.params.id);
  const incoming = req.body;
  const allowEmptyOverwrite = req.query?.allowEmpty === "1" || incoming?.allowEmpty === true;
  // �������ݸ��Ǳ���
  if (
    !incoming ||
    !Array.isArray(incoming.nodes) ||
    (!allowEmptyOverwrite && incoming.nodes.length === 0)
  ) {
    let existing = null;
    try { const raw = await fsp.readFile(file, "utf-8"); existing = JSON.parse(raw.replace(/^\uFEFF/, "").replace(/\0/g, "")); } catch (_) {}
    if (existing && Array.isArray(existing.nodes) && existing.nodes.length > 0) {
      console.warn("�ܾ������ݸ��ǻ��� " + req.params.id + " (ԭ " + existing.nodes.length + " �ڵ�)");
      return res.status(400).json({ success: false, error: "�ܾ������ݸ���" });
    }
  }
  const persisted = {
    nodes: Array.isArray(incoming?.nodes) ? incoming.nodes : [],
    edges: Array.isArray(incoming?.edges) ? incoming.edges : [],
    viewport: incoming?.viewport || { x: 0, y: 0, zoom: 1 },
    nextNodeSerialId: deriveNextNodeSerialId(incoming?.nodes, incoming?.nextNodeSerialId),
  };
  await atomicWriteJson(file, persisted);
  // �����б�Ԫ����
  const list = await loadCanvasList();
  const item = list.find((x) => x.id === req.params.id);
  if (item) {
    item.nodeCount = persisted.nodes.length;
    item.updatedAt = Date.now();
    await saveCanvasList(list);
  }
  res.json({ success: true });
});

// POST /api/canvas/:id/auto-save �� ����ǰ�������񱣴浽�û����õı���Ŀ¼
router.post("/:id/auto-save", async (req, res) => {
  try {
    const incoming = req.body;
    if (!incoming || !Array.isArray(incoming.nodes) || !Array.isArray(incoming.edges)) {
      return res.status(400).json({ success: false, error: "�������ݸ�ʽ����" });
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

// DELETE /api/canvas/:id
router.delete("/:id", async (req, res) => {
  const list = await loadCanvasList();
  const filtered = list.filter((x) => x.id !== req.params.id);
  await saveCanvasList(filtered);
  const file = getCanvasFile(req.params.id);
  try { await fsp.unlink(file); } catch (_) {}
  res.json({ success: true });
});

// PATCH /api/canvas/:id/name �� ������
router.patch("/:id/name", async (req, res) => {
  const list = await loadCanvasList();
  const item = list.find((x) => x.id === req.params.id);
  if (!item) return res.status(404).json({ success: false, error: "����������" });
  item.name = req.body?.name || item.name;
  item.updatedAt = Date.now();
  await saveCanvasList(list);
  res.json({ success: true, data: item });
});

module.exports = router;