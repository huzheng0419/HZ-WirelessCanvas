import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function read(relPath: string) {
  return fs.readFileSync(path.join(root, relPath), 'utf8');
}

test('lazy canvas nodes are isolated by compact error boundaries', () => {
  const source = read('src/components/Canvas.tsx');

  assert.match(source, /function lazyCanvasNode/);
  assert.match(source, /<ErrorBoundary\s+compact/);
  assert.match(source, /fallbackTitle=\{`\$\{displayName\} 节点渲染失败`\}/);
  assert.match(source, /resetKey=\{props\?\.id\}/);
});

test('chunk load failures reload once and retain a usable fallback', () => {
  const source = read('src/components/ErrorBoundary.tsx');

  assert.match(source, /export function isChunkLoadError/);
  assert.match(source, /CHUNK_RELOAD_COOLDOWN_MS\s*=\s*60_000/);
  assert.match(source, /window\.sessionStorage\.setItem\(CHUNK_RELOAD_KEY/);
  assert.match(source, /window\.location\.reload\(\)/);
  assert.match(source, /data-node-render-error/);
  assert.match(source, /重试节点/);
});

test('switching canvases resets the top-level canvas error boundary', () => {
  const source = read('src/App.tsx');

  assert.match(source, /const activeCanvasId = useCanvasStore\(\(s\) => s\.activeId\)/);
  assert.match(source, /fallbackTitle="画布渲染出错了[^"]*"\s+resetKey=\{activeCanvasId\}/);
});
