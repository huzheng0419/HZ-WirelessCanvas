import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildGridCropGeometry, moveGridCropCut, normalizeGridCropMargins, resolveGridCropCuts } from '../src/utils/gridCrop.ts';

const noMargins = { top: 0, right: 0, bottom: 0, left: 0 };

test('equal splitting works for 3:4, 16:9 and 9:16 without fixed aspect ratios', () => {
  for (const [width, height] of [[900, 1200], [1920, 1080], [1080, 1920]]) {
    const { rects } = buildGridCropGeometry(width, height, 3, 3, 0, noMargins);
    assert.equal(rects.length, 9);
    for (const rect of rects) {
      assert.equal(rect.w, width / 3);
      assert.equal(rect.h, height / 3);
      assert.equal(rect.x, rect.col * width / 3);
      assert.equal(rect.y, rect.row * height / 3);
    }
  }
});

test('outer borders and title whitespace are excluded before equal splitting', () => {
  const geometry = buildGridCropGeometry(1000, 800, 2, 2, 0, { top: 100, right: 30, bottom: 20, left: 50 });
  assert.deepEqual(geometry.xs, [50, 510, 970]);
  assert.deepEqual(geometry.ys, [100, 440, 780]);
  assert.deepEqual(geometry.rects, [
    { row: 0, col: 0, x: 50, y: 100, w: 460, h: 340 },
    { row: 0, col: 1, x: 510, y: 100, w: 460, h: 340 },
    { row: 1, col: 0, x: 50, y: 440, w: 460, h: 340 },
    { row: 1, col: 1, x: 510, y: 440, w: 460, h: 340 },
  ]);
});

test('custom cuts and seam removal create unequal cells with exact pixel bounds', () => {
  const geometry = buildGridCropGeometry(1020, 820, 2, 3, 10, { top: 10, right: 10, bottom: 10, left: 10 }, {
    horizontal: [0.25], vertical: [0.2, 0.7],
  });
  assert.deepEqual(geometry.xs, [10, 210, 710, 1010]);
  assert.deepEqual(geometry.ys, [10, 210, 810]);
  assert.deepEqual(geometry.rects[0], { row: 0, col: 0, x: 10, y: 10, w: 195, h: 195 });
  assert.deepEqual(geometry.rects[1], { row: 0, col: 1, x: 215, y: 10, w: 490, h: 195 });
  assert.deepEqual(geometry.rects[5], { row: 1, col: 2, x: 715, y: 215, w: 295, h: 595 });
});

test('sharp extracts corrected cells without outer borders or seam pixels', async () => {
  const { default: sharp } = await import('sharp');
  const input = Buffer.from('<svg width="120" height="100"><rect width="120" height="100" fill="black"/><rect x="10" y="20" width="30" height="70" fill="red"/><rect x="50" y="20" width="60" height="70" fill="blue"/></svg>');
  const image = await sharp(input).png().toBuffer();
  const geometry = buildGridCropGeometry(120, 100, 1, 2, 10, { top: 20, right: 10, bottom: 10, left: 10 }, { vertical: [0.35] });
  for (const [index, rect] of geometry.rects.entries()) {
    const { data, info } = await sharp(image)
      .extract({ left: rect.x, top: rect.y, width: rect.w, height: rect.h })
      .removeAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.equal(info.width, index === 0 ? 30 : 60);
    assert.equal(info.height, 70);
    for (let pixel = 0; pixel < data.length; pixel += 3) {
      assert.equal(data[pixel], index === 0 ? 255 : 0);
      assert.equal(data[pixel + 1], 0);
      assert.equal(data[pixel + 2], index === 0 ? 0 : 255);
    }
  }
});

