import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const require = createRequire(import.meta.url);
const express = require('express');
const config = require('../backend/src/config.js');
const router = require('../backend/src/routes/mcp.js');

test('embedded agent MCP bridge uses live editor data and enforces approval', async (t) => {
  const app = express();
  app.use(express.json());
  app.use('/api/mcp', router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const port = server.address().port;
  const previousPort = config.PORT;
  config.PORT = port;
  t.after(() => {
    config.PORT = previousPort;
    server.closeAllConnections();
    server.close();
  });
  const base = `http://127.0.0.1:${port}/api/mcp`;
  const post = (path: string, body: unknown, signal?: AbortSignal) => fetch(`${base}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
  });
  const nextCommand = async (canvasId: string) => {
    for (let i = 0; i < 50; i += 1) {
      const payload = await (await fetch(`${base}/commands/next?canvasId=${canvasId}`)).json();
      if (payload.data) return payload.data;
      await delay(20);
    }
    throw new Error('command not queued');
  };

  await t.test('tool discovery returns only current-canvas tools', async () => {
    const payload = await (await fetch(`${base}/agent/tools`)).json();
    assert.ok(payload.tools.some((tool: { name: string }) => tool.name === 'canvas_bind_materials'));
    assert.ok(payload.tools.some((tool: any) => tool.name === 'canvas_tidy_layout'));
    assert.ok(!payload.tools.some((tool: any) => tool.name === 'canvas_delete'));
    assert.ok(payload.tools.some((tool: any) => tool.name === 'canvas_local_character_assets'));
    const remote = await (await fetch(`${base}/agent/tools`, { headers: { 'X-Forwarded-For': '192.0.2.1' } })).json();
    assert.ok(!remote.tools.some((tool: any) => tool.name === 'canvas_local_character_assets'));
  });

  await t.test('previews only local image names and imports just the approved selection', async (t) => {
    const tempRoot = await realpath(tmpdir());
    const fixture = await mkdtemp(path.join(tempRoot, 'canvas-local-assets-'));
    const inputDir = path.join(fixture, 'input');
    const directory = path.join(fixture, '人物资产');
    const previousInput = config.INPUT_DIR;
    config.INPUT_DIR = inputDir;
    t.after(async () => {
      config.INPUT_DIR = previousInput;
      assert.equal(path.dirname(await realpath(fixture)), tempRoot);
      await rm(fixture, { recursive: true, force: true });
    });
    const portrait = '天禧正面.png';
    const costume = '天禧服装.jpg';
    const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY9kAAAAASUVORK5CYII=', 'base64');
    await mkdir(directory);
    await mkdir(inputDir);
    await mkdir(path.join(directory, '子目录'));
    await Promise.all([
      writeFile(path.join(directory, portrait), image),
      writeFile(path.join(directory, costume), image),
      writeFile(path.join(directory, '苏曼.png'), image),
      writeFile(path.join(directory, '天禧剧本.txt'), 'text-only'),
      writeFile(path.join(directory, '子目录', '天禧隐藏.png'), image),
    ]);
    const canvasId = 'character-assets';
    const name = 'canvas_local_character_assets';
    const previewArgs = { action: 'preview', directory, characterNames: ['天禧'] };
    const request = { name, canvasId, arguments: previewArgs };
    const remoteCall = await fetch(`${base}/agent/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://192.0.2.1:18766' },
      body: JSON.stringify({ ...request, approved: true }),
    });
    assert.equal(remoteCall.status, 403);
    const beforePreview = await post('/agent/call', request);
    assert.equal(beforePreview.status, 409);
    assert.deepEqual((await beforePreview.json()).localAssetConfirmation, { directory });
    const preview = async () => {
      const response = await post('/agent/call', { ...request, approved: true });
      assert.equal(response.status, 200);
      return (await response.json()).result.data;
    };
    const listed = await preview();
    assert.deepEqual(new Set(listed.fileNames), new Set([portrait, costume]));
    assert.equal(listed.truncated, false);
    assert.ok(!JSON.stringify(listed).includes(image.toString('base64')));
    const importArgs = { action: 'import', previewId: listed.previewId, fileNames: [portrait] };
    const stageImport = (args: typeof importArgs, approved = false, target = canvasId) => post('/agent/call', {
      name, canvasId: target, arguments: args, approved,
    });
    assert.equal((await stageImport(importArgs, true, 'different-canvas')).status, 400);
    assert.equal((await stageImport({ ...importArgs, fileNames: ['../outside.png'] }, true)).status, 400);
    const beforeImport = await stageImport(importArgs);
    assert.equal(beforeImport.status, 409);
    assert.deepEqual((await beforeImport.json()).localAssetConfirmation, { directory, fileNames: [portrait] });

    const stale = await preview();
    await writeFile(path.join(directory, costume), 'changed after preview');
    const staleResult = await stageImport({ ...importArgs, previewId: stale.previewId, fileNames: [costume] }, true);
    assert.equal(staleResult.status, 400);
    assert.match((await staleResult.json()).error, /重新预览/);

    const pending = stageImport(importArgs, true);
    const read = await nextCommand(canvasId);
    assert.equal(read.commands[0].action, 'read_canvas');
    await post(`/commands/${read.id}/result`, { ok: true, result: [{ ok: true, data: { nodes: [], edges: [] } }] });
    const write = await nextCommand(canvasId);
    assert.equal(write.commands.length, 1);
    assert.equal(write.commands[0].action, 'import_media');
    const [item] = write.commands[0].items;
    assert.equal(write.commands[0].items.length, 1);
    assert.equal(item.name, portrait);
    assert.deepEqual(await readFile(path.join(inputDir, path.basename(item.url))), image);
    await post(`/commands/${write.id}/result`, { ok: true, result: [{
      ok: true, action: 'import_media', data: { nodeIds: ['portrait-upload'], canvasSave: { status: 'saved', canvasId, revision: 1 } },
    }] });
    const imported = await pending;
    assert.equal(imported.status, 200);
    assert.deepEqual((await imported.json()).result.data.result[0].data.nodeIds, ['portrait-upload']);
    assert.equal((await stageImport(importArgs, true)).status, 400);
  });

  await t.test('reads unsaved nodes via the editor and redacts credential fields', async () => {
    const pending = post('/agent/call', { name: 'canvas_get', arguments: {}, canvasId: 'live' });
    const command = await nextCommand('live');
    assert.equal(command.commands[0].action, 'read_canvas');
    await post(`/commands/${command.id}/result`, {
      ok: true, result: [{ ok: true, data: { nodes: [{ id: 'unsaved-node', data: { text: 'live text', apiKey: 'test-only-value' } }], edges: [] } }],
    });
    const payload = await (await pending).json();
    assert.equal(payload.result.data.nodes[0].id, 'unsaved-node');
    assert.equal(payload.result.data.nodes[0].data.apiKey, '[redacted]');
    assert.equal((await fetch(`${base}/commands/${command.id}`)).status, 404);
  });

  await t.test('lists referenceable materials from the open editor, including unsaved nodes', async () => {
    const pending = post('/agent/call', { name: 'canvas_get', arguments: { materialsOnly: true }, canvasId: 'live' });
    const command = await nextCommand('live');
    assert.equal(command.commands[0].action, 'read_canvas');
    await post(`/commands/${command.id}/result`, { ok: true, result: [{ ok: true, data: {
      nodes: [{ id: 'suman-voice', type: 'upload', data: {
        label: '苏曼音色', assetId: 'voice-suman', audioUrl: '/files/input/suman.wav',
      } }], edges: [],
    } }] });
    const { result } = await (await pending).json();
    assert.equal(result.data.canvasId, 'live');
    assert.deepEqual(result.data.materials.map(({ kind, url, sourceNodeId, nodeLabel, assetId }: any) => (
      { kind, url, sourceNodeId, nodeLabel, assetId }
    )), [{ kind: 'audio', url: '/files/input/suman.wav', sourceNodeId: 'suman-voice', nodeLabel: '苏曼音色', assetId: 'voice-suman' }]);
  });

  await t.test('asks the editor for just the target nodes and preserves live canvas counts', async () => {
    const pending = post('/agent/call', {
      name: 'canvas_get', arguments: { nodeIds: ['target-b', 'missing', 'target-a'], includeEdges: false }, canvasId: 'live',
    });
    const command = await nextCommand('live');
    assert.deepEqual(command.commands, [{ action: 'read_canvas', nodeIds: ['target-b', 'missing', 'target-a'], includeEdges: false }]);
    await post(`/commands/${command.id}/result`, { ok: true, result: [{ ok: true, data: {
      nodes: [{ id: 'target-a', data: { prompt: 'Unsaved change' } }, { id: 'target-b' }],
      edges: [], totalNodeCount: 80,
    } }] });
    const { result } = await (await pending).json();
    assert.deepEqual(result.data.nodes.map((node: { id: string }) => node.id), ['target-b', 'target-a']);
    assert.equal(result.data.nodes[1].data.prompt, 'Unsaved change');
    assert.equal(result.data.totalNodeCount, 80);
    assert.equal(result.data.returnedNodeCount, 2);
    assert.deepEqual(result.data.missingNodeIds, ['missing']);
    assert.deepEqual(result.data.edges, []);
  });

  await t.test('model-supplied confirmation cannot run commands and another canvas is rejected', async () => {
    const response = await post('/agent/call', {
      name: 'canvas_execute_commands', canvasId: 'live',
      arguments: { approved: true, commands: [{ action: 'delete_selected', confirm: true }] },
    });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, 'CONFIRMATION_REQUIRED');
    const next = await (await fetch(`${base}/commands/next?canvasId=live`)).json();
    assert.equal(next.data, null);
    const crossCanvas = await post('/agent/call', { name: 'canvas_get', canvasId: 'live', arguments: { canvasId: 'other' }, approved: true });
    assert.equal(crossCanvas.status, 400);
  });

  await t.test('Agent receipts preserve each command result and omit the original write payload', async () => {
    const pending = post('/agent/call', {
      name: 'canvas_execute_commands', canvasId: 'live', approved: true,
      arguments: { commands: [
        { action: 'update_node_data', nodeId: 'unsaved-node', data: { text: 'new' } },
        { action: 'update_node_data', nodeId: 'changed-node', data: { text: 'another edit' } },
      ] },
    });
    const command = await nextCommand('live');
    assert.equal(command.commands[0].action, 'update_node_data');
    const result = [
      { ok: true, data: { nodeId: 'unsaved-node', canvasSave: { status: 'saved', canvasId: 'live', revision: 7 } } },
      { ok: false, message: '节点已被其他编辑者修改', data: { nodeId: 'changed-node' } },
    ];
    await post(`/commands/${command.id}/result`, { ok: false, result });
    const payload = await (await pending).json();
    assert.equal(payload.result.data.id, command.id);
    assert.equal(payload.result.data.status, 'failed');
    assert.deepEqual(payload.result.data.result, result);
    assert.equal(Object.hasOwn(payload.result.data, 'commands'), false);

    const status = (await (await post('/agent/call', {
      name: 'canvas_command_status', canvasId: 'live', arguments: { commandId: command.id },
    })).json()).result.data;
    assert.deepEqual(status, payload.result.data);
    const publicStatus = (await (await fetch(`${base}/commands/${command.id}`)).json()).data;
    assert.deepEqual(publicStatus.commands, command.commands);
  });

  await t.test('missing canvas ID cannot consume a scoped command', async () => {
    const queued = await (await post('/commands', { canvasId: 'scoped', commands: [{ action: 'fit_view' }] })).json();
    const unscoped = await (await fetch(`${base}/commands/next`)).json();
    assert.equal(unscoped.data, null);
    const scoped = await nextCommand('scoped');
    assert.equal(scoped.id, queued.data.id);
    await post(`/commands/${scoped.id}/result`, { ok: true, result: [] });
  });

  await t.test('aborted request removes queued work before the editor can run it', async () => {
    const controller = new AbortController();
    const pending = post('/agent/call', {
      name: 'canvas_execute_commands', canvasId: 'cancelled', arguments: { commands: [{ action: 'fit_view' }] },
    }, controller.signal).catch((error) => error);
    await delay(100);
    controller.abort();
    assert.equal((await pending).name, 'AbortError');
    await delay(100);
    const next = await (await fetch(`${base}/commands/next?canvasId=cancelled`)).json();
    assert.equal(next.data, null);
  });
  await t.test('a switched or expired claim is returned to the queue and duplicate receipts keep their original result', async (t) => {
    const now = Date.now();
    const clock = t.mock.method(Date, 'now', () => now);
    const target = 'handoff';
    const queued = (await (await post('/commands', { canvasId: target, commands: [{ action: 'add_node' }] })).json()).data;
    const claim = async () => (await (await fetch(`${base}/commands/next?canvasId=${target}&claim=1`)).json()).data;
    const first = await claim();
    assert.equal(first.id, queued.id);
    assert.equal(first.status, 'claimed');
    assert.equal(await claim(), null);
    assert.equal((await post(`/commands/${first.id}/release`, { claimToken: first.claimToken })).status, 200);
    const expired = await claim();
    clock.mock.mockImplementation(() => now + 11_000);
    const second = await claim();
    assert.equal(second.id, first.id);
    assert.notEqual(second.claimToken, expired.claimToken);
    assert.equal((await post(`/commands/${first.id}/start`, { claimToken: first.claimToken })).status, 409);
    assert.equal((await post(`/commands/${second.id}/start`, { claimToken: second.claimToken })).status, 200);
    assert.equal((await post(`/commands/${second.id}/start`, { claimToken: second.claimToken })).status, 200);
    clock.mock.mockImplementation(() => now + 22_000);
    assert.equal(await claim(), null);
    const url = `/commands/${second.id}/result`;
    const result = [{ ok: true, data: { canvasSave: { status: 'saved', revision: 7 } } }];
    assert.equal((await post(url, { claimToken: first.claimToken, ok: true, result })).status, 409);
    assert.equal((await post(url, { claimToken: second.claimToken, ok: true, result })).status, 200);
    const retried = await (await post(url, { claimToken: second.claimToken, ok: false, result: [] })).json();
    assert.equal(retried.data.status, 'completed');
    assert.deepEqual(retried.data.result, result);
  });

  await t.test('a wait timeout leaves the command queued and queryable on its canvas', async () => {
    const request = await post('/agent/call', {
      name: 'canvas_execute_commands', canvasId: 'async-editor', arguments: { timeoutMs: 1000, commands: [{ action: 'fit_view' }] },
    });
    const receipt = (await request.json()).result.data;
    assert.equal(receipt.status, 'queued');
    assert.equal(receipt.timedOut, true);
    assert.equal(receipt.continuationIncomplete, undefined);
    const query = (canvasId: string) => post('/agent/call', {
      name: 'canvas_command_status', canvasId, arguments: { commandId: receipt.id },
    });
    assert.equal((await query('different-editor')).status, 400);
    const status = (await (await query('async-editor')).json()).result.data;
    assert.equal(status.status, 'queued');
    assert.equal(Object.hasOwn(status, 'continuationIncomplete'), false);
    assert.equal((await nextCommand('async-editor')).id, receipt.id);
  });

  await t.test('material binding stops before writing when the prompt changed after planning', async () => {
    const canvasId = 'changed-binding-prompt';
    const pending = post('/agent/call', { name: 'canvas_bind_materials', canvasId, approved: true, arguments: {
      targetNodeId: 'image-target', sourceNodeIds: ['image-source'], expectedPrompt: 'earlier prompt',
    } });
    const read = await nextCommand(canvasId);
    assert.equal(read.commands[0].action, 'read_canvas');
    await post(`/commands/${read.id}/result`, { ok: true, result: [{ ok: true, data: {
      nodes: [
        { id: 'image-target', type: 'image-v4', data: { prompt: 'newly edited prompt' } },
        { id: 'image-source', type: 'upload', data: { imageUrl: '/files/input/fixture.png' } },
      ],
      edges: [],
    } }] });

    const response = await pending;
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /提示词已变化/);
    const next = await (await fetch(`${base}/commands/next?canvasId=${canvasId}`)).json();
    assert.equal(next.data, null);
  });

  await t.test('a composite bind timeout returns the original command to check without restarting the bind', async () => {
    const canvasId = 'delayed-bind';
    const pending = post('/agent/call', { name: 'canvas_bind_materials', canvasId, approved: true, arguments: {
      targetNodeId: 'image-target', sourceNodeIds: ['image-source'], timeoutMs: 1000,
    } });
    const read = await nextCommand(canvasId);
    assert.equal(read.commands[0].action, 'read_canvas');
    await post(`/commands/${read.id}/result`, { ok: true, result: [{ ok: true, data: {
      nodes: [
        { id: 'image-target', type: 'image-v4', data: { prompt: 'existing prompt' } },
        { id: 'image-source', type: 'upload', data: { imageUrl: '/files/input/fixture.png' } },
      ],
      edges: [],
    } }] });

    const response = await pending;
    assert.equal(response.status, 200);
    const receipt = (await response.json()).result.data;
    assert.match(receipt.id, /^mcp-command-/);
    assert.equal(receipt.status, 'queued');
    assert.equal(receipt.timedOut, true);
    assert.equal(receipt.continuationIncomplete, true);

    const bind = await nextCommand(canvasId);
    assert.equal(bind.id, receipt.id);
    assert.equal(bind.commands[0].action, 'bind_materials');
    const result = [{ ok: true, data: { nodeId: 'image-target', canvasSave: { status: 'saved', canvasId, revision: 8 } } }];
    await post(`/commands/${bind.id}/result`, { ok: true, result });
    const status = (await (await post('/agent/call', {
      name: 'canvas_command_status', canvasId, arguments: { commandId: receipt.id },
    })).json()).result.data;
    assert.equal(status.status, 'completed');
    assert.equal(status.continuationIncomplete, true);
    assert.deepEqual(status.result, result);
    assert.equal(Object.hasOwn(status, 'commands'), false);
    const externalStatus = (await (await fetch(`${base}/commands/${bind.id}`)).json()).data;
    assert.equal(Object.hasOwn(externalStatus, 'continuationIncomplete'), false);
    const next = (await (await fetch(`${base}/commands/next?canvasId=${canvasId}`)).json()).data;
    assert.equal(next, null);
  });

  await t.test('a composite tool cannot report verification while its owned write is still queued', async (t) => {
    const mcp = require('../tools/mcp-canvas/server.cjs');
    const canvasId = 'pending-verification';
    t.mock.method(mcp, 'callToolWithTransport', async (
      _name: string, _args: unknown, transport: (path: string, options: RequestInit) => Promise<unknown>,
    ) => {
      await transport('/mcp/commands', {
        method: 'POST', body: JSON.stringify({
          canvasId, commands: [{ action: 'update_node_data', nodeId: 'target', data: { label: 'after' } }],
        }),
      });
      return { targetNodeId: 'target', verified: true };
    });

    const response = await post('/agent/call', {
      name: 'canvas_bind_materials', canvasId, approved: true, arguments: {},
    });
    assert.equal(response.status, 200);
    const { result } = await response.json();
    assert.equal(result.verified, undefined);
    assert.equal(result.data.continuationIncomplete, true);
    const command = await nextCommand(canvasId);
    assert.equal(command.id, result.data.id);
    await post(`/commands/${command.id}/result`, { ok: true, result: [] });
  });

  await t.test('a composite tool preserves an unconfirmed save receipt while separately reporting verification errors', async () => {
    app.get('/api/canvas/bind-saved-with-verification-error', (_req, res) => {
      res.json({ success: true, data: { nodes: [], edges: [], revision: 8 } });
    });
    for (const saved of [false, true]) {
      const canvasId = saved ? 'bind-saved-with-verification-error' : 'bind-save-unconfirmed';
      const pending = post('/agent/call', { name: 'canvas_bind_materials', canvasId, approved: true, arguments: {
        targetNodeId: 'image-target', sourceNodeIds: ['image-source'],
      } });
      const read = await nextCommand(canvasId);
      await post(`/commands/${read.id}/result`, { ok: true, result: [{ ok: true, data: {
        nodes: [
          { id: 'image-target', type: 'image-v4', data: { prompt: 'existing prompt' } },
          { id: 'image-source', type: 'upload', data: { imageUrl: '/files/input/fixture.png' } },
        ],
        edges: [],
      } }] });
      const write = await nextCommand(canvasId);
      assert.equal(write.commands[0].action, 'bind_materials');
      const canvasSave = saved ? { status: 'saved', canvasId, revision: 8 }
        : { status: 'unconfirmed', canvasId, error: '编辑器连接中断' };
      const result = [{ ok: saved, message: '素材节点处理失败', data: { nodeId: 'image-target', canvasSave } }];
      await post(`/commands/${write.id}/result`, { ok: saved, result });

      const response = await pending;
      const body = await response.json();
      if (saved) {
        assert.equal(response.status, 400);
        assert.equal(body.success, false);
        assert.match(body.error, /保存后读回的素材连线或引用发生变化/);
      } else {
        assert.equal(response.status, 200);
        const receipt = body.result.data;
        assert.equal(receipt.id, write.id);
        assert.equal(receipt.status, 'failed');
        assert.deepEqual(receipt.result, result);
        assert.equal(Object.hasOwn(receipt, 'timedOut'), false);
        assert.equal(Object.hasOwn(receipt, 'commands'), false);
      }
    }
  });
});
