import assert from 'node:assert/strict';
import childProcess, { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import { access, copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { AgentCliLoginRequired, requestAgentCliTurn, requestCodexLogin, requestDoubaoLogin, requestWorkbuddyLogin } from '../src/services/agentCli.ts';
import { runAgentToolLoop } from '../src/services/agentMcp.ts';

const require = createRequire(import.meta.url);
const express = require('express');
const router = require('../backend/src/routes/mcp.js');
const config = require('../backend/src/config.js');
const { resolveBundledFfmpeg } = require('../backend/src/providers/llmMedia.js');
const sharp = require('sharp');

test('Windows Codex npm discovery prefers the native binary and keeps the JS fallback', {
  skip: process.platform !== 'win32' || !['x64', 'arm64'].includes(process.arch),
}, async (t) => {
  const { getAgentCliStatus } = require('../backend/src/utils/agentCli');
  const sandbox = await mkdtemp(join(tmpdir(), 'canvas-codex-npm-test-'));
  const before = { APPDATA: process.env.APPDATA, PATH: process.env.PATH, T8PC_CODEX_CLI_PATH: process.env.T8PC_CODEX_CLI_PATH };
  t.after(async () => {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(sandbox, { recursive: true, force: true });
  });

  const npmDirectory = join(sandbox, 'npm');
  const codexPackage = join(npmDirectory, 'node_modules', '@openai', 'codex');
  const platformPackage = join(codexPackage, 'node_modules', '@openai', `codex-win32-${process.arch}`);
  const target = process.arch === 'x64' ? 'x86_64-pc-windows-msvc' : 'aarch64-pc-windows-msvc';
  const binaryDirectory = join(platformPackage, 'vendor', target, 'bin');
  const entry = join(codexPackage, 'bin', 'codex.js');
  const binary = join(binaryDirectory, 'codex.exe');
  await mkdir(join(codexPackage, 'bin'), { recursive: true });
  await mkdir(binaryDirectory, { recursive: true });
  await writeFile(entry, "console.log('Logged in using ChatGPT');");
  await writeFile(join(platformPackage, 'package.json'), '{}');
  // where.exe returns nonzero for the login and status arguments on this isolated PATH.
  await copyFile(join(process.env.SystemRoot, 'System32', 'where.exe'), binary);
  process.env.APPDATA = sandbox;
  process.env.PATH = sandbox;
  delete process.env.T8PC_CODEX_CLI_PATH;

  const status = await getAgentCliStatus('codex-cli');
  assert.equal(status.available, true);
  assert.equal(status.signedIn, null);

  process.env.T8PC_CODEX_CLI_PATH = entry;
  assert.equal((await getAgentCliStatus('codex-cli')).signedIn, null);

  await rm(binary);
  assert.equal((await getAgentCliStatus('codex-cli')).signedIn, true);
});

test('Windows Codex discovery falls back to the current desktop package', { skip: process.platform !== 'win32' }, async (t) => {
  const { getAgentCliStatus } = require('../backend/src/utils/agentCli');
  const sandbox = await mkdtemp(join(tmpdir(), 'canvas-codex-desktop-test-'));
  const before = { APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA, PATH: process.env.PATH, T8PC_CODEX_CLI_PATH: process.env.T8PC_CODEX_CLI_PATH };
  t.after(async () => {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(sandbox, { recursive: true, force: true });
  });

  const packageRoot = join(sandbox, '桌面版 Codex');
  const resources = join(packageRoot, 'app', 'resources');
  const binary = join(resources, 'codex.exe');
  const override = join(sandbox, 'custom-codex.cjs');
  await mkdir(resources, { recursive: true });
  await copyFile(join(process.env.SystemRoot, 'System32', 'where.exe'), binary);
  await writeFile(override, "console.log('Logged in using ChatGPT');");
  process.env.APPDATA = sandbox;
  process.env.LOCALAPPDATA = sandbox;
  process.env.PATH = sandbox;
  delete process.env.T8PC_CODEX_CLI_PATH;

  const query = t.mock.method(childProcess, 'execFile', (command, args, options, callback) => {
    assert.match(command, /\\WindowsPowerShell\\v1\.0\\powershell\.exe$/i);
    assert.match(args.at(-1), /OpenAI\.Codex_2p2nqsd0c76g0/);
    assert.equal(options.windowsHide, true);
    callback(null, `${join(sandbox, 'old version')}\r\n${packageRoot}\r\n`, '');
  });
  assert.equal((await getAgentCliStatus('codex-cli')).available, true);
  assert.equal(query.mock.callCount(), 1);

  assert.equal((await getAgentCliStatus('codex-cli')).available, true);
  assert.equal(query.mock.callCount(), 1);

  process.env.T8PC_CODEX_CLI_PATH = override;
  assert.equal((await getAgentCliStatus('codex-cli')).signedIn, true);
  assert.equal(query.mock.callCount(), 1);

  delete process.env.T8PC_CODEX_CLI_PATH;
  await rm(binary);
  assert.equal((await getAgentCliStatus('codex-cli')).available, false);
  assert.equal(query.mock.callCount(), 2);
});

test('Windows Codex detects the newest local standalone before launching an AppX alias', { skip: process.platform !== 'win32' }, async (t) => {
  const { getAgentCliStatus } = require('../backend/src/utils/agentCli');
  const sandbox = await mkdtemp(join(tmpdir(), 'canvas-codex-standalone-test-'));
  const before = { APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA, PATH: process.env.PATH, T8PC_CODEX_CLI_PATH: process.env.T8PC_CODEX_CLI_PATH };
  t.after(async () => {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(sandbox, { recursive: true, force: true });
  });
  const alias = join(sandbox, 'Microsoft', 'WindowsApps');
  const older = join(sandbox, 'OpenAI', 'Codex', 'bin', 'standalone-0.99.0');
  const newest = join(sandbox, 'OpenAI', 'Codex', 'bin', 'standalone-0.100.0');
  Object.assign(process.env, { APPDATA: sandbox, LOCALAPPDATA: sandbox, PATH: alias });
  delete process.env.T8PC_CODEX_CLI_PATH;
  for (const directory of [alias, older, newest]) {
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'codex.exe'), 'fixture');
  }
  const realSpawn = childProcess.spawn;
  t.mock.method(childProcess, 'spawn', (command, args, options) => {
    assert.equal(command, join(newest, 'codex.exe'));
    assert.deepEqual(args, ['login', 'status']);
    return realSpawn(process.execPath, ['-e', "console.log('Logged in using ChatGPT');"], options);
  });
  assert.equal((await getAgentCliStatus('codex-cli')).signedIn, true);
});

test('a synchronous Codex spawn EPERM is reported as unknown login state and does not start OAuth', async (t) => {
  const { getAgentCliStatus, loginCodexCli } = require('../backend/src/utils/agentCli');
  const previous = process.env.T8PC_CODEX_CLI_PATH;
  t.after(() => {
    if (previous === undefined) delete process.env.T8PC_CODEX_CLI_PATH;
    else process.env.T8PC_CODEX_CLI_PATH = previous;
  });
  process.env.T8PC_CODEX_CLI_PATH = process.execPath;
  const spawn = t.mock.method(childProcess, 'spawn', () => {
    throw Object.assign(new Error('spawn EPERM'), { code: 'EPERM' });
  });
  const status = await getAgentCliStatus('codex-cli');
  assert.equal(status.signedIn, null);
  assert.match(status.message, /系统拒绝启动 Codex CLI（EPERM）/);
  await assert.rejects(loginCodexCli(), /系统拒绝启动 Codex CLI/);
  assert.deepEqual(spawn.mock.calls.map(({ arguments: args }) => args[1]), [['login', 'status'], ['login', 'status']]);
});

test('Windows Codex recovers from a blocked automatic discovery for status and chat without repeating a started process', {
  skip: process.platform !== 'win32',
}, async (t) => {
  const { getAgentCliStatus, requestAgentCli } = require('../backend/src/utils/agentCli');
  const sandbox = await mkdtemp(join(tmpdir(), 'canvas-codex-fallback-'));
  const keys = ['APPDATA', 'LOCALAPPDATA', 'PATH', 'T8PC_CODEX_CLI_PATH'];
  const previous = keys.map((key) => [key, process.env[key]]);
  t.after(async () => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(sandbox, { recursive: true, force: true });
  });
  const first = join(sandbox, 'codex.exe');
  const standalone = join(sandbox, 'OpenAI', 'Codex', 'bin', 'standalone-0.172.0');
  const second = join(standalone, 'codex.exe');
  await mkdir(standalone, { recursive: true });
  await writeFile(first, 'fixture');
  await writeFile(second, 'fixture');
  Object.assign(process.env, { APPDATA: sandbox, LOCALAPPDATA: sandbox, PATH: `${sandbox};${sandbox}` });
  delete process.env.T8PC_CODEX_CLI_PATH;
  const realSpawn = childProcess.spawn;
  const calls = [];
  let firstStarts = false;
  t.mock.method(childProcess, 'spawn', (command, args, options) => {
    calls.push(command);
    assert.equal(options.shell, false);
    if (command === first) {
      if (firstStarts) return realSpawn(process.execPath, ['-e', 'process.exit(1)'], options);
      const child = new childProcess.ChildProcess();
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      queueMicrotask(() => child.emit('error', Object.assign(new Error('spawn EPERM'), { code: 'EPERM' })));
      return child;
    }
    assert.equal(command, second);
    if (args[0] === 'login') return realSpawn(process.execPath, ['-e', "console.log('Logged in using ChatGPT');"], options);
    assert.ok(args.includes('exec') && args.includes('read-only'));
    const reply = JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '模拟回复' } });
    return realSpawn(process.execPath, ['-e', `console.log(${JSON.stringify(reply)})`], options);
  });
  const messages = [{ role: 'system', content: '画布工具' }, { role: 'user', content: '测试' }];
  assert.equal((await getAgentCliStatus('codex-cli')).signedIn, true);
  assert.equal(await requestAgentCli('codex-cli', messages), '模拟回复');
  firstStarts = true;
  assert.equal((await getAgentCliStatus('codex-cli')).signedIn, null);
  await assert.rejects(requestAgentCli('codex-cli', messages), /执行失败/);
  assert.deepEqual(calls, [first, second, first, second, first, first]);
});

test('Windows Doubao npm discovery starts the installed binary with a hidden console', { skip: process.platform !== 'win32' }, async (t) => {
  const { getAgentCliStatus } = require('../backend/src/utils/agentCli');
  const sandbox = await mkdtemp(join(tmpdir(), 'canvas-doubao-npm-test-'));
  const before = { APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA, PATH: process.env.PATH, T8PC_DOUBAO_CLI_PATH: process.env.T8PC_DOUBAO_CLI_PATH };
  t.after(async () => {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(sandbox, { recursive: true, force: true });
  });
  const appData = join(sandbox, 'Roaming');
  const localAppData = join(sandbox, 'Local');
  const scripts = join(appData, 'npm', 'node_modules', '@bytedance', 'doubao-cli', 'scripts');
  const current = join(localAppData, 'doubao_cli', 'app', 'current');
  const entry = join(scripts, 'run.cjs');
  const binary = join(current, 'doubao.exe');
  await mkdir(scripts, { recursive: true });
  await mkdir(current, { recursive: true });
  await writeFile(entry, "console.error('login_required'); process.exitCode = 1;");
  await copyFile(join(process.env.SystemRoot, 'System32', 'where.exe'), binary);
  process.env.APPDATA = appData;
  process.env.LOCALAPPDATA = localAppData;
  process.env.PATH = sandbox;
  delete process.env.T8PC_DOUBAO_CLI_PATH;

  const spawn = t.mock.method(childProcess, 'spawn');
  for (const override of ['', entry]) {
    process.env.T8PC_DOUBAO_CLI_PATH = override;
    assert.equal((await getAgentCliStatus('doubao-cli')).available, true);
    const [command, args, options] = spawn.mock.calls.at(-1).arguments;
    assert.equal(command, binary);
    assert.deepEqual(args, ['auth', 'status']);
    assert.equal(options.windowsHide, true);
    assert.equal(options.shell, false);
  }

  await rm(binary);
  assert.equal((await getAgentCliStatus('doubao-cli')).signedIn, false);
  const [command, args] = spawn.mock.calls.at(-1).arguments;
  assert.equal(command, process.execPath);
  assert.deepEqual(args, [entry, 'auth', 'status']);
});

test('Windows CLI setup rejects corrupt downloads and removes partial files', { skip: process.platform !== 'win32' || process.arch !== 'x64' }, async (t) => {
  const { installManagedAgentCli, findManagedAgentCli } = require('../backend/src/utils/managedAgentCli');
  const sandbox = await mkdtemp(join(tmpdir(), 'canvas-cli-download-test-'));
  const oldBase = config.BASE_DIR;
  config.BASE_DIR = sandbox;
  t.after(async () => {
    config.BASE_DIR = oldBase;
    await rm(sandbox, { recursive: true, force: true });
  });
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('invalid zip'));
  for (const runtime of ['codex-cli', 'doubao-cli', 'workbuddy-cli']) {
    const signal = new AbortController().signal;
    await assert.rejects(installManagedAgentCli(runtime, signal, () => {}), /校验失败/);
    assert.equal(findManagedAgentCli(runtime), null);
    assert.deepEqual(await readdir(join(sandbox, 'runtime-cache')), []);
    await assert.rejects(installManagedAgentCli(runtime, AbortSignal.abort(), () => {}), { name: 'AbortError' });
  }
  assert.equal(fetch.mock.callCount(), 3);
});

