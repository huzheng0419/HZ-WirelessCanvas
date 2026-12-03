import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { bindAgentPreparationReferences, parseAgentTurn, readAgentApiReply, readAgentApiResponse, routeAgentSeedreamImage, runAgentToolLoop } from '../src/services/agentMcp.ts';

const require = createRequire(import.meta.url);
const { agentTools, prepareAgentToolCall, callToolWithTransport } = require('../tools/mcp-canvas/server.cjs');

test('MCP module loads without starting stdio or registering process handlers', () => {
  const result = spawnSync(process.execPath, ['-e', `
    const before = process.stdin.listenerCount('data');
    const errors = process.listenerCount('uncaughtException');
    require('./tools/mcp-canvas/server.cjs');
    if (process.stdin.listenerCount('data') !== before || process.listenerCount('uncaughtException') !== errors) process.exit(1);
  `], { cwd: new URL('..', import.meta.url), encoding: 'utf8', timeout: 5000 });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '');
});

test('stdio MCP initialize and tools/list remain available', () => {
  const result = spawnSync(process.execPath, ['tools/mcp-canvas/server.cjs'], {
    cwd: new URL('..', import.meta.url), encoding: 'utf8', timeout: 5000,
    input: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n'
      + JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n',
  });
  assert.equal(result.status, 0, result.stderr);
  const responses = result.stdout.trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(responses[0].result.serverInfo.name, 'hz-wireless-canvas');
  assert.ok(responses[1].result.tools.some((tool: any) => tool.name === 'canvas_create'));
});

test('agent scope excludes whole-canvas replacement and cross-canvas access', () => {
  assert.equal(agentTools.length, 18);
  assert.ok(agentTools.some((tool: any) => tool.name === 'canvas_command_status'));
  assert.ok(agentTools.some((tool: any) => tool.name === 'canvas_tidy_layout'));
  for (const name of ['canvas_create', 'canvas_delete', 'canvas_update', 'image_generate']) {
    assert.throws(() => prepareAgentToolCall(name, {}, 'current', true));
  }
  assert.throws(() => prepareAgentToolCall('canvas_get', { canvasId: 'other' }, 'current', true));
  assert.throws(() => prepareAgentToolCall('canvas_get', {}, null));
  assert.equal(prepareAgentToolCall('canvas_get', {}, 'current').canvasId, 'current');
});

test('model arguments cannot grant approval for destructive operations or paid runs', () => {
  for (const action of ['delete_selected', 'delete_nodes', 'delete_edge', 'update_node_data', 'run_all', 'run_node', 'run_selected']) {
    const raw = { approved: true, commands: [{ action, confirm: true }] };
    assert.throws(() => prepareAgentToolCall('canvas_execute_commands', raw, 'current'), { code: 'CONFIRMATION_REQUIRED' });
    const approved = prepareAgentToolCall('canvas_execute_commands', raw, 'current', true);
    assert.equal(approved.commands[0].confirm, true);
  }
  for (const name of ['canvas_run_all', 'canvas_run_node', 'canvas_bind_materials', 'canvas_set_mentions', 'canvas_import_media', 'canvas_prepare_video', 'canvas_prepare_image']) {
    assert.throws(() => prepareAgentToolCall(name, {}, 'current'), { code: 'CONFIRMATION_REQUIRED' });
  }
  assert.throws(() => prepareAgentToolCall('canvas_execute_commands', { commands: [{ action: 'arbitrary_code' }] }, 'current', true));
  assert.equal(prepareAgentToolCall('canvas_apply_template', { autoRun: true }, 'current').autoRun, false);
  const preparation = prepareAgentToolCall('canvas_prepare_video', { autoRun: true, allowNumericPrompt: true }, 'current', true);
  assert.equal(preparation.autoRun, false);
  assert.equal(preparation.allowNumericPrompt, false);
  const canvasReferences = { references: [{ kind: 'image', sourceNodeId: 'actor' }], autoRun: true };
  assert.equal(prepareAgentToolCall('canvas_prepare_video', canvasReferences, 'current').autoRun, false);
  assert.throws(() => prepareAgentToolCall('canvas_prepare_video', {
    ...canvasReferences, targetNodeId: 'shot', replaceMaterialEdges: true,
  }, 'current'), { code: 'CONFIRMATION_REQUIRED' });
  assert.equal(prepareAgentToolCall('canvas_execute_commands', {
    commands: [{ action: 'prepare_video', autoRun: true }],
  }, 'current').commands[0].autoRun, false);
  assert.doesNotThrow(() => prepareAgentToolCall('canvas_execute_commands', { commands: [{ action: 'prepare_image', autoRun: false }] }, 'current'));
  assert.doesNotThrow(() => prepareAgentToolCall('canvas_cancel_run', {}, 'current'));
});

