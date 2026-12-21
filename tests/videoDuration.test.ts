import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AUTO_VIDEO_SECONDS, VIDEO_MODELS, VIDEO_SECONDS, normalizeVideoSeconds,
} from '../src/providers/models.ts';

test('adjustable video models offer each whole second from 4 to 60', () => {
  assert.deepEqual(VIDEO_SECONDS, Array.from({ length: 57 }, (_, index) => index + 4));
  assert.deepEqual(AUTO_VIDEO_SECONDS, [-1, ...VIDEO_SECONDS]);
  for (const id of ['grok-video-3', 'seedance-2.0', 'seedance-2.5']) {
    assert.deepEqual(VIDEO_MODELS.find(model => model.id === id)?.durations, VIDEO_SECONDS, id);
  }
});

test('duration keeps automatic mode only when supported and caps restored values', () => {
  assert.equal(normalizeVideoSeconds(-1, true), -1);
  assert.equal(normalizeVideoSeconds(-1, false), 4);
  assert.equal(normalizeVideoSeconds(0, false, 1), 1);
  for (const seconds of [30, 31, 59, 60, 61, 120]) {
    assert.equal(normalizeVideoSeconds(seconds, true), Math.min(seconds, 60));
    assert.equal(normalizeVideoSeconds(seconds, false, 1), Math.min(seconds, 60));
  }
});
