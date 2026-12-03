import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  callToolWithTransport,
  canvasMediaMaterials,
  mediaTokenPlan,
  normalizeStrictReferences,
  strictPromptInput,
  uploadDataForReference,
} = require('../tools/mcp-canvas/server.cjs');

function image(id: string, url: string) {
  return { id, type: 'upload', data: { imageUrl: url, imageUrls: [url] } };
}

function addMockCanvasNode(graph: any, nodeId: string, command: any) {
  graph.nodes.push({ id: nodeId, type: command.type, data: command.data });
  graph.edges.push(...(command.incomingEdges || []).map((edge: any, index: number) => ({
    ...edge, id: `${nodeId}-edge-${index}`, target: nodeId,
  })));
}

test('strict media tokens group images, videos and audios with one shared sequence', () => {
  const references = normalizeStrictReferences([
    { kind: 'audio', sourceNodeId: 'audio-1' },
    { kind: 'image', sourceNodeId: 'image-1' },
    { kind: 'video', sourceNodeId: 'video-1' },
    { kind: 'image', sourceNodeId: 'image-2' },
  ]);
  assert.deepEqual(references.map((item: any) => `${item.kind}:${item.sourceNodeId}`), [
    'image:image-1',
    'image:image-2',
    'video:video-1',
    'audio:audio-1',
  ]);
  const plan = mediaTokenPlan(
    '先看 @image1，再看 @image2，然后 @video3，最后听 @audio4。',
    references,
  );
  assert.deepEqual(plan.ordered.map((item: any) => item.token), [
    '@image1', '@image2', '@video3', '@audio4',
  ]);
});

test('strict media tokens reject missing, extra and malformed references', () => {
  const references = normalizeStrictReferences([
    { kind: 'image', sourceNodeId: 'image-1' },
  ]);
  assert.throws(() => mediaTokenPlan('没有引用', references), /缺少：@image1/);
  assert.throws(() => mediaTokenPlan('@image1 @image2', references), /多余：@image2/);
  assert.throws(() => mediaTokenPlan('@image 素材', references), /无效媒体token/);
});

test('stable prompt template assigns fresh tokens from asset IDs', () => {
  const references = normalizeStrictReferences([
    { kind: 'image', assetId: 'chen-front' },
    { kind: 'image', assetId: 'living-room' },
    { kind: 'video', assetId: 'walk-motion' },
  ]);
  const plan = strictPromptInput({
    promptTemplate: '陈默在客厅。人物 {{ref:chen-front}}，空间 {{ref:living-room}}，动作 {{ref:walk-motion}}。',
  }, references);
  assert.equal(plan.prompt, '陈默在客厅。人物 @image1，空间 @image2，动作 @video3。');
  assert.deepEqual(plan.ordered.map((item: any) => item.referenceKey), [
    'chen-front', 'living-room', 'walk-motion',
  ]);
});

test('stable prompt template rejects stale numeric tokens and unused references', () => {
  const references = normalizeStrictReferences([
    { kind: 'image', assetId: 'chen-front' },
    { kind: 'image', assetId: 'living-room' },
  ]);
  assert.throws(
    () => strictPromptInput({ promptTemplate: '陈默参考 @image1' }, references),
    /不能包含数字媒体token/,
  );
  assert.throws(
    () => strictPromptInput({ promptTemplate: '陈默参考 {{ref:chen-front}}' }, references),
    /没有进入promptTemplate：living-room/,
  );
  assert.throws(
    () => strictPromptInput({ promptTemplate: '{{ref:unknown}}' }, references),
    /未知资产引用/,
  );
  assert.throws(
    () => strictPromptInput({ prompt: '陈默参考 @image1' }, references),
    /严格模式要求 promptTemplate/,
  );
  const legacy = strictPromptInput({
    prompt: '陈默参考 @image1，客厅参考 @image2',
    allowNumericPrompt: true,
  }, references);
  assert.equal(legacy.prompt, '陈默参考 @image1，客厅参考 @image2');
});