test('agent grounds repeated chat references in the selected assets before assigning node numbers', () => {
  const media = [
    { token: '@image8', kind: 'image' as const, url: '/files/input/chen.png', sourceNodeId: 'chen' },
    { token: '@audio4', kind: 'audio' as const, url: '/files/input/chen.wav', sourceNodeId: 'chen-voice' },
  ];
  const bound = bindAgentPreparationReferences({
    name: 'canvas_prepare_video',
    arguments: { prompt: '陈默 @image8。陈默 @image8 说 @audio4：{进来。}', autoRun: true },
  }, media);
  assert.equal(bound.arguments.promptTemplate, '陈默 {{ref:chat-image8}}。陈默 {{ref:chat-image8}} 说 {{ref:chat-audio4}}：{进来。}');
  assert.deepEqual((bound.arguments.references as any[]).map(({ kind, sourceNodeId, url }) => ({ kind, sourceNodeId, url })),
    media.map(({ kind, sourceNodeId, url }) => ({ kind, sourceNodeId, url })));
  assert.equal(bound.arguments.autoRun, false);

  assert.throws(() => bindAgentPreparationReferences({
    name: 'canvas_prepare_video', arguments: { promptTemplate: '{{ref:chat-image6}}' },
  }, media), /找不到聊天素材 @image6/);
});

test('tidy layout is available to the agent without a confirmation', () => {
  const names = agentTools.map((tool: any) => tool.name);
  assert.ok(names.includes('canvas_tidy_layout'), '智能体工具列表应包含 canvas_tidy_layout');
  const tool = agentTools.find((item: any) => item.name === 'canvas_tidy_layout');
  assert.match(tool.description, /上游.*下游/);
  assert.match(tool.description, /素材/);
  assert.match(tool.description, /输出/);

  // 通过 canvas_execute_commands 调用也不需要确认（只移动位置，不删除不生成）。
  const prepared = prepareAgentToolCall('canvas_execute_commands', {
    commands: [{ action: 'tidy_layout', scope: 'all' }],
  }, 'current');
  assert.equal(prepared.commands[0].action, 'tidy_layout');
  assert.equal(prepared.commands[0].scope, 'all');

  // 顶层工具同样不需要确认。
  const topLevel = prepareAgentToolCall('canvas_tidy_layout', { scope: 'selected' }, 'current');
  assert.equal(topLevel.canvasId, 'current');
  assert.equal(topLevel.scope, 'selected');
  assert.throws(
    () => prepareAgentToolCall('canvas_execute_commands', { commands: [{ action: 'tidy_layout_unknown' }] }, 'current'),
    /不支持的画布命令/,
  );
});

test('canvas_set_mentions writes complete @imageN tokens instead of matching @image10', async () => {
  const imageUrls = Array.from({ length: 10 }, (_, index) => `/files/input/${index + 1}.png`);
  const canvas = {
    nodes: [
      { id: 'upload-1', type: 'upload', data: { imageUrls } },
      { id: 'video-1', type: 'seedance', data: { prompt: '@image10 的镜头' } },
    ],
    edges: [{ id: 'edge-1', source: 'upload-1', target: 'video-1' }],
  };
  let queued: any = null;
  await callToolWithTransport('canvas_set_mentions', { canvasId: 'canvas-1', nodeId: 'video-1', wait: false }, async (path: string, init: any) => {
    if (path === '/canvas/canvas-1') return { data: canvas };
    if (path === '/mcp/commands') {
      queued = JSON.parse(init.body);
      return { data: { id: 'cmd-1', status: 'queued' } };
    }
    return { data: {} };
  });

  const update = queued.commands[0];
  assert.equal(update.action, 'update_node_data');
  const prompt = update.data.prompt;
  // @image1 不能因为 "@image10".includes("@image1") 就被当成"已经有了"而漏掉。
  assert.match(prompt, /@image1(?!\d)/);
  assert.match(prompt, /@image10/);
  const mentions = update.data.promptMentions;
  assert.equal(mentions.length, 10);
  for (const mention of mentions) {
    assert.equal(prompt.slice(mention.start, mention.end), mention.token, `${mention.token} 的位置必须是完整 token`);
  }
});

