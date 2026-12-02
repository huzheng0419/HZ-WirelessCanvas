import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const proxySource = readFileSync(new URL('../backend/src/routes/proxy.js', import.meta.url), 'utf8');

test('GPT2 image proxy follows xixiapi generations and edits protocol', () => {
  const start = proxySource.indexOf('async function callImageUpstreamAsync');
  const end = proxySource.indexOf('function maskKeyTail', start);
  assert.ok(start > 0 && end > start);
  const gptBranch = proxySource.slice(start, end);

  assert.match(gptBranch, /baseUrl\+"\/v1\/images\/generations"/);
  assert.match(gptBranch, /baseUrl\+"\/v1\/images\/edits"/);
  assert.match(gptBranch, /fd\.append\("image",\s*new Blob/);
  assert.doesNotMatch(gptBranch, /blank\.png/);
});

test('image proxy recognizes xixiapi direct result_url fields', () => {
  const start = proxySource.indexOf('function normalizeImageItems');
  const end = proxySource.indexOf('async function saveImageItemsFromResult', start);
  assert.ok(start > 0 && end > start);
  const normalizer = proxySource.slice(start, end);

  assert.match(normalizer, /result_url/);
  assert.match(normalizer, /resultUrl/);
  assert.match(normalizer, /file_url/);
  assert.match(normalizer, /download_url/);
});

test('Image V4 submits model paramKind with reference images', () => {
  const source = readFileSync(new URL('../src/components/nodes/ImageV4Node.tsx', import.meta.url), 'utf8');
  const submitBlocks = Array.from(source.matchAll(/submitImageAsync\(\{[\s\S]*?\}\);/g)).map((match) => match[0]);
  assert.ok(submitBlocks.length >= 2);
  assert.ok(submitBlocks.every((block) => /paramKind:\s*modelDef\?\.paramKind/.test(block)));
});