test('single-asset upload data carries stable asset identity fields', () => {
  const data = uploadDataForReference(
    { kind: 'video', url: '/files/input/reference.mp4', name: 'reference.mp4' },
    {
      kind: 'video',
      assetId: 'video_陈默_参考_v001',
      role: '陈默动作参考',
      sha256: 'abc123',
      label: '素材｜陈默动作',
    },
  );
  assert.equal(data.uploadType, 'video');
  assert.equal(data.videoUrl, '/files/input/reference.mp4');
  assert.deepEqual(data.videoUrls, ['/files/input/reference.mp4']);
  assert.equal(data.assetId, 'video_陈默_参考_v001');
  assert.equal(data.assetRole, '陈默动作参考');
  assert.equal(data.assetSha256, 'abc123');
  assert.equal(data.label, '素材｜陈默动作');
});

test('canvasMediaMaterials deduplicates duplicate fields on one upload node', () => {
  const media = canvasMediaMaterials({
    nodes: [{
      id: 'upload-1',
      type: 'upload',
      data: {
        imageUrl: '/files/input/a.png',
        imageUrls: ['/files/input/a.png'],
        fileName: 'a.png',
      },
    }],
  });
  assert.equal(media.length, 1);
  assert.deepEqual(media[0], {
    kind: 'image',
    url: '/files/input/a.png',
    name: 'a.png',
    sourceNodeId: 'upload-1',
    sourceField: 'imageUrl',
    sourceIndex: 0,
    nodeLabel: '',
    nodeType: 'upload',
    assetId: '',
    assetRole: '',
    assetSha256: '',
  });
});

test('canvas_prepare_video strict mode reuses single-asset nodes and verifies exact media', async () => {
  let graph: any = {
    nodes: [
      image('image-1', '/files/input/chen.png'),
      image('image-2', '/files/input/room.png'),
      {
        id: 'video-1',
        type: 'upload',
        data: { videoUrl: '/files/input/motion.mp4', videoUrls: ['/files/input/motion.mp4'] },
      },
      {
        id: 'audio-1',
        type: 'upload',
        data: { audioUrl: '/files/input/voice.wav', audioUrls: ['/files/input/voice.wav'] },
      },
    ],
    edges: [],
  };
  let commandCounter = 0;
  const pending = new Map<string, any>();
  const transport = async (requestPath: string, init?: any) => {
    if (requestPath === '/canvas/canvas-1') return { data: structuredClone(graph) };
    if (requestPath === '/canvas/canvas-1?minRevision=1') {
      return { data: { ...structuredClone(graph), revision: 1 } };
    }
    if (requestPath === '/mcp/commands') {
      commandCounter += 1;
      const id = `cmd-${commandCounter}`;
      const body = JSON.parse(init.body);
      pending.set(id, body.commands);
      return { data: { id, status: 'queued' } };
    }
    if (requestPath.startsWith('/mcp/commands/')) {
      const id = requestPath.split('/').at(-1)!;
      const commands = pending.get(id);
      if (commands.some((command: any) => command.action === 'add_node')) {
        addMockCanvasNode(graph, 'video-new', commands[0]);
        return { data: { id, status: 'completed', result: [{
          ok: true, data: { nodeId: 'video-new', canvasSave: { status: 'saved', canvasId: 'canvas-1', revision: 1 } },
        }] } };
      }
      if (commands.some((command: any) => command.action === 'add_edge')) {
        for (const command of commands) {
          graph.edges.push({ id: `edge-${command.source}`, source: command.source, target: command.target });
        }
        return { data: { id, status: 'completed', result: commands.map(() => ({ ok: true })) } };
      }
      return { data: { id, status: 'completed', result: commands.map(() => ({ ok: true })) } };
    }
    throw new Error(`unexpected request ${requestPath}`);
  };

  const result = await callToolWithTransport('canvas_prepare_video', {
    canvasId: 'canvas-1',
    promptTemplate: '陈默在客厅。人物参考 {{ref:chen}}，空间参考 {{ref:living-room}}，动作参考 {{ref:motion}}，陈默 {{ref:chen}} 说 {{ref:voice}}：{进来。}',
    references: [
      { kind: 'image', sourceNodeId: 'image-1', assetId: 'chen', referenceKey: 'chen' },
      { kind: 'image', sourceNodeId: 'image-2', assetId: 'living-room', referenceKey: 'living-room' },
      { kind: 'video', sourceNodeId: 'video-1', assetId: 'motion', referenceKey: 'motion' },
      { kind: 'audio', sourceNodeId: 'audio-1', assetId: 'voice', referenceKey: 'voice' },
    ],
    autoRun: false,
  }, transport);

  assert.equal(result.strictReferences, true);
  assert.equal(result.videoNodeId, 'video-new');
  assert.equal(result.verification.verified, true);
  assert.equal(commandCounter, 1);
  assert.equal(graph.edges.length, 4);
  assert.deepEqual(result.references.map((item: any) => item.token), [
    '@image1', '@image2', '@video3', '@audio4',
  ]);
  assert.equal(graph.edges.length, 4);
  assert.equal(graph.nodes.find((node: any) => node.id === 'video-new').data.promptMentions.length, 5);
  assert.deepEqual(result.verification.audit, { occurrences: 5, bound: 5 });
  assert.equal(result.submissionStatus, 'pending');
});

