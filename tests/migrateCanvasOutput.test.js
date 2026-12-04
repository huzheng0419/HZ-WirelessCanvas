import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);

test('Windows output migration preserves legacy and managed URLs, deduplicates bytes and can rerun', { skip: process.platform !== 'win32' }, async (t) => {
  const base = fs.realpathSync(process.env.T8_OUTPUT_TEST_BASE || os.tmpdir());
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(base, 'canvas-migration-test-')));
  t.after(() => {
    assert.match(path.relative(base, fs.realpathSync(tmp)), /^canvas-migration-test-[^/\\]+$/);
    fs.rmSync(tmp, { recursive: true });
  });

  const profile = path.join(tmp, 'user data');
  const primary = path.join(tmp, 'new', 'output');
  const legacy = path.join(profile, 'output');
  const secondary = path.join(tmp, 'old', 'output');
  const exports = path.join(tmp, 'zhenzhen');
  const custom = path.join(tmp, 'some saved spot');
  const customId = '~storage-ae4473e9-2c04-4b90-89c7-79dd949960ad';
  const put = (root, rel, contents) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
  };
  const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');
  put(primary, 'same.png', 'new content');
  put(legacy, 'same.png', 'older content');
  put(legacy, 'old.png', 'identical image bytes');
  put(legacy, 'mixed/音频.wav', 'audio');
  put(secondary, 'older.mp4', 'video');
  put(exports, 'old.png', 'identical image bytes');
  put(exports, 'export.png', 'unique exported image');
  put(exports, 'resources/metadata.json', 'resource');
  put(custom, 'result.jpg', 'identical image bytes');
  const oldSettings = { fileSavePath: exports, canvasAutoSavePath: exports, unknown: 'preserve it' };
  put(profile, 'data/settings.json', JSON.stringify(oldSettings));
  put(profile, 'data/output-storage.json', JSON.stringify({ activeId: customId, locations: [{ id: customId, directory: custom, folder: custom }] }));
  put(profile, 'data/canvases/sample.json', 'original canvas bytes');

  function migrate(extra = []) {
    const result = spawnSync('powershell.exe', [
      '-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.resolve('scripts/Migrate-CanvasOutput.ps1'),
      '-ProfileDirectory', profile, '-OutputDirectory', primary, '-LegacyDataOutput', secondary, '-DefaultExportDirectory', exports,
      ...extra,
    ], { encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, result.error || `${result.stdout}\n${result.stderr}`);
    return result.stdout;
  }
  assert.match(migrate(['-Preview']), /Found 7 output files/);
  assert.equal(read(exports, 'old.png'), 'identical image bytes');
  assert.match(migrate(), /sharing a name preserved: 1/);
  assert.equal(read(secondary, 'older.mp4'), 'video');
  assert.equal(read(primary, 'export.png'), 'unique exported image');
  assert.equal(read(exports, 'resources/metadata.json'), 'resource');
  assert.equal(fs.existsSync(path.join(exports, 'old.png')), false);
  assert.equal(read(profile, 'data/canvases/sample.json'), 'original canvas bytes');
  assert.deepEqual(JSON.parse(read(profile, 'data/settings.json')), { ...oldSettings, fileSavePath: primary });
  const saved = JSON.parse(read(profile, 'data/output-storage.json'));
  assert.equal(saved.activeId, null);
  assert.equal(saved.locations[0].id, customId);
  assert.equal(fs.statSync(path.join(saved.locations[0].directory, 'result.jpg'), { bigint: true }).ino,
    fs.statSync(path.join(primary, 'old.png'), { bigint: true }).ino);
  assert.match(migrate(), /Found 0 output files/);

  const express = require('express');
  const app = express();
  const config = require('../backend/src/config');
  const storage = require('../backend/src/utils/outputStorage');
  Object.assign(config, { DATA_DIR: path.join(profile, 'data'), OUTPUT_DIR: legacy, PREFERRED_OUTPUT_DIR: primary });
  app.use('/files/output', storage.sendManagedOutput, express.static(legacy));
  app.use('/api/history', require('../backend/src/routes/history'));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => { server.closeAllConnections(); server.close(); });
  await once(server, 'listening');
  for (const [url, expected] of [
    ['same.png', 'older content'], ['~storage-default/same.png', 'new content'],
    ['mixed/%E9%9F%B3%E9%A2%91.wav', 'audio'], [`${customId}/result.jpg`, 'identical image bytes'],
  ]) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/files/output/${url}`);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), expected);
  }
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/history/items?q=result.jpg`);
  const history = await response.json();
  assert.deepEqual(history.data.map(({ fileUrl }) => fileUrl), [`/files/output/${customId}/result.jpg`]);
});
