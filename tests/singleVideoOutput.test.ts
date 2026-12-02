import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

function read(path: string) {
  return readFileSync(new URL(path, import.meta.url), 'utf8');
}

test('output nodes pass through only one video result', () => {
  const outputNode = read('../src/components/nodes/OutputNode.tsx');

  assert.match(outputNode, /Array\.isArray\(ud\.videoUrls\) \? ud\.videoUrls\.join\(','\) : ''/);
  assert.match(outputNode, /ud\.videoUrls\.forEach\(\(u: any\) => pushUnique\(out\.videos, u\)\)/);
  assert.match(outputNode, /out\.videos = out\.videos\[0\] \? \[out\.videos\[0\]\] : \[\]/);
  assert.match(outputNode, /const primaryVideoUrl = collected\.videos\[0\] \|\| ''/);
  assert.match(outputNode, /videoUrls: primaryVideoUrl \? \[primaryVideoUrl\] : \[\]/);
});

test('video generators keep a single current video in node data', () => {
  const seedanceNode = read('../src/components/nodes/SeedanceNode.tsx');
  const videoNode = read('../src/components/nodes/VideoNode.tsx');

  assert.match(seedanceNode, /videoUrls: \[r\.videoUrl\]/);
  assert.match(seedanceNode, /videoUrls: \[nextUrl\]/);
  assert.match(seedanceNode, /videoUrls: \[submittedVideoUrl\]/);
  assert.match(seedanceNode, /videoUrls: \[nextVideoUrl\]/);
  assert.match(seedanceNode, /videoUrl: null,\s*videoUrls: \[\]/);
  assert.match(videoNode, /videoUrl: null, videoUrls: \[\]/);
  assert.match(videoNode, /videoUrls: \[r\.videoUrl\]/);
  assert.match(videoNode, /videoUrls: \[nextVideoUrl\]/);
});

test('external video persistence dedupes and returns one saved video', () => {
  const externalProvidersRoute = read('../backend/src/routes/externalProviders.js');

  assert.match(externalProvidersRoute, /const savedVideoByRemoteKey = new Map\(\)/);
  assert.match(externalProvidersRoute, /const savingVideoByRemoteKey = new Map\(\)/);
  assert.match(externalProvidersRoute, /async function saveOneVideoOutput/);
  assert.match(externalProvidersRoute, /if \(out\.length >= 1\) break/);
});