test('strict mode rejects an ambiguous multi-asset source node', async () => {
  const graph = {
    nodes: [{
      id: 'upload-many',
      type: 'upload',
      data: { imageUrl: '/files/input/a.png', imageUrls: ['/files/input/a.png', '/files/input/b.png'] },
    }],
    edges: [],
  };
  const transport = async (requestPath: string) => {
    if (requestPath === '/canvas/canvas-1') return { data: graph };
    throw new Error(`unexpected request ${requestPath}`);
  };
  await assert.rejects(
    callToolWithTransport('canvas_prepare_video', {
      canvasId: 'canvas-1',
      promptTemplate: '参考 {{ref:many}}',
      references: [{ kind: 'image', sourceNodeId: 'upload-many', referenceKey: 'many' }],
      autoRun: false,
    }, transport),
    /不是单素材image节点/,
  );
});

test('material inventory and strict preparation use live canvas identity to update an existing node', async () => {
  const graph: any = {
    nodes: [
      { id: 'assets', type: 'material-set', data: { label: '定妆', materialSetItems: [
        { kind: 'image', url: '/files/input/chen.png', name: '陈默' },
        { kind: 'image', url: '/files/input/suman.png', name: '苏曼' },
      ] } },
      image('chen', '/files/input/chen.png'),
      image('old', '/files/input/old.png'),
      { id: 'text', type: 'text', data: { text: '原文' } },
      { id: 'shot', type: 'seedance', data: { nodeSerialId: 12, label: '镜头12', duration: 15, prompt: '旧提示词' } },
    ],
    edges: [
      { id: 'old-edge', source: 'old', target: 'shot' },
      { id: 'text-edge', source: 'text', target: 'shot' },
    ],
  };
  let posted: any;
  let corruptReadback = false;
  const transport = async (route: string, init?: any) => {
    if (route === '/canvas/canvas-1') return { data: structuredClone(graph) };
    if (route === '/canvas/canvas-1?minRevision=1') {
      const saved = { ...structuredClone(graph), revision: 1 };
      if (corruptReadback) saved.nodes.find((node: any) => node.id === 'shot').data.promptMentions.pop();
      return { data: saved };
    }
    if (route === '/mcp/commands') {
      assert.equal(posted, undefined, 'existing single asset needs one write and no upload or run');
      posted = JSON.parse(init.body).commands[0];
      assert.equal(posted.action, 'update_node_data');
      assert.deepEqual(posted.expectedIncomingEdges, [{ id: 'old-edge', source: 'old' }, { id: 'text-edge', source: 'text' }]);
      return { data: { id: 'update', status: 'queued' } };
    }
    if (route === '/mcp/commands/update') {
      const target = graph.nodes.find((node: any) => node.id === posted.nodeId);
      assert.equal(target.data.prompt, posted.expectedData.prompt);
      Object.assign(target.data, posted.data);
      graph.edges = graph.edges.filter((edge: any) => !posted.removeEdgeIds.includes(edge.id));
      graph.edges.push(...posted.incomingEdges.map((edge: any) => ({ ...edge, id: 'new-edge', target: posted.nodeId })));
      return { data: { status: 'completed', result: [{
        ok: true, data: { nodeId: target.id, canvasSave: { status: 'saved', canvasId: 'canvas-1', revision: 1 } },
      }] } };
    }
    throw new Error(`unexpected request ${route}`);
  };
  const inventory = await callToolWithTransport('canvas_get', { canvasId: 'canvas-1', materialsOnly: true, nodeIds: ['assets'] }, transport);
  assert.deepEqual(inventory.data.materials.map(({ nodeLabel, name, url }: any) => [nodeLabel, name, url]), [
    ['定妆', '陈默', '/files/input/chen.png'], ['定妆', '苏曼', '/files/input/suman.png'],
  ]);
  const nodes = await callToolWithTransport('canvas_find_nodes', { canvasId: 'canvas-1', query: 'G12' }, transport);
  assert.equal(nodes.nodes[0].id, 'shot');
  const args = {
    canvasId: 'canvas-1', targetNodeId: 'shot',
    promptTemplate: '陈默 {{ref:chen}} 入场。陈默 {{ref:chen}} 坐下。',
    references: [{ kind: 'image', sourceNodeId: 'assets', url: '/files/input/chen.png', referenceKey: 'chen' }],
  };
  await assert.rejects(callToolWithTransport('canvas_prepare_video', args, transport), /未使用的素材线/);
  assert.equal(posted, undefined);
  const result = await callToolWithTransport('canvas_prepare_video', { ...args, replaceMaterialEdges: true }, transport);
  assert.equal(result.videoNodeId, 'shot');
  assert.equal(result.submissionStatus, 'pending');
  assert.deepEqual(result.verification.audit, { occurrences: 2, bound: 2 });
  assert.deepEqual(graph.edges.map((edge: any) => edge.source), ['text', 'chen']);
  assert.equal(graph.nodes.find((node: any) => node.id === 'shot').data.duration, 15);
  assert.equal(graph.nodes.find((node: any) => node.id === 'shot').data.label, '镜头12');

  posted = undefined;
  corruptReadback = true;
  await assert.rejects(callToolWithTransport('canvas_prepare_video', args, async (route: string, init?: any) => {
    if (route === '/mcp/commands') {
      posted = JSON.parse(init.body).commands[0];
      return { data: { id: 'update', status: 'queued' } };
    }
    return transport(route, init);
  }), /promptMentions存在缺失/);
});

