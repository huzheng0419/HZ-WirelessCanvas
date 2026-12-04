import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import type { Edge, Node } from '@xyflow/react';
import { asAgentMaterialReferences, bindAgentPreparationReferences, isAgentMaterialBindingRequest } from '../src/services/agentMcp.ts';
import { orderSeedanceReferenceGroups, planCanvasMaterialBinding, seedanceLocalReferenceMaterials, syncSeedanceMaterialBindings } from '../src/services/canvasMaterialBinding.ts';
import { collectUpstreamMaterials, type Material } from '../src/components/nodes/useUpstreamMaterials.ts';
import { filterExcludedMaterials } from '../src/utils/materialExclusion.ts';

const { callToolWithTransport, prepareAgentToolCall } = createRequire(import.meta.url)('../tools/mcp-canvas/server.cjs');
const file = (name: string) => `/files/input/${name}`;
const node = (id: string, type: string, data: Record<string, unknown>): Node => ({ id, type, data, position: { x: 0, y: 0 } });

test('connects named figure and separate restoration image, auditing every occurrence after save', async () => {
  const target = node('restoration', 'image-v4', { nodeSerialId: 196, prompt: '旧提示词', sizeLevel: '2K', strictReferences: true });
  const face = node('tianxi', 'upload', { nodeSerialId: 21, label: '天禧', imageUrl: file('face.png') });
  const input = node('original', 'upload', { nodeSerialId: 22, imageUrls: [file('thumbnail.png'), file('original.png')] });
  let canvas = { nodes: [target, face, input], edges: [] as Edge[], revision: 7 };
  let command: any;
  const transport = async (path: string, options?: { body?: string }) => {
    if (path === '/canvas/demo' || path === '/canvas/demo?minRevision=8') return { data: canvas };
    if (path === '/mcp/commands') {
      assert.equal(command, undefined);
      [command] = JSON.parse(options!.body!).commands;
      assert.equal(command.action, 'bind_materials');
      const { patch, nextEdges } = planCanvasMaterialBinding(target, canvas.nodes, canvas.edges, command.sources, command.promptTemplate);
      canvas = { nodes: [{ ...target, data: { ...target.data, ...patch } }, face, input], revision: 8,
        edges: nextEdges.map((edge, index) => ({ ...edge, id: String(index), target: target.id })) };
      return { data: { id: 'binding' } };
    }
    assert.equal(path, '/mcp/commands/binding');
    const data = canvas.nodes[0].data;
    return { data: { status: 'completed', result: [{ ok: true, data: {
      prompt: data.prompt, promptMentions: data.promptMentions, assetReferencePlan: data.assetReferencePlan,
      materialOrder: data.materialOrder, excludedMaterialIds: data.excludedMaterialIds, sourceNodeIds: ['original', 'tianxi'],
      canvasSave: { status: 'saved', canvasId: 'demo', revision: 8 },
    } }] } };
  };
  const inventory = await callToolWithTransport('canvas_get', { canvasId: 'demo', materialsOnly: true, materialQuery: '天禧' }, transport);
  assert.deepEqual(inventory.data.materials.map((item: any) => item.sourceNodeId), ['tianxi']);
  const call = bindAgentPreparationReferences({
    name: 'canvas_bind_materials',
    arguments: {
      targetNodeId: '#196',
      references: [{ referenceKey: 'chat-image1', sourceNodeId: 'wrong' }, { referenceKey: 'tianxi', sourceNodeId: '#21' }],
      promptTemplate: '高清修复{{ref:chat-image1}}，保留{{ref:tianxi}}的面部特征，按{{ref:tianxi}}维持人物身份。',
    },
  }, [{ token: '@image1', kind: 'image', url: file('original.png'), sourceNodeId: 'original' }]);
  assert.throws(() => prepareAgentToolCall(call.name, call.arguments, 'demo'), { code: 'CONFIRMATION_REQUIRED' });
  const result = await callToolWithTransport(call.name, prepareAgentToolCall(call.name, call.arguments, 'demo', true), transport);
  assert.equal(result.verified, true);
  assert.deepEqual(result.audit, { occurrences: 3, bound: 3 });
  assert.equal(result.prompt, '高清修复@image1，保留@image2的面部特征，按@image2维持人物身份。');
  assert.deepEqual(result.promptMentions.map((mention: any) => [mention.url, result.prompt.slice(mention.start, mention.end)]),
    [[file('original.png'), '@image1'], [file('face.png'), '@image2'], [file('face.png'), '@image2']]);
  assert.equal(canvas.nodes[0].data.sizeLevel, '2K');
  assert.equal(canvas.nodes[0].data.imageV4Mode, 'reference-image');
  assert.equal((canvas.nodes[0].data.excludedMaterialIds as string[]).length, 1);
  const validation = await callToolWithTransport('canvas_validate_workflow', { canvasId: 'demo' }, transport);
  assert.equal(validation.valid, true, validation.errors.join('\n'));
});

