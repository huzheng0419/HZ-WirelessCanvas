import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fitImagePreviewSize, placeImagePreviewPanel } from '../src/utils/imageHoverPreview.ts';

test('image generation and Agent thumbnails reuse the video reference eye preview', () => {
  const read = (file: string) => readFileSync(new URL(`../src/components/${file}`, import.meta.url), 'utf8');
  const agent = read('AgentPanel.tsx');
  const image = read('nodes/ImageV4Node.tsx');
  const legacyImage = read('nodes/ImageNode.tsx');
  const video = read('nodes/SeedanceNode.tsx');
  for (const source of [agent, image, legacyImage, video]) {
    assert.match(source, /import ImageHoverPreview from/);
    assert.match(source, /<ImageHoverPreview/);
    assert.match(source, /left-0\.5 bottom-0\.5/);
    assert.match(source, /focus:opacity-100/);
  }
  assert.match(agent, /<ImageHoverPreview\s+src=\{attachment.url\}/);
  assert.match(agent, /<AgentAttachmentPreview attachment=\{attachment\}/);
  assert.match(agent, /<AgentAttachmentPreview attachment=\{item\}/);
  assert.match(image, /<ImageHoverPreview\s+src=\{material.url\}/);
  assert.doesNotMatch(image, /max-h-\[280px\] max-w-\[280px\]/);
  assert.equal((legacyImage.match(/<ImageHoverPreview/g) || []).length, 2);
  const shared = read('ImageHoverPreview.tsx');
  assert.match(shared, /onPointerEnter=\{showPreview\}/);
  assert.match(shared, /onPointerLeave=\{hidePreview\}/);
  assert.match(shared, /document.body/);
  assert.match(shared, /event.stopPropagation\(\)/);
});

test('image hover preview keeps 100% size until viewport limits apply', () => {
  assert.deepEqual(
    fitImagePreviewSize({ width: 320, height: 240 }, { width: 1000, height: 800 }),
    { width: 320, height: 240 },
  );
  assert.deepEqual(
    fitImagePreviewSize({ width: 2000, height: 1000 }, { width: 1000, height: 800 }),
    { width: 800, height: 400 },
  );
});

test('image hover preview prefers the right side and flips left near the viewport edge', () => {
  assert.deepEqual(
    placeImagePreviewPanel(
      { left: 40, top: 50, right: 68, bottom: 78, width: 28, height: 28 },
      { width: 240, height: 180 },
      { width: 900, height: 700 },
    ),
    { left: 80, top: 50, width: 240, height: 180 },
  );

  assert.deepEqual(
    placeImagePreviewPanel(
      { left: 842, top: 650, right: 870, bottom: 678, width: 28, height: 28 },
      { width: 240, height: 180 },
      { width: 900, height: 700 },
    ),
    { left: 590, top: 508, width: 240, height: 180 },
  );
});