test('stored relative cuts scale to each batch image independently', () => {
  const cuts = { horizontal: [0.4], vertical: [0.25] };
  for (const [width, height] of [[900, 1200], [1920, 1080], [1080, 1920]]) {
    const geometry = buildGridCropGeometry(width, height, 2, 2, 0, noMargins, cuts);
    assert.equal(geometry.xs[1], width * 0.25);
    assert.equal(geometry.ys[1], height * 0.4);
    assert.equal(geometry.rects[3].x + geometry.rects[3].w, width);
    assert.equal(geometry.rects[3].y + geometry.rects[3].h, height);
  }
});

test('fractional boundaries round consistently without missing or overlapping pixels', () => {
  const { rects } = buildGridCropGeometry(1001, 751, 3, 3, 0, noMargins);
  for (let row = 0; row < 3; row++) {
    const cells = rects.filter((rect) => rect.row === row);
    assert.equal(cells.reduce((sum, rect) => sum + rect.w, 0), 1001);
    assert.equal(cells[0].x + cells[0].w, cells[1].x);
    assert.equal(cells[1].x + cells[1].w, cells[2].x);
  }
  assert.equal(rects[0].y + rects[0].h, rects[3].y);
  assert.equal(rects[3].y + rects[3].h, rects[6].y);
  assert.equal(rects[6].y + rects[6].h, 751);
});

test('changing row and column counts resolves incompatible cuts back to equal splits', () => {
  assert.deepEqual(resolveGridCropCuts(3, [0.5]), [1 / 3, 2 / 3]);
  assert.deepEqual(resolveGridCropCuts(3, [0.7, 0.2]), [1 / 3, 2 / 3]);
  assert.deepEqual(resolveGridCropCuts(3, [0, 0.8]), [1 / 3, 2 / 3]);
  assert.deepEqual(resolveGridCropCuts(1, []), []);
  assert.deepEqual(resolveGridCropCuts(3, [0.2, 0.8]), [0.2, 0.8]);
});

test('dragging cannot cross neighboring cuts or shrink cells below seam width', () => {
  const cuts = [0.3, 0.7];
  assert.deepEqual(moveGridCropCut(cuts, 0, -1), [0.001, 0.7]);
  assert.deepEqual(moveGridCropCut(cuts, 0, 1), [0.699, 0.7]);
  assert.deepEqual(moveGridCropCut(cuts, 1, 0), [0.3, 0.301]);
  assert.deepEqual(moveGridCropCut(cuts, 1, 1), [0.3, 0.999]);
  const vertical = moveGridCropCut(cuts, 0, 1, 11 / 1000);
  assert.doesNotThrow(() => buildGridCropGeometry(1000, 800, 1, 3, 10, noMargins, { vertical }));
  assert.deepEqual(cuts, [0.3, 0.7]);
});

test('invalid margins or seam widths fail explicitly rather than dropping cells', () => {
  assert.throws(() => buildGridCropGeometry(100, 100, 3, 3, 0, { ...noMargins, left: 99 }), /外边距/);
  assert.throws(() => buildGridCropGeometry(100, 100, 3, 3, 100, noMargins), /去缝/);
  assert.deepEqual(normalizeGridCropMargins({ top: -10, left: 10.6 }), { top: 0, right: 0, bottom: 0, left: 11 });
});

test('node preview and export share geometry and persist margins and cut positions', () => {
  const source = readFileSync(new URL('../src/components/nodes/GridCropNode.tsx', import.meta.url), 'utf8');
  assert.match(source, /buildGridCropGeometry\(naturalSize\.w, naturalSize\.h, rows, cols, gap, margins, cuts\)/);
  assert.match(source, /buildGridCropGeometry\(size\.w, size\.h, rows, cols, gap, margins, cuts\)/);
  assert.match(source, /onCutsChange=\{\(cropCuts\) => update\(\{ cropCuts \}\)\}/);
  assert.match(source, /cropMargins: \{ \.\.\.margins/);
  assert.match(source, /getBoundingClientRect\(\)/);
  assert.match(source, /setPointerCapture\(e\.pointerId\)/);
  assert.match(source, /onPointerCancel=\{endDrag\}/);
  assert.match(source, /nodrag nopan nowheel/);
});