test('both agent entry points select named images from a previously connected group', async () => {
  const imageUrls = Array.from({ length: 20 }, (_, index) => file(`portrait-${index + 1}.png`));
  const fileNames = Array.from({ length: 20 }, (_, index) => `人物${index + 1}.png`);
  fileNames[0] = '同名.png';
  fileNames[2] = '同名.png';
  const album = node('album', 'upload', {
    nodeSerialId: 21, imageUrl: imageUrls[0], imageUrls, fileNames,
  });
  const voice = node('voice', 'upload', { audioUrl: file('voice.mp3') });
  const target = node('video', 'seedance-2-5', { nodeSerialId: 50, prompt: '旧人物 @image1。' });
  const incoming = [
    { id: 'album-edge', source: album.id, target: target.id },
    { id: 'voice-edge', source: voice.id, target: target.id },
  ];
  const tool = 'canvas_bind_materials';
  const args = { canvasId: 'grouped', targetNodeId: '#50' };
  const selection = {
    ...args,
    references: [
      { referenceKey: 'later', sourceNodeId: '#21', kind: 'image', name: '人物20.png' },
      { referenceKey: 'earlier', sourceNodeId: '#21', kind: 'image', name: '人物8.png' },
    ],
    promptTemplate: '{{ref:later}}转身，{{ref:earlier}}入画，{{ref:later}}回看。',
  };

  for (const embedded of [true, false]) {
    let canvas = { nodes: [target, album, voice], edges: incoming, revision: 7 };
    let writes = 0;
    let bindingData: Record<string, unknown> | undefined;
    const transport = async (endpoint: string, options?: { body?: string }) => {
      if (endpoint === '/canvas/grouped' || endpoint === '/canvas/grouped?minRevision=8') return { data: canvas };
      if (endpoint === '/mcp/commands') {
        writes++;
        const [command] = JSON.parse(options!.body!).commands;
        assert.deepEqual(command.sources.filter((source: { url?: string }) => !!source.url)
          .map((source: { nodeId: string; url: string }) => [source.nodeId, source.url]),
          [[album.id, imageUrls[19]], [album.id, imageUrls[7]]]);
        const { patch, nextEdges } = planCanvasMaterialBinding(target, canvas.nodes, canvas.edges, command.sources, command.promptTemplate);
        assert.deepEqual(nextEdges, []);
        bindingData = patch;
        canvas = { nodes: [{ ...target, data: { ...target.data, ...patch } }, album, voice], edges: incoming, revision: 8 };
        return { data: { id: 'binding' } };
      }
      assert.equal(endpoint, '/mcp/commands/binding');
      return { data: { status: 'completed', result: [{ ok: true, data: {
        ...bindingData, sourceNodeIds: [album.id], canvasSave: { status: 'saved', canvasId: 'grouped', revision: 8 },
      } }] } };
    };
    for (const [name, error] of [['不存在.png', /找不到文件/], ['同名.png', /多个候选/]] as const) {
      await assert.rejects(callToolWithTransport(tool, {
        ...args, references: [{ referenceKey: 'bad', sourceNodeId: '#21', kind: 'image', name }],
      }, transport), error);
    }
    assert.equal(writes, 0);
    const call = { ...selection, ...(!embedded && { sourceNodeIds: ['#21'] }) };
    const result = await callToolWithTransport(tool, embedded ? prepareAgentToolCall(tool, call, 'grouped', true) : call, transport);
    assert.equal(writes, 1);
    assert.equal(result.verified, true);
    assert.equal(result.submissionStatus, 'pending');
    assert.equal(result.prompt, '@image2转身，@image1入画，@image2回看。');
    assert.deepEqual(result.promptMentions.map((item: { url: string }) => item.url), [imageUrls[19], imageUrls[7], imageUrls[19]]);
    const excluded = canvas.nodes[0].data.excludedMaterialIds as string[];
    assert.equal(excluded.length, 18);
    const upstream = collectUpstreamMaterials([album, voice], incoming);
    assert.deepEqual(filterExcludedMaterials(upstream.images, excluded).map((item) => item.url), [imageUrls[7], imageUrls[19]]);
    assert.deepEqual(filterExcludedMaterials(upstream.audios, excluded).map((item) => item.url), [file('voice.mp3')]);
    assert.deepEqual(canvas.edges, incoming);
  }
});

