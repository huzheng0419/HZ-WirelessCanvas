import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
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
    assert.equal(payload.tools.length, 18);
    assert.ok(payload.tools.some((tool: { name: string }) => tool.name === 'canvas_bind_materials'));
    assert.ok(payload.tools.some((tool: any) => tool.name === 'canvas_tidy_layout'));
    assert.ok(!payload.tools.some((tool: any) => tool.name === 'canvas_delete'));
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

  await t.test('confirmed execution returns structured real node IDs', async () => {
    const pending = post('/agent/call', {
      name: 'canvas_execute_commands', canvasId: 'live', approved: true,
      arguments: { commands: [{ action: 'update_node_data', nodeId: 'unsaved-node', data: { text: 'new' } }] },
    });
    const command = await nextCommand('live');
    assert.equal(command.commands[0].action, 'update_node_data');
    await post(`/commands/${command.id}/result`, { ok: true, result: [{ ok: true, data: { nodeId: 'unsaved-node' } }] });
    const payload = await (await pending).json();
    assert.equal(payload.result.data.result[0].data.nodeId, 'unsaved-node');
    assert.equal(payload.result.data.status, 'completed');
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
    const query = (canvasId: string) => post('/agent/call', {
      name: 'canvas_command_status', canvasId, arguments: { commandId: receipt.id },
    });
    assert.equal((await query('different-editor')).status, 400);
    assert.equal((await (await query('async-editor')).json()).result.data.status, 'queued');
    assert.equal((await nextCommand('async-editor')).id, receipt.id);
  });
});