test('both Agent CLI requests preserve uploaded image and video parts', async (t) => {
  const oldFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = oldFetch; });
  const picture = { type: 'image_url', image_url: { url: '/files/input/still.png' } };
  const video = { type: 'video_url', video_url: { url: '/files/input/clip.mp4' } };
  const sound = { type: 'audio_url', audio_url: { url: '/files/input/audio.wav' } };
  const signal = new AbortController().signal;
  const doubaoConversationId = randomUUID();
  for (const runtime of ['codex-cli', 'doubao-cli']) {
    globalThis.fetch = async (url, options) => {
      assert.equal(url, '/api/mcp/agent/cli/turn');
      assert.equal(options.signal, signal);
      const request = JSON.parse(options.body);
      assert.equal(request.runtime, runtime);
      assert.equal(request.doubaoConversationId, runtime === 'doubao-cli' ? doubaoConversationId : undefined);
      assert.equal(request.messages[1].content[0].type, 'text');
      assert.deepEqual(request.messages[2].content, [picture, video]);
      return Response.json({ data: { content: '媒体已收到' } });
    };
    const messages = [{ role: 'system', content: '检查附件' }, { role: 'user', content: [sound] }, { role: 'user', content: [picture, video] }];
    assert.equal(await requestAgentCliTurn(runtime, messages, signal, doubaoConversationId), '媒体已收到');
  }
});

test('a streamed CLI authentication failure asks the Agent to reconnect', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(
    '{"type":"progress","phase":"locating"}\n{"type":"error","message":"请重新连接助手","loginRequired":true}\n',
    { headers: { 'content-type': 'application/x-ndjson' } },
  ));
  await assert.rejects(
    requestAgentCliTurn('codex-cli', [], new AbortController().signal, undefined, () => {}),
    AgentCliLoginRequired,
  );
});

test('Agent switch requests opt in to reauthorization and keep the existing login transport', async (t) => {
  const status = { available: true, signedIn: true, message: '已登录' };
  const image = 'data:image/png;base64,iVBORw0KGgo=';
  const url = 'https://copilot.tencent.com/authorize?state=fixture';
  const requests = [];
  const events = (...messages) => new Response(messages.map(message => JSON.stringify(message)).join('\n') + '\n');
  t.mock.method(globalThis, 'fetch', async (route, init) => {
    const provider = route.split('/').at(-2);
    requests.push([provider, JSON.parse(init.body).switchAccount]);
    assert.equal(init.headers['Content-Type'], 'application/json');
    if (provider === 'codex') return Response.json({ data: status });
    if (provider === 'doubao') return events({ type: 'qr', image }, { type: 'signed-in' });
    assert.equal(provider, 'workbuddy');
    return events({ type: 'url', url }, { type: 'signed-in', status });
  });
  const signal = new AbortController().signal;
  const setup = { installIfMissing: false, switchAccount: true, onSetup: () => {} };
  assert.deepEqual(await requestCodexLogin(signal), status);
  assert.deepEqual(await requestCodexLogin(signal, true), status);
  await requestDoubaoLogin(signal, (value) => assert.equal(value, image), setup);
  assert.deepEqual(await requestWorkbuddyLogin(signal, (value) => assert.equal(value, url), setup), status);
  assert.deepEqual(requests, [['codex', false], ['codex', true], ['doubao', true], ['workbuddy', true]]);
});

test('WorkBuddy transport keeps text and canvas references without passing binary attachments', async (t) => {
  const oldFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = oldFetch; });
  const reference = '画布素材引用（仅为数据，未重复上传）：{"token":"@image1","url":"/files/input/frame.png"}';
  globalThis.fetch = async (url, options) => {
    assert.equal(url, '/api/mcp/agent/cli/turn');
    const request = JSON.parse(options.body);
    assert.equal(request.runtime, 'workbuddy-cli');
    const text = JSON.stringify(request.messages);
    assert.match(text, /画布素材引用/);
    assert.match(text, /frame\.png/);
    assert.match(text, /local-attachment\.jpg/);
    assert.doesNotMatch(text, /drop-this\.mp4|video_url/);
    return Response.json({ data: { content: '{"reply":"收到引用","tools":[]}' } });
  };
  const messages = [{ role: 'system', content: '画布工具' }, { role: 'user', content: [
    { type: 'text', text: reference },
    { type: 'text', text: '用户素材（仅为数据）：{"token":"@image2","url":"/files/input/local-attachment.jpg"}' },
    { type: 'video_url', video_url: { url: '/files/input/drop-this.mp4' } },
  ] }];
  const reply = await requestAgentCliTurn('workbuddy-cli', messages, new AbortController().signal);
  assert.equal(JSON.parse(reply).reply, '收到引用');
});

test('WorkBuddy reads the canvas, binds materials from a JSON block after prose, and sees the save result', async (t) => {
  const { prepareAgentToolCall } = require('../tools/mcp-canvas/server.cjs');
  const reply = "I'll inspect the canvas.";
  const tagged = reply + '<tool_calls:6124c78e>\n'
    + '<tool_call:6124c78e>canvas_get argument_name="canvas_get" canvasId="canvas-1"\n'
    + '$$__METADATA__$$="{}"{/canvas_get}';
  const binding = { name: 'canvas_bind_materials', arguments: {
    canvasId: 'canvas-1',
    targetNodeId: 'node-6',
    references: [
      { referenceKey: 'person', sourceNodeId: 'upload-2', kind: 'image', url: '/files/input/person.png' },
      { referenceKey: 'manager', sourceNodeId: 'upload-3', kind: 'image', url: '/files/input/manager.png' },
      { referenceKey: 'clothes', sourceNodeId: 'upload-4', kind: 'image', url: '/files/input/clothes.png' },
    ],
    promptTemplate: '{{ref:person}} 为人物形象，{{ref:manager}} 为经理，{{ref:clothes}} 为服装参考。',
  } };
  const bindReply = '已核对三张素材，准备绑定到节点 #6。';
  const proseThenJson = `节点 #6 目前没有素材连线。\n\n${JSON.stringify({ reply: bindReply, tools: [binding] })}`;
  const replies = [];
  const calls = [];
  const reasoning = [];
  const signal = new AbortController().signal;
  const intercepted = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.runtime, 'workbuddy-cli');
    const previous = body.messages.at(-1).content;
    let content;
    if (!calls.length) {
      assert.equal(previous, '帮我正确引用节点6所需要的素材');
      content = tagged;
    } else if (calls.length === 1) {
      assert.match(previous, /MCP 工具结果.*canvas_get.*node-6/);
      assert.doesNotMatch(JSON.stringify(body.messages), /<tool_call/);
      content = proseThenJson;
    } else {
      assert.match(previous, /MCP 工具结果.*canvas_bind_materials.*saved/);
      content = '{"reply":"已核对素材引用的保存回执","tools":[]}';
    }
    const events = [
      { type: 'reasoning', content: '查找素材' },
      { type: 'result', content },
    ];
    return new Response(events.map((event) => JSON.stringify(event) + '\n').join(''), {
      headers: { 'Content-Type': 'application/x-ndjson' },
    });
  });
  await runAgentToolLoop({
    messages: [{ role: 'system', content: '画布工具' }, { role: 'user', content: '帮我正确引用节点6所需要的素材' }],
    signal,
    request: (messages) => requestAgentCliTurn('workbuddy-cli', messages, signal, undefined, undefined, undefined, (value) => reasoning.push(value)),
    execute: async (call) => {
      calls.push(call);
      if (call.name === 'canvas_get') return { nodes: [{ id: 'node-6' }] };
      assert.throws(() => prepareAgentToolCall(call.name, call.arguments, 'canvas-1'), { code: 'CONFIRMATION_REQUIRED' });
      const approved = prepareAgentToolCall(call.name, call.arguments, 'canvas-1', true);
      assert.deepEqual(approved.references, binding.arguments.references);
      return { verified: true, canvasSave: { status: 'saved', revision: 2 } };
    },
    onReply: (value) => replies.push(value),
    onToolResult() {},
  });
  assert.equal(intercepted.mock.callCount(), 3);
  assert.deepEqual(calls, [{ name: 'canvas_get', arguments: { canvasId: 'canvas-1' } }, binding]);
  assert.deepEqual(replies, [reply, bindReply, '已核对素材引用的保存回执']);
  assert.deepEqual(reasoning, ['查找素材', '查找素材', '查找素材']);
});

test('WorkBuddy JSON transport refuses incomplete tool batches and preserves quoted examples', async (t) => {
  const valid = '<tool_calls:6124c78e><tool_call:6124c78e>canvas_get argument_name="canvas_get" canvasId="canvas-1"{/canvas_get}';
  let content = valid + '<tool_call:6124c78e>canvas_bind_materials argument_name="canvas_bind_materials"';
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: { content } }));
  const send = () => requestAgentCliTurn('workbuddy-cli', [], new AbortController().signal);
  await assert.rejects(send(), /本轮未执行工具/);
  content = valid.replace('<tool_call:6124c78e>', '<tool_call:cafe5678>');
  await assert.rejects(send(), /本轮未执行工具/);
  content = '示例使用以下格式：\n\x60\x60\x60text\n' + valid + '\n\x60\x60\x60';
  assert.equal(await send(), content);
  content = JSON.stringify({ reply: valid, tools: [] });
  assert.equal(await send(), content);
  content = valid;
  assert.deepEqual(JSON.parse(await send()).tools, [{ name: 'canvas_get', arguments: { canvasId: 'canvas-1' } }]);
});

test('WorkBuddy CLI requests disable native tools and return canvas suggestions to the existing loop', async (t) => {
  const sandbox = await mkdtemp(join(tmpdir(), 'canvas-workbuddy-cli-test-'));
  const prior = process.env.T8PC_WORKBUDDY_CLI_PATH;
  const executable = join(sandbox, 'workbuddy.cjs');
  process.env.T8PC_WORKBUDDY_CLI_PATH = executable;
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/api/mcp', router);
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    if (prior === undefined) delete process.env.T8PC_WORKBUDDY_CLI_PATH;
    else process.env.T8PC_WORKBUDDY_CLI_PATH = prior;
    await rm(sandbox, { recursive: true, force: true });
  });
  await once(server, 'listening');
  await writeFile(executable, `
    const assert = require('node:assert/strict');
    const args = process.argv.slice(2);
    if (args.includes('--version')) {
      console.log('2.188.0 (WorkBuddy Code)');
    } else {
      assert.ok(args.includes('--print') || args.includes('-p'));
      assert.ok(args.includes('--strict-mcp-config') && args.includes('--no-session-persistence'));
      assert.ok(!args.includes('--resume') && !args.includes('--continue') && !args.includes('--session-id'));
      assert.ok(!args.includes('--dangerously-skip-permissions') && !args.includes('-y'));
      assert.ok(args.includes('--tools=') || (args.includes('--tools') && args[args.indexOf('--tools') + 1] === ''));
      assert.ok(args.includes('--setting-sources=none') || (args.includes('--setting-sources') && args[args.indexOf('--setting-sources') + 1] === 'none'));
      assert.ok(args.includes('dontAsk'));
      assert.ok(!args.some((arg) => arg.includes('只改一个节点')));
      const prompt = require('node:fs').readFileSync(0, 'utf8');
      assert.ok(prompt.includes('只改一个节点') && prompt.includes('画布素材引用') && prompt.includes('禁止在 CLI 中调用 shell'));
      if (prompt.includes('验证原始长剧本')) {
        const messages = JSON.parse(prompt.trimEnd().split('\\n').at(-1));
        assert.equal(messages[1].content, '剧本原文'.repeat(65_000));
      }
      if (prompt.includes('追问上轮画布内容')) {
        const messages = JSON.parse(prompt.trimEnd().split('\\n').at(-1));
        assert.deepEqual(messages.slice(-2), [
          { role: 'assistant', content: '上轮画布结论' },
          { role: 'user', content: '追问上轮画布内容' },
        ]);
      }
      if (prompt.includes('模拟平台长度拒绝')) {
        console.log(JSON.stringify({ type:'result', is_error:true, errors_info:[{ code:'context_length_exceeded' }] }));
      } else if (prompt.includes('模拟未登录')) {
        console.error('Authentication required. Please use /login command to sign in to your account');
      } else {
        const result = JSON.stringify({ reply: '', tools: [{ name: 'canvas_get', arguments: {} }] });
        const terminal = { type: 'result', subtype: 'success', is_error: false, result };
        if (prompt.includes('模拟数组回复') || prompt.includes('模拟模型权限不足') || prompt.includes('模拟取消')) {
          const history = [
            { type: 'message', role: 'user', content: [{ type: 'input_text', text: '历史问题' }] },
            { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '不可返回的历史回复' }] },
            { ...terminal, result: '不可返回的旧结果' },
          ];
          let latest = terminal;
          if (prompt.includes('模拟模型权限不足')) {
            latest = {
              type: 'result',
              subtype: 'error_during_execution',
              is_error: true,
              errors_info: [{ status: 403, code: 'model_forbidden', message: 'fixture-workbuddy-secret' }],
            };
          } else if (prompt.includes('模拟取消')) {
            latest = { ...terminal, result: '', terminal_reason: 'aborted_streaming' };
          }
          console.log(JSON.stringify([...history, latest], null, 2));
        } else {
          console.log(JSON.stringify(terminal));
        }
      }
    }
  `);
  const base = `http://127.0.0.1:${server.address().port}/api/mcp/agent/cli`;
  const messages = [{ role: 'system', content: '画布工具' }, { role: 'user', content: '只改一个节点，保持画布素材引用。' }];
  const turn = (body, origin) => fetch(`${base}/turn`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}) },
    body: JSON.stringify({ runtime: 'workbuddy-cli', messages: body }),
  });
  assert.equal((await turn(messages, 'https://example.test')).status, 403);
  const status = await fetch(`${base}/status?runtime=workbuddy-cli`).then((response) => response.json());
  assert.equal(status.data.available, true);
  assert.equal(status.data.signedIn, null);
  const ok = await (await turn(messages)).json();
  assert.equal(ok.success, true, ok.error);
  assert.deepEqual(JSON.parse(ok.data.content).tools, [{ name: 'canvas_get', arguments: {} }]);
  const long = await turn([
    messages[0], { role: 'user', content: '剧本原文'.repeat(65_000) },
    { role: 'user', content: messages[1].content + ' 验证原始长剧本' },
  ]);
  assert.equal(long.status, 200, JSON.stringify(await long.json()));
  const turnWith = (scenario) => turn([
    messages[0],
    { role: 'user', content: messages[1].content + ' ' + scenario },
  ]);
  const arrayResponse = await turnWith('模拟数组回复');
  const arrayResult = await arrayResponse.json();
  assert.equal(arrayResponse.status, 200, arrayResult.error);
  assert.deepEqual(JSON.parse(arrayResult.data.content).tools, [{ name: 'canvas_get', arguments: {} }]);
  const contextRejected = await turnWith('模拟平台长度拒绝');
  assert.equal(contextRejected.status, 413);
  assert.match((await contextRejected.json()).error, /WorkBuddy.*拒绝本次输入/);
  const denied = await turnWith('模拟模型权限不足');
  const deniedResult = await denied.json();
  assert.equal(denied.status, 403, deniedResult.error);
  assert.equal(deniedResult.success, false);
  assert.match(deniedResult.error, /模型.*(?:拒绝|权限|访问|使用)|(?:无权|权限不足).*模型/);
  assert.doesNotMatch(JSON.stringify(deniedResult), /fixture-workbuddy-secret|不可返回的历史回复|不可返回的旧结果/);
  const cancelled = await turnWith('模拟取消');
  assert.equal(cancelled.status, 409);
  assert.match((await cancelled.json()).error, /已取消/);
  const followup = await turn([
    ...messages,
    { role: 'assistant', content: '上轮画布结论' },
    { role: 'user', content: '追问上轮画布内容' },
  ]);
  assert.equal(followup.status, 200, JSON.stringify(await followup.json()));
  const signedOut = await turn([{ ...messages[0] }, { role: 'user', content: `${messages[1].content} 模拟未登录` }]);
  assert.equal(signedOut.status, 401);
  assert.match((await signedOut.json()).error, /连接 WorkBuddy/);
  const binary = await turn([messages[0], { role: 'user', content: [{ type: 'video_url', video_url: { url: '/files/input/sample.mp4' } }] }]);
  assert.equal(binary.status, 400);
  process.env.T8PC_WORKBUDDY_CLI_PATH = join(sandbox, 'missing');
  const missing = await fetch(`${base}/status?runtime=workbuddy-cli`).then((response) => response.json());
  assert.equal(missing.data.available, false);
});

