import test from 'node:test';
import assert from 'node:assert/strict';
import { findAutoLinkMatches } from '../src/components/nodes/promptAutoLink.ts';
import { insertMediaMention } from '../src/components/nodes/mediaMentions.ts';

const mat = (kind: any, url: string, label: string) => ({ id: url, kind, url, label, sourceNodeId: 'n', origin: 'upstream' as const });
const materials = [
  mat('image', 'a.png', '小狐狸_正面.png'),
  mat('image', 'b.png', '森林背景'),
  mat('video', 'c.mp4', 'clip.mp4'),
];

test('ordinal matches replace text', () => {
  const r = findAutoLinkMatches('参考图片2里的光线，视频1的运镜', materials);
  assert.deepEqual(r.map((m) => [m.material.url, m.start, m.end, m.replace]), [['b.png', 0, 5, true], ['c.mp4', 10, 13, true]]);
});

test('ordinal references consume the leading at sign when accepted', () => {
  for (const reference of ['@图片1', '@image1', '@视频1']) {
    const text = `参考${reference}里的光线`;
    const [match] = findAutoLinkMatches(text, materials);
    assert.equal(text.slice(match.start, match.end), reference);
    assert.equal(match.replace, true);
    const result = insertMediaMention(text, [], match.material, materials, match.start, match.end);
    assert.equal(result.text, `参考${result.mentions[0].token} 里的光线`);
    assert.equal(result.mentions[0].start, 2);
  }
});

test('mention insertion always leaves an editable text node after a trailing reference', () => {
  const result = insertMediaMention('参考', [], materials[0], materials, 2, 2);
  assert.equal(result.text, `参考${result.mentions[0].token} `);
  assert.equal(result.caret, result.text.length);
});

test('chinese ordinal and reverse order', () => {
  const r = findAutoLinkMatches('第二张图和图（一）', materials);
  assert.deepEqual(r.map((m) => m.material.url), ['b.png', 'a.png']);
});

test('name variants keep text, skip stop words', () => {
  const r = findAutoLinkMatches('小狐狸在森林背景中，正面', materials);
  assert.deepEqual(r.map((m) => [m.material.url, m.replace]), [['a.png', false], ['b.png', false]]);
});

test('excluded image prefixes and out of range', () => {
  assert.equal(findAutoLinkMatches('流程图1 和 图片9', materials).length, 0);
});

test('skips text already followed by same mention', () => {
  const mentions: any = [{ materialKey: 'image:a.png', start: 4, end: 11, token: '@image1' }];
  assert.equal(findAutoLinkMatches('小狐狸 @image1', materials, mentions).length, 0);
});
test('uses upstream node title and skips default titles', () => {
  const list = [
    { ...mat('image', 'x.png', 'x.png'), nodeLabel: '女主角' },
    { ...mat('image', 'y.png', '本地图片2'), nodeLabel: '图片V4' },
  ];
  const r = findAutoLinkMatches('女主角站在图片V4旁边', list);
  assert.deepEqual(r.map((m) => m.material.url), ['x.png']);
});