test('canvas_prepare_image reuses an existing canvas material without re-uploading it', async () => {
  const calls: string[] = [];
  let queued: any = null;
  const call = routeAgentSeedreamImage({
    name: 'canvas_prepare_image',
    arguments: { canvasId: 'canvas-1', images: ['/files/input/existing.png'], prompt: '保留人物姿态', autoRun: true, wait: false },
  });
  await callToolWithTransport(call.name, call.arguments, async (path: string, init: any) => {
    calls.push(path);
    if (path === '/canvas/canvas-1') {
      return { data: { nodes: [{ id: 'upload-existing', type: 'upload', data: { imageUrls: ['/files/input/existing.png'] } }], edges: [] } };
    }
    if (path === '/mcp/commands') {
      queued = JSON.parse(init.body);
      return { data: { id: 'cmd-1', status: 'queued' } };
    }
    throw new Error(`unexpected request ${path}`);
  });
  assert.equal(calls.includes('/mcp/import-media'), false);
  assert.equal(queued.commands[0].action, 'prepare_image');
  assert.equal(queued.commands[0].providerId, 'doubao-image-cli');
  assert.equal(queued.commands[0].model, 'seedream-55');
  assert.equal(queued.commands[0].autoRun, false);
  assert.equal(queued.commands[0].items[0].sourceNodeId, 'upload-existing');
  assert.equal(queued.commands[0].items[0].url, '/files/input/existing.png');
});

test('assistant routes Doubao image nodes to the selected Seedream 5.5 source', () => {
  const other = { action: 'add_node', type: 'image-v4', data: { imageV4ProviderId: 'xixiapi' } };
  const text = { action: 'add_node', type: 'text', data: { prompt: 'caption' } };
  const call = {
    name: 'canvas_execute_commands',
    arguments: { commands: [{ action: 'add_node', type: 'image-v4', data: { prompt: 'draw', imageV4ProviderId: 'doubao-image-cli' } }, other, text] },
  };
  assert.deepEqual(routeAgentSeedreamImage(call).arguments.commands, [{
    action: 'add_node',
    type: 'image-v4',
    data: { prompt: 'draw', imageV4ProviderId: 'doubao-image-cli', providerId: 'doubao-image-cli', providerSource: 'doubao-cli', providerModel: 'seedream-55' },
  }, other, text]);
  assert.deepEqual(routeAgentSeedreamImage(call, 'volcengine').arguments.commands, [{
    action: 'add_node',
    type: 'image-v4',
    data: { prompt: 'draw', imageV4ProviderId: 'volcengine', providerId: 'volcengine', providerSource: 'volcengine', providerModel: 'doubao-seedream-5-5-261028' },
  }, other, text]);
  const explicit = routeAgentSeedreamImage(call, 'doubao-cli', true).arguments.commands as Array<typeof other>;
  assert.equal(explicit[1].data.imageV4ProviderId, 'doubao-image-cli');
});

test('canvas_import_media returns existing material instead of creating a duplicate', async () => {
  const calls: string[] = [];
  const result = await callToolWithTransport('canvas_import_media', {
    canvasId: 'canvas-1', sources: ['/files/input/existing.png'], kind: 'image', wait: false,
  }, async (path: string) => {
    calls.push(path);
    if (path === '/canvas/canvas-1') {
      return { data: { nodes: [{ id: 'upload-existing', type: 'upload', data: { imageUrl: '/files/input/existing.png' } }], edges: [] } };
    }
    throw new Error(`unexpected request ${path}`);
  });
  assert.equal(calls.includes('/mcp/import-media'), false);
  assert.equal(result.reused, true);
  assert.deepEqual(result.data.nodeIds, ['upload-existing']);
});