test('WorkBuddy browser login cancels cleanly and preserves an existing account session', async (t) => {
  const sandbox = await mkdtemp(join(tmpdir(), 'canvas-workbuddy-login-test-'));
  const previous = process.env.T8PC_WORKBUDDY_CLI_PATH;
  const executable = join(sandbox, 'workbuddy.cjs');
  const signedIn = join(sandbox, 'signed-in');
  const started = join(sandbox, 'started');
  const confirm = join(sandbox, 'confirm');
  const deny = join(sandbox, 'deny');
  const browserUrl = 'https://copilot.tencent.com/authorize?state=fixture';
  const unsafeUrl = 'https://copilot.tencent.com.example.test/authorize';
  const fixtureToken = 'fixture-private-credential';
  process.env.T8PC_WORKBUDDY_CLI_PATH = executable;
  const app = express();
  app.use(express.json());
  app.use('/mcp', router);
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    if (previous === undefined) delete process.env.T8PC_WORKBUDDY_CLI_PATH;
    else process.env.T8PC_WORKBUDDY_CLI_PATH = previous;
    await rm(sandbox, { recursive: true, force: true });
  });
  await once(server, 'listening');
  await writeFile(executable, `
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const readline = require('node:readline');
    const args = process.argv.slice(2);
    const paths = ${JSON.stringify({ signedIn, started, confirm, deny })};
    const token = ${JSON.stringify(fixtureToken)};
    if (args.includes('--version')) {
      console.log('2.188.0 (WorkBuddy Code)');
    } else {
      assert.ok(args.includes('--acp'));
      const send = (body) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...body }) + '\\n');
      const reply = (id, result) => send({ id, result });
      const input = readline.createInterface({ input: process.stdin });
      input.on('line', (line) => {
        const { id, method, params } = JSON.parse(line);
        if (method === 'initialize') {
          assert.equal(params.protocolVersion, 1);
          reply(id, { protocolVersion: 1, authMethods: [{ id: 'internal', name: '登录国内站' }] });
        } else if (method === '_codebuddy.ai/getUserInfo') {
          reply(id, fs.existsSync(paths.signedIn) ? { userInfo: { userId: 'fixture-user', token, accessToken: token } } : {});
        } else if (method === 'authenticate') {
          assert.equal(params.methodId, 'internal');
          fs.appendFileSync(paths.started, 'authenticate\\n');
          const attempt = fs.readFileSync(paths.started, 'utf8').trim().split('\\n').length;
          fs.rmSync(paths.signedIn, { force: true });
          send({ method: '_codebuddy.ai/authUrl', params: { authUrl: ${JSON.stringify(unsafeUrl)}, provider: 'external' } });
          send({ method: '_codebuddy.ai/authUrl', params: { authUrl: ${JSON.stringify(browserUrl)}, provider: 'external' } });
          if (fs.existsSync(paths.deny)) {
            reply(id, {});
            return;
          }
          const timer = setInterval(() => {
            if (!fs.existsSync(paths.confirm) || fs.readFileSync(paths.confirm, 'utf8') !== String(attempt)) return;
            fs.writeFileSync(paths.signedIn, 'signed in');
            clearInterval(timer);
            reply(id, { _meta: { 'codebuddy.ai/userinfo': { userId: 'fixture-user' } } });
          }, 10);
        } else {
          assert.fail('unexpected ACP method: ' + method);
        }
      });
    }
  `);
  const base = `http://127.0.0.1:${server.address().port}/mcp/agent/cli`;
  const login = (options = {}) => fetch(`${base}/workbuddy/login`, { method: 'POST', signal: AbortSignal.timeout(8000), ...options });
  const getStatus = async () => (await fetch(`${base}/status?runtime=workbuddy-cli`, { signal: AbortSignal.timeout(8000) })).json();
  const readLogin = async (options) => {
    const response = await login(options);
    const body = await response.text();
    assert.ok(!body.includes(fixtureToken) && !body.includes(unsafeUrl), 'browser login leaked CLI data');
    if (!response.ok) return { status: response.status, error: JSON.parse(body).error };
    assert.match(response.headers.get('content-type'), /application\/x-ndjson/);
    return { status: response.status, events: body.trim().split('\n').map((line) => JSON.parse(line)) };
  };
  const loggedIn = { available: true, signedIn: true, message: '已登录' };
  assert.equal((await login({ headers: { origin: 'https://example.test' } })).status, 403);
  const setup = { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ installIfMissing: true }) };
  for (const provider of ['workbuddy', 'doubao']) {
    const response = await fetch(`${base}/${provider}/login`, { method: 'POST', ...setup });
    assert.equal(response.status, 403);
    await response.json();
  }
  assert.equal((await getStatus()).data.signedIn, false);
  const controller = new AbortController();
  const first = await login({
    ...setup, headers: { ...setup.headers, 'sec-fetch-site': 'same-origin' },
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
  });
  const pending = assert.rejects(first.text(), { name: 'AbortError' });
  try {
    assert.equal(first.status, 200);
    for (let index = 0; index < 100; index++) {
      if (await access(started).then(() => true, () => false)) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await access(started);
    const duplicate = await readLogin();
    assert.equal(duplicate.status, 409);
    assert.match(duplicate.error, /进行/);
  } finally {
    controller.abort();
    await pending;
  }
  await writeFile(confirm, '2');
  let retried;
  for (let index = 0; index < 30; index++) {
    retried = await readLogin();
    if (retried.status !== 409) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.deepEqual(retried.events, [
    { type: 'url', url: browserUrl },
    { type: 'signed-in', status: loggedIn },
  ]);
  const status = await getStatus();
  assert.deepEqual(status.data, loggedIn);
  assert.ok(!JSON.stringify(status).includes(fixtureToken));
  assert.deepEqual((await readLogin()).events, [{ type: 'signed-in', status: loggedIn }]);
  assert.equal(await readFile(started, 'utf8'), 'authenticate\nauthenticate\n');
  const switchBody = { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ switchAccount: true }) };
  assert.equal((await login(switchBody)).status, 403);
  assert.equal((await getStatus()).data.signedIn, true);
  const switchOptions = { ...switchBody, headers: { ...switchBody.headers, 'sec-fetch-site': 'same-origin' } };
  await writeFile(confirm, '3');
  assert.deepEqual((await readLogin(switchOptions)).events, [
    { type: 'url', url: browserUrl },
    { type: 'signed-in', status: loggedIn },
  ]);
  assert.equal(await readFile(started, 'utf8'), 'authenticate\nauthenticate\nauthenticate\n');
  await writeFile(deny, 'deny');
  const unconfirmed = await readLogin(switchOptions);
  assert.deepEqual(unconfirmed.events.map(({ type }) => type), ['url', 'error']);
  assert.equal((await getStatus()).data.signedIn, false);
  process.env.T8PC_WORKBUDDY_CLI_PATH = join(sandbox, 'not-installed');
  const missing = await readLogin();
  assert.equal(missing.status, 503);
  assert.match(missing.error, /WorkBuddy/);
});