test('canvas_get_outputs exposes first and last frame URLs after a targeted live read', async () => {
  const result = await callToolWithTransport('canvas_get_outputs', {
    canvasId: 'canvas-1',
    nodeId: 'frame-pair-1',
  }, async (requestPath: string, _options: unknown, _timeout: number, scope: unknown) => {
    if (requestPath !== '/canvas/canvas-1') throw new Error(`unexpected request ${requestPath}`);
    assert.deepEqual(scope, { nodeIds: ['frame-pair-1'], includeEdges: false });
    return {
      data: {
        nodes: [{
          id: 'frame-pair-1',
          type: 'frame-pair',
          data: {
            status: 'success',
            firstFrameUrl: '/files/output/first.png',
            lastFrameUrl: '/files/output/last.png',
          },
        }],
        edges: [],
      },
    };
  });
  assert.deepEqual(result.nodes[0].outputs, [
    { kind: 'image', url: '/files/output/first.png', field: 'firstFrameUrl' },
    { kind: 'image', url: '/files/output/last.png', field: 'lastFrameUrl' },
  ]);
});

test('canvas_wait_task reads only the requested node and omits its edges', async () => {
  const result = await callToolWithTransport('canvas_wait_task', {
    canvasId: 'canvas-1', nodeId: 'done-node',
  }, async (requestPath: string, _options: unknown, _timeout: number, scope: unknown) => {
    assert.equal(requestPath, '/canvas/canvas-1');
    assert.deepEqual(scope, { nodeIds: ['done-node'], includeEdges: false });
    return { data: { nodes: [{ id: 'done-node', data: { status: 'success', taskId: 'task-1' } }] } };
  });
  assert.equal(result.taskId, 'task-1');
});

