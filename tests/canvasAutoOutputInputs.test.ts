import assert from 'node:assert/strict';
import test from 'node:test';
import type { Edge, Node } from '@xyflow/react';
import { sameAutoOutputInputs } from '../src/utils/canvasAutoOutputInputs.ts';

test('node movement and unrelated edits do not rerun auto output', () => {
  const source: Node = { id: 'source', position: { x: 0, y: 0 }, type: 'seedance', data: { videoUrls: ['/files/output/a.mp4'] } };
  const edges: Edge[] = [{ id: 'e', source: 'source', target: 'out' }];
  const before = { nodes: [source], edges };
  assert.equal(sameAutoOutputInputs(before, {
    nodes: [{ ...source, position: { x: 30, y: 20 }, data: { videoUrls: ['/files/output/a.mp4'], progress: 80 } }], edges,
  }), true);
  assert.equal(sameAutoOutputInputs(before, {
    nodes: [{ ...source, data: { videoUrls: ['/files/output/b.mp4'] } }], edges,
  }), false);
  assert.equal(sameAutoOutputInputs(before, {
    nodes: [{ ...source, measured: { width: 100 } }], edges,
  }), false);
  assert.equal(sameAutoOutputInputs(before, { nodes: before.nodes, edges: [{ ...edges[0], sourceHandle: 'other' }] }), false);
});