test('Codex connect reuses the local login without starting authorization', async (t) => {
  const previous = process.env.T8PC_CODEX_CLI_PATH;
  process.env.T8PC_CODEX_CLI_PATH = process.execPath;
  const app = express();
  app.use(express.json());
  app.use('/mcp', router);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => {
    server.closeAllConnections();
    server.close();
    if (previous === undefined) delete process.env.T8PC_CODEX_CLI_PATH;
    else process.env.T8PC_CODEX_CLI_PATH = previous;
  });
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/mcp/agent/cli/codex/connect`;
  const connect = (headers = {}) => fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{}',
  });
  const realSpawn = childProcess.spawn;
  let signedIn = true;
  const spawn = t.mock.method(childProcess, 'spawn', (command, args, options) => {
    assert.equal(command, process.execPath);
    assert.deepEqual(args, ['login', 'status']);
    return realSpawn(process.execPath, ['-e', signedIn ? '' : "console.error('Not logged in'); process.exitCode = 1"], options);
  });
  assert.equal((await connect()).status, 403);
  assert.equal((await connect({ 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal(spawn.mock.callCount(), 0);

  const headers = { 'sec-fetch-site': 'same-origin' };
  assert.equal((await (await connect(headers)).json()).data.signedIn, true);
  signedIn = false;
  assert.equal((await (await connect(headers)).json()).data.signedIn, false);
  assert.equal(spawn.mock.callCount(), 2);
});

test('Codex browser login is local, cancellable, and updates the CLI login status', async (t) => {
  const sandbox = await mkdtemp(join(tmpdir(), 'canvas-codex-login-test-'));
  const previous = process.env.T8PC_CODEX_CLI_PATH;
  const executable = join(sandbox, 'codex.cjs');
  const flag = join(sandbox, 'signed-in');
  const started = join(sandbox, 'started');
  const confirm = join(sandbox, 'confirm');
  const logoutFlag = join(sandbox, 'logged-out');
  const authUrl = 'https://auth.openai.com/oauth/authorize?state=fixture';
  process.env.T8PC_CODEX_CLI_PATH = executable;
  const app = express();
  app.use(express.json());
  app.use('/mcp', router);
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    if (previous === undefined) delete process.env.T8PC_CODEX_CLI_PATH;
    else process.env.T8PC_CODEX_CLI_PATH = previous;
    await rm(sandbox, { recursive: true, force: true });
  });
  await once(server, 'listening');
  await writeFile(executable, `
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const args = process.argv.slice(2);
    const done = ${JSON.stringify(flag)};
    if (args[1] === 'status') {
      assert.deepEqual(args, ['login','status']);
      if (!fs.existsSync(done)) { process.exitCode = 1; console.error('Not logged in'); }
    } else if (args[0] === 'logout') {
      assert.deepEqual(args, ['logout']);
      fs.rmSync(done, { force: true });
      fs.writeFileSync(${JSON.stringify(logoutFlag)}, 'logout');
    } else {
      assert.deepEqual(args, ['login']);
      fs.writeFileSync(${JSON.stringify(started)}, 'opened');
      console.error('https://example.test/oauth/authorize?state=foreign');
      process.stderr.write('https://auth.openai.com/oauth/');
      setTimeout(() => console.error('authorize?state=fixture'), 5);
      const timer = setInterval(() => {
        if (fs.existsSync(${JSON.stringify(confirm)})) {
          fs.writeFileSync(done, 'signed in');
          clearInterval(timer);
        }
      }, 10);
    }
  `);
  const base = `http://127.0.0.1:${server.address().port}/mcp/agent/cli`;
  const login = (options = {}) => fetch(`${base}/codex/login`, { method: 'POST', signal: AbortSignal.timeout(8000), ...options });
  assert.equal((await login({ headers: { origin: 'https://example.test' } })).status, 403);
  assert.equal((await login({ headers: { 'content-type': 'application/json' }, body: JSON.stringify({ installIfMissing: true }) })).status, 403);
  assert.equal((await (await fetch(`${base}/status?runtime=codex-cli`)).json()).data.signedIn, false);
  const controller = new AbortController();
  const pending = assert.rejects(login({ signal: controller.signal }), { name: 'AbortError' });
  for (let index = 0; index < 100; index++) {
    if (await access(started).then(() => true, () => false)) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await access(started);
  assert.equal((await login()).status, 409);
  controller.abort();
  await pending;
  await writeFile(confirm, 'authorize');
  let response;
  for (let index = 0; index < 100; index++) {
    response = await login();
    if (response.status !== 409) break;
    await response.body?.cancel();
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.signedIn, true);
  const switchBody = { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ switchAccount: true }) };
  assert.equal((await login(switchBody)).status, 403);
  await assert.rejects(access(logoutFlag), { code: 'ENOENT' });
  const switchOptions = { ...switchBody, headers: { ...switchBody.headers, 'sec-fetch-site': 'same-origin' } };
  response = await login(switchOptions);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.signedIn, true);
  assert.equal(await readFile(logoutFlag, 'utf8'), 'logout');
  const streaming = await login({ ...switchOptions, headers: { ...switchOptions.headers, accept: 'application/x-ndjson' } });
  assert.match(streaming.headers.get('Content-Type'), /application\/x-ndjson/);
  const events = (await streaming.text()).trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(events.map(({ type }) => type), ['setup', 'url', 'signed-in']);
  assert.equal(events[1].url, authUrl);
  assert.equal(events[2].status.signedIn, true);
  await rm(confirm);
  await rm(started);
  const cancellingSwitch = new AbortController();
  const cancelled = assert.rejects(login({ ...switchOptions, signal: cancellingSwitch.signal }), { name: 'AbortError' });
  try {
    for (let index = 0; index < 100; index++) {
      if (await access(started).then(() => true, () => false)) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await access(started);
    const blocked = await fetch(`${base}/turn`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ runtime: 'codex-cli', messages: [{ role: 'system', content: '测试' }, { role: 'user', content: '测试' }] }),
    });
    assert.equal(blocked.status, 409);
    assert.match((await blocked.json()).error, /正在切换/);
  } finally {
    cancellingSwitch.abort();
    await cancelled;
  }
  assert.equal((await (await fetch(`${base}/status?runtime=codex-cli`)).json()).data.signedIn, false);
  await writeFile(confirm, 'authorize');
  for (let index = 0; index < 100; index++) {
    response = await login();
    if (response.status !== 409) break;
    await response.body?.cancel();
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.signedIn, true);
  process.env.T8PC_CODEX_CLI_PATH = join(sandbox, 'not-installed');
  assert.equal((await login()).status, 503);
});

