import test from 'node:test';
import assert from 'node:assert/strict';
import { fitImageCropAspectRatio, type ImageCropBox } from '../src/utils/imageCrop.ts';

const defaultCrop = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
const imageSizes = [{ w: 1920, h: 1080 }, { w: 900, h: 1600 }, { w: 1001, h: 751 }];
const ratios = [1, 16 / 9, 9 / 16, 4 / 3, 3 / 4, 3 / 2, 2 / 3, 21 / 9];
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

function checkCrop(crop: ImageCropBox, size: { w: number; h: number }, ratio: number) {
  near(crop.w * size.w / (crop.h * size.h), ratio);
  assert.ok(crop.w > 0 && crop.h > 0);
  assert.ok(crop.x >= -1e-12 && crop.y >= -1e-12);
  assert.ok(crop.x + crop.w <= 1 + 1e-12 && crop.y + crop.h <= 1 + 1e-12);
}

test('fixed crop ratios use original image dimensions for landscape and portrait images', () => {
  for (const size of imageSizes) for (const ratio of ratios) {
    const crop = fitImageCropAspectRatio(defaultCrop, size, ratio);
    checkCrop(crop, size, ratio);
    near(crop.x + crop.w / 2, 0.5);
    near(crop.y + crop.h / 2, 0.5);
    // 像素裁剪允许最多一个像素的取整误差。
    assert.ok(Math.abs(Math.round(crop.w * size.w) - Math.round(crop.h * size.h) * ratio) <= (1 + ratio) / 2 + 1e-9);
  }
});

test('switching ratios preserves the selection area and center when it fits the image', () => {
  const size = { w: 1200, h: 800 };
  const start = { x: 0.25, y: 0.3, w: 0.4, h: 0.3 };
  const wide = fitImageCropAspectRatio(start, size, 16 / 9);
  const square = fitImageCropAspectRatio(wide, size, 1);
  const restored = fitImageCropAspectRatio(square, size, 16 / 9);
  near(square.w * square.h, start.w * start.h);
  near(square.x + square.w / 2, start.x + start.w / 2);
  near(square.y + square.h / 2, start.y + start.h / 2);
  for (const key of ['x', 'y', 'w', 'h'] as const) near(restored[key], wide[key]);
});

test('ratio changes near image edges keep the crop inside the original image', () => {
  for (const size of imageSizes) for (const ratio of ratios) {
    checkCrop(fitImageCropAspectRatio({ x: 0.73, y: 0.77, w: 0.27, h: 0.23 }, size, ratio), size, ratio);
  }
});

test('resizing all four corners locks the ratio and preserves the opposite corner', () => {
  for (const size of imageSizes) for (const ratio of ratios) {
    for (const corner of ['tl', 'tr', 'bl', 'br'] as const) {
      for (const candidate of [defaultCrop, { x: 0.3, y: 0.1, w: 0.1, h: 0.8 }, { x: 0.1, y: 0.4, w: 0.8, h: 0.1 }]) {
        const crop = fitImageCropAspectRatio(candidate, size, ratio, corner);
        checkCrop(crop, size, ratio);
        const right = corner === 'tr' || corner === 'br';
        const bottom = corner === 'bl' || corner === 'br';
        near(right ? crop.x : crop.x + crop.w, right ? candidate.x : candidate.x + candidate.w);
        near(bottom ? crop.y : crop.y + crop.h, bottom ? candidate.y : candidate.y + candidate.h);
      }
    }
  }
});

test('original ratio retains an undistorted crop and extreme source shapes stay in bounds', () => {
  for (const size of [...imageSizes, { w: 8000, h: 80 }, { w: 80, h: 8000 }]) {
    const original = fitImageCropAspectRatio(defaultCrop, size, size.w / size.h);
    for (const key of ['x', 'y', 'w', 'h'] as const) near(original[key], defaultCrop[key]);
    for (const ratio of ratios) {
      const crop = fitImageCropAspectRatio(defaultCrop, size, ratio);
      checkCrop(crop, size, ratio);
      for (const corner of ['tl', 'tr', 'bl', 'br'] as const) {
        checkCrop(fitImageCropAspectRatio(crop, size, ratio, corner), size, ratio);
      }
    }
  }
});
