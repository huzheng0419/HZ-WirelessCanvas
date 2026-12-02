import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const express = require('express');
const sharp = require('sharp');
const config = require('../backend/src/config');
const { CINEMATIC_LLM_REQUEST_MAX_BYTES, serializeCinematicLlmRequest } = require('../backend/src/providers/llmMedia');

const imagePart = (url) => ({ type: 'image_url', image_url: { url } });
const pngUrl = (buffer) => `data:image/png;base64,${buffer.toString('base64')}`;

async function detailedPng() {
  const size = 480;
  let seed = 31;
  const pixels = Buffer.alloc(size * size * 3);
  for (let i = 0; i < pixels.length; i += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    pixels[i] = seed >>> 24;
  }
  return sharp(pixels, { raw: { width: size, height: size, channels: 3 } }).png().toBuffer();
}

test('small cinematic requests remain intact, and large ones preserve reference order, remote URLs, and prompt text', async () => {
  const small = { messages: [{ role: 'user', content: [imagePart('https://example.com/frame.png')] }] };
  assert.equal(await serializeCinematicLlmRequest(small), JSON.stringify(small));

  const thumbnail = pngUrl(await sharp({ create: { width: 16, height: 32, channels: 3, background: 'red' } }).png().toBuffer());
  const large = pngUrl(await detailedPng());
  const instructions = '电影感编导指令'.repeat(2000);
  const payload = {
    model: 'deepseek-flash',
    messages: [
      { role: 'system', content: instructions },
      { role: 'user', content: [imagePart(large), imagePart(thumbnail), imagePart('https://example.com/frame.png'), imagePart(large)] },
    ],
  };
  assert.ok(Buffer.byteLength(JSON.stringify(payload)) > 500 * 1024);
  const wire = await serializeCinematicLlmRequest(payload);
  assert.ok(Buffer.byteLength(wire) <= CINEMATIC_LLM_REQUEST_MAX_BYTES);
  const parsed = JSON.parse(wire);
  assert.equal(parsed.messages[0].content, instructions);
  const refs = parsed.messages[1].content.map((part) => part.image_url.url);
  assert.equal(refs[1], thumbnail);
  assert.equal(refs[2], 'https://example.com/frame.png');
  for (const image of [refs[0], refs[3]]) {
    assert.match(image, /^data:image\/jpeg;base64,/);
    assert.equal((await sharp(Buffer.from(image.split(',')[1], 'base64')).metadata()).format, 'jpeg');
  }
  await assert.rejects(serializeCinematicLlmRequest({ messages: [{ role: 'system', content: '宽'.repeat(90_000) }] }), /超过传输大小/);
});

test('DeepSeek proxy compacts local cinematic reference uploads and reports socket closure without a second upstream request', async (t) => {
  const previous = { DATA_DIR: config.DATA_DIR, INPUT_DIR: config.INPUT_DIR };
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'hz-cinematic-proxy-'));
  Object.assign(config, { DATA_DIR: tempRoot, INPUT_DIR: tempRoot });
  const nativeFetch = globalThis.fetch;
  let socketClosed = false;
  const upstreamRequests = [];
  globalThis.fetch = (url, init) => {
    if (String(url) !== 'https://api.deepseek.com/v1/chat/completions') return nativeFetch(url, init);
    upstreamRequests.push(init.body);
    if (socketClosed) throw new TypeError('fetch failed', { cause: { code: 'UND_ERR_SOCKET' } });
    return Promise.resolve(Response.json({ choices: [{ message: { content: 'Mock prompt' } }] }));
  };
  const app = express();
  app.use(express.json());
  app.use('/api/proxy', require('../backend/src/routes/proxy'));
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    globalThis.fetch = nativeFetch;
    Object.assign(config, previous);
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(tempRoot, { recursive: true, force: true });
  });
  await once(server, 'listening');
  const settings = { llmBaseUrl: 'https://api.deepseek.com', llmApiKey: 'mock-key' };
  await fs.writeFile(path.join(tempRoot, 'settings.json'), JSON.stringify(settings));
  await fs.writeFile(path.join(tempRoot, 'reference.png'), await detailedPng());
  const endpoint = `http://127.0.0.1:${server.address().port}/api/proxy/llm`;
  const messages = [{ role: 'user', content: [imagePart('/files/input/reference.png')] }];
  const request = (options) => nativeFetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'deepseek-flash', messages, ...options }),
  });

  const ok = await request({ llmImageProfile: 'cinematic-reference' });
  assert.equal(ok.status, 200, await ok.text());
  assert.ok(Buffer.byteLength(upstreamRequests[0]) <= CINEMATIC_LLM_REQUEST_MAX_BYTES);
  assert.equal(JSON.parse(upstreamRequests[0]).llmImageProfile, undefined);
  assert.match(JSON.parse(upstreamRequests[0]).messages[0].content[0].image_url.url, /^data:image\/jpeg;base64,/);

  assert.equal((await request()).status, 200);
  assert.match(JSON.parse(upstreamRequests[1]).messages[0].content[0].image_url.url, /^data:image\/png;base64,/);
  assert.ok(Buffer.byteLength(upstreamRequests[1]) > 500 * 1024);

  socketClosed = true;
  const failed = await request({ llmImageProfile: 'cinematic-reference' });
  assert.equal(failed.status, 502);
  assert.match((await failed.json()).error, /电影感编导连接中断.*UND_ERR_SOCKET/);
  assert.equal(upstreamRequests.length, 3);
});