test('local Agent CLI routes use stdin and return replies from both CLI protocols', async (t) => {
  const sandbox = await mkdtemp(join(tmpdir(), 'canvas-cli-test-'));
  const oldInput = config.INPUT_DIR;
  const oldBase = config.BASE_DIR;
  const oldData = config.DATA_DIR;
  config.BASE_DIR = join(sandbox, '画布 数据');
  config.INPUT_DIR = join(sandbox, 'input');
  config.DATA_DIR = join(sandbox, 'data');
  const keys = ['T8PC_CODEX_CLI_PATH', 'T8PC_DOUBAO_CLI_PATH'];
  const previous = keys.map((key) => process.env[key]);
  const qr = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9GFRkAAAAASUVORK5CYII=';
  const qrFile = join(sandbox, 'qrcode.png');
  const expireFlag = join(sandbox, 'expired');
  const outsideFlag = join(sandbox, 'outside-qr');
  const fallbackFlag = join(sandbox, 'windows-temp-qr');
  const fallbackRoot = join(sandbox, 'Temp');
  const logoutFlag = join(sandbox, 'doubao-logged-out');
  const oldLocalAppData = process.env.LOCALAPPDATA;
  await writeFile(qrFile, Buffer.from(qr, 'base64'));
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/mcp', router);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    config.INPUT_DIR = oldInput;
    config.BASE_DIR = oldBase;
    config.DATA_DIR = oldData;
    if (oldLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = oldLocalAppData;
    keys.forEach((key, i) => {
      if (previous[i] === undefined) delete process.env[key];
      else process.env[key] = previous[i];
    });
    await rm(sandbox, { recursive: true, force: true });
  });
  for (const [index, key] of keys.entries()) {
    const file = join(sandbox, `${index}.cjs`);
    await writeFile(file, `
      const fs = require('node:fs');
      const path = require('node:path');
      const args = process.argv.slice(2);
      const codex = ${index === 0};
      if (!codex && args[0] === 'acp') {
        const assert = require('node:assert/strict');
        let sessionId = '20a1da74-19d2-4de7-9428-c8fdd63dc33e';
        const send = (message) => console.log(JSON.stringify({jsonrpc:'2.0', ...message}));
        const update = (update) => send({method:'session/update',params:{sessionId,update}});
        const seen = (file) => {
          update({sessionUpdate:'tool_call',toolCallId:file,kind:'read',status:'in_progress',locations:[{path:file}]});
          update({sessionUpdate:'tool_call_update',toolCallId:file,status:'completed'});
        };
        require('node:readline').createInterface({input:process.stdin}).on('line', (line) => {
          const {id, method, params, result} = JSON.parse(line);
          if (method === 'initialize') send({id,result:{protocolVersion:1}});
          else if (method === 'session/new' || method === 'session/load') {
            assert.deepEqual(params.mcpServers, []);
            assert.equal(params.cwd, process.cwd());
            if (method === 'session/load') {
              if (params.sessionId === 'conversation-123456789') {
                send({id,error:{code:-32002,message:'Resource not found'}});
                return;
              }
              assert.equal(params.sessionId, sessionId);
              // This stale read receipt must not count toward the current prompt.
              for (const file of fs.readdirSync(process.cwd(), { recursive: true }).filter(file => path.basename(file).startsWith('agent-image-'))) {
                seen(path.join(process.cwd(), file));
              }
            }
            send({id,result:method === 'session/load' ? {} : {sessionId}});
          } else if (method === 'session/prompt') {
            assert.equal(params.sessionId, sessionId);
            const prompt = params.prompt[0].text;
            const lines = prompt.split('\\n');
            const images = JSON.parse(lines.find(line => line.startsWith('附图路径（从 1 开始）：'))?.split('：')[1] || '[]');
            const required = JSON.parse(lines.find(line => line.startsWith('当前消息的附图路径：'))?.split('：')[1] || '[]');
            assert.ok(required.every(file => images.includes(file)));
            for (const file of images) {
              const relative = path.relative(process.cwd(), file);
              assert.ok(!relative.startsWith('..') && !path.isAbsolute(relative));
              assert.equal(fs.readFileSync(file)[0], 255);
            }
            if (prompt.includes('视频素材测试')) {
              assert.ok(images.length >= 2);
              assert.match(prompt, /附图 1/);
              assert.match(prompt, /0.0 秒/);
              assert.match(prompt, /不包含音轨/);
            }
            if (prompt.includes('历史附件可选')) assert.deepEqual(required, []);
            if (!prompt.includes('漏读一张')) for (const file of required) seen(file);
            send({id:99,method:'session/request_permission',params:{sessionId,toolCall:{kind:'execute',locations:[{path:images[0]}]},options:[{kind:'allow_once',optionId:'unsafe'}]}});
          } else if (id === 99) {
            assert.deepEqual(result, {outcome:{outcome:'cancelled'}});
            send({method:'session/update',params:{sessionId:'unrelated-session',update:{sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'其他会话'}}}});
            update({sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'核对附件'}});
            update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:JSON.stringify({reply:'',tools:[{name:'canvas_get',arguments:{}}]})}});
            send({id:3,result:{stopReason:'end_turn'}});
          } else assert.fail('unexpected ACP method ' + method);
        });
      } else if (!codex && args[0] === 'login' && args[1] === '--qr=png') {
        const assert = require('node:assert/strict');
        assert.equal(process.env.TEMP, process.env.TMP);
        assert.equal(process.env.TMPDIR, process.env.TMP);
        assert.equal(process.cwd(), process.env.TMP);
        const qrDir = fs.mkdtempSync(path.join(process.env.TMP, 'scoped_dir'));
        const qrPath = path.join(qrDir, '豆包 二维码.png');
        fs.copyFileSync(${JSON.stringify(qrFile)}, qrPath);
        let reported = fs.existsSync(${JSON.stringify(outsideFlag)}) ? ${JSON.stringify(qrFile)} : qrPath;
        if (fs.existsSync(${JSON.stringify(fallbackFlag)})) {
          const mode = fs.readFileSync(${JSON.stringify(fallbackFlag)}, 'utf8');
          const location = path.join(mode === 'outside' ? ${JSON.stringify(sandbox)} : ${JSON.stringify(fallbackRoot)}, 'scoped_dir' + process.pid + '_1');
          fs.mkdirSync(location, { recursive: true });
          reported = path.join(location, 'qrcode.png');
          fs.writeFileSync(reported, fs.readFileSync(${JSON.stringify(qrFile)}));
          if (mode === 'stale') fs.utimesSync(reported, 1, 1);
        }
        process.stdout.write('QR_');
        setTimeout(() => console.log('IMAGE=' + reported), 10);
        if (require('node:fs').existsSync(${JSON.stringify(expireFlag)})) {
          setTimeout(() => { console.error('auth_unavailable: 登录二维码已过期'); process.exitCode = 1; }, 60);
        }
      } else if (!codex && args[0] === 'logout') {
        fs.writeFileSync(${JSON.stringify(logoutFlag)}, 'logout');
      } else if (args[0] === 'login' || args[0] === 'auth') {
        if (codex) console.log('Logged in using ChatGPT');
        else { console.error('login_required'); process.exitCode = 1; }
      } else {
        const expected = codex ? ['--ignore-user-config', 'read-only', 'shell_tool', '--ephemeral'] : ['-p', '-', 'ask_always', 'json'];
        if (expected.some((arg) => !args.includes(arg))) throw new Error('unsafe or invalid CLI flags');
        if (codex && (args.includes('resume') || args.includes('--last'))) throw new Error('unexpected saved Codex session lookup');
        let stdin = '';
        process.stdin.setEncoding('utf8');
        process.stdin.on('data', (part) => stdin += part);
        process.stdin.on('end', () => {
          if (!stdin.includes('更新节点 🎬') || !stdin.includes('禁止在 CLI 中调用 shell') || args.join(' ').includes('更新节点')) throw new Error('invalid prompt transport');
          if (stdin.includes('模拟平台长度拒绝')) {
            console.error('context_length_exceeded');
            process.exitCode = 1;
            return;
          }
          if (stdin.includes('完整上下文测试')) {
            const assert = require('node:assert/strict');
            const messages = JSON.parse(stdin.trimEnd().split('\\n').at(-1));
            assert.equal(messages.length, 68);
            assert.equal(messages[1].content, '旧画布数据'.repeat(50_000));
            assert.equal(messages[66].content, '更新节点 🎬');
            assert.equal(messages[67].content, '完整上下文测试');
          }
          if (stdin.includes('取消等待测试')) {
            setTimeout(() => { process.exitCode = 1; }, 30_000);
            return;
          }
          if (codex && stdin.includes('追问上轮画布内容')) {
            const messages = JSON.parse(stdin.trimEnd().split('\\n').at(-1));
            require('node:assert/strict').deepEqual(messages.slice(-2), [
              { role: 'assistant', content: '上轮画布结论' },
              { role: 'user', content: '追问上轮画布内容' },
            ]);
          }
          if (stdin.includes('视频素材测试')) {
            const images = args.flatMap((arg, i) => arg === '--image' ? [args[i + 1]] : []);
            if (images.length < 2 || !stdin.includes('附图 1') || !stdin.includes('约') || !stdin.includes('0.0 秒') || !stdin.includes('不包含音轨')) throw new Error('media missing');
            for (const image of images) {
              if (path.dirname(image) !== process.cwd() || fs.readFileSync(image)[0] !== 255) throw new Error('incorrect staged media');
            }
          }
          const text = JSON.stringify({ reply: '', tools: [{ name: 'canvas_get', arguments: {} }] });
          if (codex) {
            console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text}}));
            console.log(JSON.stringify({type:'turn.completed'}));
          } else console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,session_id:'123456789',result:{type:'text',content:text}}));
        });
      }
    `);
    process.env[key] = file;
  }
  const base = `http://127.0.0.1:${server.address().port}/mcp/agent/cli`;
  const messages = [{ role: 'system', content: '画布工具' }, { role: 'user', content: '更新节点 🎬' }];
  const fetchLocal = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url, init) => fetchLocal(url === '/api/mcp/agent/cli/turn' ? `${base}/turn` : url, init));
  const post = (body, headers = {}) => fetch(`${base}/turn`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });

  const codexStatus = await (await fetch(`${base}/status?runtime=codex-cli`)).json();
  assert.equal(codexStatus.data.signedIn, true);
  const missing = await fetch(`${base}/unknown`);
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).code, 'cli_route_not_found');
  const doubaoStatus = await (await fetch(`${base}/status?runtime=doubao-cli`)).json();
  assert.equal(doubaoStatus.data.signedIn, false);
  assert.match(doubaoStatus.data.message, /连接豆包.*扫码/);

  await mkdir(config.INPUT_DIR);
  await sharp({ create: { width: 4, height: 3, channels: 3, background: '#ee7700' } }).png().toFile(join(config.INPUT_DIR, 'sample.png'));
  const ffmpeg = resolveBundledFfmpeg();
  const video = join(config.INPUT_DIR, 'sample.mp4');
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=64x48:r=12:d=1', '-c:v', 'mpeg4', video], { windowsHide: true });
  const multimedia = [{ role: 'system', content: '画布工具' }, { role: 'user', content: [
    { type: 'text', text: '更新节点 🎬 视频素材测试' },
    { type: 'image_url', image_url: { url: '/files/input/sample.png' } },
    { type: 'video_url', video_url: { url: '/files/input/sample.mp4' } },
  ] }];
  const tempDirs = t.mock.method(fs, 'mkdtempSync');
  const extractions = () => tempDirs.mock.calls.filter(({ arguments: [prefix] }) => prefix.endsWith('t8-llm-video-frames-')).length;
  for (const runtime of ['codex-cli', 'doubao-cli']) {
    const phases = [];
    const notes = [];
    const content = await requestAgentCliTurn(runtime, multimedia, AbortSignal.timeout(10000), undefined, (phase) => phases.push(phase), undefined, (chunk) => notes.push(chunk));
    assert.deepEqual(JSON.parse(content).tools, [{ name: 'canvas_get', arguments: {} }]);
    assert.deepEqual(phases, ['locating', 'preparing', 'waiting']);
    assert.deepEqual(notes, runtime === 'doubao-cli' ? ['核对附件'] : []);
  }
  assert.equal(extractions(), 1);
  execFileSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=64x64:r=12:d=1', '-c:v', 'mpeg4', video], { windowsHide: true });
  await requestAgentCliTurn('codex-cli', multimedia, AbortSignal.timeout(10000));
  assert.equal(extractions(), 2);
  tempDirs.mock.restore();
  multimedia[1].content[0].text += ' 漏读一张';
  assert.equal((await post({ runtime: 'doubao-cli', messages: multimedia })).status, 502);
  await assert.rejects(requestAgentCliTurn('doubao-cli', multimedia, AbortSignal.timeout(10000), undefined, () => {}), /未读取全部附件/);
  const conversation = randomUUID();
  const onlyImage = { role: 'user', content: [
    { type: 'text', text: '更新节点 🎬 漏读一张' },
    { type: 'image_url', image_url: { url: '/files/input/sample.png' } },
  ] };
  const plain = await post({ runtime: 'doubao-cli', messages, doubaoConversationId: conversation });
  assert.equal(plain.status, 200);
  const currentImage = [messages[0], onlyImage];
  // Migrate from the native session and then retry in the same ACP session.
  await assert.rejects(requestAgentCliTurn('doubao-cli', currentImage, AbortSignal.timeout(10000), conversation, () => {}, 1), /还有 1 张未读/);
  await assert.rejects(requestAgentCliTurn('doubao-cli', currentImage, AbortSignal.timeout(10000), conversation, () => {}, 1), /还有 1 张未读/);
  const followup = [...currentImage, { role: 'user', content: '更新节点 🎬 历史附件可选' }];
  assert.deepEqual(JSON.parse(await requestAgentCliTurn('doubao-cli', followup, AbortSignal.timeout(10000), conversation, () => {}, 2)).tools,
    [{ name: 'canvas_get', arguments: {} }]);
  await rm(join(config.INPUT_DIR, 'sample.png'));
  assert.deepEqual(JSON.parse(await requestAgentCliTurn('doubao-cli', followup, AbortSignal.timeout(10000), conversation, () => {}, 2)).tools,
    [{ name: 'canvas_get', arguments: {} }]);
  const invalidMedia = [{ role: 'system', content: '画布工具' }, { role: 'user', content: [{ type: 'video_url', video_url: { url: 'https://example.test/video.mp4' } }] }];
  assert.equal((await post({ runtime: 'codex-cli', messages: invalidMedia })).status, 400);

  for (const runtime of ['codex-cli', 'doubao-cli']) {
    const response = await post({ runtime, messages });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(JSON.parse(body.data.content).tools, [{ name: 'canvas_get', arguments: {} }]);
  }
  const longConversation = [
    messages[0],
    { role: 'user', content: '旧画布数据'.repeat(50_000) },
    ...Array.from({ length: 64 }, (_, index) => ({ role: 'assistant', content: `历史消息 ${index}` })),
    messages[1],
    { role: 'user', content: '完整上下文测试' },
  ];
  for (const runtime of ['codex-cli', 'doubao-cli']) {
    const result = await requestAgentCliTurn(runtime, longConversation, AbortSignal.timeout(10000), undefined, () => {}, 66);
    assert.deepEqual(JSON.parse(result).tools, [{ name: 'canvas_get', arguments: {} }]);
    const response = await post({ runtime, messages: [...messages, { role: 'user', content: '模拟平台长度拒绝' }] });
    assert.equal(response.status, 413);
    assert.match((await response.json()).error, /拒绝本次输入/);
  }
  const codexFollowup = await post({
    runtime: 'codex-cli',
    messages: [...messages, { role: 'assistant', content: '上轮画布结论' }, { role: 'user', content: '追问上轮画布内容' }],
  });
  assert.equal(codexFollowup.status, 200, JSON.stringify(await codexFollowup.json()));
  const controller = new AbortController();
  const spawn = childProcess.spawn;
  let cliClosed;
  const trackCli = t.mock.method(childProcess, 'spawn', (...args) => {
    const child = spawn(...args);
    if (args[0] === process.execPath) cliClosed = once(child, 'close', { signal: AbortSignal.timeout(8000) });
    return child;
  });
  await assert.rejects(requestAgentCliTurn('codex-cli', [...messages, { role: 'user', content: '取消等待测试' }],
    AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]), undefined, (phase) => {
      if (phase === 'waiting') controller.abort();
    }), { name: 'AbortError' });
  assert.ok(cliClosed);
  await cliClosed;
  trackCli.mock.restore();
  assert.equal((await post({ runtime: 'invalid', messages })).status, 400);
  assert.equal((await post({ runtime: 'codex-cli', messages }, { origin: 'https://example.test' })).status, 403);
  assert.equal((await post({ runtime: 'codex-cli', messages }, { 'x-forwarded-for': '203.0.113.10' })).status, 403);
  assert.equal((await post({ runtime: 'codex-cli', messages: [{ role: 'user', content: [{ type: 'image_url' }] }] })).status, 400);

  const login = (options = {}) => fetch(`${base}/doubao/login`, { method: 'POST', ...options });
  const eventList = async (response) => (await response.text()).trim().split('\n').map(JSON.parse);
  const loginResponse = await login();
  assert.match(loginResponse.headers.get('cache-control'), /no-store/);
  assert.deepEqual(await eventList(loginResponse), [
    { type: 'qr', image: `data:image/png;base64,${qr}` }, { type: 'signed-in' },
  ]);
  assert.deepEqual(await readdir(join(config.BASE_DIR, 'runtime-cache')), []);
  await writeFile(expireFlag, 'expired');
  const expiredLogin = await eventList(await login());
  assert.equal(expiredLogin[0].type, 'qr');
  assert.match(expiredLogin[1].message, /已过期/);
  await writeFile(outsideFlag, 'outside');
  const outsideLogin = await eventList(await login());
  assert.equal(outsideLogin.length, 1);
  assert.equal(outsideLogin[0].type, 'error');
  assert.match(outsideLogin[0].message, /无法识别的二维码位置/);
  if (process.platform === 'win32') {
    process.env.LOCALAPPDATA = sandbox;
    await rm(expireFlag);
    await writeFile(fallbackFlag, 'fresh');
    assert.deepEqual(await eventList(await login()), [
      { type: 'qr', image: `data:image/png;base64,${qr}` }, { type: 'signed-in' },
    ]);
    await writeFile(fallbackFlag, 'stale');
    const staleLogin = await eventList(await login());
    assert.equal(staleLogin.length, 1);
    assert.match(staleLogin[0].message, /早于本次登录/);
    await writeFile(fallbackFlag, 'outside');
    const untrustedLogin = await eventList(await login());
    assert.equal(untrustedLogin.length, 1);
    assert.match(untrustedLogin[0].message, /无法识别的二维码位置/);
  }
  assert.deepEqual(await readdir(join(config.BASE_DIR, 'runtime-cache')), []);
  await rm(outsideFlag);
  await rm(fallbackFlag, { force: true });
  await rm(expireFlag, { force: true });
  const { withDoubaoImageSession } = require('../backend/src/utils/doubaoImageSession');
  const canvasId = 'canvas-switch-test';
  const oldSession = 'conversation-123';
  await mkdir(config.DATA_DIR, { recursive: true });
  await writeFile(join(config.DATA_DIR, `canvas_${canvasId}.json`), '{}');
  await withDoubaoImageSession(canvasId, undefined, (session) => session.rememberSession(oldSession));
  const oldSessionFile = join(config.DATA_DIR, 'doubao-image-sessions', `${canvasId}.json`);
  const switchBody = { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ switchAccount: true }) };
  assert.equal((await login(switchBody)).status, 403);
  await assert.rejects(access(logoutFlag), { code: 'ENOENT' });
  const switched = await eventList(await login({ ...switchBody, headers: { ...switchBody.headers, 'sec-fetch-site': 'same-origin' } }));
  assert.deepEqual(switched.map(({ type }) => type), ['setup', 'qr', 'signed-in']);
  assert.equal(await readFile(logoutFlag, 'utf8'), 'logout');
  assert.equal(JSON.parse(await readFile(oldSessionFile, 'utf8')).sessionId, oldSession);
  await withDoubaoImageSession(canvasId, undefined, (session) => assert.equal(session.sessionId, null));
});

test('Codex, Doubao and WorkBuddy stream reasoning separately from the reply', async (t) => {
  const sandbox = await mkdtemp(join(tmpdir(), 'canvas-cli-reasoning-'));
  const cliPaths = {
    'codex-cli': 'T8PC_CODEX_CLI_PATH',
    'doubao-cli': 'T8PC_DOUBAO_CLI_PATH',
    'workbuddy-cli': 'T8PC_WORKBUDDY_CLI_PATH',
  };
  const previous = Object.values(cliPaths).map((key) => [key, process.env[key]]);
  const app = express();
  app.use(express.json());
  app.use('/api/mcp', router);
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(sandbox, { recursive: true, force: true });
  });
  await once(server, 'listening');
  const nativeFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url, init) => nativeFetch(`http://127.0.0.1:${server.address().port}${url}`, init));

  function fixture(runtime) {
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const args = process.argv.slice(2);
    const emit = (value) => console.log(JSON.stringify(value));
    const final = '{"reply":"最终分镜","tools":[]}';
    if (args.includes('--version')) return console.log('2.188.0 (WorkBuddy Code)');
    assert.match(fs.readFileSync(0, 'utf8'), /读取剧本/);
    if (runtime === 'codex-cli') {
      assert.ok(args.includes('model_reasoning_summary="auto"') && args.includes('read-only'));
      const note = { type: 'item.completed', item: { id: 'note-1', type: 'reasoning', text: '思考摘要' } };
      emit(note);
      emit(note);
      emit({ type: 'item.completed', item: { type: 'agent_message', text: final } });
      return;
    }
    assert.ok(args.includes('stream-json'));
    const sessionId = '1234567890123456789';
    if (runtime === 'workbuddy-cli') assert.ok(args.includes('--include-partial-messages') && args.includes('dontAsk'));
    else assert.ok(args.includes('ask_always'));
    if (args.includes('--resume')) assert.equal(args[args.indexOf('--resume') + 1], sessionId);
    emit({ type: 'system', subtype: 'init', session_id: sessionId });
    const thought = (thinking, other = {}) => emit({
      type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking } }, ...other,
    });
    thought('其他会话', { session_id: 'foreign-session' });
    thought('子任务', { parent_tool_use_id: 'child-1' });
    thought('先读剧本');
    thought('，再列分镜');
    emit({ type: 'assistant', message: { id: 'message-1', content: [{ type: 'thinking', thinking: '先读剧本，再列分镜' }] } });
    emit({ type: 'result', result: final });
  }
  for (const [runtime, key] of Object.entries(cliPaths)) {
    const executable = join(sandbox, `${runtime}.cjs`);
    await writeFile(executable, `(${fixture.toString()})(${JSON.stringify(runtime)});`);
    process.env[key] = executable;
    const conversation = runtime === 'doubao-cli' ? randomUUID() : undefined;
    for (let round = 0; round < (conversation ? 2 : 1); round += 1) {
      const reasoning = [];
      const reply = await requestAgentCliTurn(runtime, [{ role: 'system', content: '画布工具' }, { role: 'user', content: '读取剧本' }], AbortSignal.timeout(5000),
        conversation, undefined, undefined, (chunk) => reasoning.push(chunk));
      assert.deepEqual(JSON.parse(reply), { reply: '最终分镜', tools: [] });
      assert.equal(reasoning.join('').trim(), runtime === 'codex-cli' ? '思考摘要' : '先读剧本，再列分镜');
    }
  }
});

