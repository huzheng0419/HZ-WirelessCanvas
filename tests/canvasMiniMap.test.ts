import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const canvas = readFileSync(new URL('../src/components/Canvas.tsx', import.meta.url), 'utf8');

test('minimap stays mounted during zoom, pan and node drag regardless of canvas size', () => {
  const expression = canvas.match(/const showMiniMap = ([^;]+);/)?.[1];
  assert.ok(expression);
  for (const miniMapCollapsed of [false, true]) {
    for (const heavyCanvasSurface of [false, true]) {
      for (const viewportMoving of [false, true]) {
        for (const nodeDragging of [false, true]) {
          assert.equal(runInNewContext(expression, {
            miniMapCollapsed, heavyCanvasSurface, viewportMoving, nodeDragging,
          }), !miniMapCollapsed);
        }
      }
    }
  }
  assert.match(canvas, /\{showMiniMap && \(\s+<MiniMap\s+pannable\s+zoomable/);
  assert.match(canvas, /onClick=\{\(\) => setMiniMapCollapsed\(!miniMapCollapsed\)\}/);
  assert.match(canvas, /onlyRenderVisibleElements=\{heavyCanvasSurface\}/);
});
