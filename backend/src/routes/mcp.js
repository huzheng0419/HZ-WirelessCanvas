const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { setTimeout: delay } = require('node:timers/promises');
const config = require('../config');
const { getAgentCliStatus, requestAgentCli, connectCodexCli, loginCodexCli, loginDoubaoCli, loginWorkbuddyCli, requestCodexImage, requestDoubaoImage, requestAntigravityImage } = require('../utils/agentCli');
const { localAssetTool, runLocalAssetTool } = require('../utils/agentLocalAssets');

const router = express.Router();
const TOOL_NAMES = [
  'canvas_list',
  'canvas_get',
  'canvas_create',
  'canvas_update',
  'canvas_rename',
  'canvas_auto_save',
  'canvas_delete',
  'canvas_execute_commands',
  'canvas_command_status',
  'canvas_run_all',
  'canvas_run_node',
  'canvas_cancel_run',
  'canvas_import_media',
  'canvas_prepare_video',
  'canvas_find_nodes',
  'canvas_bind_materials',
  'canvas_set_mentions',
  'canvas_wait_task',
  'canvas_get_outputs',
  'canvas_validate_workflow',
  'canvas_prepare_image',
  'canvas_apply_template',
  'canvas_tidy_layout',
  'provider_list',
  'image_generate',
  'video_submit',
  'video_generate',
  'video_query',
];

const commandQueue = [];
const commandRecords = new Map();
const COMMAND_TTL_MS = 30 * 60 * 1000;
const COMMAND_CLAIM_MS = 10000;

function releaseClaim(record) {
  record.status = 'queued';
  delete record.claimToken;
  delete record.claimExpiresAt;
  record.updatedAt = Date.now();
}

function cleanupCommands() {
  const cutoff = Date.now() - COMMAND_TTL_MS;
  for (const [id, record] of commandRecords) {
    if (record.createdAt < cutoff) commandRecords.delete(id);
    else if (record.status === 'claimed' && record.claimExpiresAt <= Date.now()) releaseClaim(record);
  }
  while (commandQueue.length > 0 && !commandRecords.has(commandQueue[0].id)) commandQueue.shift();
}