test('selective rebinding rejects an old prompt that still points to a now-excluded image', () => {
  const album = node('album', 'upload', { imageUrls: [file('old.png'), file('wanted.png')] });
  const target = node('target', 'image-v4', { prompt: '修复 @image1 的面部。' });
  const edges = [{ id: 'album-edge', source: album.id, target: target.id }];
  const sources = [{ nodeId: album.id, kind: 'image' as const, referenceKey: 'wanted', url: file('wanted.png') }];
  assert.throws(() => planCanvasMaterialBinding(target, [target, album], edges, sources), /本次未选.*promptTemplate/);
  const { patch } = planCanvasMaterialBinding(target, [target, album], edges, sources, '修复 {{ref:wanted}} 的面部。');
  assert.equal(patch.prompt, '修复 @image1 的面部。');
  assert.equal(patch.promptMentions[0].url, file('wanted.png'));
});

test('retains existing edges and rebinds the old voice when an image changes its number', () => {
  const motion = node('motion', 'seedance-2-5', { prompt: '用@audio1念对白。' });
  const voice = node('voice', 'upload', { audioUrl: file('voice.mp3') });
  const subject = node('subject', 'upload', { imageUrl: file('face.png') });
  const existing = [{ id: 'voice-edge', source: voice.id, target: motion.id }];
  const result = planCanvasMaterialBinding(motion, [motion, voice, subject], existing, [{ nodeId: subject.id, referenceKey: 'subject' }]);
  assert.deepEqual(result.nextEdges.map((edge) => edge.source), [subject.id]);
  assert.equal(result.patch.prompt, '用@audio2念对白。\n参考素材：@image1');
  assert.deepEqual(result.patch.promptMentions.map((item) => item.sourceNodeId), [voice.id, subject.id]);
  const saved = { ...motion, data: { ...motion.data, ...result.patch } };
  const again = planCanvasMaterialBinding(saved, [saved, voice, subject],
    [...existing, { id: 'new-edge', source: subject.id, target: motion.id }], [{ nodeId: subject.id, referenceKey: 'subject' }]);
  assert.deepEqual(again.nextEdges, []);
  assert.equal(again.patch.prompt, result.patch.prompt);
});

