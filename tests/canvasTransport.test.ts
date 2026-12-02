import assert from 'node:assert/strict';
import test from 'node:test';
import { CanvasHttpError, retryCanvasTransport } from '../src/services/canvasTransport.ts';

test('a canvas write retries network and transient HTTP failures before confirming', async () => {
  let attempts = 0;
  const revision = await retryCanvasTransport(async () => {
    attempts++;
    if (attempts === 1) throw new TypeError('disconnected');
    if (attempts === 2) throw new CanvasHttpError(503, 'restarting');
    return 6;
  }, [0, 0]);
  assert.equal(revision, 6);
  assert.equal(attempts, 3);
});

test('a canvas write leaves revision conflicts for the merge path', async () => {
  let attempts = 0;
  const conflict = new CanvasHttpError(409, 'revision changed');
  await assert.rejects(retryCanvasTransport(async () => {
    attempts++;
    throw conflict;
  }, [0, 0]), (error) => error === conflict);
  assert.equal(attempts, 1);
});
