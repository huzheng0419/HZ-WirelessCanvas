import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { materialOrderKey, orderMaterials } from '../src/components/nodes/useOrderedMaterials.ts';
import {
  materialKindNumber,
  mentionNumberFromToken,
  orderSelectionByMaterials,
  resolveMediaMentions,
  selectMentionedMaterials,
  tokenForMaterial,
  type MediaMention,
  type MediaMentionKind,
} from '../src/components/nodes/mediaMentions.ts';
import type { Material } from '../src/components/nodes/useUpstreamMaterials.ts';

const material = (kind: MediaMentionKind | 'text', id: string, url: string): Material => ({
  id,
  kind: kind as Material['kind'],
  url,
  sourceNodeId: kind === 'text' ? 'text-node' : 'upstream-image',
  origin: 'upstream',
  label: id,
});
const image = (id: string) => material('image', id, `/files/${id}.png`);
const video = (id: string) => material('video', id, `/files/${id}.mp4`);
const audio = (id: string) => material('audio', id, `/files/${id}.mp3`);
const text = (id: string) => material('text', id, `文本 ${id}`);

// 视频节点典型混排：3 张图 + 2 段视频 + 1 段音频（mentionMaterials = 图 → 视 → 音 → 本地）
const videoNodeMaterials: Material[] = [image('i1'), image('i2'), image('i3'), video('v1'), video('v2'), audio('a1')];
const twoImagesAndAudio: Material[] = [image('i1'), image('i2'), audio('a1')];

const mentionOf = (target: Material, token: string, start = 0): MediaMention => ({
  id: `m:${target.id}`,
  kind: target.kind as MediaMentionKind,
  materialKey: `${target.kind}:${target.url}`,
  url: target.url,
  label: target.label,
  sourceNodeId: target.sourceNodeId,
  token,
  start,
  end: start + token.length,
});

test('图像、视频、音频共用连续素材编号，与 @imageN / @videoN / @audioN 一致（视频节点混排）', () => {
  assert.deepEqual(videoNodeMaterials.map((item) => tokenForMaterial(item, videoNodeMaterials)), [
    '@image1', '@image2', '@image3', '@video4', '@video5', '@audio6',
  ]);
  assert.deepEqual(videoNodeMaterials.map((item) => materialKindNumber(item, videoNodeMaterials)), [1, 2, 3, 4, 5, 6]);
  assert.equal(materialKindNumber(videoNodeMaterials[3], videoNodeMaterials), 4);
  assert.equal(materialKindNumber(videoNodeMaterials[5], videoNodeMaterials), 6);
});

test('文本素材不占用统一媒体编号', () => {
  const withText = [text('t1'), ...videoNodeMaterials];
  assert.equal(tokenForMaterial(withText[1], withText), '@image1');
  assert.equal(tokenForMaterial(withText[4], withText), '@video4');
  assert.equal(tokenForMaterial(withText[6], withText), '@audio6');
});

test('两张参考图后的音频编号为 3', () => {
  assert.deepEqual(twoImagesAndAudio.map((item) => tokenForMaterial(item, twoImagesAndAudio)), [
    '@image1', '@image2', '@audio3',
  ]);
  assert.equal(materialKindNumber(twoImagesAndAudio[2], twoImagesAndAudio), 3);
});

test('角标号与 token 号可以互相换算', () => {
  assert.equal(mentionNumberFromToken('@image12'), 12);
  assert.equal(mentionNumberFromToken('@video2'), 2);
  assert.equal(mentionNumberFromToken('@audio1'), 1);
  assert.equal(mentionNumberFromToken('@image?'), null);
  assert.equal(mentionNumberFromToken('@图片1'), null);
  assert.equal(mentionNumberFromToken(''), null);
  for (const item of videoNodeMaterials) {
    const token = tokenForMaterial(item, videoNodeMaterials);
    assert.equal(mentionNumberFromToken(token), materialKindNumber(item, videoNodeMaterials));
  }
});

test('本地拖入素材接在上游媒体素材之后编号', () => {
  const local = { ...image('local-1'), id: 'local::image', origin: 'local' as const, sourceNodeId: 'self' };
  const list = [...videoNodeMaterials, local];
  assert.equal(tokenForMaterial(local, list), '@image7');
  assert.equal(materialKindNumber(local, list), 7);
});

