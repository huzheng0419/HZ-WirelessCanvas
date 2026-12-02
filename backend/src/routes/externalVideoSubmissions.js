const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const config = require('../config');

const SUBMISSION_LIFETIME_MS = 2 * 60 * 60 * 1000;
const SUBMISSION_HEADER = 'x-video-submission-id';
const SUBMISSION_ID = /^[0-9a-f]{32}$/;

function createExternalVideoSubmissionHandlers(directory) {
  const fileFor = (id) => path.join(directory, `${id}.json`);
  let lastCleanup = 0;

  function read(id) {
    try {
      const record = JSON.parse(fs.readFileSync(fileFor(id), 'utf8'));
      return Date.now() - record.createdAt < SUBMISSION_LIFETIME_MS ? record : null;
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  function cleanupExpired() {
    const now = Date.now();
    if (now - lastCleanup < 30 * 60 * 1000) return;
    lastCleanup = now;
    fs.promises.readdir(directory).then(async (names) => {
      await Promise.allSettled(names.filter((name) => /^[0-9a-f]{32}\.json$/.test(name)).map(async (name) => {
        const file = path.join(directory, name);
        const { mtimeMs } = await fs.promises.stat(file);
        if (now - mtimeMs >= SUBMISSION_LIFETIME_MS) await fs.promises.unlink(file);
      }));
    }).catch((error) => console.warn('清理过期视频回执失败', error.message));
  }

  function write(id, record) {
    const file = fileFor(id);
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, JSON.stringify(record), { flag: 'wx' });
      fs.renameSync(temporary, file);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
  }

  function rememberExternalVideoSubmission(req, res, next) {
    const id = req.get(SUBMISSION_HEADER)?.toLowerCase();
    if (!id) return next();
    if (!SUBMISSION_ID.test(id)) return res.status(400).json({ success: false, error: '视频提交编号无效。' });
    const createdAt = Date.now();
    try {
      if (read(id)) return res.status(409).json({ success: false, error: '这笔视频任务已发起提交，请查询原提交结果。' });
      fs.mkdirSync(directory, { recursive: true });
      write(id, { createdAt, receipt: { state: 'pending' } });
      cleanupExpired();
    } catch (error) {
      console.error('初始化视频提交回执失败', error.message);
      return res.status(503).json({ success: false, error: '无法保存视频提交回执，请检查数据目录后重试。' });
    }
    const sendJson = res.json.bind(res);

    // The provider can finish submitting after the original page has disconnected.
    res.json = (body) => {
      let receipt;
      if (body?.success) {
        const data = body.data || {};
        const videoUrls = Array.isArray(data.videoUrls) ? data.videoUrls.filter((url) => typeof url === 'string' && url).slice(0, 1) : [];
        const remoteVideoUrls = Array.isArray(data.remoteVideoUrls) ? data.remoteVideoUrls.slice(0, 1) : undefined;
        const taskId = typeof data.taskId === 'string' ? data.taskId : '';
        if (taskId || videoUrls.length) {
          receipt = {
            state: 'accepted',
            data: { taskId, videoUrls, remoteVideoUrls, lastFrameUrl: typeof data.lastFrameUrl === 'string' ? data.lastFrameUrl : undefined },
          };
        } else {
          receipt = { state: 'failed', error: '平台没有返回任务号或视频结果。' };
        }
      } else {
        receipt = { state: 'failed', error: typeof body?.error === 'string' ? body.error : '视频提交失败。' };
      }
      try {
        if (read(id)?.createdAt === createdAt) write(id, { createdAt, receipt });
      } catch (error) {
        console.error('保存视频提交回执失败', error.message);
      }
      return sendJson(body);
    };
    return next();
  }

  function getExternalVideoSubmission(req, res) {
    res.set('Cache-Control', 'no-store');
    const id = req.get(SUBMISSION_HEADER)?.toLowerCase();
    try {
      const record = id && SUBMISSION_ID.test(id) ? read(id) : null;
      if (!record) return res.status(404).json({ success: false, error: '未找到这笔视频提交的回执。' });
      return res.json({ success: true, data: record.receipt });
    } catch (error) {
      console.error('读取视频提交回执失败', error.message);
      return res.status(503).json({ success: false, error: '暂时无法读取视频提交回执。' });
    }
  }

  return { rememberExternalVideoSubmission, getExternalVideoSubmission };
}

module.exports = {
  ...createExternalVideoSubmissionHandlers(path.join(config.DATA_DIR, 'video-submissions')),
  createExternalVideoSubmissionHandlers,
};
