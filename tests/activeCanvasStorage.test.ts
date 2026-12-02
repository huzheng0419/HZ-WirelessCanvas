import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ACTIVE_CANVAS_STORAGE_KEY,
  canvasUrlWithId,
  readActiveCanvasId,
  readCanvasIdFromUrl,
  resolveActiveCanvasId,
  writeActiveCanvasId,
} from '../src/utils/activeCanvasStorage.ts';

function storageStub() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
}

const canvases = [
  { id: 'recent', name: 'Recent', createdAt: 2, updatedAt: 3 },
  { id: 'mine', name: 'Mine', createdAt: 1, updatedAt: 1 },
];

test('a browser keeps its own active canvas even when another canvas is newer', () => {
  assert.equal(resolveActiveCanvasId(canvases, null, 'mine'), 'mine');
});

test('an unavailable canvas falls back to the first available canvas', () => {
  assert.equal(resolveActiveCanvasId(canvases, null, 'deleted'), 'recent');
  assert.equal(resolveActiveCanvasId([], null, 'deleted'), null);
});

test('active canvas id can be persisted and cleared per browser storage', () => {
  const storage = storageStub();
  writeActiveCanvasId('mine', storage);
  assert.equal(storage.getItem(ACTIVE_CANVAS_STORAGE_KEY), 'mine');
  assert.equal(readActiveCanvasId(storage), 'mine');

  writeActiveCanvasId(null, storage);
  assert.equal(readActiveCanvasId(storage), null);
});

test('refreshes of two tabs restore their own linked canvas despite shared browser storage', () => {
  const storage = storageStub();
  const base = 'http://localhost:18766/?theme=dark#workspace';
  const firstTab = canvasUrlWithId(base, 'mine');
  const secondTab = canvasUrlWithId(base, 'recent');
  writeActiveCanvasId('recent', storage);
  const sharedId = readActiveCanvasId(storage);

  assert.equal(resolveActiveCanvasId(canvases, null, sharedId, readCanvasIdFromUrl(firstTab.search)), 'mine');
  assert.equal(resolveActiveCanvasId(canvases, null, sharedId, readCanvasIdFromUrl(secondTab.search)), 'recent');
  assert.equal(firstTab.searchParams.get('theme'), 'dark');
  assert.equal(firstTab.hash, '#workspace');
  assert.equal(readCanvasIdFromUrl(canvasUrlWithId(firstTab.href, null).search), null);
});