test('canvas_prepare_video reuses existing canvas images before queueing the workflow', async () => {
  let queued: any = null;
  await callToolWithTransport('canvas_prepare_video', {
    canvasId: 'canvas-1', images: ['/files/input/existing.png'], prompt: '保持镜头连续', wait: false,
  }, async (path: string, init: any) => {
    if (path === '/canvas/canvas-1') {
      return { data: { nodes: [{ id: 'upload-existing', type: 'upload', data: { imageUrls: ['/files/input/existing.png'] } }], edges: [] } };
    }
    if (path === '/mcp/commands') {
      queued = JSON.parse(init.body);
      return { data: { id: 'cmd-2', status: 'queued' } };
    }
    if (path === '/mcp/import-media') throw new Error('existing image must not be uploaded');
    throw new Error(`unexpected request ${path}`);
  });
  assert.equal(queued.commands[0].action, 'prepare_video');
  assert.equal(queued.commands[0].items[0].sourceNodeId, 'upload-existing');
});

test('shared MCP tools isolate concurrent transports', async () => {
  const results = await Promise.all(['one', 'two'].map((id) => callToolWithTransport('canvas_find_nodes', { canvasId: id }, async (path: string) => {
    await new Promise((resolve) => setTimeout(resolve, id === 'one' ? 10 : 1));
    assert.equal(path, `/canvas/${id}`);
    return { data: { nodes: [{ id, type: 'text', data: { text: id } }] } };
  })));
  assert.equal(results[0].nodes[0].id, 'one');
  assert.equal(results[1].nodes[0].id, 'two');
});

test('parser supports tool envelopes and legacy commands but rejects invalid calls', () => {
  assert.equal(parseAgentTurn('普通回答').reply, '普通回答');
  assert.equal(parseAgentTurn('```json\n{"reply":"", "commands":[{"action":"fit_view"}]}\n```').tools[0].name, 'canvas_execute_commands');
  const dsml = `<| |DSML| | calls>\n<| |DSML| | invoke\nname="canvas_get">\n<| |DSML| | parameter\nname="arguments" string="false">\n{"canvasId":"canvas-1"}\n<| |DSML| | parameter>\n<| |DSML| | invoke>\n<| |DSML| | calls>`;
  assert.deepEqual(parseAgentTurn(dsml).tools, [{ name: 'canvas_get', arguments: { canvasId: 'canvas-1' } }]);
  assert.throws(() => parseAgentTurn('{"tools":[{"name":"canvas_get", "arguments":[]}]}'));
  assert.throws(() => parseAgentTurn('{"tools":['));
});

const spacedDsmlLookup = `< ｜ ｜ DSML ｜ ｜ calls>
< ｜ ｜ DSML ｜ ｜ invoke name="canvas_get">
< ｜ ｜ DSML ｜ ｜ parameter name="arguments" string="false">{"canvasId":"canvas-1","materialsOnly":true,"materialQuery":"天禧"}</ ｜ ｜ DSML ｜ ｜ parameter>
</ ｜ ｜ DSML ｜ ｜ invoke>
< ｜ ｜ DSML ｜ ｜ invoke name="canvas_find_nodes">
< ｜ ｜ DSML ｜ ｜ parameter name="arguments" string="false">{"canvasId":"canvas-1","query":"16"}</ ｜ ｜ DSML ｜ ｜ parameter>
</ ｜ ｜ DSML ｜ ｜ invoke>
</ ｜ ｜ DSML ｜ ｜ calls>`;

