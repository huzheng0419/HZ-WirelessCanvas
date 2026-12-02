import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mergeImageReferences } from '../src/utils/mergeImageReferences.ts';
import { filterExcludedMaterials } from '../src/utils/materialExclusion.ts';
import type { Material } from '../src/components/nodes/useUpstreamMaterials';

const local: Material = {
  id: 'image-v4-local:/files/input/a.png', kind: 'image', url: '/files/input/a.png',
  sourceNodeId: 'image-1', origin: 'local',
};
const upstream: Material = {
  ...local, id: 'upload-1::image:0', sourceNodeId: 'upload-1', origin: 'upstream',
  sourceField: 'imageUrls', sourceIndex: 0,
};

test('MCP image preparation binds references through the edge only, before running', () => {
  const canvas = readFileSync(new URL('../src/components/Canvas.tsx', import.meta.url), 'utf8');
  const prepare = canvas.slice(canvas.indexOf("case 'prepare_image':"), canvas.indexOf("case 'apply_template':"));
  assert.match(prepare, /createUploadDataFromItems\('image', newItems\)/);
  assert.match(prepare, /referenceImages: \[\], imageV4Mode: 'reference-image'/);
  assert.doesNotMatch(prepare, /referenceImages: imageItems/);
  assert.match(prepare, /sourceNodeId = item\.sourceNodeId \|\| uploadId/);
  assert.match(prepare, /source: sourceNodeId, target: imageId/);
  assert.match(prepare, /existingByUrl/);
  assert.match(prepare, /reusedItems/);
  assert.doesNotMatch(prepare, /targetHandle: imageType === 'image-v4'/);
  assert.ok(prepare.indexOf('commitEdges(') < prepare.indexOf('triggerRun('));
});

test('agent image commands move reference images out of the image node into an upload material node', () => {
  const canvas = readFileSync(new URL('../src/components/Canvas.tsx', import.meta.url), 'utf8');
  const addNode = canvas.slice(canvas.indexOf("case 'add_node':"), canvas.indexOf("case 'select_node':"));
  assert.match(addNode, /collectAgentReferenceUrls\(nodeData\.referenceImages\)/);
  assert.match(addNode, /createAgentReferenceUploadNode\(referenceUrls/);
  assert.match(addNode, /nodeData\.referenceImages = \[\]/);
  assert.match(addNode, /connectAgentReferenceUploadNode\(referenceUploadId, nodeId, commandType\)/);
  const update = canvas.slice(canvas.indexOf("case 'update_node_data':"), canvas.indexOf("case 'delete_nodes':"));
  assert.match(update, /collectAgentReferenceUrls\(nodeData\.referenceImages\)/);
  assert.match(update, /nodeData\.referenceImages = \[\]/);
  assert.match(update, /connectAgentReferenceUploadNode\(referenceUploadId, command\.nodeId, targetType\)/);
});

test('existing local and connected copies become one reference with upstream mention metadata', () => {
  assert.deepEqual(mergeImageReferences([local], [upstream]), [upstream]);
  assert.deepEqual(mergeImageReferences([], [upstream]), [upstream]);
  assert.deepEqual(mergeImageReferences([local, local], []), [local]);
});

test('distinct image order and source data survive merging without mutating saved references', () => {
  const second = { ...local, id: 'local-b', url: '/files/input/b.png' };
  const third = { ...upstream, id: 'upstream-c', url: '/files/input/c.png' };
  const saved = [local, second];
  assert.deepEqual(mergeImageReferences(saved, [upstream, third]), [upstream, second, third]);
  assert.deepEqual(saved, [local, second]);
  assert.deepEqual(mergeImageReferences(saved, []), [local, second]);
});

test('removing a connected reference also removes its hidden local copy', () => {
  const locals = [local].filter((item) => item.url !== upstream.url);
  const visible = filterExcludedMaterials([upstream], [upstream.id]);
  assert.deepEqual(mergeImageReferences(locals, visible), []);
  for (const filename of ['ImageV4Node.tsx', 'ImageNode.tsx']) {
    const source = readFileSync(new URL(`../src/components/nodes/${filename}`, import.meta.url), 'utf8');
    assert.match(source, /mergeImageReferences\(localImageMaterials, /);
    const remove = source.slice(source.indexOf(filename === 'ImageV4Node.tsx'
      ? 'const removeUpstreamReference' : 'const handleExcludeUpstreamMaterial'));
    assert.match(remove.slice(0, remove.indexOf('\n  };')), /referenceImages: .*\.filter\(/);
  }
});