function newCommandId() {
  return `mcp-command-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function resolveMcpServerPath() {
  const resourceRoot = String(process.env.T8PC_RES || '').trim();
  if (resourceRoot) return path.join(resourceRoot, 'tools', 'mcp-canvas', 'server.cjs');
  return path.resolve(__dirname, '..', '..', '..', 'tools', 'mcp-canvas', 'server.cjs');
}

function queueCommands(canvasId, commands) {
  cleanupCommands();
  const record = {
    id: newCommandId(), canvasId, commands, status: 'queued',
    createdAt: Date.now(), updatedAt: Date.now(), result: null,
  };
  commandRecords.set(record.id, record);
  commandQueue.push(record);
  return record;
}

router.get('/agent/tools', (req, res) => {
  try {
    const { agentTools } = require(resolveMcpServerPath());
    const tools = isLocalAgentRequest(req) ? [...agentTools, localAssetTool] : agentTools;
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, tools });
  } catch (error) {
    res.status(503).json({ success: false, error: error.message });
  }
});

function isLocalAgentRequest(req) {
  const loopback = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '::ffff:127.0.0.1']);
  const localUrl = (value) => {
    if (!value) return true;
    try {
      const url = new URL(value);
      return ['http:', 'https:'].includes(url.protocol) && loopback.has(url.hostname);
    } catch { return false; }
  };
  const forwarded = req.get('x-forwarded-for')?.split(',').map((address) => address.trim()) || [];
  return loopback.has(req.socket.remoteAddress) && forwarded.every((address) => loopback.has(address))
    && localUrl(req.get('origin')) && localUrl(req.get('referer'));
}

function localAgentCliOnly(req, res, next) {
  if (!isLocalAgentRequest(req)) {
    return res.status(403).json({ success: false, error: 'Agent CLI 仅可从本机画布调用' });
  }
  res.set('Cache-Control', 'no-store');
  return next();
}

async function replyAgentCli(res, operation, stream = false) {
  const controller = new AbortController();
  const abort = () => { if (!res.writableFinished) controller.abort(); };
  res.once('close', abort);
  const send = (event) => {
    if (controller.signal.aborted) return;
    if (!res.headersSent) res.type('application/x-ndjson');
    res.write(`${JSON.stringify(event)}\n`);
  };
  try {
    const data = await operation(
      controller.signal,
      stream ? (phase) => send({ type: 'progress', phase }) : undefined,
      stream ? (content) => send({ type: 'reasoning', content }) : undefined,
    );
    if (controller.signal.aborted) return;
    if (stream) send({ type: 'result', content: data.content });
    else res.json({ success: true, data });
  } catch (error) {
    if (controller.signal.aborted) return;
    if (res.headersSent) send({ type: 'error', message: error.message, ...(error.status === 401 && { loginRequired: true }) });
    else res.status(error.status || 500).json({ success: false, error: error.message });
  } finally {
    res.off('close', abort);
    if (stream && !controller.signal.aborted && !res.writableEnded) res.end();
  }
}

router.get('/agent/cli/status', localAgentCliOnly, (req, res) => (
  replyAgentCli(res, (signal) => getAgentCliStatus(req.query.runtime, signal))
));

router.post('/agent/cli/turn', localAgentCliOnly, (req, res) => (
  replyAgentCli(res, async (signal, onProgress, onReasoning) => ({
    content: await requestAgentCli(req.body?.runtime, req.body?.messages, signal, {
      doubaoConversationId: req.body?.doubaoConversationId,
      currentMessageIndex: req.body?.currentMessageIndex,
      onProgress,
      onReasoning: req.body?.includeReasoning === true ? onReasoning : undefined,
    }),
  }), req.get('accept') === 'application/x-ndjson')
));

router.post('/agent/cli/codex/image', localAgentCliOnly, (req, res) => (
  replyAgentCli(res, (signal) => requestCodexImage(req.body, signal))
));

router.post('/agent/cli/doubao/image', localAgentCliOnly, (req, res) => (
  replyAgentCli(res, (signal) => requestDoubaoImage(req.body, signal))
));

router.post('/agent/cli/antigravity/image', localAgentCliOnly, (req, res) => (
  replyAgentCli(res, (signal) => requestAntigravityImage(req.body, signal))
));

function isLocalCliAction(req) {
  return req.is('application/json') && req.get('sec-fetch-site') === 'same-origin';
}

function allowLocalCliLoginChanges(req, res, next) {
  const switchAccount = req.body?.switchAccount === true;
  if ((switchAccount || req.body?.installIfMissing === true) && !isLocalCliAction(req)) {
    return res.status(403).json({ success: false, error: switchAccount ? '请从本机画布的 Agent 面板切换账号。' : '请从本机画布的登录入口准备 CLI。' });
  }
  return next();
}

router.post('/agent/cli/codex/connect', localAgentCliOnly, (req, res) => {
  if (!isLocalCliAction(req)) {
    return res.status(403).json({ success: false, error: '请从本机画布的 Agent 面板连接 Codex。' });
  }
  return replyAgentCli(res, connectCodexCli);
});

async function replyCliBrowserLogin(res, login, defaultError) {
  const controller = new AbortController();
  const abort = () => { if (!res.writableFinished) controller.abort(); };
  res.once('close', abort);
  const send = (event) => {
    if (controller.signal.aborted) return;
    if (!res.headersSent) res.type('application/x-ndjson');
    res.write(`${JSON.stringify(event)}\n`);
  };
  try {
    const status = await login(controller.signal, {
      onUrl: (url) => send({ type: 'url', url }),
      onSetup: (message) => send({ type: 'setup', message }),
    });
    send({ type: 'signed-in', status });
  } catch (error) {
    if (controller.signal.aborted) return;
    const message = error.status ? error.message : defaultError;
    if (res.headersSent) send({ type: 'error', message });
    else res.status(error.status || 500).json({ success: false, error: message });
  } finally {
    res.off('close', abort);
    if (!controller.signal.aborted && !res.writableEnded) res.end();
  }
}

router.post('/agent/cli/codex/login', localAgentCliOnly, allowLocalCliLoginChanges, (req, res) => {
  const options = { installIfMissing: req.body?.installIfMissing === true, switchAccount: req.body?.switchAccount === true };
  if (req.get('accept') !== 'application/x-ndjson') return replyAgentCli(res, (signal) => loginCodexCli(signal, options));
  return replyCliBrowserLogin(res, (signal, callbacks) => loginCodexCli(signal, { ...options, ...callbacks }), 'Codex 登录未完成，请重试。');
});

router.post('/agent/cli/workbuddy/login', localAgentCliOnly, allowLocalCliLoginChanges, (req, res) => (
  replyCliBrowserLogin(res, (signal, { onUrl, onSetup }) => loginWorkbuddyCli(signal, onUrl, {
    installIfMissing: req.body?.installIfMissing === true,
    switchAccount: req.body?.switchAccount === true,
    onSetup,
  }), 'WorkBuddy 登录未完成，请重试。')
));

router.post('/agent/cli/doubao/login', localAgentCliOnly, allowLocalCliLoginChanges, async (req, res) => {
  const controller = new AbortController();
  const abort = () => { if (!res.writableFinished) controller.abort(); };
  res.once('close', abort);
  res.type('application/x-ndjson').flushHeaders();
  const send = (event) => {
    if (!controller.signal.aborted) res.write(`${JSON.stringify(event)}\n`);
  };
  try {
    await loginDoubaoCli(controller.signal, (image) => send({ type: 'qr', image }), {
      installIfMissing: req.body?.installIfMissing === true,
      switchAccount: req.body?.switchAccount === true,
      onSetup: (message) => send({ type: 'setup', message }),
    });
    send({ type: 'signed-in' });
  } catch (error) {
    send({ type: 'error', message: error.message });
  } finally {
    res.off('close', abort);
    if (!controller.signal.aborted) res.end();
  }
});

router.use('/agent/cli', (_req, res) => {
  res.status(404).json({ success: false, code: 'cli_route_not_found', error: '画布后端没有这个 CLI 接口，请检查画布版本。' });
});

function agentCommandReceipt(record) {
  const { id, canvasId, status, createdAt, updatedAt, result, continuationIncomplete } = record;
  return { success: true, data: {
    id, canvasId, status, createdAt, updatedAt, result,
    ...(continuationIncomplete && { continuationIncomplete }),
  } };
}

router.post('/agent/call', async (req, res) => {
  const controller = new AbortController();
  const pending = new Set();
  let lastObservedWrite;
  const sendResult = (result) => {
    const safeResult = JSON.parse(JSON.stringify(result, (key, value) =>
      /api[-_]?key|access[-_]?token|refresh[-_]?token|secret|password|authorization/i.test(key) ? '[redacted]' : value));
    return res.json({ success: true, result: safeResult });
  };
  const pendingContinuation = (toolResult) => {
    if (!pending.size) return null;
    const record = commandRecords.get([...pending].at(-1));
    if (!record || (toolResult?.data?.id === record.id && toolResult.data.timedOut === true)) return null;
    record.continuationIncomplete = true;
    return {
      success: true,
      data: {
        id: record.id,
        status: record.status,
        timedOut: true,
        continuationIncomplete: true,
        message: '用 canvas_command_status 核对原命令。回执仅对应已入队的步骤，继续前请读取并核对已有改动。',
      },
    };
  };
  const onClose = () => {
    if (res.writableFinished) return;
    controller.abort();
    for (const id of pending) {
      const record = commandRecords.get(id);
      if (record?.status === 'queued' || record?.status === 'claimed') record.status = 'cancelled';
    }
  };
  res.on('close', onClose);
  try {
    const { name, arguments: rawArgs, canvasId, approved } = req.body || {};
    const localAssetCall = name === localAssetTool.name;
    if (localAssetCall && !isLocalAgentRequest(req)) {
      return res.status(403).json({ success: false, error: '读取人物素材目录仅可从本机画布调用。' });
    }
    const mcp = require(resolveMcpServerPath());
    const transport = async (apiPath, options = {}, timeoutMs = 30000, canvasRead) => {
      controller.signal.throwIfAborted();
      if (apiPath === `/canvas/${encodeURIComponent(canvasId)}` && !options.method) {
        // Read the open editor, not its last autosaved copy.
        const record = queueCommands(canvasId, [{ action: 'read_canvas', ...canvasRead }]);
        pending.add(record.id);
        try {
          const deadline = Date.now() + 15000;
          while (record.status === 'queued' || record.status === 'claimed' || record.status === 'running') {
            if (Date.now() > deadline) throw new Error('当前画布未响应，请保持画布窗口打开');
            await delay(100, undefined, { signal: controller.signal });
          }
          const result = record.result?.[0];
          if (!result?.ok) throw new Error(result?.message || '读取当前画布失败');
          return { success: true, data: result.data };
        } finally {
          pending.delete(record.id);
          commandRecords.delete(record.id);
          const index = commandQueue.indexOf(record);
          if (index >= 0) commandQueue.splice(index, 1);
        }
      }
      if (apiPath === '/mcp/commands' && options.method === 'POST') {
        const body = JSON.parse(options.body);
        if (body.canvasId !== canvasId) throw new Error('目标画布不匹配');
        const record = queueCommands(canvasId, body.commands);
        pending.add(record.id);
        return { success: true, data: { id: record.id, status: record.status } };
      }
      if (apiPath.startsWith('/mcp/commands/') && !options.method) {
        const record = commandRecords.get(decodeURIComponent(apiPath.slice('/mcp/commands/'.length)));
        if (!record || record.canvasId !== canvasId) throw new Error('命令不存在或已过期');
        if (['completed', 'failed', 'cancelled'].includes(record.status) && pending.delete(record.id)) {
          lastObservedWrite = record;
        }
        return agentCommandReceipt(record);
      }
      const response = await fetch(`http://127.0.0.1:${config.PORT}/api${apiPath}`, {
        ...options,
        headers: { 'Content-Type': 'application/json', ...options.headers },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(Math.max(1000, timeoutMs))]),
      });
      const result = await response.json();
      if (!response.ok || result.success === false) throw new Error(result.error || `HTTP ${response.status}`);
      return result;
    };
    const toolResult = localAssetCall
      ? await runLocalAssetTool({
          args: rawArgs, canvasId, approved, signal: controller.signal,
          importItems: async (items) => {
            await transport(`/canvas/${encodeURIComponent(canvasId)}`, {}, 15000, { materialsOnly: true });
            const uploaded = await transport('/mcp/import-media', {
              method: 'POST', body: JSON.stringify({ items }),
            }, 120000);
            return mcp.callToolWithTransport('canvas_execute_commands', {
              canvasId, commands: [{ action: 'import_media', items: uploaded.data.items }],
            }, transport);
          },
        })
      : await mcp.callToolWithTransport(name, mcp.prepareAgentToolCall(name, rawArgs, canvasId, approved), transport);
    sendResult(pendingContinuation(toolResult) || toolResult);
  } catch (error) {
    if (!controller.signal.aborted && !res.headersSent) {
      const continuation = pendingContinuation();
      if (continuation) return sendResult(continuation);
      const items = lastObservedWrite?.result;
      if (Array.isArray(items) && items.some((item) => item?.data?.canvasSave?.status === 'unconfirmed')) {
        return sendResult(agentCommandReceipt(lastObservedWrite));
      }
      res.status(error.code === 'CONFIRMATION_REQUIRED' ? 409 : 400).json({
        success: false, code: error.code, error: error.message,
        ...(error.localAssetConfirmation && { localAssetConfirmation: error.localAssetConfirmation }),
      });
    }
  } finally {
    res.off('close', onClose);
  }
});

