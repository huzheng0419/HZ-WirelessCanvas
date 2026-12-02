import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countExcludedMaterials,
  excludeMaterialId,
  filterExcludedMaterials,
  pruneExcludedMaterialIds,
  resolveMaterialExclusion,
} from '../src/utils/materialExclusion.ts';

const materials = [
  { id: 'node-a::image:1', url: '/files/input/a.png' },
  { id: 'node-a::image:2', url: '/files/input/b.png' },
  { id: 'node-b::text:1', url: 'prompt text' },
];

test('filterExcludedMaterials removes only the ids excluded for the current node', () => {
  assert.deepEqual(
    filterExcludedMaterials(materials, ['node-a::image:2']).map((m) => m.id),
    ['node-a::image:1', 'node-b::text:1'],
  );
});

test('excludeMaterialId keeps ids unique and prune removes stale ids', () => {
  const excluded = excludeMaterialId(['node-a::image:2'], 'node-a::image:2');
  assert.deepEqual(excluded, ['node-a::image:2']);

  const nextExcluded = excludeMaterialId(excluded, 'node-b::text:1');
  assert.deepEqual(nextExcluded, ['node-a::image:2', 'node-b::text:1']);
  assert.deepEqual(pruneExcludedMaterialIds(nextExcluded, materials.slice(0, 2)), ['node-a::image:2']);
});

test('countExcludedMaterials ignores unknown saved ids', () => {
  assert.equal(countExcludedMaterials(['node-a::image:1', 'missing'], materials), 1);
});

const references = [
  { id: 'source::image:1', sourceNodeId: 'source' },
  { id: 'source::image:2', sourceNodeId: 'source' },
];
const connections = [
  { id: 'reference', source: 'source', target: 'target' },
  { id: 'other-target', source: 'source', target: 'another-target' },
  { id: 'other-source', source: 'another-source', target: 'target' },
];

test('excluding the only reference disconnects only its upstream connection and allows reconnection', () => {
  const result = resolveMaterialExclusion(connections, 'target', references.slice(0, 1), [], references[0]);
  assert.deepEqual(result.disconnectedEdgeIds, ['reference']);
  assert.deepEqual(result.excludedMaterialIds, []);
  assert.deepEqual(filterExcludedMaterials(references.slice(0, 1), result.excludedMaterialIds), references.slice(0, 1));
});

test('a shared connection remains until its final material is excluded', () => {
  const first = resolveMaterialExclusion(connections, 'target', references, [], references[0]);
  assert.deepEqual(first.disconnectedEdgeIds, []);
  assert.deepEqual(first.excludedMaterialIds, ['source::image:1']);
  const last = resolveMaterialExclusion(connections, 'target', references, first.excludedMaterialIds, references[1]);
  assert.deepEqual(last.disconnectedEdgeIds, ['reference']);
  assert.deepEqual(last.excludedMaterialIds, []);
});

test('remaining text on a shared connection is preserved when its image is excluded', () => {
  const text = { id: 'source::text:1', sourceNodeId: 'source' };
  const result = resolveMaterialExclusion(connections, 'target', [references[0], text], [], references[0]);
  assert.deepEqual(result.disconnectedEdgeIds, []);
  assert.deepEqual(result.excludedMaterialIds, [references[0].id]);
});

test('excluding a frame disconnects its own output port without removing the other frame', () => {
  const frames = references.map((material, index) => ({ ...material, sourceHandle: index === 0 ? 'first' : 'last' }));
  const edges = [
    { id: 'first-edge', source: 'source', target: 'target', sourceHandle: 'first' },
    { id: 'last-edge', source: 'source', target: 'target', sourceHandle: 'last' },
  ];
  const result = resolveMaterialExclusion(edges, 'target', frames, [], frames[0]);
  assert.deepEqual(result.disconnectedEdgeIds, ['first-edge']);
  assert.deepEqual(result.excludedMaterialIds, []);
});

test('excluding audio preserves an unrelated exclusion and the other audio output', () => {
  const tracks = references.map((material, index) => ({ ...material, sourceHandle: `audio-${index}` }));
  const edges = tracks.map((track) => ({ id: track.sourceHandle, source: 'source', target: 'target', sourceHandle: track.sourceHandle }));
  const result = resolveMaterialExclusion(edges, 'target', tracks, ['another-source::image:1'], tracks[0]);
  assert.deepEqual(result.disconnectedEdgeIds, ['audio-0']);
  assert.deepEqual(result.excludedMaterialIds, ['another-source::image:1']);
});

test('default output keeps the connection while an unexcluded frame remains', () => {
  const frames = references.map((material, index) => ({ ...material, sourceHandle: index === 0 ? 'first' : 'last' }));
  const result = resolveMaterialExclusion(connections, 'target', frames, [], frames[0]);
  assert.deepEqual(result.disconnectedEdgeIds, []);
  assert.deepEqual(result.excludedMaterialIds, [frames[0].id]);
});

test('saved exclusions clean up an empty connection while keeping references from other sources', () => {
  const remaining = { id: 'another-source::image:1', sourceNodeId: 'another-source' };
  const result = resolveMaterialExclusion(connections, 'target', [...references, remaining], references.map((item) => item.id));
  assert.deepEqual(result.disconnectedEdgeIds, ['reference']);
  assert.deepEqual(result.excludedMaterialIds, []);
});

test('manual disconnection removes only that source from restore and reconnecting shows its references again', () => {
  const other = { id: 'another-source::image:1', sourceNodeId: 'another-source' };
  const excluded = [references[0].id, other.id];
  const afterDisconnect = pruneExcludedMaterialIds(excluded, [other]);
  assert.deepEqual(afterDisconnect, [other.id]);
  assert.equal(countExcludedMaterials(afterDisconnect, [other]), 1);
  assert.deepEqual(filterExcludedMaterials([...references, other], afterDisconnect), references);
});

test('disconnecting one output removes its restore entry while keeping excluded material from the other output', () => {
  const frames = references.map((material, index) => ({ ...material, sourceHandle: index === 0 ? 'first' : 'last' }));
  const excluded = frames.map((material) => material.id);
  const afterDisconnect = pruneExcludedMaterialIds(excluded, frames.slice(1));
  assert.deepEqual(afterDisconnect, [frames[1].id]);
  assert.deepEqual(filterExcludedMaterials(frames, afterDisconnect), [frames[0]]);
});