const nativeDsmlLookup = `<｜DSML｜tool_calls>
<｜DSML｜invoke name="canvas_get">
<｜DSML｜parameter name="canvasId" string="true">canvas-1</｜DSML｜parameter>
<｜DSML｜parameter name="materialsOnly" string="false">true</｜DSML｜parameter>
<｜DSML｜parameter name="materialQuery" string="true">天禧</｜DSML｜parameter>
</｜DSML｜invoke>
<｜DSML｜invoke name="canvas_find_nodes">
<｜DSML｜parameter name="canvasId" string="true">canvas-1</｜DSML｜parameter>
<｜DSML｜parameter name="query" string="true">#16</｜DSML｜parameter>
</｜DSML｜invoke>
</｜DSML｜tool_calls><｜end▁of▁sentence｜>`;

test('raw DSML from DeepSeek handles spaced tags, both pipe widths and closing slashes', () => {
  const calls = [
    { name: 'canvas_get', arguments: { canvasId: 'canvas-1', materialsOnly: true, materialQuery: '天禧' } },
    { name: 'canvas_find_nodes', arguments: { canvasId: 'canvas-1', query: '16' } },
  ];
  assert.deepEqual(parseAgentTurn(spacedDsmlLookup), { reply: '', tools: calls });
  assert.deepEqual(parseAgentTurn(spacedDsmlLookup.replaceAll('｜', '|')), { reply: '', tools: calls });
  assert.throws(() => parseAgentTurn(spacedDsmlLookup.replace('"query":"16"', '"query":')), /无法解析的 DSML/);
});

test('DeepSeek V4 DSML accepts individually typed parameters', () => {
  const expected = {
    reply: '',
    tools: [
      { name: 'canvas_get', arguments: { canvasId: 'canvas-1', materialsOnly: true, materialQuery: '天禧' } },
      { name: 'canvas_find_nodes', arguments: { canvasId: 'canvas-1', query: '#16' } },
    ],
  };
  assert.deepEqual(parseAgentTurn(nativeDsmlLookup), expected);
  assert.deepEqual(parseAgentTurn(nativeDsmlLookup.replaceAll('tool_calls', 'calls')), expected);
  const bindingCall = `<｜DSML｜tool_calls>
<｜DSML｜invoke name="canvas_bind_materials">
<｜DSML｜parameter name="targetNodeId" string="true">#10</｜DSML｜parameter>
<｜DSML｜parameter name="sourceNodeIds" string="false">["upload-1","upload-2"]</｜DSML｜parameter>
<｜DSML｜parameter name="promptTemplate" string="true"> 第一行
第二行 </｜DSML｜parameter>
</｜DSML｜invoke>
</｜DSML｜tool_calls>`;
  assert.deepEqual(parseAgentTurn(bindingCall).tools, [{
    name: 'canvas_bind_materials',
    arguments: { targetNodeId: '#10', sourceNodeIds: ['upload-1', 'upload-2'], promptTemplate: ' 第一行\n第二行 ' },
  }]);
});

test('an incomplete or invalid DSML batch cannot execute any tool', async () => {
  const malformed = nativeDsmlLookup.replace('string="true">#16', 'string="false">#16');
  let calls = 0;
  await assert.rejects(runAgentToolLoop({
    messages: [],
    signal: new AbortController().signal,
    request: async () => malformed,
    execute: async () => { calls += 1; },
    onReply: () => {},
    onToolResult: () => {},
  }), /无法解析的 DSML/);
  assert.equal(calls, 0);
  assert.throws(() => parseAgentTurn(nativeDsmlLookup.split('</｜DSML｜tool_calls>')[0]), /无法解析的 DSML/);
});

test('tool markup quoted inside a structured or prose reply remains text', () => {
  const reply = `协议示例如下\n${spacedDsmlLookup}`;
  assert.deepEqual(parseAgentTurn(JSON.stringify({ reply, tools: [] })), { reply, tools: [] });
  assert.deepEqual(parseAgentTurn(reply), { reply, tools: [] });
});

