import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeCanvasViewport, readCanvasViewport, writeCanvasViewport } from '../src/utils/canvasViewportStorage.ts';

test('each canvas keeps its own position and zoom across A-B-A switches and reloads', () => {
  const saved = new Map<string, string>();
  const storage = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => { saved.set(key, value); },
  };
  const left = { x: 1400, y: -130, zoom: 0.65 };
  const right = { x: -2400, y: 420, zoom: 1.4 };
  writeCanvasViewport('A', left, storage);
  writeCanvasViewport('B', right, storage);
  assert.deepEqual(readCanvasViewport('A', storage), left);
  assert.deepEqual(readCanvasViewport('B', storage), right);
  assert.equal(readCanvasViewport('C', storage), null);
  writeCanvasViewport('A', { ...left, zoom: 0.3 }, storage);
  assert.deepEqual(readCanvasViewport('B', storage), right);
  assert.equal(readCanvasViewport('A', storage)?.zoom, 0.3);
});

test('invalid saved viewports and blocked browser storage do not break loading', () => {
  for (const value of [null, {}, { x: NaN, y: 0, zoom: 1 }, { x: 0, y: 0, zoom: 0 }, { x: 0, y: Infinity, zoom: 1 }]) {
    assert.equal(normalizeCanvasViewport(value), null);
  }
  assert.deepEqual(normalizeCanvasViewport({ x: 0, y: 0, zoom: 1 }), { x: 0, y: 0, zoom: 1 });
  const storage = {
    getItem: () => { throw new Error('blocked'); },
    setItem: () => { throw new Error('blocked'); },
  };
  assert.equal(readCanvasViewport('A', storage), null);
  assert.doesNotThrow(() => writeCanvasViewport('A', { x: 0, y: 0, zoom: 1 }, storage));
  assert.equal(readCanvasViewport('A', { ...storage, getItem: () => '{broken' }), null);
});

test('canvas restores only its loaded viewport and delayed saves cannot read another canvas view', () => {
  const source = readFileSync(new URL('../src/components/Canvas.tsx', import.meta.url), 'utf8');
  assert.match(source, /loadedCanvasId !== activeId \|\| !viewportInitialized/);
  assert.match(source, /viewportByCanvasRef.current.get\(requestedCanvasId\)\s+\|\| readCanvasViewport\(requestedCanvasId\)\s+\|\| normalizeCanvasViewport\(data.viewport\)/);
  assert.match(source, /setViewport\(viewport, \{ duration: 0 \}\)/);
  assert.match(source, /canvasId && useCanvasStore.getState\(\).activeId === canvasId/);
  const captureDraft = source.slice(source.indexOf('const captureCanvasDraft ='), source.indexOf('const applyReconciledCanvas ='));
  assert.match(captureDraft, /viewportByCanvasRef.current.get\(canvasId\)\s+\|\| \(viewportOwnerIdRef.current === canvasId \? getViewport\(\)/);
  const persistDraft = source.slice(source.indexOf('const persistCanvasDraft ='), source.indexOf('const activeMergeNotice ='));
  assert.match(persistDraft, /const \{ viewport, \.\.\.graph \} = draft/);
  assert.doesNotMatch(persistDraft, /getViewport\(\)/);
  assert.doesNotMatch(source, /^\s+fitView\s*$/m);
  assert.match(source, /viewportOwnerIdRef.current = null/);
});
