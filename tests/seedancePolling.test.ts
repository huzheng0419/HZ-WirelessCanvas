import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isSeedanceTaskMissingError,
  MAX_SEEDANCE_POLL_ERRORS,
} from '../src/utils/seedancePolling.ts';

test('Seedance polling treats expired or missing task responses as terminal', () => {
  assert.equal(isSeedanceTaskMissingError('The specified resource cgt-1 is not found.'), true);
  assert.equal(isSeedanceTaskMissingError('HTTP 404'), true);
  assert.equal(isSeedanceTaskMissingError('任务不存在'), true);
});

test('Seedance polling keeps retrying transient errors within a bounded limit', () => {
  assert.equal(isSeedanceTaskMissingError('network timeout'), false);
  assert.equal(MAX_SEEDANCE_POLL_ERRORS, 5);
});