router.get('/info', (_req, res) => {
  const apiBaseUrl = `http://127.0.0.1:${config.PORT}/api`;
  const serverPath = resolveMcpServerPath();
  const packaged = config.IS_PACKAGED;
  const commandName = packaged ? process.execPath : 'node';
  const commandArgs = [serverPath];
  const commandEnv = { CANVAS_API_BASE_URL: apiBaseUrl };
  if (packaged) commandEnv.ELECTRON_RUN_AS_NODE = '1';
  const clientConfig = {
    mcpServers: {
      'hz-wireless-canvas': {
        command: commandName,
        args: commandArgs,
        env: commandEnv,
      },
    },
  };

  const command = packaged
    ? process.platform === 'win32'
      ? `$env:ELECTRON_RUN_AS_NODE="1"; & "${commandName}" "${serverPath}"`
      : `ELECTRON_RUN_AS_NODE=1 "${commandName}" "${serverPath}"`
    : `node "${serverPath}"`;

  res.json({
    success: true,
    available: fs.existsSync(serverPath),
    packaged,
    apiBaseUrl,
    serverPath,
    command,
    commandName,
    commandArgs,
    commandEnv,
    configText: JSON.stringify(clientConfig, null, 2),
    tools: TOOL_NAMES,
  });
});

router.post('/import-media', async (req, res) => {
  try {
    const input = Array.isArray(req.body?.items) ? req.body.items : [];
    if (input.length === 0 || input.length > 50) {
      return res.status(400).json({ success: false, error: 'items 数量必须在 1 到 50 之间' });
    }
    const mimeExt = {
      'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif',
      'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov',
      'audio/mpeg': '.mp3', 'audio/wav': '.wav', 'audio/ogg': '.ogg', 'audio/mp4': '.m4a',
    };
    const items = [];
    for (const item of input) {
      const encoded = typeof item?.dataBase64 === 'string' ? item.dataBase64 : '';
      if (!encoded) throw new Error('素材缺少 dataBase64');
      const buffer = Buffer.from(encoded, 'base64');
      if (!buffer.length || buffer.length > config.MAX_FILE_SIZE) throw new Error(`素材超过上传上限 ${config.MAX_FILE_SIZE} 字节`);
      const mime = String(item.mime || '').toLowerCase();
      const kind = ['image', 'video', 'audio'].includes(item.kind) ? item.kind : 'image';
      const ext = mimeExt[mime] || (kind === 'video' ? '.mp4' : kind === 'audio' ? '.wav' : '.png');
      const stem = String(item.name || `mcp-${Date.now()}`).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'mcp-media';
      const filename = `mcp_${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${path.basename(stem, path.extname(stem))}${ext}`;
      await fs.promises.writeFile(path.join(config.INPUT_DIR, filename), buffer);
      items.push({
        kind,
        url: `/files/input/${filename}`,
        name: String(item.name || filename),
        size: buffer.length,
        mime: mime || undefined,
      });
    }
    return res.json({ success: true, data: { items } });
  } catch (error) {
    return res.status(400).json({ success: false, error: error?.message || String(error) });
  }
});

