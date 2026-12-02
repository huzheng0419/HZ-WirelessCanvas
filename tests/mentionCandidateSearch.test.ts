import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mediaKindSearchWords,
  mediaSearchText,
  mentionCandidateRank,
  rankMentionCandidates,
} from '../src/utils/mentionCandidateSearch.ts';

const image = { token: '@image1', kind: 'image', name: 'cat.png', url: '/files/input/cat.png' };
const video = { token: '@video1', kind: 'video', name: 'walk.mp4', url: '/files/output/walk.mp4' };
const audio = { token: '@audio1', kind: 'audio', name: 'song.mp3', url: '/files/output/song.mp3' };

test('Chinese kind words make 图片 / 图 / 视频 / 音频 searchable', () => {
  assert.ok(mediaKindSearchWords('image').includes('图片'));
  assert.ok(mediaKindSearchWords('image').includes('图'));
  assert.ok(mediaKindSearchWords('video').includes('视频'));
  assert.ok(mediaKindSearchWords('audio').includes('音频'));
  assert.match(mediaSearchText(image), /图片/);
  assert.match(mediaSearchText(video), /视频/);
  assert.match(mediaSearchText(audio), /音频/);
});

test('media candidates are ranked by token / name relevance instead of being filtered away', () => {
  assert.equal(mentionCandidateRank(mediaSearchText(image), '图片'), 0);
  assert.equal(mentionCandidateRank(mediaSearchText(image), '@image1'), 0);
  assert.equal(mentionCandidateRank(mediaSearchText(image), 'cat'), 1);
  assert.equal(mentionCandidateRank(mediaSearchText(image), '不存在'), 3);

  const ranked = rankMentionCandidates([image, video, audio], '视频', mediaSearchText, 10);
  assert.deepEqual(ranked.map((item) => item.token), ['@video1', '@image1', '@audio1']);
  // 不匹配的不会被丢掉，只是排在后面。
  assert.equal(rankMentionCandidates([image, video], '完全无关', mediaSearchText, 10).length, 2);
  assert.deepEqual(rankMentionCandidates([image, video, audio], '歌', mediaSearchText, 2).map((item) => item.token), ['@audio1', '@image1']);
});

test('empty query keeps original order and honours head / tail selection', () => {
  const items = [image, video, audio];
  assert.deepEqual(rankMentionCandidates(items, '', mediaSearchText, 2).map((item) => item.token), ['@image1', '@video1']);
  assert.deepEqual(rankMentionCandidates(items, '  ', mediaSearchText, 2, 'tail').map((item) => item.token), ['@video1', '@audio1']);
});
