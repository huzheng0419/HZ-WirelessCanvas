import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const express = require('express');
const config = require('../backend/src/config');
const storage = require('../backend/src/utils/outputStorage');

test('generated outputs keep their original URLs and bytes across directory changes', async (t) => {
  const tempBase = await realpath(process.env.T8_OUTPUT_TEST_BASE || tmpdir());
  const fixture = await realpath(await mkdtemp(path.join(tempBase, 'canvas-output-test-')));
  assert.match(path.relative(tempBase, fixture), /^canvas-output-test-[^/\\]+$/);
  const previous = {
    DATA_DIR: config.DATA_DIR, INPUT_DIR: config.INPUT_DIR, OUTPUT_DIR: config.OUTPUT_DIR,
    PREFERRED_OUTPUT_DIR: config.PREFERRED_OUTPUT_DIR,
    SETTINGS_FILE: config.SETTINGS_FILE, THUMBNAILS_DIR: config.THUMBNAILS_DIR,
  };
  config.DATA_DIR = path.join(fixture, 'app-data');
  config.INPUT_DIR = path.join(fixture, 'input');
  config.OUTPUT_DIR = path.join(fixture, 'original');
  config.PREFERRED_OUTPUT_DIR = '';
  config.SETTINGS_FILE = path.join(fixture, 'settings.json');
  config.THUMBNAILS_DIR = path.join(fixture, 'thumbnails');
  const exportDirectory = path.join(fixture, 'exports');
  await writeFile(config.SETTINGS_FILE, JSON.stringify({ fileSavePath: exportDirectory }));
  t.after(async () => {
    Object.assign(config, previous);
    assert.equal(await realpath(fixture), fixture);
    await rm(fixture, { recursive: true, force: true });
  });
  await mkdir(config.OUTPUT_DIR);
  await writeFile(path.join(config.OUTPUT_DIR, 'same.png'), 'legacy image');
  const originalUrl = '/files/output/same.png';

  const app = express();
  app.use(express.json());
  app.use('/files/output', storage.sendManagedOutput, express.static(config.OUTPUT_DIR));
  app.use('/output', storage.sendManagedOutput, express.static(config.OUTPUT_DIR));
  app.use('/api/settings', require('../backend/src/routes/settings'));
  app.use('/api/files', require('../backend/src/routes/files'));
  app.use('/api/history', require('../backend/src/routes/history'));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => { server.closeAllConnections(); server.close(); });
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const settingsUrl = base + '/api/settings/output-directory';
  const setDirectory = (selectedFolder, headers = {}) => fetch(settingsUrl, {
    method: 'PUT', headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ selectedFolder }),
  });
  const textAt = async (url) => {
    const response = await fetch(base + url);
    assert.equal(response.status, 200);
    return response.text();
  };

  assert.equal(await textAt(originalUrl), 'legacy image');
  const input = path.join(fixture, '新结果');
  const first = await (await setDirectory(input)).json();
  assert.equal(first.success, true);
  assert.equal(first.data.effectiveDirectory, path.join(input, 'HZ-WirelessCanvas-output'));
  assert.equal((await setDirectory('relative/path')).status, 400);
  assert.equal((await setDirectory(path.join(fixture, 'forbidden'), { Origin: 'https://example.org' })).status, 403);

  const newImage = await fetch(base + '/api/files/upload-base64', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataUrl: 'data:image/png;base64,' + Buffer.from('new generated image').toString('base64') }),
  });
  assert.equal(newImage.status, 200);
  const generated = (await newImage.json()).data;
  assert.equal(await readFile(path.join(first.data.effectiveDirectory, generated.filename), 'utf8'), 'new generated image');
  assert.equal(await textAt(generated.url), 'new generated image');
  const same = storage.newOutputFile('same.png');
  const pending = storage.newOutputFile('稍后完成.mp4');
  await writeFile(same.path, 'new image with same filename');
  assert.notEqual(same.url, originalUrl);
  assert.equal(await textAt(same.url), 'new image with same filename');
  assert.equal(await textAt(originalUrl), 'legacy image');

  const second = await (await setDirectory(path.join(fixture, '第二个目录'))).json();
  assert.equal(second.success, true);
  await writeFile(pending.path, 'old task still finishes here');
  assert.equal(await textAt(pending.url), 'old task still finishes here');
  const range = await fetch(base + pending.url, { headers: { Range: 'bytes=0-2' } });
  assert.equal(range.status, 206);
  assert.equal(await range.text(), 'old');
  const other = storage.newOutputFile('same.png');
  await writeFile(other.path, 'newer image');
  assert.equal(await textAt(other.url), 'newer image');

  // The provider relies on these URL-to-file mappings for later reference inputs.
  const { resolveT8LocalMediaPath } = require('../backend/src/providers/mediaResolver');
  assert.equal(resolveT8LocalMediaPath(originalUrl), path.join(config.OUTPUT_DIR, 'same.png'));
  assert.equal(resolveT8LocalMediaPath(same.url), same.path);
  assert.equal(resolveT8LocalMediaPath(other.url), other.path);
  assert.equal(storage.resolveOutputPath(same.url.replace('same.png', '..%2Foutside.png')), '');

  assert.equal((await setDirectory('')).status, 200);
  assert.equal(storage.newOutputFile('return.png').path, path.join(config.OUTPUT_DIR, 'return.png'));
  assert.equal(await textAt(same.url), 'new image with same filename');
  assert.equal(await textAt(other.url), 'newer image');
  for (const [url, filename] of [
    [originalUrl, 'old.png'],
    [same.url, 'custom.png'],
  ]) {
    const exported = await fetch(base + '/api/files/save-to-disk', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, filename }),
    });
    assert.equal(exported.status, 200);
    assert.equal((await exported.json()).data.skipped, true);
    await assert.rejects(readFile(path.join(exportDirectory, filename)), { code: 'ENOENT' });
  }
  const selectedAgain = await (await setDirectory(input)).json();
  assert.equal(selectedAgain.data.effectiveDirectory, first.data.effectiveDirectory);
  assert.equal(storage.newOutputFile('same.png').url, same.url);

  const history = await (await fetch(base + '/api/history/items?q=same.png')).json();
  assert.equal(history.success, true);
  assert.deepEqual(new Set(history.data.map(({ fileUrl }) => fileUrl)), new Set([originalUrl, same.url, other.url]));
  assert.equal(new Set(history.data.map(({ id }) => id)).size, 3);

  // Simulate a Windows installation with a new default and an existing user choice.
  const preferredDirectory = path.join(fixture, 'preferred', 'output');
  config.PREFERRED_OUTPUT_DIR = preferredDirectory;
  const selected = await (await fetch(settingsUrl)).json();
  assert.equal(selected.data.effectiveDirectory, first.data.effectiveDirectory);
  assert.equal((await setDirectory('')).status, 200);
  const preferred = await (await fetch(settingsUrl)).json();
  assert.deepEqual(preferred.data, { selectedFolder: '', effectiveDirectory: preferredDirectory });

  const preferredFile = storage.newOutputFile('same.png');
  assert.equal(preferredFile.path, path.join(preferredDirectory, 'same.png'));
  await writeFile(preferredFile.path, 'image on preferred drive');
  assert.equal(await textAt(preferredFile.url), 'image on preferred drive');
  assert.equal(await textAt(originalUrl), 'legacy image');
  assert.equal(await textAt('/output/same.png'), 'legacy image');
  assert.equal(resolveT8LocalMediaPath(preferredFile.url), preferredFile.path);
  assert.equal(storage.outputUrlFromFile(preferredFile.path), preferredFile.url);
  assert.equal((await setDirectory(path.join(preferredDirectory, 'child'))).status, 400);
  assert.equal((await setDirectory(input)).status, 200);
  assert.equal(await textAt(preferredFile.url), 'image on preferred drive');

  config.PREFERRED_OUTPUT_DIR = path.join(preferredFile.path, 'output');
  const fallback = await (await setDirectory('')).json();
  assert.deepEqual(fallback.data, { selectedFolder: '', effectiveDirectory: config.OUTPUT_DIR });
  assert.equal(storage.newOutputFile('fallback.png').path, path.join(config.OUTPUT_DIR, 'fallback.png'));
  assert.equal(await textAt(originalUrl), 'legacy image');

  config.PREFERRED_OUTPUT_DIR = preferredDirectory;
  await writeFile(path.join(preferredDirectory, 'archive.png'), 'saved old result');
  await rename(config.OUTPUT_DIR, path.join(fixture, 'before-archive'));
  await symlink(preferredDirectory, config.OUTPUT_DIR, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(await textAt('/files/output/archive.png'), 'saved old result');
  assert.equal(await textAt('/files/output/~storage-default/archive.png'), 'saved old result');
  assert.equal(storage.outputUrlFromFile(path.join(preferredDirectory, 'archive.png')), '/files/output/~storage-default/archive.png');
  const archived = await (await fetch(base + '/api/history/items?q=archive.png')).json();
  assert.deepEqual(archived.data.map(({ fileUrl }) => fileUrl), ['/files/output/archive.png']);
});