router.post('/commands', (req, res) => {
  const commands = Array.isArray(req.body?.commands) ? req.body.commands.slice(0, 100) : [];
  if (commands.length === 0) return res.status(400).json({ success: false, error: 'commands 必须是非空数组' });
  if (commands.some((command) => !command || typeof command !== 'object' || typeof command.action !== 'string')) {
    return res.status(400).json({ success: false, error: 'commands 中包含无效命令' });
  }
  const canvasId = typeof req.body.canvasId === 'string' ? req.body.canvasId.trim() : '';
  const record = queueCommands(canvasId, commands);
  res.json({ success: true, data: { id: record.id, status: record.status, canvasId, commandCount: commands.length } });
});

router.get('/commands/next', (req, res) => {
  cleanupCommands();
  res.set('Cache-Control', 'no-store');
  const canvasId = typeof req.query.canvasId === 'string' ? req.query.canvasId.trim() : '';
  const record = commandQueue.find((item) => item.status === 'queued' && (!item.canvasId || item.canvasId === canvasId));
  if (!record) return res.json({ success: true, data: null });
  if (req.query.claim === '1') {
    record.status = 'claimed';
    record.claimToken = crypto.randomUUID();
    record.claimExpiresAt = Date.now() + COMMAND_CLAIM_MS;
  } else {
    record.status = 'running';
  }
  record.updatedAt = Date.now();
  res.json({
    success: true,
    data: { id: record.id, canvasId: record.canvasId, commands: record.commands, status: record.status, claimToken: record.claimToken },
  });
});

