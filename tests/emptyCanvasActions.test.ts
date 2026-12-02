import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const canvasSource = readFileSync(new URL('../src/components/Canvas.tsx', import.meta.url), 'utf8');

test('empty canvas image action creates an Image V4 node', () => {
  const emptyCanvasBlock = canvasSource.slice(canvasSource.indexOf('t8-empty-canvas-overlay'), canvasSource.indexOf('t8-model-help-panel'));
  assert.match(emptyCanvasBlock, /onClick=\{\(\) => addNode\('image-v4'\)\}/);
  assert.doesNotMatch(emptyCanvasBlock, /addNode\('image'\)/);
});