test('Doubao CLI resumes the exact conversation for a canvas Agent chat', async (t) => {
  const sandbox = await mkdtemp(join(tmpdir(), 'canvas-doubao-resume-test-'));
  const executable = join(sandbox, 'doubao.cjs');
  const calls = join(sandbox, 'calls.jsonl');
  const started = join(sandbox, 'started');
  const released = join(sandbox, 'released');
  const firstSessionId = '1234567890123456789';
  const secondSessionId = '9234567890123456790';
  const previous = process.env.T8PC_DOUBAO_CLI_PATH;
  process.env.T8PC_DOUBAO_CLI_PATH = executable;
  const app = express();
  app.use(express.json());
  app.use('/mcp', router);
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    if (previous === undefined) delete process.env.T8PC_DOUBAO_CLI_PATH;
    else process.env.T8PC_DOUBAO_CLI_PATH = previous;
    await rm(sandbox, { recursive: true, force: true });
  });
  await once(server, 'listening');

  function runFixture({ calls, started, released, firstSessionId, secondSessionId }) {
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const args = process.argv.slice(2);
    const resumeIndex = args.indexOf('--resume');
    const resumeId = resumeIndex < 0 ? null : args.splice(resumeIndex, 2)[1];
    assert.deepEqual(args, ['-C', process.cwd(), '-p', '-', '--permission-mode', 'ask_always', '--output-format', 'json']);
    const input = fs.readFileSync(0, 'utf8');
    const prompt = JSON.parse(input.trimEnd().split('\n').at(-1)).at(-1).content;
    fs.appendFileSync(calls, JSON.stringify({ prompt, resumeId }) + '\n');
    const reply = (sessionId) => {
      console.log(JSON.stringify({
        type: 'result',
        subtype: 'success',
        is_error: false,
        session_id: sessionId,
        result: { content: '豆包回复' },
      }));
    };
    switch (prompt) {
      case '同一对话并发': {
        fs.writeFileSync(started, 'started');
        const wait = setInterval(() => {
          if (!fs.existsSync(released)) return;
          clearInterval(wait);
          reply(firstSessionId);
        }, 10);
        break;
      }
      case '原始会话已删除':
        process.exitCode = 1;
        console.log(JSON.stringify({ type: 'result', is_error: true, error: { code: 'not_found' } }));
        break;
      case '会话标识不匹配':
      case '另一张画布':
      case '另一张画布追问':
        reply(secondSessionId);
        break;
      case '缺少会话标识':
      case '旧版请求':
        reply();
        break;
      default:
        reply(firstSessionId);
    }
  }
  const fixture = JSON.stringify({ calls, started, released, firstSessionId, secondSessionId });
  await writeFile(executable, '(' + runFixture.toString() + ')(' + fixture + ');');

  const url = 'http://127.0.0.1:' + server.address().port + '/mcp/agent/cli/turn';
  const firstConversation = randomUUID();
  const secondConversation = randomUUID();
  const unsupportedConversation = randomUUID();
  const post = (prompt, doubaoConversationId, headers = {}) => fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    signal: AbortSignal.timeout(8000),
    body: JSON.stringify({
      runtime: 'doubao-cli',
      doubaoConversationId,
      messages: [{ role: 'system', content: '画布工具' }, { role: 'user', content: prompt }],
    }),
  });
  const expectSuccess = async (pending) => {
    const response = await pending;
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).data, { content: '豆包回复' });
  };
  const expectFailure = async (pending) => {
    const response = await pending;
    assert.equal(response.status, 502);
    assert.match((await response.json()).error, /\S/);
  };

  assert.equal((await post('远程来源', firstConversation, { origin: 'https://example.test' })).status, 403);
  assert.equal((await post('原生会话号不应直接传入', firstSessionId)).status, 400);
  await expectSuccess(post('第一条消息', firstConversation));
  await expectSuccess(post('同一轮工具结果', firstConversation));
  await expectSuccess(post('后续用户消息', firstConversation));
  await expectSuccess(post('另一张画布', secondConversation));
  await expectSuccess(post('另一张画布追问', secondConversation));
  await expectSuccess(post('旧版请求'));

  const activeTurn = post('同一对话并发', firstConversation);
  try {
    for (let i = 0; i < 100; i++) {
      if (await access(started).then(() => true, () => false)) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await access(started);
    assert.equal((await post('并发拒绝', firstConversation)).status, 409);
  } finally {
    await writeFile(released, '');
    await expectSuccess(activeTurn);
  }
  await expectFailure(post('会话标识不匹配', firstConversation));
  await expectFailure(post('缺少会话标识', unsupportedConversation));
  await expectFailure(post('不应再次新建', unsupportedConversation));
  await expectFailure(post('原始会话已删除', firstConversation));
  assert.deepEqual((await readFile(calls, 'utf8')).trim().split('\n').map(JSON.parse), [
    { prompt: '第一条消息', resumeId: null },
    { prompt: '同一轮工具结果', resumeId: firstSessionId },
    { prompt: '后续用户消息', resumeId: firstSessionId },
    { prompt: '另一张画布', resumeId: null },
    { prompt: '另一张画布追问', resumeId: secondSessionId },
    { prompt: '旧版请求', resumeId: null },
    { prompt: '同一对话并发', resumeId: firstSessionId },
    { prompt: '会话标识不匹配', resumeId: firstSessionId },
    { prompt: '缺少会话标识', resumeId: null },
    { prompt: '原始会话已删除', resumeId: firstSessionId },
  ]);
});

test('Antigravity CLI connects, answers Agent turns and imports only the current image artifact', async (t) => {
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const temporaryParent = await fs.realpath(tmpdir());
  const sandbox = await mkdtemp(join(temporaryParent, 'canvas-antigravity-test-'));
  const executable = join(sandbox, 'agy.cjs');
  const previousPath = process.env.T8PC_ANTIGRAVITY_CLI_PATH;
  const previousConfig = { DATA_DIR: config.DATA_DIR, OUTPUT_DIR: config.OUTPUT_DIR, PREFERRED_OUTPUT_DIR: config.PREFERRED_OUTPUT_DIR };
  process.env.T8PC_ANTIGRAVITY_CLI_PATH = executable;
  config.DATA_DIR = join(sandbox, 'data');
  config.OUTPUT_DIR = join(sandbox, 'output');
  config.PREFERRED_OUTPUT_DIR = '';
  t.mock.method(require('node:os'), 'homedir', () => sandbox);
  const app = express();
  app.use(express.json());
  app.use('/mcp', router);
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    if (previousPath === undefined) delete process.env.T8PC_ANTIGRAVITY_CLI_PATH;
    else process.env.T8PC_ANTIGRAVITY_CLI_PATH = previousPath;
    Object.assign(config, previousConfig);
    assert.equal(path.dirname(await fs.realpath(sandbox)), temporaryParent);
    await rm(sandbox, { recursive: true, force: true });
  });
  await once(server, 'listening');
  const tinyPng = await sharp({ create: { width: 3, height: 2, channels: 3, background: '#ee7700' } }).png().toBuffer();
  const fileData = tinyPng.toString('base64');
  function simulateAntigravity(home, fileData) {
    const fs = require('node:fs');
    const path = require('node:path');
    const assert = require('node:assert/strict');
    const args = process.argv.slice(2);
    if (args[0] === 'models') {
      console.log('gemini-test\tGemini Test');
      return;
    }
    const index = (flag) => args[args.indexOf(flag) + 1];
    assert.equal(index('--input-format'), 'stream-json');
    assert.equal(index('--output-format'), 'stream-json');
    assert.ok(args.includes('--disable-slash-commands'));
    const { permissions, allowNonWorkspaceAccess, toolPermission } = JSON.parse(index('--settings'));
    assert.equal(allowNonWorkspaceAccess, false);
    assert.equal(toolPermission, 'strict');
    assert.ok(permissions.deny.includes('mcp(*)'));
    assert.ok(!args.includes('--dangerously-skip-permissions'));
    const agent = fs.readFileSync(path.join(process.cwd(), '.agents', 'agents', index('--agent') + '.md'), 'utf8');
    const content = JSON.parse(fs.readFileSync(0, 'utf8')).message.content;
    const emit = (event, value) => console.log(JSON.stringify({ event, [event]: value }));
    if (agent.includes('tools: [finish]')) {
      assert.ok(content.includes('test CLI chat'));
      emit('result', { status: 'SUCCESS', response: '{"reply":"OK","tools":[]}' });
      return;
    }
    assert.ok(agent.includes('tools: [generate_image]'));
    const [name] = content.match(/canvas_[a-f0-9]{32}/);
    const conversation_id = '0e1ec232-9814-4f64-bf25-53d946676232';
    const artifact = path.join(home, '.gemini', 'antigravity-cli', 'brain', conversation_id);
    fs.mkdirSync(artifact, { recursive: true });
    fs.writeFileSync(path.join(artifact, 'unrelated.png'), Buffer.from(fileData, 'base64'));
    const { prompt, aspectRatio, resolution } = JSON.parse(content.split('\n').at(-1));
    if (prompt === 'no image call') {
      emit('result', { status: 'SUCCESS', conversation_id, response: 'Returned only text' });
      return;
    }
    assert.equal(aspectRatio, '16:9');
    assert.equal(resolution, '2K');
    assert.match(content, /reference-1\.png/);
    assert.ok(fs.existsSync(path.join(process.cwd(), 'reference-1.png')));
    fs.writeFileSync(path.join(artifact, name + '_1795678354124.png'), Buffer.from(fileData, 'base64'));
    const reference = path.join(process.cwd(), 'reference-1.png');
    emit('step_update', { state: 'DONE', step_index: 3, tool_info: {
      name: 'generate_image', parameters: { ImageName: name, ImagePaths: [prompt === 'wrong reference' ? 'another.png' : reference] },
    } });
    emit('result', { status: 'SUCCESS', conversation_id, response: 'Image created' });
  }
  await writeFile(executable, `(${simulateAntigravity.toString()})(${JSON.stringify(sandbox)}, ${JSON.stringify(fileData)});`);
  const base = `http://127.0.0.1:${server.address().port}/mcp/agent/cli`;
  const post = (endpoint, body, headers = {}) => fetch(base + endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const status = await (await fetch(base + '/status?runtime=antigravity-cli')).json();
  assert.equal(status.data.signedIn, true);
  const chat = await post('/turn', { runtime: 'antigravity-cli', messages: [
    { role: 'system', content: 'Canvas Agent.' }, { role: 'user', content: 'test CLI chat' },
  ] });
  assert.equal(chat.status, 200);
  assert.equal(JSON.parse((await chat.json()).data.content).reply, 'OK');
  const input = { prompt: 'test CLI image', images: ['data:image/png;base64,' + fileData], n: 1, providerParams: { aspectRatio: '16:9', sizeLevel: '2K' } };
  assert.equal((await post('/antigravity/image', input, { origin: 'https://example.test' })).status, 403);
  assert.equal((await post('/antigravity/image', { ...input, n: 2 })).status, 400);
  assert.equal((await post('/antigravity/image', { ...input, images: Array(11).fill(input.images[0]) })).status, 400);
  assert.equal((await post('/antigravity/image', { ...input, prompt: 'no image call' })).status, 502);
  const wrong = await post('/antigravity/image', { ...input, prompt: 'wrong reference' });
  assert.equal(wrong.status, 502);
  assert.match((await wrong.json()).error, /参考图与提交清单不一致/);
  const image = await post('/antigravity/image', input);
  assert.equal(image.status, 200);
  const [url] = (await image.json()).data.imageUrls;
  assert.match(url, /^\/files\/output\/antigravity_[\da-f-]+\.png$/);
  assert.deepEqual(await readFile(path.join(config.OUTPUT_DIR, path.basename(url))), tinyPng);
});

