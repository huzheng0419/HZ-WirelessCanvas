import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('CD视频 is registered as an executable Seedance-style canvas node', () => {
  const registry = read('../src/config/nodeRegistry.ts');
  const canvas = read('../src/components/Canvas.tsx');
  const ports = read('../src/config/portTypes.ts');

  assert.match(registry, /type: 'cd-video', label: 'CD视频'/);
  assert.match(canvas, /'cd-video': SeedanceNode/);
  assert.match(canvas, /'cd-video': \{[\s\S]*model: 'cdance2\.0-0813'/);
  assert.match(ports, /'cd-video': \{ inputs: \['text', 'image', 'video', 'audio'\], outputs: \['video'\] \}/);
});

test('Seedance polling resume waits for external provider settings after refresh', () => {
  const source = read('../src/components/nodes/SeedanceNode.tsx');

  assert.match(source, /resumedPollingKey/);
  assert.match(source, /providerSelection\.provider\?\.id/);
  assert.match(source, /status !== 'polling' \|\| !taskId \|\| pollTimer\.current/);
  assert.match(source, /waitExternalVideo\(taskId, externalProviderId\)/);
});

test('CD视频 reuses the SD2 UI and passes image video audio references to Tianyi', () => {
  const source = read('../src/components/nodes/SeedanceNode.tsx');

  assert.match(source, /type === 'cd-video'/);
  assert.match(source, /cdance2\.0-0813/);
  assert.match(source, /cdance2\.0-fast-0611/);
  assert.match(source, /cdance2\.0-mini-0611/);
  assert.match(source, /isXixiapiSelected \|\| isCtyunSelected/);
  assert.match(source, /role: 'first_frame'/);
  assert.match(source, /role: 'last_frame'/);
});