test('DeepSeek lookup results feed the next agent round without displaying raw tool markup', async () => {
  const calls: string[] = [];
  const replies: string[] = [];
  await runAgentToolLoop({
    messages: [{ role: 'user', content: '查找素材和目标节点' }],
    signal: new AbortController().signal,
    request: async (messages) => {
      if (calls.length === 0) {
        const chunks = [nativeDsmlLookup.slice(0, 50), nativeDsmlLookup.slice(50)];
        const stream = chunks.map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`).join('');
        return readAgentApiResponse(new Response(`${stream}data: [DONE]\n\n`, {
          headers: { 'Content-Type': 'text/event-stream' },
        }), () => {});
      }
      assert.match(messages.at(-2)!.content, /asset-15/);
      assert.match(messages.at(-1)!.content, /target-16/);
      return JSON.stringify({ reply: '查询完成', tools: [] });
    },
    execute: async ({ name }) => {
      calls.push(name);
      return { id: name === 'canvas_get' ? 'asset-15' : 'target-16' };
    },
    onReply: (reply) => replies.push(reply),
    onToolResult: () => {},
  });
  assert.deepEqual(calls, ['canvas_get', 'canvas_find_nodes']);
  assert.deepEqual(replies, ['查询完成']);
});

test('Agent API replies distinguish truncation, filters and reasoning-only output', () => {
  const answer = '{"reply":"分镜成稿","tools":[]}';
  assert.equal(readAgentApiReply({ content: ' ', data: { choices: [{ finish_reason: 'stop', message: { content: answer } }] } }), answer);
  assert.throws(() => readAgentApiReply({ choices: [{ finish_reason: 'length', message: { content: answer } }] }), /达到长度上限/);
  assert.throws(() => readAgentApiReply({ choices: [{ finish_reason: 'content_filter' }] }), /内容检查/);
  assert.throws(() => readAgentApiReply({ choices: [{ message: { content: null, reasoning_content: answer } }] }), /只返回了思考内容/);
  assert.throws(() => readAgentApiReply(null), /没有返回可用的正文/);
});

test('the Agent displays streamed reasoning while waiting for a complete tool reply', async () => {
  const encoder = new TextEncoder();
  const channel = new TransformStream<Uint8Array, Uint8Array>();
  const writer = channel.writable.getWriter();
  const reasoning: string[] = [];
  const read = readAgentApiResponse(new Response(channel.readable, { headers: { 'Content-Type': 'text/event-stream' } }), (chunk) => reasoning.push(chunk));
  let complete = false;
  void read.then(() => { complete = true; });
  const frame = (delta: object, finish_reason?: string) => `data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\r\n\r\n`;
  const first = frame({ reasoning_content: '先读剧本' });
  const bytes = encoder.encode(first);
  const boundary = first.indexOf('先') + 1;
  await writer.write(bytes.subarray(0, boundary));
  await writer.write(bytes.subarray(boundary));
  const toolReply = '{"reply":"","tools":[{"name":"canvas_get","arguments":{}}]}';
  await writer.write(encoder.encode(frame({ reasoning_content: '，再核对素材' }) + frame({ content: toolReply.slice(0, 12) })));
  assert.deepEqual(reasoning, ['先读剧本', '，再核对素材']);
  assert.equal(complete, false);
  await writer.write(encoder.encode(frame({ content: toolReply.slice(12) }, 'stop')));
  await writer.close();
  assert.equal(await read, toolReply);
});

test('the Agent keeps received reasoning when the stream breaks or the reply has no body text', async () => {
  const reasoning: string[] = [];
  const options = { headers: { 'Content-Type': 'text/event-stream' } };
  await assert.rejects(readAgentApiResponse(new Response(
    'data: {"choices":[{"delta":{"reasoning_content":"读取中"}}]}\n\ndata: {"choices":[{"delta":{"content":"partial"}}]}\n\n', options,
  ), (chunk) => reasoning.push(chunk)), /连接中断/);
  await assert.rejects(readAgentApiResponse(Response.json({ choices: [{ message: { reasoning_content: '有思考', content: null } }] }),
    (chunk) => reasoning.push(chunk)), /只返回了思考内容/);
  assert.deepEqual(reasoning, ['读取中', '有思考']);
});

test('tool results drive follow-up steps using newly created IDs', async () => {
  let round = 0;
  const calls: string[] = [];
  const replies: string[] = [];
  await runAgentToolLoop({
    messages: [{ role: 'user', content: 'create then move' }], signal: new AbortController().signal,
    request: async (messages) => {
      round += 1;
      if (round === 1) return JSON.stringify({ tools: [{ name: 'canvas_execute_commands', arguments: { commands: [{ action: 'add_node', type: 'text' }] } }] });
      if (round === 2) {
        assert.match(messages.at(-1)!.content, /created-123/);
        return JSON.stringify({ tools: [{ name: 'canvas_execute_commands', arguments: { commands: [{ action: 'update_node_position', nodeId: 'created-123', x: 10, y: 20 }] } }] });
      }
      return JSON.stringify({ reply: 'finished', tools: [] });
    },
    execute: async (call) => {
      const command = (call.arguments.commands as any[])[0];
      calls.push(command.action);
      if (command.action === 'add_node') return { ok: true, data: { nodeId: 'created-123' } };
      assert.equal(command.nodeId, 'created-123');
      return { ok: true };
    },
    onReply: (reply) => replies.push(reply), onToolResult: () => {},
  });
  assert.deepEqual(calls, ['add_node', 'update_node_position']);
  assert.deepEqual(replies, ['finished']);
  assert.equal(round, 3);
});

test('tool failure is returned to the model, not reported as successful', async () => {
  let round = 0;
  await runAgentToolLoop({
    messages: [], signal: new AbortController().signal,
    request: async (messages) => {
      if (++round === 1) return '{"tools":[{"name":"canvas_get","arguments":{}}]}';
      assert.match(messages.at(-1)!.content, /not found/);
      assert.match(messages.at(-1)!.content, /"ok":false/);
      return '{"reply":"failed","tools":[]}';
    },
    execute: async () => { throw new Error('not found'); }, onReply: () => {}, onToolResult: () => {},
  });
  assert.equal(round, 2);
});

test('denied approval stops the batch and abort prevents later tool calls', async () => {
  const controller = new AbortController();
  let calls = 0;
  const options = {
    messages: [], signal: controller.signal,
    request: async () => '{"tools":[{"name":"canvas_run_node","arguments":{}},{"name":"canvas_get","arguments":{}}]}',
    execute: async () => { calls += 1; return { cancelled: true }; }, onReply: () => {}, onToolResult: () => {},
  };
  await runAgentToolLoop(options);
  assert.equal(calls, 1);
  controller.abort();
  await assert.rejects(runAgentToolLoop(options), { name: 'AbortError' });
  assert.equal(calls, 1);
});

test('agent loop has a bounded number of rounds', async () => {
  let rounds = 0;
  const replies: string[] = [];
  await runAgentToolLoop({
    messages: [], signal: new AbortController().signal,
    request: async () => { rounds += 1; return '{"tools":[{"name":"canvas_get","arguments":{}}]}'; },
    execute: async () => ({}), onReply: (reply) => replies.push(reply), onToolResult: () => {},
  });
  assert.equal(rounds, 16);
  assert.match(replies[0], /16/);
});

test('canvas_set_mentions respects saved slots and keeps repeated image and audio references', async () => {
  const prompt = '@image1 @image2 @image1 @audio3';
  const canvas = {
    nodes: [
      { id: 'badge', data: { imageUrl: '/badge.png' } },
      { id: '290', data: { imageUrl: '/new.png' } },
      {
        id: '217', data: {
          prompt,
          materialOrder: ['slot:image:290:imageUrl:0', 'slot:image:badge:imageUrl:0'],
          promptMentions: [{ kind: 'audio', token: '@audio3', url: '/voice.wav', materialKey: 'audio:/voice.wav' }],
        },
      },
    ],
    edges: [{ source: 'badge', target: '217' }, { source: '290', target: '217' }],
  };
  let queued: any;
  await callToolWithTransport('canvas_set_mentions', { canvasId: 'canvas-1', nodeId: '217', wait: false }, async (path: string, init: any) => {
    if (path === '/canvas/canvas-1') return { data: canvas };
    assert.equal(path, '/mcp/commands');
    queued = JSON.parse(init.body);
    return { data: { id: 'cmd-1', status: 'queued' } };
  });
  const data = queued.commands[0].data;
  assert.equal(data.prompt, prompt);
  assert.equal(Object.hasOwn(data, 'materialOrder'), false);
  assert.deepEqual(data.promptMentions.map(({ token, url }: { token: string; url: string }) => [token, url]), [
    ['@image1', '/new.png'], ['@image2', '/badge.png'], ['@image1', '/new.png'], ['@audio3', '/voice.wav'],
  ]);
});

test('canvas_update forwards the revision from the snapshot and rejects missing revisions', async () => {
  const args = { canvasId: 'canvas-1', nodes: [{ id: '217' }], edges: [] };
  const calls: Array<{ path: string; body: Record<string, unknown> }> = [];
  const write = async (path: string, init: { body: string }) => {
    calls.push({ path, body: JSON.parse(init.body) });
    return { success: true, revision: 8 };
  };

  await assert.rejects(callToolWithTransport('canvas_update', args, write), /data\.revision/);
  assert.deepEqual(calls, []);
  await callToolWithTransport('canvas_update', { ...args, revision: 7 }, write);
  assert.deepEqual(calls, [{ path: '/canvas/canvas-1', body: { nodes: args.nodes, edges: [], revision: 7 } }]);
});

test('canvas modification results wait for the saved revision and preserve the returned node ID', async () => {
  const { confirmCanvasCommandSave } = await import('../src/services/agentMcp.ts');
  const { promise, resolve } = Promise.withResolvers<number>();
  let completed = false;
  const receipt = confirmCanvasCommandSave(
    'canvas-1',
    [{ ok: true, action: 'add_node', message: '已创建节点', data: { nodeId: '217' } }],
    () => promise,
  ).then((result) => {
    completed = true;
    return result;
  });
  await Promise.resolve();
  assert.equal(completed, false);
  resolve(3);
  assert.deepEqual(await receipt, [{
    ok: true,
    action: 'add_node',
    message: '已创建节点',
    data: { nodeId: '217', canvasSave: { status: 'saved', canvasId: 'canvas-1', revision: 3 } },
  }]);
});

test('save conflict cannot turn a local write into a success receipt', async () => {
  const { confirmCanvasCommandSave } = await import('../src/services/agentMcp.ts');
  const readResult = { ok: true, action: 'read_canvas', message: '已读取画布' };
  const [write, read] = await confirmCanvasCommandSave(
    'canvas-2',
    [{ ok: true, action: 'update_node_data', message: '已更新节点', data: { nodeId: '215' } }, readResult],
    async () => { throw new Error('画布已有更新'); },
  );
  assert.equal(write.ok, false);
  assert.equal(write.data?.nodeId, '215');
  assert.deepEqual(write.data?.canvasSave, { status: 'unconfirmed', canvasId: 'canvas-2', error: '画布已有更新' });
  assert.match(write.message, /先核对画布和任务记录/);
  assert.deepEqual(read, readResult);
});

test('an Agent patch on an Image V4 node keeps fields owned by other editors', async () => {
  const { normalizeAgentNodeData } = await import('../src/utils/agentNodeData.ts');
  const original = { prompt: 'Existing @image1', imageV4Mode: 'reference-image', promptMentions: [{ token: '@image1' }], referenceImages: ['image.png'] };
  const patch = normalizeAgentNodeData('image-v4', { sizeLevel: '2K' }, 'patch');
  assert.deepEqual({ ...original, ...patch }, { ...original, sizeLevel: '2K' });
  assert.deepEqual(normalizeAgentNodeData('image-v4', { promptMentions: [] }, 'patch'), { promptMentions: [] });
  assert.deepEqual(normalizeAgentNodeData('image-v4', { providerModel: 'seedream-55' }, 'patch'), {
    providerModel: 'seedream-55', providerId: 'doubao-image-cli', imageV4ProviderId: 'doubao-image-cli', providerSource: 'doubao-cli',
  });
  assert.deepEqual(normalizeAgentNodeData('image-v4', { content: 'New prompt' }), {
    content: 'New prompt', prompt: 'New prompt', imageV4Mode: 'text-image', referenceImages: [], promptMentions: [],
  });
});
