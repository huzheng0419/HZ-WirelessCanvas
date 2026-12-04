const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const config = require('../config');

const imageTypes = new Map([
  ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'], ['.gif', 'image/gif'],
]);
const previewLimit = 200;
const maxDirectoryEntries = 5000;
const maxPreviews = 64;
const previewLifetimeMs = 20 * 60 * 1000;
const maxBatchBytes = 80 * 1024 * 1024;
const previews = new Map();

const localAssetTool = {
  name: 'canvas_local_character_assets',
  description: '从用户指定的本机文件夹挑选人物参考图。先用 preview 列出图片文件名，按当前分镜的角色或用户指定的人名匹配，再用 import 提交候选清单让用户确认。仅导入图片素材节点。',
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['preview', 'import'] },
      directory: { type: 'string', description: 'preview 时填写用户指定的本机文件夹绝对路径。' },
      characterNames: { type: 'array', maxItems: 30, items: { type: 'string' }, description: 'preview 时可按文件名匹配明确的角色名。留空查看当前文件夹的图片名。' },
      previewId: { type: 'string', description: 'import 时填写本画布预览返回的 ID。' },
      fileNames: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'string' }, description: 'import 时按导入顺序填写预览中原样返回的文件名。' },
    },
    required: ['action'],
    additionalProperties: false,
  },
};

function directoryPath(value) {
  const directory = typeof value === 'string' ? value.trim() : '';
  if (!directory || directory.length > 1024 || /[\x00-\x1f]/.test(directory)
    || !path.isAbsolute(directory)
    || (process.platform === 'win32' && (!/^[a-z]:[\\/]/i.test(directory) || directory.slice(2).includes(':')))) {
    throw new Error('请提供本机文件夹的绝对路径，例如 D:\\机器人\\天禧\\人物资产。');
  }
  return path.resolve(directory);
}

async function checkDirectory(directory) {
  let actual;
  try {
    actual = await fs.promises.realpath(directory);
  } catch {
    throw new Error('无法打开这个文件夹，请检查路径和本机读取权限。');
  }
  if (path.relative(directory, actual) !== '') throw new Error('请选择链接指向的实际文件夹路径。');
  if (!(await fs.promises.lstat(actual)).isDirectory()) throw new Error('请选择文件夹。');
}

function normalizeName(value) {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
}

function prunePreviews() {
  for (const [id, preview] of previews) {
    if (preview.expiresAt <= Date.now()) previews.delete(id);
  }
}

function requireApproval(approved, confirmation) {
  if (approved === true) return;
  const error = new Error(confirmation.fileNames ? '导入所选人物图片到当前画布' : '读取这个文件夹中的图片文件名');
  error.code = 'CONFIRMATION_REQUIRED';
  error.localAssetConfirmation = confirmation;
  throw error;
}

async function previewDirectory(directory, characterNames, canvasId, signal) {
  await checkDirectory(directory);
  const files = new Map();
  let scanned = 0;
  let truncated = false;
  const handle = await fs.promises.opendir(directory);
  for await (const entry of handle) {
    signal.throwIfAborted();
    if (++scanned > maxDirectoryEntries) {
      truncated = true;
      break;
    }
    const mime = imageTypes.get(path.extname(entry.name).toLowerCase());
    if (!entry.isFile() || !mime || entry.name.startsWith('.') || /[\x00-\x1f]/.test(entry.name)) continue;
    if (characterNames.length && !characterNames.some((name) => normalizeName(entry.name).includes(name))) continue;
    const stat = await fs.promises.lstat(path.join(directory, entry.name)).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!stat?.isFile() || !stat.size || stat.size > config.MAX_FILE_SIZE) continue;
    if (files.size === previewLimit) {
      truncated = true;
      break;
    }
    files.set(entry.name, { mime, stat });
  }
  signal.throwIfAborted();
  const id = randomUUID();
  prunePreviews();
  if (previews.size >= maxPreviews) previews.delete(previews.keys().next().value);
  previews.set(id, { canvasId, directory, files, expiresAt: Date.now() + previewLifetimeMs });
  return {
    success: true,
    data: { previewId: id, directory, fileNames: [...files.keys()].sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true })), truncated },
  };
}

function sameFile(previous, current) {
  return current.isFile() && ['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'].every((key) => previous[key] === current[key]);
}

async function readSelectedFile(directory, name, { mime, stat }, signal) {
  const file = path.join(directory, name);
  if (!sameFile(stat, await fs.promises.lstat(file))) throw new Error(`图片已变更，请重新预览：${name}`);
  const handle = await fs.promises.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    if (!sameFile(stat, await handle.stat())) throw new Error(`图片已变更，请重新预览：${name}`);
    const data = await handle.readFile({ signal });
    if (!sameFile(stat, await handle.stat()) || data.length !== stat.size) throw new Error(`图片已变更，请重新预览：${name}`);
    return { kind: 'image', name, mime, dataBase64: data.toString('base64') };
  } finally {
    await handle.close();
  }
}

async function runLocalAssetTool({ args, canvasId, approved, signal, importItems }) {
  if (typeof canvasId !== 'string' || !canvasId.trim()) throw new Error('请先打开目标画布。');
  if (args?.action === 'preview') {
    const directory = directoryPath(args.directory);
    const names = args.characterNames ?? [];
    if (!Array.isArray(names) || names.length > 30 || names.some((name) => typeof name !== 'string' || name.length > 80)) {
      throw new Error('请提供最多 30 个人物名称。');
    }
    requireApproval(approved, { directory });
    return previewDirectory(directory, names.map(normalizeName).filter(Boolean), canvasId, signal);
  }
  if (args?.action !== 'import') throw new Error('请选择预览或导入。');
  prunePreviews();
  const preview = previews.get(args.previewId);
  if (!preview || preview.canvasId !== canvasId) throw new Error('预览已过期或不属于当前画布，请重新预览。');
  const fileNames = args.fileNames;
  if (!Array.isArray(fileNames) || !fileNames.length || fileNames.length > 50
    || new Set(fileNames).size !== fileNames.length || fileNames.some((name) => !preview.files.has(name))) {
    throw new Error('请选择预览中的 1 到 50 张不同图片。');
  }
  const batchBytes = fileNames.reduce((total, name) => total + preview.files.get(name).stat.size, 0);
  if (batchBytes > maxBatchBytes) throw new Error('本次图片合计超过 80 MB，请分批预览并导入。');
  requireApproval(approved, { directory: preview.directory, fileNames });
  await checkDirectory(preview.directory);
  const items = [];
  for (const name of fileNames) {
    signal.throwIfAborted();
    items.push(await readSelectedFile(preview.directory, name, preview.files.get(name), signal));
  }
  signal.throwIfAborted();
  if (previews.get(args.previewId) !== preview) throw new Error('预览已使用或过期，请重新预览。');
  previews.delete(args.previewId);
  return importItems(items);
}

module.exports = { localAssetTool, runLocalAssetTool };