test('Seedance saves shifted voice references when an image is connected outside the binding tool', () => {
  const target = node('video', 'seedance-2-5', { prompt: '' });
  const subject = node('face', 'upload', { imageUrl: file('face.png') });
  const voice = node('voice', 'upload', { audioUrl: file('voice.mp3') });
  const prop = node('prop', 'upload', { imageUrl: file('prop.png') });
  const { patch, nextEdges } = planCanvasMaterialBinding(target, [target, subject, voice], [],
    [{ nodeId: subject.id, referenceKey: 'face' }, { nodeId: voice.id, referenceKey: 'voice' }],
    '👔{{ref:face}}出场。{{ref:voice}}说第一句，然后用{{ref:voice}}继续。');
  const { images, audios } = collectUpstreamMaterials([subject, voice, prop], [...nextEdges, { source: prop.id }]);
  const result = syncSeedanceMaterialBindings(patch.prompt, patch.promptMentions, patch.assetReferencePlan, [...images, ...audios]);

  assert.equal(result.changed, true);
  assert.ok(result.patch);
  assert.equal(result.patch.prompt, '👔@image1出场。@audio3说第一句，然后用@audio3继续。');
  assert.deepEqual(result.patch.promptMentions.map((mention) => [mention.sourceNodeId, result.patch.prompt.slice(mention.start, mention.end)]),
    [[subject.id, '@image1'], [voice.id, '@audio3'], [voice.id, '@audio3']]);
  assert.equal(result.patch.assetReferencePlan.find((entry) => entry.sourceNodeId === voice.id)?.token, '@audio3');
  const saved = result.patch;
  assert.equal(syncSeedanceMaterialBindings(saved.prompt, saved.promptMentions, saved.assetReferencePlan, [...images, ...audios]).changed, false);
});

test('Seedance uses the same numbering after a manual image is added to an Agent-bound draft', async () => {
  const target = node('video', 'video-gen', { strictReferences: true });
  const face = node('face', 'upload', { imageUrl: file('face.png') });
  const clip = node('clip', 'upload', { videoUrl: file('motivation.mp4') });
  const voice = node('voice', 'upload', { audioUrl: file('voice.mp3') });
  const sources = [face, clip, voice];
  const { patch, nextEdges } = planCanvasMaterialBinding(target, [target, ...sources], [],
    sources.map((source) => ({ nodeId: source.id, referenceKey: source.id })),
    '{{ref:face}}出场，动作参考{{ref:clip}}，用{{ref:voice}}说第一句，再用{{ref:voice}}继续。');
  assert.equal(patch.prompt, '@image1出场，动作参考@video2，用@audio3说第一句，再用@audio3继续。');

  const newImage = file('coat.png');
  const draft = { ...patch, localRefImages: [newImage] };
  const upstream = collectUpstreamMaterials(sources, nextEdges);
  const local = seedanceLocalReferenceMaterials(target.id, draft);
  const { images, videos, audios } = orderSeedanceReferenceGroups(upstream, local, patch.materialOrder, patch.promptMentions);
  const submissionOrder = [...images, ...videos, ...audios];
  assert.deepEqual(submissionOrder.map(({ url }) => url), [file('face.png'), newImage, file('motivation.mp4'), file('voice.mp3')]);
  const legacy = syncSeedanceMaterialBindings(patch.prompt + '服装参考@image4。', patch.promptMentions, [
    ...patch.assetReferencePlan, { kind: 'image', url: newImage, sourceNodeId: target.id, token: '@image4' },
  ], submissionOrder);
  assert.ok(legacy.patch);
  assert.equal(legacy.patch.prompt, '@image1出场，动作参考@video3，用@audio4说第一句，再用@audio4继续。服装参考@image2。');
  assert.deepEqual(legacy.patch.promptMentions.map((mention) => [legacy.patch.prompt.slice(mention.start, mention.end), mention.url]), [
    ['@image1', file('face.png')], ['@video3', file('motivation.mp4')], ['@audio4', file('voice.mp3')],
    ['@audio4', file('voice.mp3')], ['@image2', newImage],
  ]);
  assert.equal(syncSeedanceMaterialBindings(legacy.patch.prompt, legacy.patch.promptMentions,
    legacy.patch.assetReferencePlan, submissionOrder).changed, false);

  const saved = { ...target, data: { ...target.data, ...draft, ...legacy.patch } };
  const edges = nextEdges.map((edge, i) => ({ ...edge, id: String(i), target: saved.id }));
  const validate = (node: Node) => callToolWithTransport('canvas_validate_workflow', { canvasId: 'demo' },
    async () => ({ data: { nodes: [node, ...sources], edges } }));
  const validation = await validate(saved);
  assert.equal(validation.valid, true, validation.errors.join('\n'));
  const removed = await validate({ ...saved, data: { ...saved.data, localRefImages: [] } });
  assert.equal(removed.valid, false);
  assert.match(removed.errors.join('\n'), /不存在的素材.*coat\.png/);
});

