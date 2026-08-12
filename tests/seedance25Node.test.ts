import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('Seedance 2.5 is registered as a standalone executable canvas node', () => {
  const registry = read('../src/config/nodeRegistry.ts');
  const canvas = read('../src/components/Canvas.tsx');
  const ports = read('../src/config/portTypes.ts');

  assert.match(registry, /type: 'seedance-2-5', label: 'SD2\.5'/);
  assert.match(canvas, /'seedance-2-5': SeedanceNode/);
  assert.match(canvas, /'seedance-2-5': \{[\s\S]*model: 'doubao-seedance-2-5-260628'/);
  assert.match(canvas, /duration: -1,[\s\S]*ratio: 'adaptive',[\s\S]*resolution: '720p'/);
  assert.match(ports, /'seedance-2-5': \{ inputs: \['text', 'image', 'video', 'audio'\], outputs: \['video'\] \}/);
});

test('Seedance 2.5 node exposes documented output controls and task constraints', () => {
  const source = read('../src/components/nodes/SeedanceNode.tsx');

  assert.match(source, /doubao-seedance-2-5-260628/);
  assert.match(source, /length: 27/);
  assert.match(source, /SD25_RESOLUTION_OPTIONS = \['480p', '720p'\]/);
  assert.match(source, /output_format: outputFormat/);
  assert.match(source, /30 图 \/ 10 视频 \/ 10 音频/);
  assert.match(source, /isVideoEditTask[\s\S]*requestDuration = isVideoEditTask \? -1 : normalizedDuration/);
  assert.match(source, /isFrameTask \|\| isVideoEditTask \|\| isVideoExtendTask \? 'adaptive' : normalizedRatio/);
});
