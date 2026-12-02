import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { streamAssetResponse, withAssetDownload } = require('../backend/src/utils/assetDownload.js');

test('interrupted streaming downloads leave no partial file and allow a retry', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'canvas-download-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const target = join(directory, 'video.mp4');
  const interrupted = new ReadableStream({
    start(controller) { controller.enqueue(Buffer.from('partial video')); },
    pull(controller) { controller.error(new Error('connection lost')); },
  });
  await assert.rejects(streamAssetResponse(new Response(interrupted), target), /connection lost/);
  assert.deepEqual(await readdir(directory), []);
  await streamAssetResponse(new Response('complete video'), target);
  assert.deepEqual(await readdir(directory), ['video.mp4']);
  assert.equal(await readFile(target, 'utf8'), 'complete video');
});

test('downloads share a concurrency limit and a rejected job releases its slot', async () => {
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  let active = 0;
  let peak = 0;
  const jobs = Array.from({ length: 8 }, (_, index) => withAssetDownload(async () => {
    active++;
    peak = Math.max(peak, active);
    if (active === 3) started.resolve();
    await release.promise;
    active--;
    if (index === 2) throw new Error('failed job');
    return index;
  }));
  const completion = Promise.allSettled(jobs);
  await started.promise;
  release.resolve();
  const results = await completion;
  assert.equal(peak, 3);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 7);
  assert.equal(results[2].status, 'rejected');
});
