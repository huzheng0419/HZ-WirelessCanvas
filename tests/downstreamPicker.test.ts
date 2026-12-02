import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('connection picker hides Video but retains Video Generation and existing Video registration', () => {
  const canvas = readFileSync(new URL('../src/components/Canvas.tsx', import.meta.url), 'utf8');
  const types = canvas.match(/const CONNECTION_PICKER_NODE_TYPES: NodeType\[\] = \[([\s\S]*?)\];/)?.[1];
  assert.ok(types);
  assert.doesNotMatch(types, /'video'/);
  assert.match(types, /'video-gen'/);
  assert.match(types, /'image-v4'/);
  const registry = readFileSync(new URL('../src/config/nodeRegistry.ts', import.meta.url), 'utf8');
  assert.match(registry, /type: 'video', label: '视频'/);
  const image = registry.split('\n').find((line) => line.includes("type: 'image-v4'"));
  assert.ok(image);
  assert.doesNotMatch(image, /复刻|FEICAI/);
  assert.match(image, /支持文生图、图生图/);
});