test('strict mode creates one upload node for a new URL reference', async () => {
  let graph: any = { nodes: [], edges: [] };
  let commandCounter = 0;
  const pending = new Map<string, any>();
  const transport = async (requestPath: string, init?: any) => {
    if (requestPath === '/canvas/canvas-1') return { data: structuredClone(graph) };
    if (requestPath === '/mcp/commands') {
      commandCounter += 1;
      const id = `new-cmd-${commandCounter}`;
      const body = JSON.parse(init.body);
      pending.set(id, body.commands);
      return { data: { id, status: 'queued' } };
    }
    if (requestPath.startsWith('/mcp/commands/')) {
      const id = requestPath.split('/').at(-1)!;
      const commands = pending.get(id);
      if (commands.some((command: any) => command.action === 'add_node')) {
        const command = commands.find((item: any) => item.action === 'add_node');
        const nodeId = command.type === 'upload' ? 'upload-new' : 'video-new';
        addMockCanvasNode(graph, nodeId, command);
        return {
          data: {
            id,
            status: 'completed',
            result: [{ ok: true, data: { nodeId } }],
          },
        };
      }
      if (commands.some((command: any) => command.action === 'add_edge')) {
        for (const command of commands) {
          graph.edges.push({ id: `edge-${command.source}`, source: command.source, target: command.target });
        }
        return { data: { id, status: 'completed', result: commands.map(() => ({ ok: true })) } };
      }
      return { data: { id, status: 'completed', result: commands.map(() => ({ ok: true })) } };
    }
    throw new Error(`unexpected request ${requestPath}`);
  };

  const result = await callToolWithTransport('canvas_prepare_video', {
    canvasId: 'canvas-1',
    promptTemplate: '陈默参考 {{ref:character_陈默_新素材_v001}}。',
    references: [{
      kind: 'image',
      url: '/files/input/new.png',
      assetId: 'character_陈默_新素材_v001',
      role: '陈默身份',
    }],
    autoRun: false,
  }, transport);

  assert.equal(result.verification.verified, true);
  assert.equal(result.references[0].sourceNodeId, 'upload-new');
  assert.equal(graph.nodes.find((node: any) => node.id === 'upload-new').data.assetId, 'character_陈默_新素材_v001');
  assert.equal(graph.edges.length, 1);
});

test('legacy images with numeric prompt tokens require stable promptTemplate', async () => {
  await assert.rejects(callToolWithTransport('canvas_prepare_video', {
    canvasId: 'canvas-1',
    images: ['/files/input/chen.png'],
    prompt: '陈默参考 @image1。',
    autoRun: false,
  }, async () => {
    throw new Error('transport must not be called');
  }), /严格模式要求 promptTemplate/);
});

async function verifyStrictImagePreparation(aspectRatio?: string, useDoubaoSkill = false) {
  let graph: any = {
    nodes: [
      image('lowres', '/files/output/lowres.png'),
      image('chen', '/files/input/chen.png'),
      image('room', '/files/input/room.png'),
    ],
    edges: [],
  };
  let commandCounter = 0;
  const pending = new Map<string, any>();
  const transport = async (requestPath: string, init?: any) => {
    if (requestPath === '/canvas/canvas-1') return { data: structuredClone(graph) };
    if (requestPath === '/mcp/commands') {
      commandCounter += 1;
      const id = `image-cmd-${commandCounter}`;
      pending.set(id, JSON.parse(init.body).commands);
      return { data: { id, status: 'queued' } };
    }
    if (requestPath.startsWith('/mcp/commands/')) {
      const commands = pending.get(requestPath.split('/').at(-1)!);
      assert.ok(commands.every((command: any) => command.action !== 'run_node'));
      if (commands.some((command: any) => command.action === 'add_node')) {
        assert.equal(commands[0].data.aspectRatio, aspectRatio);
        addMockCanvasNode(graph, 'restored', commands[0]);
        graph.nodes.find((node: any) => node.id === 'restored').data.aspectRatio ??= '9:16';
        return { data: { status: 'completed', result: [{ ok: true, data: { nodeId: 'restored' } }] } };
      }
      if (commands.some((command: any) => command.action === 'add_edge')) {
        for (const command of commands) {
          graph.edges.push({ id: `edge-${command.source}`, source: command.source, target: command.target });
        }
        return { data: { status: 'completed', result: commands.map(() => ({ ok: true })) } };
      }
      return { data: { status: 'completed', result: commands.map(() => ({ ok: true })) } };
    }
    throw new Error(`unexpected request ${requestPath}`);
  };
  const result = await callToolWithTransport('canvas_prepare_image', {
    canvasId: 'canvas-1',
    promptTemplate: '高清修复截图 {{ref:lowres}}。左侧陈默参考 {{ref:chen}}，场景参考 {{ref:room}}。',
    references: [
      { kind: 'image', sourceNodeId: 'lowres', assetId: 'frame-lowres', referenceKey: 'lowres', role: '构图' },
      { kind: 'image', sourceNodeId: 'chen', assetId: 'chen', referenceKey: 'chen', role: '左侧人物' },
      { kind: 'image', sourceNodeId: 'room', assetId: 'room', referenceKey: 'room', role: '场景' },
    ],
    sizeLevel: '2K',
    ...(useDoubaoSkill ? { providerId: 'doubao-image-cli', model: 'seedream-55' } : {}),
    ...(aspectRatio ? { aspectRatio } : {}),
    autoRun: false,
  }, transport);
  assert.equal(result.imageNodeId, 'restored');
  assert.equal(result.verification.verified, true);
  const node = graph.nodes.find((item: any) => item.id === 'restored');
  assert.equal(node.data.imageV4Mode, 'reference-image');
  assert.equal(node.data.sizeLevel, '2K');
  assert.equal(node.data.aspectRatio, aspectRatio ?? '9:16');
  assert.equal(result.aspectRatio, node.data.aspectRatio);
  assert.equal(node.data.promptMentions.length, 3);
  if (useDoubaoSkill) {
    assert.equal(node.data.imageV4ProviderId, 'doubao-image-cli');
    assert.equal(node.data.providerSource, 'doubao-cli');
    assert.equal(node.data.providerModel, 'seedream-55');
  }
}

