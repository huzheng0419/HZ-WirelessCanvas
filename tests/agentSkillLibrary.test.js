import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const express = require('express');
const { createAgentSkillRouter } = require('../backend/src/routes/agentSkills.js');

async function openLibrary(dataDir) {
  const app = express();
  app.use(express.json());
  app.use('/api/agent-skills', createAgentSkillRouter(dataDir));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    endpoint: `http://127.0.0.1:${server.address().port}/api/agent-skills`,
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}

const markdown = {
  name: 'fallback-directory',
  files: [
    { path: 'SKILL.md', content: '---\nname: "画面助手"\ndescription: >-\n  Write cinematic\n  prompts.\n---\n# 工作流程' },
    { path: 'references/notes.md', content: '参考材料' },
  ],
};

function post(endpoint, data) {
  return fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
}

test('stores imported skills across backend restarts and removes only the selected import', async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hz-agent-skills-'));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  let library = await openLibrary(dataDir);
  t.after(() => library.close());

  assert.deepEqual(await fetch(library.endpoint).then((response) => response.json()), []);
  const imported = await post(library.endpoint, markdown);
  assert.equal(imported.status, 201);
  const entry = await imported.json();
  assert.equal(entry.label, '画面助手');
  assert.equal(entry.description, 'Write cinematic prompts.');
  assert.equal(entry.fileCount, 2);
  assert.deepEqual(await post(library.endpoint, markdown).then((response) => response.json()), entry);
  const other = await post(library.endpoint, { name: 'Other', files: [{ path: 'SKILL.md', content: '# Other' }] })
    .then((response) => response.json());

  await library.close();
  library = await openLibrary(dataDir);
  assert.equal((await fetch(library.endpoint).then((response) => response.json())).length, 2);
  const skillUrl = `${library.endpoint}/${encodeURIComponent(entry.id)}`;
  const record = await fetch(skillUrl).then((response) => response.json());
  assert.deepEqual(record.files, [...markdown.files].reverse());
  assert.equal((await fetch(`${library.endpoint}/sd2-5-v5`, { method: 'DELETE' })).status, 404);
  assert.equal((await fetch(skillUrl, { method: 'DELETE' })).status, 204);
  assert.equal((await fetch(skillUrl)).status, 404);
  assert.deepEqual(await fetch(library.endpoint).then((response) => response.json()), [other]);
});

test('rejects invalid Markdown metadata before writing any skill', async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hz-agent-skills-'));
  const library = await openLibrary(dataDir);
  t.after(async () => { await library.close(); await fs.rm(dataDir, { recursive: true, force: true }); });
  for (const files of [
    [{ path: 'notes.md', content: 'Missing main file' }],
    [{ path: 'SKILL.md', content: '  ' }],
    [{ path: 'SKILL.md', content: '# Test' }, { path: '../outside.md', content: 'Outside' }],
    [{ path: 'SKILL.md', content: '# Test' }, { path: 'skill.md', content: 'Duplicate' }],
  ]) {
    const result = await post(library.endpoint, { files });
    assert.equal(result.status, 400);
    assert.match((await result.json()).error, /技能|SKILL/);
  }
  assert.deepEqual(await fs.readdir(dataDir), []);
});