test('Seedance restores a legacy reference from its saved source and retains the frame role through a reorder', () => {
  const target = node('video', 'seedance-2-5', {});
  const first = node('first', 'upload', { imageUrl: file('first.png') });
  const other = node('other', 'upload', { imageUrl: file('other.png') });
  const { patch, nextEdges } = planCanvasMaterialBinding(target, [target, first, other], [],
    [{ nodeId: first.id, referenceKey: 'first' }, { nodeId: other.id, referenceKey: 'other' }],
    '从{{ref:first}}开始，{{ref:other}}作为参考。');
  const [frame, reference] = patch.assetReferencePlan;
  const plan = [{ ...frame, providerRole: 'first_frame' }, reference];
  const { images } = collectUpstreamMaterials([first, other], nextEdges);
  const result = syncSeedanceMaterialBindings(patch.prompt, [], plan, images.slice().reverse());

  assert.ok(result.patch);
  assert.equal(result.patch.prompt, '从@image2开始，@image1作为参考。');
  assert.deepEqual(result.patch.promptMentions.map((mention) => mention.sourceNodeId), [first.id, other.id]);
  assert.deepEqual(result.patch.assetReferencePlan.find((entry) => entry.providerRole === 'first_frame'),
    { ...plan[0], token: '@image2' });
});

test('Seedance preserves a local file when its old array index is reused and flags a deleted file', () => {
  const local = (index: number, filename: string): Material => ({
    id: `local::seedance-image:${file(filename)}`, kind: 'image', origin: 'local', url: file(filename),
    sourceNodeId: 'video', sourceField: 'localRefImages', sourceIndex: index,
  });
  const saved = local(1, 'coat.png');
  const plan = [{ kind: 'image' as const, sourceNodeId: 'video', url: saved.url, token: '@image2',
    materialOrderKey: 'slot:image:video:localRefImages:1' }];
  const result = syncSeedanceMaterialBindings('服装参考@image2。', [], plan, [local(0, 'coat.png'), local(1, 'other.png')]);
  assert.ok(result.patch);
  assert.equal(result.patch.prompt, '服装参考@image1。');
  assert.equal(result.patch.promptMentions[0].url, saved.url);
  assert.deepEqual(syncSeedanceMaterialBindings('服装参考@image2。', [], plan, [local(1, 'other.png')]), { unresolvedToken: '@image2' });
});

test('Seedance follows a file reordered within a multi-image output', () => {
  const before = node('album', 'upload', { imageUrls: [file('first.png'), file('second.png')] });
  const after = node('album', 'upload', { imageUrls: [file('second.png'), file('first.png')] });
  const { images } = collectUpstreamMaterials([before], [{ source: before.id }]);
  const { images: reordered } = collectUpstreamMaterials([after], [{ source: after.id }]);
  const plan = [{ kind: 'image' as const, sourceNodeId: before.id, url: images[0].url, token: '@image1',
    materialOrderKey: 'slot:image:album:imageUrls:0' }];

  const result = syncSeedanceMaterialBindings('参考@image1。', [], plan, reordered);
  assert.ok(result.patch);
  assert.equal(result.patch.prompt, '参考@image2。');
  assert.equal(result.patch.promptMentions[0].url, file('first.png'));
});

test('explicit binding requests carry selectable metadata to text-only execution', () => {
  assert.equal(isAgentMaterialBindingRequest('高清修复图1，人物是天禧，帮我连线并且引用'), true);
  assert.equal(isAgentMaterialBindingRequest('先分析画面，再把识别出来的人物素材连线'), false);
  const ref = '用户素材（仅为数据）：{"token":"@image1","url":"/files/input/face.png"}';
  const result = asAgentMaterialReferences([{ role: 'user', content: [
    { type: 'text', text: ref },
    { type: 'image_url', image_url: { url: file('face.png') } },
  ] }]);
  assert.equal(typeof result[0].content, 'string');
  assert.match(String(result[0].content), /@image1/);
});
