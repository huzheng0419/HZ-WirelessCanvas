const express = require('express');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const MAX_PACKAGE_BYTES = 1024 * 1024;
const MAX_MAIN_CHARS = 80_000;
const MAX_MARKDOWN_FILES = 100;
const RECORD_NAME = /^[a-f0-9]{32}\.json$/;
const SKILL_ID = /^custom:([a-f0-9]{32})$/;

function readPackage(body) {
  if (!Array.isArray(body?.files) || !body.files.length || body.files.length > MAX_MARKDOWN_FILES) {
    throw new Error(`技能包需要包含 1 至 ${MAX_MARKDOWN_FILES} 个 Markdown 文件。`);
  }
  let size = 0;
  const seen = new Set();
  const files = body.files.map((file) => {
    const relativePath = file?.path;
    if (typeof relativePath !== 'string' || relativePath.length > 400 || !/\.md$/i.test(relativePath)
        || /[\\:\u0000-\u001f]/.test(relativePath) || relativePath.split('/').some((part) => !part || part === '.' || part === '..')) {
      throw new Error('技能包含有无效的 Markdown 路径。');
    }
    const key = relativePath.toLowerCase();
    if (seen.has(key)) throw new Error(`技能包含有重复路径：${relativePath}`);
    seen.add(key);
    if (typeof file.content !== 'string' || file.content.includes('\0')) throw new Error(`无法读取 Markdown 文件：${relativePath}`);
    size += Buffer.byteLength(file.content, 'utf8');
    if (size > MAX_PACKAGE_BYTES) throw new Error('技能包的 Markdown 文本总大小不能超过 1 MB。');
    return { path: key === 'skill.md' ? 'SKILL.md' : relativePath, content: file.content.replace(/^\uFEFF/, '') };
  });
  const main = files.find((file) => file.path === 'SKILL.md');
  if (!main?.content.trim()) throw new Error('请选择包含非空 SKILL.md 的文件或技能包。');
  if (main.content.length > MAX_MAIN_CHARS) throw new Error('SKILL.md 超过 80,000 字符，请拆出参考资料后重新导入。');

  const frontmatter = main.content.match(/^---\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/)?.[1] || '';
  const clean = (value, length) => value.trim().replace(/^(['"])(.*)\1$/, '$2').replace(/\s+/g, ' ').slice(0, length);
  const fallback = typeof body.name === 'string' ? body.name : '';
  const title = frontmatter.match(/^name:[ \t]*(.*)$/m)?.[1] || main.content.match(/^#\s+([^\r\n]+)/m)?.[1] || fallback;
  const descriptionBlock = frontmatter.match(/^description:[ \t]*([>|][+-]?)\r?\n((?:[ \t]+[^\r\n]*(?:\r?\n|$))+)/m)?.[2];
  const descriptionLine = frontmatter.match(/^description:[ \t]*(.*)$/m)?.[1];
  const label = clean(title, 100) || '自定义技能';
  const description = clean(descriptionBlock || descriptionLine || '', 400);
  files.sort((a, b) => a.path.localeCompare(b.path));
  const key = createHash('sha256').update(JSON.stringify({ label, files })).digest('hex').slice(0, 32);
  return { id: `custom:${key}`, label, description, fileCount: files.length, files };
}

function summarize({ id, label, description, fileCount }) {
  return { id, label, description, fileCount };
}

function createAgentSkillRouter(dataDirectory) {
  const directory = path.join(dataDirectory, 'agent-skills');
  const router = express.Router();
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  const readJson = async (file) => JSON.parse(await fs.readFile(path.join(directory, file), 'utf8'));
  const notFound = (res) => res.status(404).json({ error: '这个自定义技能已删除或不存在。' });
  const storageError = (res, error) => {
    console.error('自定义智能体技能存储失败', error);
    return res.status(500).json({ error: '无法读写自定义技能，请检查应用数据目录。' });
  };

  router.get('/', async (_req, res) => {
    try {
      const entries = await fs.readdir(directory, { withFileTypes: true }).catch((error) => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      const records = await Promise.all(entries.filter((entry) => entry.isFile() && RECORD_NAME.test(entry.name))
        .map(async ({ name }) => {
          try { return summarize(await readJson(name)); } catch (error) {
            if (error.code === 'ENOENT') return null;
            throw error;
          }
        }));
      res.json(records.filter(Boolean).sort((a, b) => a.label.localeCompare(b.label, 'zh-CN')));
    } catch (error) {
      storageError(res, error);
    }
  });

  router.post('/', async (req, res) => {
    if (!req.is('application/json')) return res.status(415).json({ error: '技能导入需要 JSON 数据。' });
    let skill;
    try {
      skill = readPackage(req.body);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }

    const temporary = path.join(directory, `${randomUUID()}.tmp`);
    try {
      const file = `${SKILL_ID.exec(skill.id)[1]}.json`;
      await fs.mkdir(directory, { recursive: true });
      await fs.writeFile(temporary, JSON.stringify(skill), { flag: 'wx' });
      await fs.rename(temporary, path.join(directory, file));
      return res.status(201).json(summarize(skill));
    } catch (error) {
      return storageError(res, error);
    } finally {
      await fs.rm(temporary, { force: true }).catch(() => {});
    }
  });

  router.get('/:id', async (req, res) => {
    const match = SKILL_ID.exec(req.params.id);
    if (!match) return notFound(res);
    try {
      return res.json(await readJson(`${match[1]}.json`));
    } catch (error) {
      return error.code === 'ENOENT' ? notFound(res) : storageError(res, error);
    }
  });

  router.delete('/:id', async (req, res) => {
    const match = SKILL_ID.exec(req.params.id);
    if (!match) return notFound(res);
    try {
      await fs.rm(path.join(directory, `${match[1]}.json`), { force: true });
      return res.status(204).end();
    } catch (error) {
      return storageError(res, error);
    }
  });

  return router;
}

module.exports = { createAgentSkillRouter };