test('@提及只影响素材入选优先级，不改变发送顺序（预览角标即模型看到的参考图序号）', () => {
  const promptText = '参考 @image3 的角色';
  const mentions = [mentionOf(videoNodeMaterials[2], '@image3', promptText.indexOf('@image3'))]; // 正文里只引用了第 3 张图
  const candidates = videoNodeMaterials.filter((item) => item.kind === 'image');
  const selected = selectMentionedMaterials(candidates, mentions, 2, ['image']);
  // 入选优先级：被引用的 i3 必须排在前面（否则会被 limit 挤掉）
  assert.deepEqual(selected.map((item) => item.url), ['/files/i3.png', '/files/i1.png']);

  // 发送顺序：还原成素材预览顺序，角标 1 = 第一张媒体素材
  const sent = orderSelectionByMaterials(selected, candidates);
  assert.deepEqual(sent.map((item) => item.url), ['/files/i1.png', '/files/i3.png']);

  // 提示词随发送顺序改写时，@image2 恰好指向用户引用的那张图（i3），@image1 仍是第一张图（i1）
  const resolved = resolveMediaMentions(promptText, mentions, sent);
  assert.equal(resolved, '参考 @image2 的角色');
  assert.equal(sent[1].url, '/files/i3.png');
  assert.equal(tokenForMaterial(sent[0], sent), '@image1');
  assert.equal(tokenForMaterial(sent[1], sent), '@image2');
});

test('未在素材列表里的引用（fallback）不会被还原顺序时丢掉，只被排到最后', () => {
  const stale: MediaMention = { ...mentionOf(image('gone'), '@image9', 0), materialKey: 'image:/files/gone.png', url: '/files/gone.png' };
  const selected = selectMentionedMaterials([image('i1')], [stale], 2, ['image']);
  const kept = orderSelectionByMaterials(selected, [image('i1')]);
  assert.equal(kept.length, selected.length);
  assert.equal(kept[kept.length - 1].url, '/files/gone.png');
});

test('素材预览角标使用统一媒体序号，文本不占号', () => {
  const preview = fs.readFileSync(new URL('../src/components/nodes/MaterialPreviewSection.tsx', import.meta.url), 'utf8');
  assert.match(preview, /mediaNumberById/);
  assert.match(preview, /图像、视频、音频共用连续序号/);
});

test('提示词 chip 与 @候选角标显示素材真正的引用序号', () => {
  const editor = fs.readFileSync(new URL('../src/components/nodes/MentionPromptInput.tsx', import.meta.url), 'utf8');
  assert.match(editor, /mentionNumberFromToken\(item\.mention\.token\)/);
  assert.doesNotMatch(editor, /const materialIndex = mentionableMaterials\.findIndex/);
  assert.match(editor, /tokenForMaterial\(material, mentionableMaterials\)/);
  assert.match(editor, /图像、视频、音频共用连续序号/);
});

test('视频节点与 Seedance 参考音频发送时保持素材预览顺序', () => {
  const videoNode = fs.readFileSync(new URL('../src/components/nodes/VideoNode.tsx', import.meta.url), 'utf8');
  assert.equal(videoNode.match(/orderSelectionByMaterials\(/g)?.length, 3);
  assert.match(videoNode, /不改变素材顺序/);
  const seedance = fs.readFileSync(new URL('../src/components/nodes/SeedanceNode.tsx', import.meta.url), 'utf8');
  assert.match(seedance, /orderSelectionByMaterials\(/);
});

test('a regenerated first-frame source keeps its slot and its prompt token', () => {
  const first = {
    ...material('image', '290::image:/old.png', '/old.png'),
    sourceNodeId: '290', sourceField: 'imageUrl', sourceIndex: 0,
  };
  const prop = {
    ...material('image', 'badge::image:/badge.png', '/badge.png'),
    sourceNodeId: 'badge', sourceField: 'imageUrl', sourceIndex: 0,
  };
  const fresh = { ...first, id: '290::image:/new.png', url: '/new.png' };
  const stableOrder = [materialOrderKey(first), materialOrderKey(prop)];
  const legacyOrder = [first.id, prop.id];
  for (const order of [stableOrder, legacyOrder]) {
    const images = orderMaterials([prop, fresh], order);
    assert.deepEqual(images.map((image) => image.url), ['/new.png', '/badge.png']);
    assert.equal(tokenForMaterial(fresh, images), '@image1');
    assert.equal(tokenForMaterial(prop, images), '@image2');
  }
});
