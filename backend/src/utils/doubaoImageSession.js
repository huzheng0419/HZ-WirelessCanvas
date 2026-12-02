const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const config = require('../config');
const { writeAssetAtomically } = require('./assetDownload');

const CANVAS_ID = /^canvas-[\w-]{1,120}$/;
const SESSION_ID = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|conversation-[1-9]\d{0,31})$/i;
const IMAGE_HASH = /^[0-9a-f]{64}$/;
const MAX_IMAGE_HASHES = 256;
const sessionQueues = new Map();

class DoubaoImageSessionError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

function isDoubaoImageSessionId(value) {
  return typeof value === 'string' && SESSION_ID.test(value);
}

async function waitForPrevious(pending, signal) {
  if (!signal) return pending;
  signal.throwIfAborted();
  let abort;
  try {
    const cancelled = new Promise((_, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
    });
    await Promise.race([pending, cancelled]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

async function readSession(file) {
  const unavailable = new DoubaoImageSessionError('无法读取这张画布的豆包生图会话记录，请检查本机画布数据。', 500);
  const stat = await fs.lstat(file).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw unavailable;
  });
  if (!stat) return { sessionId: null, imageHashes: [] };
  if (!stat.isFile() || stat.size > 64 * 1024) throw unavailable;
  let state;
  try {
    state = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    throw unavailable;
  }
  if (!isDoubaoImageSessionId(state?.sessionId)
    || !Array.isArray(state.imageHashes) || state.imageHashes.length > MAX_IMAGE_HASHES
    || state.imageHashes.some((hash) => typeof hash !== 'string' || !IMAGE_HASH.test(hash))) throw unavailable;
  return { sessionId: state.sessionId, imageHashes: state.imageHashes };
}

async function ensureCanvasExists(dataDir, canvasId) {
  const canvasFile = path.join(dataDir, `canvas_${canvasId}.json`);
  const stat = await fs.lstat(canvasFile).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!stat?.isFile()) throw new DoubaoImageSessionError('找不到生图任务所属的画布。', 404);
}

function hashImageUrl(url) {
  const pathname = url.pathname.replace(/\/$/, '');
  return createHash('sha256').update(`${url.origin}${pathname}`).digest('hex');
}

async function rotateDoubaoImageSessions() {
  const directory = path.join(config.DATA_DIR, 'doubao-image-sessions');
  const generation = randomUUID();
  await fs.mkdir(directory, { recursive: true });
  await writeAssetAtomically(path.join(directory, 'active-account'), (temp) => fs.writeFile(temp, generation, { flag: 'wx', mode: 0o600 }));
}

async function withDoubaoImageSession(canvasId, signal, run) {
  if (typeof canvasId !== 'string' || !CANVAS_ID.test(canvasId)) {
    throw new DoubaoImageSessionError('生图任务的画布标识无效。', 400);
  }
  signal?.throwIfAborted();
  const dataDir = config.DATA_DIR;
  const scope = process.platform === 'win32' ? canvasId.toLowerCase() : canvasId;
  const root = path.join(dataDir, 'doubao-image-sessions');
  const queueKey = path.join(root, scope);
  const previous = sessionQueues.get(queueKey) || Promise.resolve();
  let release;
  const finished = new Promise((resolve) => { release = resolve; });
  const queued = previous.then(() => finished);
  sessionQueues.set(queueKey, queued);
  try {
    await waitForPrevious(previous, signal);
    signal?.throwIfAborted();
    await ensureCanvasExists(dataDir, canvasId);
    const generation = await fs.readFile(path.join(root, 'active-account'), 'utf8').catch((error) => {
      if (error.code === 'ENOENT') return '';
      throw error;
    });
    if (generation && (generation.length !== 36 || !isDoubaoImageSessionId(generation))) {
      throw new DoubaoImageSessionError('无法读取豆包生图的账号会话标识。', 500);
    }
    const directory = generation ? path.join(root, `account-${generation}`) : root;
    const file = path.join(directory, `${scope}.json`);
    const cwd = path.join(directory, 'workspaces', scope);
    let state = await readSession(file);
    await fs.mkdir(cwd, { recursive: true });
    signal?.throwIfAborted();
    const persist = async (updated) => {
      try {
        await writeAssetAtomically(file, (temp) => fs.writeFile(temp, JSON.stringify(updated), { flag: 'wx', mode: 0o600 }));
        state = updated;
      } catch {
        throw new DoubaoImageSessionError('无法保存这张画布的豆包生图会话记录，请检查本机画布数据。', 500);
      }
    };
    return await run({
      cwd,
      get sessionId() { return state.sessionId; },
      async rememberSession(sessionId) {
        if (!isDoubaoImageSessionId(sessionId)
          || (state.sessionId && state.sessionId !== sessionId)) {
          throw new DoubaoImageSessionError('豆包 CLI 返回了无效或不同的生图会话标识。', 502);
        }
        if (!state.sessionId) await persist({ ...state, sessionId });
      },
      hasImageUrl(url) {
        return state.imageHashes.includes(hashImageUrl(url));
      },
      async rememberImageUrl(url) {
        if (!state.sessionId) throw new DoubaoImageSessionError('豆包 CLI 未建立生图会话。', 502);
        const hash = hashImageUrl(url);
        if (!state.imageHashes.includes(hash)) {
          await persist({ ...state, imageHashes: [...state.imageHashes, hash].slice(-MAX_IMAGE_HASHES) });
        }
      },
    });
  } finally {
    release();
    // Wait for the predecessor even when this request was cancelled while queued.
    void queued.then(() => { if (sessionQueues.get(queueKey) === queued) sessionQueues.delete(queueKey); });
  }
}

module.exports = { isDoubaoImageSessionId, withDoubaoImageSession, rotateDoubaoImageSessions };