test('strict image generation creates a verified high-resolution restoration node', async () => {
  await verifyStrictImagePreparation('16:9', true);
});

test('strict image generation leaves an omitted ratio to the canvas and reports the saved ratio', async () => {
  await verifyStrictImagePreparation();
});

test('first and last frame roles are ordered before identity references', async () => {
  const references = normalizeStrictReferences([
    { kind: 'image', sourceNodeId: 'chen', assetId: 'chen', providerRole: 'reference' },
    { kind: 'image', sourceNodeId: 'last', assetId: 'last', providerRole: 'last_frame' },
    { kind: 'image', sourceNodeId: 'first', assetId: 'first', providerRole: 'first_frame' },
  ]);
  assert.deepEqual(references.map((item: any) => [item.assetId, item.providerRole]), [
    ['first', 'first_frame'],
    ['last', 'last_frame'],
    ['chen', 'reference'],
  ]);
});

test('strict video assigns firstlast frame mode from provider roles', async () => {
  let graph: any = {
    nodes: [
      image('first', '/files/output/first.png'),
      image('last', '/files/output/last.png'),
      image('chen', '/files/input/chen.png'),
    ],
    edges: [],
  };
  let commandCounter = 0;
  const pending = new Map<string, any>();
  const transport = async (requestPath: string, init?: any) => {
    if (requestPath === '/canvas/canvas-1') return { data: structuredClone(graph) };
    if (requestPath === '/mcp/commands') {
      commandCounter += 1;
      const id = `frame-cmd-${commandCounter}`;
      pending.set(id, JSON.parse(init.body).commands);
      return { data: { id, status: 'queued' } };
    }
    if (requestPath.startsWith('/mcp/commands/')) {
      const commands = pending.get(requestPath.split('/').at(-1)!);
      if (commands.some((command: any) => command.action === 'add_node')) {
        addMockCanvasNode(graph, 'video-frames', commands[0]);
        return { data: { status: 'completed', result: [{ ok: true, data: { nodeId: 'video-frames' } }] } };
      }
      if (commands.some((command: any) => command.action === 'add_edge')) {
        for (const command of commands) {
          graph.edges.push({ id: `edge-${command.source}`, source: command.source, target: command.target });
        }
        return { data: { status: 'completed', result: commands.map(() => ({ ok: true })) } };
      }
      return { data: { status: 'completed', result: commands.map(() => ({ ok: true })) } };
    }
    throw new Error(`unexpected request ${requestPath}`);
  };
  const result = await callToolWithTransport('canvas_prepare_video', {
    canvasId: 'canvas-1',
    promptTemplate: '从 {{ref:first}} 开始，保持 {{ref:chen}} 身份，结束于 {{ref:last}}。',
    references: [
      { kind: 'image', sourceNodeId: 'chen', referenceKey: 'chen', providerRole: 'reference' },
      { kind: 'image', sourceNodeId: 'last', referenceKey: 'last', providerRole: 'last_frame' },
      { kind: 'image', sourceNodeId: 'first', referenceKey: 'first', providerRole: 'first_frame' },
    ],
    autoRun: false,
  }, transport);
  const node = graph.nodes.find((item: any) => item.id === 'video-frames');
  assert.equal(node.data.frameMode, 'firstlast');
  assert.equal(node.data.providerParams.frameMode, 'firstlast');
  assert.deepEqual(result.references.map((item: any) => item.token), [
    '@image1', '@image2', '@image3',
  ]);
});