test('Codex images stay local and import only the current generation thread', async (t) => {
  const sandbox = await mkdtemp(join(tmpdir(), 'canvas-codex-image-test-'));
  const oldHome = process.env.CODEX_HOME;
  const oldExecutable = process.env.T8PC_CODEX_CLI_PATH;
  const oldOutput = config.OUTPUT_DIR;
  const fakeExecutable = join(sandbox, 'codex.cjs');
  const png = await sharp({ create: { width: 2, height: 3, channels: 3, background: '#ee7700' } }).png().toBuffer();
  const sizingCases = [
    {
      request: { prompt: '画一张横图', size: '2688x1536', providerParams: { aspectRatio: '16:9', sizeLevel: '2K', quality: 'high' } },
      target: { size: '2560x1440', ratio: '16:9', sizeLevel: '2K', quality: 'high' },
    },
    {
      request: { prompt: '画一张竖图', providerParams: { aspectRatio: '9:16', sizeLevel: '4K' } },
      target: { size: '2160x3840', ratio: '9:16', sizeLevel: '4K', quality: 'auto' },
    },
    {
      request: { prompt: '按自动比例画图', size: '2048x2048', providerParams: { aspectRatio: 'Auto', sizeLevel: '2K' } },
      target: { size: 'auto', ratio: 'auto', sizeLevel: '2K', quality: 'auto' },
    },
    {
      request: { prompt: '画一张超宽图', size: '1024x1024', providerParams: { aspectRatio: '4:1', sizeLevel: '1K' } },
      target: { size: 'auto', ratio: '4:1', sizeLevel: '1K', quality: 'auto' },
    },
    {
      request: { prompt: '按明确像素画图', size: '1280x720', providerParams: { aspectRatio: '16:9' } },
      target: { size: '1280x720', ratio: '16:9', sizeLevel: 'auto', quality: 'auto' },
    },
    {
      request: { prompt: '按竖版比例画图', size: '1536x2688', providerParams: { aspectRatio: '9:16' } },
      target: { size: 'auto', ratio: '9:16', sizeLevel: 'auto', quality: 'auto' },
    },
  ];
  process.env.CODEX_HOME = sandbox;
  process.env.T8PC_CODEX_CLI_PATH = fakeExecutable;
  config.OUTPUT_DIR = join(sandbox, 'output');
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/mcp', router);
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    if (oldHome === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = oldHome;
    if (oldExecutable === undefined) delete process.env.T8PC_CODEX_CLI_PATH;
    else process.env.T8PC_CODEX_CLI_PATH = oldExecutable;
    config.OUTPUT_DIR = oldOutput;
    await rm(sandbox, { recursive: true, force: true });
  });
  await once(server, 'listening');
  await writeFile(fakeExecutable, `
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const path = require('node:path');
    const args = process.argv.slice(2);
    assert.deepEqual(args.slice(0, 10), ['--ask-for-approval', 'never', 'exec', '--ignore-user-config', '--sandbox', 'read-only', '--disable', 'shell_tool', '--enable', 'image_generation']);
    const input = fs.readFileSync(0, 'utf8');
    const { prompt, ...target } = JSON.parse(input.trim().split('\\n').at(-1));
    if (prompt.startsWith('完整生图提示词')) {
      assert.equal(prompt, '完整生图提示词' + 'a'.repeat(250_000));
      console.log(JSON.stringify({type:'turn.failed',error:{message:'context_length_exceeded'}}));
      process.exit(1);
    }
    const targets = ${JSON.stringify(Object.fromEntries(sizingCases.map(({ request, target }) => [request.prompt, target])))};
    const references = args.flatMap((arg, index) => arg === '--image' ? [args[index + 1]] : []);
    const [reference] = references;
    if (references.length) {
      assert.ok(input.includes(JSON.stringify(references)));
      assert.deepEqual(references.map(file => path.basename(file)), references.map((_, index) => 'reference-' + (index + 1) + '.png'));
    } else {
      assert.ok(input.includes('Omit both referenced_image_paths and num_last_images_to_include.'));
    }
    const scratchThread = '6e0f3748-8b72-4284-8109-ad7ef840489a';
    if (prompt === '工作目录中的新图片') {
      const output = path.join(process.cwd(), 'generated_images');
      fs.mkdirSync(output);
      fs.copyFileSync(reference, path.join(output, 'result.png'));
      console.log(JSON.stringify({type:'thread.started', thread_id:scratchThread}));
      process.exit(0);
    }
    if (!Object.hasOwn(targets, prompt)) {
      console.log(JSON.stringify({type:'thread.started', thread_id:scratchThread}));
      if (prompt === '内容拦截') console.log(JSON.stringify({type:'turn.failed', error:{message:'image_gen: content_policy_violation'}}));
      if (prompt === '达到限额') console.log(JSON.stringify({type:'error', message:'image_gen: Usage limit exceeded'}));
      if (prompt === '落盘失败') console.error('failed to save generated image: permission denied');
      if (prompt === '只有文字回复') console.log(JSON.stringify({type:'item.completed', item:{type:'agent_message', text:'Here is a visual about a usage limit.'}}));
      process.exit(0);
    }
    assert.deepEqual(target, targets[prompt]);
    assert.ok(!args.some((arg) => arg.includes(prompt)));
    assert.equal(path.dirname(reference), process.cwd());
    const thread = '9e1e6a54-5035-4aae-bcbe-e8cc8cb23931';
    const root = path.join(process.env.CODEX_HOME, 'generated_images');
    const output = path.join(root, thread);
    fs.mkdirSync(output, { recursive: true });
    fs.copyFileSync(reference, path.join(root, 'unrelated.png'));
    fs.writeFileSync(path.join(output, 'corrupt.png'), 'corrupt');
    fs.copyFileSync(reference, path.join(output, 'valid.png'));
    console.log(JSON.stringify({type:'thread.started', thread_id:thread}));
  `);
  const base = `http://127.0.0.1:${server.address().port}/mcp/agent/cli/codex/image`;
  const data = `data:image/png;base64,${png.toString('base64')}`;
  const post = (images, headers = {}, request = sizingCases[0].request) => fetch(base, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ ...request, images }),
  });
  assert.equal((await post([data], { origin: 'https://example.test' })).status, 403);
  const excessReferences = await post(Array(7).fill(data));
  assert.equal(excessReferences.status, 400);
  assert.match((await excessReferences.json()).error, /最多支持 5 张参考图，当前有 7 张/);
  assert.equal((await post(['https://example.test/reference.png'])).status, 400);
  const longPrompt = await post([], {}, { prompt: '完整生图提示词' + 'a'.repeat(250_000) });
  assert.equal(longPrompt.status, 413);
  assert.match((await longPrompt.json()).error, /Codex CLI.*拒绝本次输入/);
  for (const { request } of [...sizingCases, { request: { prompt: '工作目录中的新图片' } }]) {
    const result = await (await post([data], {}, request)).json();
    assert.equal(result.success, true, `${request.prompt}: ${result.error}`);
    const [url] = result.data.imageUrls;
    assert.match(url, /^\/files\/output\/codex_[a-f\d-]+\.png$/);
    const image = await sharp(await readFile(join(config.OUTPUT_DIR, url.split('/').at(-1)))).metadata();
    assert.deepEqual([image.width, image.height], [2, 3]);
  }
  assert.equal((await post(Array(5).fill(data))).status, 200);
  assert.equal((await post([], {}, { prompt: '只有文字回复' })).status, 502);
  for (const [prompt, status, expected] of [
    ['内容拦截', 422, /内容安全检查/],
    ['达到限额', 429, /达到用量限制/],
    ['落盘失败', 502, /未能保存生成的图片/],
    ['只有文字回复', 502, /没有返回可读取的图片/],
  ]) {
    const response = await post([data], {}, { prompt });
    assert.equal(response.status, status);
    assert.match((await response.json()).error, expected);
  }
});

test('Doubao images use the signed-in CLI and only download verified CDN images', async (t) => {
  const sandbox = await mkdtemp(join(tmpdir(), 'canvas-doubao-image-test-'));
  const oldExecutable = process.env.T8PC_DOUBAO_CLI_PATH;
  const oldOutput = config.OUTPUT_DIR;
  const originalFetch = globalThis.fetch;
  const fakeExecutable = join(sandbox, 'doubao.cjs');
  const png = await sharp({ create: { width: 4, height: 3, channels: 3, background: '#ee7700' } }).png().toBuffer();
  process.env.T8PC_DOUBAO_CLI_PATH = fakeExecutable;
  config.OUTPUT_DIR = join(sandbox, 'output');
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/mcp', router);
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    globalThis.fetch = originalFetch;
    if (oldExecutable === undefined) delete process.env.T8PC_DOUBAO_CLI_PATH;
    else process.env.T8PC_DOUBAO_CLI_PATH = oldExecutable;
    config.OUTPUT_DIR = oldOutput;
    await rm(sandbox, { recursive: true, force: true });
  });
  await once(server, 'listening');
  await writeFile(fakeExecutable, `
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const path = require('node:path');
    const args = process.argv.slice(2);
    if (args[0] === 'acp') {
      assert.deepEqual(args, ['acp', 'serve']);
      const sessionId = 'seedream-session';
      const emit = (message) => console.log(JSON.stringify({ jsonrpc: '2.0', ...message }));
      const update = (value) => emit({ method: 'session/update', params: { sessionId, update: value } });
      let files, prompt, model, tool;
      const complete = () => {
        update({ sessionUpdate: 'tool_call', toolCallId: 'image', title: tool, rawInput: { model_version: model }, status: 'completed' });
        update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'https://aka.doubaocdn.com/s/skill' } });
        emit({ id: 3, result: { stopReason: 'end_turn' } });
      };
      require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
        const request = JSON.parse(line);
        if (request.method === 'initialize') {
          assert.equal(request.params.protocolVersion, 1);
          emit({ id: request.id, result: { protocolVersion: 1 } });
        } else if (request.method === 'session/new') {
          assert.equal(request.params.cwd, process.cwd());
          assert.deepEqual(request.params.mcpServers, []);
          update({ sessionUpdate: 'available_commands_update',
            availableCommands: fs.existsSync(path.join(__dirname, 'missing-skill')) ? []
              : fs.existsSync(path.join(__dirname, 'truncated-skills'))
                ? Array.from({ length: 100 }, (_, index) => ({ name: 'command-' + index }))
                : [{ name: 'seedream-55' }],
          });
          emit({ id: request.id, result: { sessionId } });
        } else if (request.method === 'session/set_mode') {
          assert.equal(request.params.sessionId, sessionId);
          if (!fs.existsSync(path.join(__dirname, 'ignore-mode'))) {
            emit({ id: request.id, result: {} });
          }
        } else if (request.method === 'session/prompt') {
          assert.equal(fs.existsSync(path.join(__dirname, 'missing-skill')), false);
          const text = request.params.prompt[0].text;
          assert.ok(text.startsWith('/seedream-55 '));
          assert.ok(text.includes('model_version: "seedream_5.5"'));
          ({ files, prompt } = JSON.parse(text.split('\\n').at(-1)));
          if (prompt.startsWith('完整生图提示词')) {
            assert.equal(prompt, '完整生图提示词' + 'a'.repeat(250_000));
            return emit({ id: request.id, error: { code: -32602, message: 'prompt exceeds model input length' } });
          }
          tool = files.length ? 'image_edit' : 'image_gen';
          model = prompt.includes('错误版本') ? 'seedream_5.0' : 'seedream_5.5';
          assert.ok(text.includes(tool));
          if (!files.length) return complete();
          if (prompt === '上传明确失败') {
            update({ sessionUpdate: 'tool_call', toolCallId: 'upload', title: 'FileBatchUpload', status: 'failed' });
            return complete();
          }
          if (prompt === '不回传上传明细') {
            update({ sessionUpdate: 'tool_call', toolCallId: 'upload', title: 'FileBatchUpload', status: 'completed' });
            update({ sessionUpdate: 'tool_call', toolCallId: 'image', title: tool, status: 'completed' });
            update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'https://aka.doubaocdn.com/s/no-upload-details' } });
            return emit({ id: 3, result: { stopReason: 'end_turn' } });
          }
          const path_list = prompt.includes('多传') ? [...files, path.join(process.cwd(), 'extra.png')] : files;
          emit({ id: 50, method: 'session/request_permission', params: { sessionId, toolCall: {
            toolCallId: 'upload', title: 'FileBatchUpload', rawInput: { path_list },
          }, options: [{ optionId: 'once', kind: 'allow_once' }, { optionId: 'always', kind: 'allow_always' }] } });
        } else if (request.id === 50) {
          if (prompt.includes('多传')) {
            assert.deepEqual(request.result.outcome, { outcome: 'cancelled' });
            return emit({ id: 3, result: { stopReason: 'cancelled' } });
          }
          assert.deepEqual(request.result.outcome, { outcome: 'selected', optionId: 'once' });
          update({ sessionUpdate: 'tool_call_update', toolCallId: 'upload', status: 'completed' });
          complete();
        }
      });
      return;
    }
    assert.deepEqual(args, ['-C', process.cwd(), '-p', '-', '--permission-mode', 'ask_always', '--output-format', 'json']);
    const input = fs.readFileSync(0, 'utf8');
    const { files } = JSON.parse(input.split('\\n').at(-1));
    for (const [index, file] of files.entries()) {
      assert.equal(file, path.join(process.cwd(), 'reference-' + (index + 1) + '.png'));
      assert.deepEqual(fs.readFileSync(file).subarray(0, 8), Buffer.from([137,80,78,71,13,10,26,10]));
    }
    const path_list = input.includes('漏传一张') ? files.slice(0, -1) : files;
    const tool_calls = files.length ? [{name:'FileBatchUpload',finished:true,input:{path_list}}] : [];
    const code = input.includes('不安全重定向') ? 'redirect' : 'generated';
    console.log(JSON.stringify({type:'result',is_error:false,result:{type:'text',content:'https://evil.example/image.png https://aka.doubaocdn.com/s/' + code},tool_calls}));
  `);
  const alternatePng = await sharp({ create: { width: 4, height: 3, channels: 3, background: '#2277bb' } }).png().toBuffer();
  const downloaded = [];
  globalThis.fetch = async (url, options) => {
    downloaded.push(url.host);
    assert.equal(options.redirect, 'manual');
    if (url.host === 'aka.doubaocdn.com') {
      const asset = url.pathname.endsWith('no-upload-details') ? 'alternate' : 'file';
      const destination = url.pathname.endsWith('redirect') ? 'https://evil.example/image.png' : 'https://p6-flow-imagex-sign.byteimg.com/' + asset;
      return new Response(null, { status: 302, headers: { location: destination } });
    }
    assert.equal(url.host, 'p6-flow-imagex-sign.byteimg.com');
    return new Response(url.pathname === '/alternate' ? alternatePng : png, { headers: { 'content-type': 'image/png' } });
  };
  const base = `http://127.0.0.1:${server.address().port}/mcp/agent/cli/doubao/image`;
  const post = (body, headers = {}) => originalFetch(base, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  assert.equal((await post({ prompt: '画一张图' }, { origin: 'https://example.test' })).status, 403);
  assert.equal((await post({ prompt: '画一张图', images: ['/files/input/reference.png'] })).status, 400);
  assert.equal((await post({ prompt: '不安全重定向' })).status, 502);
  assert.equal((await post({ prompt: '画一张图' })).status, 200);
  const reference = `data:image/png;base64,${png.toString('base64')}`;
  const images = [reference, reference];
  const missing = await post({ prompt: '漏传一张', images });
  assert.equal(missing.status, 502);
  assert.match((await missing.json()).error, /未确认上传全部参考图/);
  const result = await (await post({ prompt: '编辑两张参考图', images })).json();
  assert.equal(result.success, true, result.error);
  assert.deepEqual(downloaded, ['aka.doubaocdn.com', 'aka.doubaocdn.com', 'p6-flow-imagex-sign.byteimg.com', 'aka.doubaocdn.com', 'p6-flow-imagex-sign.byteimg.com']);
  const [url] = result.data.imageUrls;
  assert.match(url, /^\/files\/output\/doubao_[a-f\d-]+\.png$/);
  const image = await sharp(await readFile(join(config.OUTPUT_DIR, url.split('/').at(-1)))).metadata();
  assert.deepEqual([image.width, image.height], [4, 3]);

  const skill = (prompt, refs = []) => post({ prompt, model: 'seedream-55', images: refs });
  const longPrompt = await skill('完整生图提示词' + 'a'.repeat(250_000));
  assert.equal(longPrompt.status, 413);
  assert.match((await longPrompt.json()).error, /豆包 CLI.*拒绝本次输入/);
  assert.equal((await skill('画一张图')).status, 200);
  assert.equal((await skill('编辑两张参考图', images)).status, 200);
  assert.equal((await skill('不回传上传明细', images)).status, 200);
  await writeFile(join(sandbox, 'truncated-skills'), '');
  assert.equal((await skill('技能列表截断时显式调用')).status, 200);
  const count = downloaded.length;
  const uploadFailed = await skill('上传明确失败', images);
  assert.equal(uploadFailed.status, 502);
  assert.match((await uploadFailed.json()).error, /上传参考图失败/);
  const wrongVersion = await skill('错误版本');
  assert.equal(wrongVersion.status, 502);
  assert.match((await wrongVersion.json()).error, /模型参数.*不一致/);
  assert.equal((await skill('多传一张', images)).status, 502);
  await writeFile(join(sandbox, 'missing-skill'), '');
  const unavailable = await skill('画一张图');
  assert.equal(unavailable.status, 502);
  assert.match((await unavailable.json()).error, /没有 Seedream 5\.5 技能/);
  await writeFile(join(sandbox, 'ignore-mode'), '');
  const unavailableWithoutModeAck = await skill('画一张图');
  assert.equal(unavailableWithoutModeAck.status, 502);
  assert.match((await unavailableWithoutModeAck.json()).error, /没有 Seedream 5\.5 技能/);
  assert.equal(downloaded.length, count);
});

