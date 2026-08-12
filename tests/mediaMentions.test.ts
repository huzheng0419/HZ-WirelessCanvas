import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getUnresolvedMentionCount,
  resolveMediaMentions,
  selectMentionedMaterials,
  type MediaMention,
} from '../src/components/nodes/mediaMentions.ts';
import type { Material } from '../src/components/nodes/useUpstreamMaterials.ts';

const image = (id: string, url: string): Material => ({
  id,
  kind: 'image',
  url,
  sourceNodeId: 'upstream',
  origin: 'upstream',
  label: id,
});

test('selectMentionedMaterials prioritizes explicitly @ mentioned upstream assets before the model limit', () => {
  const materials = [
    image('a', '/files/a.png'),
    image('b', '/files/b.png'),
    image('c', '/files/c.png'),
  ];
  const mentions: MediaMention[] = [{
    id: 'm-c',
    kind: 'image',
    materialKey: 'image:/files/c.png',
    url: '/files/c.png',
    label: 'c',
    token: '@image3',
    start: 4,
    end: 11,
  }];

  const selected = selectMentionedMaterials(materials, mentions, 2);

  assert.deepEqual(selected.map((item) => item.url), ['/files/c.png', '/files/a.png']);
  assert.equal(resolveMediaMentions('use @image3', mentions, selected), 'use @image1');
});

test('saved mentions fall back to their stored url when the current candidate list changed', () => {
  const mentions: MediaMention[] = [{
    id: 'm-stale',
    kind: 'image',
    materialKey: 'image:/files/old.png',
    url: '/files/old.png',
    label: 'old',
    token: '@image2',
    start: 4,
    end: 11,
  }];

  assert.equal(getUnresolvedMentionCount(mentions, [image('new', '/files/new.png')]), 0);
  assert.equal(resolveMediaMentions('see @image2', mentions, [image('new', '/files/new.png')]), 'see @image2');
});

test('selectMentionedMaterials respects kind filters for mixed media prompts', () => {
  const mentions: MediaMention[] = [{
    id: 'm-video',
    kind: 'video',
    materialKey: 'video:/files/v.mp4',
    url: '/files/v.mp4',
    token: '@video1',
    start: 0,
    end: 7,
  }];

  const selected = selectMentionedMaterials([image('a', '/files/a.png')], mentions, 1, ['image']);

  assert.deepEqual(selected.map((item) => item.url), ['/files/a.png']);
});
