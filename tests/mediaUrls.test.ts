import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCanvasMediaUrl } from '../src/utils/mediaUrls.ts';

test('bare generated media filenames resolve to local output URLs', () => {
  assert.equal(
    normalizeCanvasMediaUrl('external_1788521580573_f7575c4b.mp4'),
    '/files/output/external_1788521580573_f7575c4b.mp4',
  );
  assert.equal(
    normalizeCanvasMediaUrl('external_1788521580573_f7575c4b.mp4?t=1'),
    '/files/output/external_1788521580573_f7575c4b.mp4?t=1',
  );
});

test('existing absolute and remote media URLs are preserved', () => {
  assert.equal(normalizeCanvasMediaUrl('/files/output/external_1.mp4'), '/files/output/external_1.mp4');
  assert.equal(normalizeCanvasMediaUrl('https://cdn.example.com/external_1.mp4'), 'https://cdn.example.com/external_1.mp4');
  assert.equal(normalizeCanvasMediaUrl('data:video/mp4;base64,abc'), 'data:video/mp4;base64,abc');
});