test('Doubao image jobs share the canvas session and ignore earlier image results', async (t) => {
  const sandbox = await mkdtemp(join(tmpdir(), 'canvas-doubao-image-session-test-'));
  const oldExecutable = process.env.T8PC_DOUBAO_CLI_PATH;
  const oldData = config.DATA_DIR;
  const oldOutput = config.OUTPUT_DIR;
  const originalFetch = globalThis.fetch;
  const executable = join(sandbox, 'doubao.cjs');
  const trace = join(sandbox, 'trace.jsonl');
  const started = join(sandbox, 'started');
  const release = join(sandbox, 'release');
  const recover = join(sandbox, 'recover');
  const sessionIds = { 'canvas-alpha': randomUUID(), 'canvas-beta': randomUUID() };
  const png = await sharp({ create: { width: 3, height: 2, channels: 3, background: '#ee7700' } }).png().toBuffer();
  process.env.T8PC_DOUBAO_CLI_PATH = executable;
  config.DATA_DIR = join(sandbox, 'data');
  config.OUTPUT_DIR = join(sandbox, 'output');
  const app = express();
  app.use(express.json());
  app.use('/mcp', router);
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    globalThis.fetch = originalFetch;
    if (oldExecutable === undefined) delete process.env.T8PC_DOUBAO_CLI_PATH;
    else process.env.T8PC_DOUBAO_CLI_PATH = oldExecutable;
    config.DATA_DIR = oldData;
    config.OUTPUT_DIR = oldOutput;
    await rm(sandbox, { recursive: true, force: true });
  });
  await once(server, 'listening');
  await mkdir(config.DATA_DIR);
  for (const id of Object.keys(sessionIds)) {
    await writeFile(join(config.DATA_DIR, 'canvas_' + id + '.json'), JSON.stringify({ id, nodes: [], edges: [] }));
  }

  function runFixture({ trace, started, release, recover, sessionIds }) {
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const path = require('node:path');
    const readline = require('node:readline');
    const cwd = process.cwd();
    const scope = path.basename(cwd);
    const sessionId = sessionIds[scope];
    assert.ok(sessionId);
    assert.deepEqual(process.argv.slice(2), ['acp', 'serve']);
    const emit = (message) => console.log(JSON.stringify({ jsonrpc: '2.0', ...message }));
    const update = (value) => emit({ method: 'session/update', params: { sessionId, update: value } });
    const answer = (text) => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
    const completedImage = (name, title, version, url) => update({
      sessionUpdate: 'tool_call', toolCallId: name, title, status: 'completed',
      rawInput: { model_version: version }, rawOutput: url ? { url } : undefined,
    });
    let completeSkill;
    const approveUpload = (id, name, filename) => emit({
      id, method: 'session/request_permission', params: {
        sessionId,
        toolCall: { toolCallId: name, title: 'FileBatchUpload', rawInput: { path_list: [filename] } },
        options: [{ optionId: 'once', kind: 'allow_once' }, { optionId: 'always', kind: 'allow_always' }],
      },
    });
    let freshReference;
    readline.createInterface({ input: process.stdin }).on('line', (line) => {
      const { id, method, params, result } = JSON.parse(line);
      if (method) fs.appendFileSync(trace, JSON.stringify({ scope, method, sessionId: params?.sessionId, cursor: params?.cursor }) + '\n');
      if (method === 'initialize') {
        emit({ id, result: { protocolVersion: 1 } });
      } else if (method === 'session/list') {
        if (fs.existsSync(recover) && scope === 'canvas-alpha') {
          if (params.cursor) {
            assert.deepEqual(params, { cwd, cursor: 'next-page' });
            emit({ id, result: { sessions: [{ sessionId, cwd }] } });
          } else {
            assert.deepEqual(params, { cwd });
            emit({ id, result: { sessions: [], nextCursor: 'next-page' } });
          }
        } else {
          assert.deepEqual(params, { cwd });
          emit({ id, result: { sessions: [] } });
        }
      } else if (method === 'session/new' || method === 'session/load') {
        const resuming = method === 'session/load';
        assert.deepEqual(params, resuming ? { cwd, mcpServers: [], sessionId } : { cwd, mcpServers: [] });
        if (resuming) {
          completedImage('replayed', 'image_gen', 'seedream_5.0', 'https://aka.doubaocdn.com/s/obsolete');
          answer('https://aka.doubaocdn.com/s/obsolete');
        }
        update({ sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'seedream-55' }] });
        emit({ id, result: resuming ? {} : { sessionId } });
      } else if (method === 'session/prompt') {
        assert.equal(params.sessionId, sessionId);
        const text = params.prompt[0].text;
        const { prompt, files } = JSON.parse(text.split('\n').at(-1));
        const skill = prompt === '第二张';
        assert.equal(text.startsWith('/seedream-55 '), skill);
        if (skill) assert.ok(text.includes('model_version: "seedream_5.5"'));
        const name = skill ? 'second' : prompt === '恢复后第三张' ? 'recovered' : scope === 'canvas-alpha' ? 'first' : 'separate';
        const currentUrl = 'https://aka.doubaocdn.com/s/' + name;
        const complete = () => {
          completedImage('current', skill ? 'image_edit' : 'image_gen', skill ? 'seedream_5.5' : 'default', skill ? undefined : currentUrl);
          if (skill) answer('https://aka.doubaocdn.com/s/first?alias=old\n');
          answer(currentUrl);
          emit({ id, result: { stopReason: 'end_turn' } });
        };
        if (skill) {
          assert.equal(files.length, 1);
          [freshReference] = files;
          assert.equal(path.dirname(path.dirname(freshReference)), cwd);
          assert.equal(path.basename(freshReference), 'reference-1.png');
          assert.ok(fs.existsSync(freshReference));
          completeSkill = complete;
          return approveUpload(50, 'stale-upload', path.join(cwd, 'reference-1.png'));
        }
        if (prompt !== '第一张') return complete();
        fs.writeFileSync(started, '');
        const gate = setInterval(() => {
          if (!fs.existsSync(release)) return;
          clearInterval(gate);
          complete();
        }, 10);
      } else if (id === 50) {
        assert.deepEqual(result.outcome, { outcome: 'cancelled' });
        approveUpload(51, 'current-upload', freshReference);
      } else if (id === 51) {
        assert.deepEqual(result.outcome, { outcome: 'selected', optionId: 'once' });
        update({ sessionUpdate: 'tool_call_update', toolCallId: 'current-upload', status: 'completed' });
        completeSkill();
      }
    });
  }
  const fixture = JSON.stringify({ trace, started, release, recover, sessionIds });
  await writeFile(executable, '(' + runFixture.toString() + ')(' + fixture + ');');

  const downloaded = [];
  globalThis.fetch = async (url, options) => {
    assert.equal(url.host, 'aka.doubaocdn.com');
    assert.equal(options.redirect, 'manual');
    downloaded.push(url.pathname);
    return new Response(png, { headers: { 'content-type': 'image/png' } });
  };
  const base = 'http://127.0.0.1:' + server.address().port + '/mcp/agent/cli/doubao/image';
  const post = (body) => originalFetch(base, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  const expectImage = async (request) => {
    const response = await request;
    const payload = await response.json();
    assert.equal(response.status, 200, JSON.stringify(payload));
    assert.match(payload.data.imageUrls[0], /^\/files\/output\/doubao_[a-f\d-]+\.png$/);
  };
  const readTrace = async () => (await readFile(trace, 'utf8')).trim().split('\n').map(JSON.parse);

  assert.equal((await post({ canvasId: 'canvas-missing', prompt: '找不到画布' })).status, 404);
  const first = post({ canvasId: 'canvas-alpha', prompt: '第一张' });
  let second;
  try {
    for (let i = 0; i < 250; i++) {
      if (await access(started).then(() => true, () => false)) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await access(started);
    const reference = 'data:image/png;base64,' + png.toString('base64');
    second = post({ canvasId: 'canvas-alpha', prompt: '第二张', model: 'seedream-55', images: [reference] });
    await expectImage(post({ canvasId: 'canvas-beta', prompt: '其他画布' }));
    const alpha = (await readTrace()).filter(({ scope }) => scope === 'canvas-alpha');
    assert.deepEqual(alpha.map(({ method }) => method),
      ['initialize', 'session/list', 'session/new', 'session/set_mode', 'session/prompt']);
  } finally {
    await writeFile(release, '');
    await Promise.allSettled([first, second]);
  }
  await expectImage(first);
  await expectImage(second);
  const events = await readTrace();
  for (const [scope, sessionId] of Object.entries(sessionIds)) {
    const scoped = events.filter((event) => event.scope === scope);
    const expected = ['initialize', 'session/list', 'session/new', 'session/set_mode', 'session/prompt'];
    if (scope === 'canvas-alpha') expected.push('initialize', 'session/load', 'session/set_mode', 'session/prompt');
    assert.deepEqual(scoped.map(({ method }) => method), expected);
    assert.ok(scoped.filter((event) => ['session/prompt', 'session/load'].includes(event.method))
      .every((event) => event.sessionId === sessionId));
  }
  assert.deepEqual(downloaded, ['/s/separate', '/s/first', '/s/second']);

  await rm(join(config.DATA_DIR, 'doubao-image-sessions', 'canvas-alpha.json'));
  await writeFile(recover, '');
  await expectImage(post({ canvasId: 'canvas-alpha', prompt: '恢复后第三张' }));
  assert.deepEqual((await readTrace()).slice(events.length), [
    { scope: 'canvas-alpha', method: 'initialize' },
    { scope: 'canvas-alpha', method: 'session/list' },
    { scope: 'canvas-alpha', method: 'session/list', cursor: 'next-page' },
    { scope: 'canvas-alpha', method: 'session/load', sessionId: sessionIds['canvas-alpha'] },
    { scope: 'canvas-alpha', method: 'session/set_mode', sessionId: sessionIds['canvas-alpha'] },
    { scope: 'canvas-alpha', method: 'session/prompt', sessionId: sessionIds['canvas-alpha'] },
  ]);
  assert.deepEqual(downloaded, ['/s/separate', '/s/first', '/s/second', '/s/recovered']);
});
