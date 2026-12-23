import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { once } from 'node:events';
import test from 'node:test';

const require = createRequire(import.meta.url);

test('stale and simultaneous full saves cannot undo a newer prompt or erase its new node', async (t) => {
  const testDir = await mkdtemp(join(tmpdir(), 'canvas-revision-'));
  assert.equal(dirname(resolve(testDir)), resolve(tmpdir()));
  const previousPackaged = process.env.T8PC_PACKAGED;
  const previousUserData = process.env.T8PC_USER_DATA;
  process.env.T8PC_PACKAGED = '1';
  process.env.T8PC_USER_DATA = testDir;
  t.after(async () => {
    if (previousPackaged === undefined) delete process.env.T8PC_PACKAGED;
    else process.env.T8PC_PACKAGED = previousPackaged;
    if (previousUserData === undefined) delete process.env.T8PC_USER_DATA;
    else process.env.T8PC_USER_DATA = previousUserData;
    await rm(testDir, { recursive: true, force: true });
  });

  const canvasRequire = createRequire(new URL('../backend/src/routes/canvas.js', import.meta.url));
  const express = canvasRequire('express');
  const app = express();
  app.use(express.json());
  app.use('/canvas', require('../backend/src/routes/canvas.js'));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const base = `http://127.0.0.1:${server.address().port}/canvas`;
    const request = (url, method, data) => fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    const created = await request(base, 'POST', { name: 'Revision test' });
    assert.equal(created.status, 200);
    const { data: { id } } = await created.json();
    const url = `${base}/${id}`;
    const file = join(testDir, 'data', `canvas_${id}.json`);
    const legacy = JSON.parse(await readFile(file, 'utf8'));
    delete legacy.revision;
    legacy.nodes = [{ id: '217', data: { prompt: '旧提示词 @image10' } }];
    await writeFile(file, JSON.stringify(legacy));

    const read = async () => (await (await fetch(url)).json()).data;
    const browser = await read();
    const agent = await read();
    assert.equal(browser.revision, 0);
    agent.nodes = [{ id: '217', data: { prompt: '新提示词 @image1' } }, { id: '305', data: {} }];
    agent.edges = [{ id: 'e1', source: '305', target: '217' }];
    const updated = await request(url, 'PUT', agent);
    assert.equal(updated.status, 200);
    assert.equal((await updated.json()).revision, 1);
    assert.equal((await fetch(`${url}?minRevision=2`)).status, 409);
    assert.equal((await fetch(`${url}?minRevision=1`)).status, 200);
    assert.equal((await fetch(`${url}?afterRevision=1`)).status, 204);
    const incremental = await fetch(`${url}?afterRevision=0`);
    assert.equal(incremental.status, 200);
    assert.deepEqual((await incremental.json()).data.nodes, agent.nodes);

    const stale = await request(url, 'PUT', browser);
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).code, 'CANVAS_REVISION_CONFLICT');
    assert.equal((await request(url, 'PUT', legacy)).status, 428);
    const latest = await read();
    assert.deepEqual(latest.nodes, agent.nodes);
    assert.deepEqual(latest.edges, agent.edges);

    const racing = await Promise.all(['A', 'B'].map((id) => request(url, 'PUT', {
      ...latest, nodes: [...latest.nodes, { id, data: {} }],
    })));
    assert.deepEqual(racing.map((response) => response.status).sort(), [200, 409]);
    assert.equal((await read()).revision, 2);
    await writeFile(join(testDir, 'data', 'settings.json'), JSON.stringify({ canvasAutoSavePath: testDir }));
    const backup = await request(`${url}/auto-save`, 'POST', { revision: 1 });
    assert.equal(backup.status, 200);
    const { data: { path } } = await backup.json();
    const savedBackup = JSON.parse(await readFile(path, 'utf8'));
    assert.deepEqual(savedBackup.nodes, (await read()).nodes);
    const renamed = await request(`${url}/name`, 'PATCH', { name: '恢复测试' });
    assert.equal(renamed.status, 200);
    const listFile = join(testDir, 'data', 'canvas_list.json');
    await writeFile(listFile, Buffer.alloc(100));
    await writeFile(file, Buffer.alloc(100));
    assert.equal((await (await fetch(base)).json()).data[0].name, '恢复测试');
    assert.equal((await read()).nodes.length, 3);
    await writeFile(listFile + '.bak', Buffer.alloc(100));
    assert.equal((await (await fetch(base)).json()).data[0].name, '恢复测试');
    assert.equal((await request(url, 'DELETE')).status, 200);
    assert.deepEqual((await (await fetch(base)).json()).data, []);
    assert.equal((await fetch(url)).status, 404);
  } finally {
    await new Promise((done, reject) => server.close((error) => error ? reject(error) : done()));
  }
});