router.post('/commands/:id/start', (req, res) => {
  cleanupCommands();
  const record = commandRecords.get(req.params.id);
  if (!record || !record.claimToken || record.claimToken !== req.body?.claimToken
    || !['claimed', 'running'].includes(record.status)) {
    return res.status(409).json({ success: false, error: '命令已重新排队或已结束' });
  }
  record.status = 'running';
  record.updatedAt = Date.now();
  return res.json({ success: true });
});

router.post('/commands/:id/release', (req, res) => {
  cleanupCommands();
  const record = commandRecords.get(req.params.id);
  if (!record || !record.claimToken || record.claimToken !== req.body?.claimToken
    || !['claimed', 'running'].includes(record.status)) {
    return res.status(409).json({ success: false, error: '命令领取状态已变化' });
  }
  releaseClaim(record);
  return res.json({ success: true });
});

router.get('/commands/:id', (req, res) => {
  cleanupCommands();
  const record = commandRecords.get(String(req.params.id || ''));
  if (!record) return res.status(404).json({ success: false, error: 'MCP 命令不存在或已过期' });
  res.json({
    success: true,
    data: {
      id: record.id,
      canvasId: record.canvasId,
      commands: record.commands,
      status: record.status,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      result: record.result,
    },
  });
});

router.post('/commands/:id/result', (req, res) => {
  cleanupCommands();
  const record = commandRecords.get(String(req.params.id || ''));
  if (!record) return res.status(404).json({ success: false, error: 'MCP 命令不存在或已过期' });
  if (record.claimToken !== req.body?.claimToken) {
    return res.status(409).json({ success: false, error: '命令领取状态已变化' });
  }
  if (record.status === 'completed' || record.status === 'failed') {
    return res.json({ success: true, data: { id: record.id, status: record.status, result: record.result } });
  }
  if (record.status !== 'running') return res.status(409).json({ success: false, error: '命令尚未执行' });
  record.status = req.body?.ok === false ? 'failed' : 'completed';
  record.result = req.body?.result ?? req.body ?? null;
  record.updatedAt = Date.now();
  res.json({ success: true, data: { id: record.id, status: record.status, result: record.result } });
});

module.exports = router;

