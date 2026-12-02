const express = require('express');
const fsp = require('fs').promises;
const path = require('path');
const config = require('../config');

const router = express.Router();
const MAX_REVISIONS = 20;

function safeId(value) {
  const id = String(value || '').trim();
  return /^[A-Za-z0-9_-]{3,120}$/.test(id) ? id : '';
}

function projectFile(id) {
  return path.join(config.DIRECTOR_PROJECTS_DIR, `${id}.json`);
}

async function atomicWriteJson(file, value) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  await fsp.writeFile(temporary, JSON.stringify(value, null, 2), 'utf8');
  await fsp.rename(temporary, file);
}

async function readProject(id) {
  const raw = await fsp.readFile(projectFile(id), 'utf8');
  const record = JSON.parse(raw.replace(/^\uFEFF/, '').replace(/\0/g, ''));
  return record?.project ? record : null;
}

function projectSummary(record) {
  const project = record.project || {};
  return {
    id: project.id,
    title: project.title || '未命名导演项目',
    updatedAt: record.updatedAt,
    createdAt: record.createdAt,
    revision: record.revision,
    shotCount: Array.isArray(project.shots) ? project.shots.length : 0,
  };
}

function normalizeProject(project, id) {
  if (!project || typeof project !== 'object' || Array.isArray(project)) return null;
  if (project.id && project.id !== id) return null;
  return { ...project, id };
}

// GET /api/director-projects - project picker / recovery list
router.get('/', async (_req, res) => {
  try {
    await fsp.mkdir(config.DIRECTOR_PROJECTS_DIR, { recursive: true });
    const entries = await fsp.readdir(config.DIRECTOR_PROJECTS_DIR, { withFileTypes: true });
    const summaries = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      try {
        const id = entry.name.slice(0, -5);
        if (!safeId(id)) continue;
        const record = await readProject(id);
        if (record) summaries.push(projectSummary(record));
      } catch {
        // A single broken file must not prevent the rest of the projects from loading.
      }
    }
    summaries.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
    res.json({ success: true, data: summaries });
  } catch (error) {
    res.status(500).json({ success: false, error: error?.message || '读取导演项目列表失败' });
  }
});

// GET /api/director-projects/:id - server is the durable source of truth
router.get('/:id', async (req, res) => {
  const id = safeId(req.params.id);
  if (!id) return res.status(400).json({ success: false, error: '项目 ID 无效' });
  try {
    const record = await readProject(id);
    if (!record) return res.status(404).json({ success: false, error: '导演项目不存在' });
    res.json({ success: true, data: record });
  } catch (error) {
    if (error?.code === 'ENOENT') return res.status(404).json({ success: false, error: '导演项目不存在' });
    res.status(500).json({ success: false, error: error?.message || '读取导演项目失败' });
  }
});

// PUT /api/director-projects/:id - upsert with monotonically increasing revision
router.put('/:id', async (req, res) => {
  const id = safeId(req.params.id);
  const project = normalizeProject(req.body?.project ?? req.body, id);
  if (!id || !project) return res.status(400).json({ success: false, error: '导演项目数据无效' });
  try {
    let previous = null;
    try { previous = await readProject(id); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
    const now = new Date().toISOString();
    const revision = Number(previous?.revision || 0) + 1;
    const history = [
      ...(Array.isArray(previous?.history) ? previous.history : []),
      ...(previous ? [{ revision: previous.revision, savedAt: previous.updatedAt, title: previous.project?.title || '' }] : []),
    ].slice(-MAX_REVISIONS);
    const record = {
      schemaVersion: 1,
      revision,
      createdAt: previous?.createdAt || now,
      updatedAt: now,
      history,
      project: { ...project, savedAt: now, serverRevision: revision },
    };
    await atomicWriteJson(projectFile(id), record);
    res.json({ success: true, data: { revision, createdAt: record.createdAt, updatedAt: now } });
  } catch (error) {
    res.status(500).json({ success: false, error: error?.message || '保存导演项目失败' });
  }
});

// PATCH /api/director-projects/:id/canvas-runs/:shotId - small, durable canvas mapping update
router.patch('/:id/canvas-runs/:shotId', async (req, res) => {
  const id = safeId(req.params.id);
  const shotId = String(req.params.shotId || '').trim();
  if (!id || !shotId) return res.status(400).json({ success: false, error: '项目或镜头 ID 无效' });
  try {
    const previous = await readProject(id);
    if (!previous) return res.status(404).json({ success: false, error: '导演项目不存在' });
    const now = new Date().toISOString();
    const revision = Number(previous.revision || 0) + 1;
    const project = {
      ...previous.project,
      canvasRuns: { ...(previous.project?.canvasRuns || {}), [shotId]: { ...(req.body || {}), projectId: id, shotId, updatedAt: now } },
      savedAt: now,
      serverRevision: revision,
    };
    const record = { ...previous, revision, updatedAt: now, project };
    await atomicWriteJson(projectFile(id), record);
    res.json({ success: true, data: { revision, updatedAt: now } });
  } catch (error) {
    if (error?.code === 'ENOENT') return res.status(404).json({ success: false, error: '导演项目不存在' });
    res.status(500).json({ success: false, error: error?.message || '保存画布映射失败' });
  }
});

router.delete('/:id', async (req, res) => {
  const id = safeId(req.params.id);
  if (!id) return res.status(400).json({ success: false, error: '项目 ID 无效' });
  try {
    await fsp.unlink(projectFile(id));
    res.json({ success: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return res.json({ success: true });
    res.status(500).json({ success: false, error: error?.message || '删除导演项目失败' });
  }
});

module.exports = router;
