import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const express = require('express');
const config = require('../backend/src/config');

test('SD2.5V5 on official DeepSeek Flash reserves more output for the Agent reply only', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'hz-agent-api-'));
  const previousDataDir = config.DATA_DIR;
  config.DATA_DIR = directory;
  const app = express();
  app.use(express.json());
  app.use('/api/proxy', require('../backend/src/routes/proxy'));
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    config.DATA_DIR = previousDataDir;
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  await once(server, 'listening');

  await writeFile(path.join(directory, 'settings.json'), JSON.stringify({
    agentBaseUrl: 'https://api.deepseek.com', agentApiKey: 'test-key',
  }));
  const nativeFetch = globalThis.fetch;
  const upstream = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://api.deepseek.com/v1/chat/completions');
    if (JSON.parse(init.body).stream) {
      return new Response('data: {"choices":[{"delta":{"reasoning_content":"先看剧本"}}]}\n\ndata: [DONE]\n\n', {
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }
    return Response.json({ choices: [{ message: { content: '分镜成稿' } }] });
  });
  const request = (options) => nativeFetch(`http://127.0.0.1:${server.address().port}/api/proxy/agent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'deepseek-flash', max_tokens: 8192, messages: [{ role: 'user', content: '分镜' }], ...options }),
  });

  assert.equal((await request({ skillId: 'sd2-5-v5' })).status, 200);
  assert.equal((await request({ skillId: 'script-character-profile' })).status, 200);
  assert.equal((await request({ skillId: 'sd2-5-v5', model: 'deepseek-v4-pro' })).status, 200);
  const streamed = await request({ stream: true, skillId: 'sd2-5-v5' });
  assert.match(streamed.headers.get('Content-Type'), /text\/event-stream/);
  assert.match(await streamed.text(), /先看剧本/);
  const [sd25, characterDesign, otherModel, streamedSd25] = upstream.mock.calls.map(({ arguments: [, init] }) => JSON.parse(init.body));
  assert.equal(sd25.max_tokens, 16384);
  assert.equal(sd25.reasoning_effort, 'low');
  assert.equal(sd25.skillId, undefined);
  assert.deepEqual(streamedSd25, { ...sd25, stream: true });
  assert.deepEqual(characterDesign, sd25);
  for (const body of [otherModel]) {
    assert.equal(body.max_tokens, 8192);
    assert.equal(body.reasoning_effort, undefined);
  }
});
