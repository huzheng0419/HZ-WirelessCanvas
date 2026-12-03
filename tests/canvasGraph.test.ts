import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeCanvasGraph } from '../src/utils/canvasGraph.ts';
import { createRenderEdgeNormalizer } from '../src/utils/edgeHandleRepair.ts';

test('sanitizeCanvasGraph repairs invalid positions and node data', () => {
  const result = sanitizeCanvasGraph([
    { id: 'a', type: 'text', position: { x: 'bad', y: 20 }, data: null },
    { id: 'b', type: 'output', position: { x: 40, y: 80 }, data: { ok: true } },
  ], []);

  assert.equal(result.nodes.length, 2);
  assert.deepEqual(result.nodes[0].position, { x: 0, y: 0 });
  assert.deepEqual(result.nodes[0].data, {});
  assert.equal(result.changed, true);
});

test('sanitizeCanvasGraph removes duplicate nodes and dangling edges', () => {
  const result = sanitizeCanvasGraph([
    { id: 'a', type: 'text', position: { x: 0, y: 0 }, data: {} },
    { id: 'a', type: 'text', position: { x: 20, y: 20 }, data: {} },
    { id: 'b', type: 'output', position: { x: 40, y: 40 }, data: {} },
  ], [
    { id: 'valid', source: 'a', target: 'b' },
    { id: 'dangling', source: 'missing', target: 'b' },
  ]);

  assert.deepEqual(result.nodes.map((node) => node.id), ['a', 'b']);
  assert.deepEqual(result.edges.map((edge) => edge.id), ['valid']);
});

test('sanitizeCanvasGraph accepts missing arrays without throwing', () => {
  const result = sanitizeCanvasGraph(null, { bad: true });

  assert.deepEqual(result.nodes, []);
  assert.deepEqual(result.edges, []);
  assert.equal(result.changed, true);
});

test('sanitizeCanvasGraph removes retired nodes and their dangling edges', () => {
  const result = sanitizeCanvasGraph([
    { id: 'keep', type: 'text', position: { x: 0, y: 0 }, data: {} },
    { id: 'portrait', type: 'portrait-master', position: { x: 20, y: 20 }, data: {} },
    { id: 'topaz-image', type: 'topaz-image-upscale', position: { x: 40, y: 40 }, data: {} },
    { id: 'topaz-video', type: 'topaz-video-upscale', position: { x: 60, y: 60 }, data: {} },
  ], [
    { id: 'retired-edge', source: 'keep', target: 'portrait' },
  ]);

  assert.deepEqual(result.nodes.map((node) => node.id), ['keep']);
  assert.deepEqual(result.edges, []);
  assert.equal(result.changed, true);
});

test('sanitizeCanvasGraph repairs placeholder node labels from old imports', () => {
  const result = sanitizeCanvasGraph([
    { id: 'img-v4', type: 'image-v4', position: { x: 0, y: 0 }, data: { label: '[text]' } },
    { id: 'angle', type: 'rh-angle-ctrl-v2', position: { x: 20, y: 20 }, data: { label: 'text' } },
    { id: 'custom', type: 'seedance', position: { x: 40, y: 40 }, data: { label: 'Custom name' } },
  ], []);

  assert.equal((result.nodes[0].data as any).label, '图像生成');
  assert.equal((result.nodes[1].data as any).label, '角度控制V2');
  assert.equal((result.nodes[2].data as any).label, 'Custom name');
  assert.equal(result.changed, true);
});

test('edge rendering reuses its result on movement and rechecks changed ports and endpoints', () => {
  const normalize = createRenderEdgeNormalizer();
  const nodes = [
    { id: 'source', type: 'frame-pair', position: { x: 0, y: 0 }, data: {} },
    { id: 'target', type: 'image-v4', position: { x: 100, y: 0 }, data: {} },
  ];
  const edge = { id: 'edge', source: 'source', target: 'target', sourceHandle: 'last', targetHandle: 'old' };
  const edges = [edge];
  const first = normalize(edges, nodes);
  assert.deepEqual(first.map(({ sourceHandle, targetHandle }) => [sourceHandle, targetHandle]), [['last', 'text']]);

  const moved = [{ ...nodes[0], position: { x: 30, y: 40 }, selected: true, data: { label: 'changed' } }, nodes[1]];
  assert.equal(normalize(edges, moved), first);
  assert.equal(edge.targetHandle, 'old');

  const changedType = [{ ...moved[0], type: 'image-v4' }, moved[1]];
  assert.equal(normalize(edges, changedType)[0].sourceHandle, null);
  assert.equal(normalize(edges, [changedType[0]])[0].targetHandle, 'old');
  assert.equal(normalize(edges, changedType)[0].targetHandle, 'text');

  const updatedEdge = { ...edge, targetHandle: 'image', selected: true };
  assert.equal(normalize([updatedEdge], nodes)[0], updatedEdge);
});
