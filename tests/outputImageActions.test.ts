import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getMediaItemsFromData } from '../src/utils/mediaCollection.ts';

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('output image right-click retains resource categories alongside copy and download actions', () => {
  const output = read('src/components/nodes/OutputNode.tsx');
  const materialMenu = read('src/components/MaterialContextMenu.tsx');
  const canvas = read('src/components/Canvas.tsx');
  assert.match(output, /data-output-image-actions className=/);
  assert.doesNotMatch(materialMenu, /if \(source.closest\('\[data-output-image-actions\]'\)\) return;/);
  assert.match(materialMenu, /outputImage: !!source.closest\('\[data-output-image-actions\]'\)/);
  assert.match(materialMenu, /categories.map\(\(cat\) =>/);
  assert.match(materialMenu, /onClick=\{\(\) => addToCategory\(cat.id\)\}/);
  assert.match(materialMenu, /api.addResourceItem\(\{\s+url: menu.url/);
  assert.match(materialMenu, /href=\{menu.url\}\s+download=\{fileNameFromUrl\(menu.url\)\}/);
  assert.match(materialMenu, /<span>复制节点<\/span>/);
  assert.match(canvas, /if \(target.closest\('\[data-drag-source\]'\)\) return;/);
  assert.match(canvas, /openNodeContextMenuAt\(e.clientX, e.clientY, nodeId\)/);
  assert.match(canvas, /copyNodesByIds\(ids\)/);
  assert.match(canvas, /handleBatchDownloadSelected\(ids\)/);
});

test('resource menu copy action targets its output node in the active canvas and unregisters cleanly', () => {
  const menu = read('src/components/MaterialContextMenu.tsx');
  const canvas = read('src/components/Canvas.tsx');
  assert.match(menu, /new CustomEvent\('penguin:copy-output-node', \{\s+detail: \{ nodeId: menu.sourceNodeId, canvasId: activeCanvasId \}/);
  assert.match(canvas, /if \(detail\?\.canvasId !== activeId\) return;/);
  assert.match(canvas, /item.id === detail.nodeId && item.type === 'output'/);
  assert.match(canvas, /if \(node\) copyNodesByIds\(\[node.id\]\)/);
  assert.match(canvas, /removeEventListener\('penguin:copy-output-node', onCopyOutputNode\)/);
  assert.match(menu, /maxHeight: window.innerHeight - menuTop - 8/);
});

test('ordinary image selection is not swallowed but Ctrl material drag and double-click editing remain', () => {
  const output = read('src/components/nodes/OutputNode.tsx');
  assert.match(output, /if \(!\(e.target instanceof Element\) \|\| !e.target.closest\('\[data-output-image-actions\]'\)\) e.stopPropagation\(\);/);
  const image = output.slice(output.indexOf('{/* 图像区 */}'), output.indexOf('{/* 视频区 */}'));
  assert.match(image, /<SmartImage\s+src=\{u\}\s+draggable=\{false\}/);
  assert.match(image, /beginMaterialDrag\(e, \{ kind: 'image', url: u, sourceNodeId: id/);
  assert.match(image, /onDoubleClick=\{\(e\) => \{[\s\S]*?setEditingUrl\(u\)/);
  assert.match(output, /if \(!\(e.ctrlKey \|\| e.metaKey\)\) return;/);
});

test('single-image download bar stays inside the card and links to the original file', () => {
  const output = read('src/components/nodes/OutputNode.tsx');
  const styles = read('src/styles/index.css');
  const image = output.slice(output.indexOf('{/* 图像区 */}'), output.indexOf('{/* 视频区 */}'));
  assert.match(image, /t8-output-media-image relative/);
  assert.match(image, /t8-output-image-download-bar nodrag nopan[^\n]+absolute inset-x-0 bottom-0 z-20/);
  assert.match(image, /href=\{u\}\s+rel="noopener noreferrer"\s+download=\{fileNameFromUrl\(u\)\}/);
  assert.match(image, /aria-label="下载原始图像"/);
  const bar = image.slice(image.indexOf('t8-output-image-download-bar'));
  assert.match(bar, /onMouseDown=\{\(e\) => e.stopPropagation\(\)\}/);
  assert.doesNotMatch(bar, /preventDefault\(/);
  assert.doesNotMatch(styles, /\.t8-output-media-card \.t8-output-media-image > div\s*\{/);
  assert.match(styles, /\.t8-output-media-card \.t8-output-image-preview\s*\{[^}]*height: 100%/);
});

test('copied output data retains both original images for subsequent download', () => {
  const data = {
    imageUrl: '/files/output/original.png',
    imageUrls: ['/files/output/original.png', '/files/output/second.png'],
    directImageUrl: '/files/output/original.png',
  };
  const copied = JSON.parse(JSON.stringify(data));
  assert.deepEqual(getMediaItemsFromData(copied, 'image').map((item) => item.url), data.imageUrls);
});

test('resource menu and image download controls inherit the shared theme styles', () => {
  const menu = read('src/components/MaterialContextMenu.tsx');
  assert.match(menu, /className="t8-context-menu fixed/);
  assert.match(menu, /className="t8-context-menu__header"/);
  assert.match(menu, /const itemCls = 't8-context-menu__item'/);
  assert.match(menu, /<a\s+className=\{itemCls\}\s+href=\{menu.url\}/);
  assert.match(menu, /var\(--t8-context-menu-divider/);
  assert.doesNotMatch(menu, /isDark|text-zinc-|text-white|bg-black|rgba\(/);
  const output = read('src/components/nodes/OutputNode.tsx');
  const bar = output.slice(output.indexOf('t8-output-image-download-bar'), output.indexOf('{/* 视频区 */}'));
  assert.match(bar, /text-\[var\(--t8-text-muted\)\]/);
  assert.match(bar, /bg-\[var\(--t8-bg-panel\)\]/);
  assert.match(bar, /className="t8-btn gap-0.5 px-1.5 py-0.5"/);
  assert.doesNotMatch(bar, /isDark|text-zinc-|text-white|bg-black/);
});
