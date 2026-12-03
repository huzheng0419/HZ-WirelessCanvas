import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getAtQuery,
  getUnresolvedMentionCount,
  insertMediaMention,
  materialForSavedMention,
  removeMediaMentionAtCaret,
  rebindMediaMentions,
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

test('@ material queries open directly after numbers, letters and full-width characters', () => {
  for (const prefix of ['', '1', '123', 'abc', 'SceneA1', 'clip_2', 'Ａｂ１２３', '参考图']) {
    assert.deepEqual(getAtQuery(`${prefix}@`, prefix.length + 1), { start: prefix.length, end: prefix.length + 1, query: '' });
    assert.deepEqual(getAtQuery(`${prefix}@image`, prefix.length + 6), { start: prefix.length, end: prefix.length + 6, query: 'image' });
  }
});

test('selecting material after letters and numbers preserves surrounding prompt text and the selected binding', () => {
  const materials = [image('first', '/files/first.png'), image('second', '/files/second.png')];
  for (const prefix of ['123', 'abc', 'SceneA1']) {
    const text = `${prefix}@image，继续生成`;
    const query = getAtQuery(text, prefix.length + 6)!;
    const result = insertMediaMention(text, [], materials[1], materials, query.start, query.end);
    assert.equal(result.text, `${prefix}@image2 ，继续生成`);
    assert.equal(result.mentions[0].start, prefix.length);
    assert.equal(result.mentions[0].end, prefix.length + '@image2'.length);
    assert.equal(result.mentions[0].url, '/files/second.png');
  }
});

test('@ query guards still ignore a bound token and whitespace after the trigger', () => {
  const inserted = insertMediaMention('abc@', [], image('first', '/files/first.png'), [image('first', '/files/first.png')], 3, 4);
  assert.equal(getAtQuery(inserted.text, inserted.mentions[0].end, inserted.mentions), null);
  assert.equal(getAtQuery('abc@image 更多', 'abc@image 更多'.length), null);
  assert.equal(getAtQuery('abc', 3), null);
  const nextText = `${inserted.text.trimEnd()}@`;
  assert.deepEqual(getAtQuery(nextText, nextText.length, inserted.mentions), { start: nextText.length - 1, end: nextText.length, query: '' });
});

test('full-width ＠ opens a query and binds to a canonical material token', () => {
  const text = '前一行\n场景＠图';
  const query = getAtQuery(text, text.length);
  assert.deepEqual(query, { start: text.indexOf('＠'), end: text.length, query: '图' });
  const scene = image('scene', '/files/input/scene.png');
  const result = insertMediaMention(text, [], scene, [scene], query!.start, query!.end);
  assert.equal(result.mentions[0].token, '@image1');
  assert.equal(result.text.slice(result.mentions[0].start, result.mentions[0].end), '@image1');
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

test('saved audio uses the original source slot even when its number and URL change', () => {
  const original: Material = {
    id: 'voice',
    kind: 'audio',
    url: '/files/voice-old.mp3',
    sourceNodeId: 'voice-node',
    sourceField: 'audioUrl',
    sourceIndex: 0,
    origin: 'upstream',
  };
  const first = image('cover', '/files/cover.png');
  const saved = insertMediaMention('配音@', [], original, [first, original], 2, 3);
  const mention: MediaMention = JSON.parse(JSON.stringify(saved.mentions[0]));
  const otherVoice = { ...original, id: 'other-voice', sourceNodeId: 'other-node' };
  const replacement = { ...original, url: '/files/voice-new.mp3' };

  assert.equal(mention.token, '@audio2');
  assert.equal(saved.text.slice(mention.start, mention.end), mention.token);
  assert.equal(materialForSavedMention(mention, [first, otherVoice, replacement]), replacement);
  assert.equal(materialForSavedMention(mention, [first])?.url, original.url);
});

test('mentions rebind to a replaced upstream material with the same source slot', () => {
  const oldMaterial = { ...image('old', '/files/old.png'), sourceField: 'imageUrl', sourceIndex: 0, sourceKey: 'upstream:imageUrl:0' };
  const nextMaterial = { ...image('new', '/files/new.png'), sourceField: 'imageUrl', sourceIndex: 0, sourceKey: 'upstream:imageUrl:0' };
  const mentions: MediaMention[] = [{
    id: 'm-replaced',
    kind: 'image',
    materialKey: 'image:/files/old.png',
    url: '/files/old.png',
    sourceNodeId: 'upstream',
    sourceField: 'imageUrl',
    sourceIndex: 0,
    sourceKey: 'upstream:imageUrl:0',
    token: '@image1',
    start: 4,
    end: 11,
  }];

  const rebound = rebindMediaMentions('use @image1', mentions, [nextMaterial]);

  assert.equal(rebound.text, 'use @image1');
  assert.equal(rebound.mentions[0].url, '/files/new.png');
  assert.equal(rebound.mentions[0].materialKey, 'image:/files/new.png');
  assert.equal(rebound.changed, true);
});

test('mentions update their token when upstream replacement changes material ordering', () => {
  const replaced = { ...image('new', '/files/new.png'), sourceField: 'imageUrl', sourceIndex: 0, sourceKey: 'upstream:imageUrl:0' };
  const first = image('first', '/files/first.png');
  const mentions: MediaMention[] = [{
    id: 'm-reordered',
    kind: 'image',
    materialKey: 'image:/files/old.png',
    url: '/files/old.png',
    sourceNodeId: 'upstream',
    sourceField: 'imageUrl',
    sourceIndex: 0,
    sourceKey: 'upstream:imageUrl:0',
    token: '@image1',
    start: 0,
    end: 7,
  }];

  const rebound = rebindMediaMentions('@image1', mentions, [first, replaced]);

  assert.equal(rebound.text, '@image2');
  assert.equal(rebound.mentions[0].token, '@image2');
  assert.equal(rebound.mentions[0].start, 0);
  assert.equal(rebound.mentions[0].end, 7);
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

test('media mentions can be removed atomically from either side of the token', () => {
  const mentions: MediaMention[] = [{
    id: 'm-image',
    kind: 'image',
    materialKey: 'image:/files/a.png',
    url: '/files/a.png',
    token: '@image1',
    start: 0,
    end: 7,
  }];

  const backspace = removeMediaMentionAtCaret('@image1text', mentions, 7, 'Backspace');
  assert.deepEqual(backspace && { text: backspace.text, caret: backspace.caret }, { text: 'text', caret: 0 });
  assert.deepEqual(backspace?.mentions, []);

  const deleteForward = removeMediaMentionAtCaret('@image1text', mentions, 0, 'Delete');
  assert.deepEqual(deleteForward && { text: deleteForward.text, caret: deleteForward.caret }, { text: 'text', caret: 0 });
  assert.deepEqual(deleteForward?.mentions, []);

  const secondMention: MediaMention = {
    ...mentions[0],
    id: 'm-second',
    materialKey: 'image:/files/b.png',
    url: '/files/b.png',
    token: '@image2',
    start: 7,
    end: 14,
  };
  const adjacent = removeMediaMentionAtCaret(
    '@image1@image2',
    [mentions[0], secondMention],
    7,
    'Backspace',
  );
  assert.equal(adjacent?.text, '@image2');
  assert.deepEqual(adjacent?.mentions, [{ ...secondMention, start: 0, end: 7 }]);
});
