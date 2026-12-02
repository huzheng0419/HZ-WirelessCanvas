import test from 'node:test';
import assert from 'node:assert/strict';
import { insertAgentToken, rebindAgentMentions, renderAgentMentionChip, type AgentInputMention } from '../src/components/agentMentions.ts';
import type { AgentAttachment } from '../src/services/agentAttachments.ts';

const attachment = (token: string, id = token): AgentAttachment => ({
  id,
  token,
  kind: 'image',
  name: `${token.slice(1)}.png`,
  url: `/files/input/${token.slice(1)}.png`,
  size: 1024,
  mime: 'image/png',
});

const canvasMaterial = { kind: 'image' as const, url: '/files/output/board.png', name: '画板', sourceNodeId: 'node-7', sourceLabel: '画板节点' };

test('rebindAgentMentions binds a hand-typed @素材 token so it renders as a thumbnail', () => {
  const rebound = rebindAgentMentions('识别 @image1 再生成参考图', [], [attachment('@image1', 'a1')]);
  assert.equal(rebound.changed, true);
  assert.equal(rebound.text, '识别 @image1 再生成参考图');
  assert.deepEqual(rebound.mentions, [
    { id: 'rebind:a1:3:10', attachmentId: 'a1', token: '@image1', start: 3, end: 10 },
  ]);
});

test('rebindAgentMentions is stable once bound and keeps the existing mention id', () => {
  const attachments = [attachment('@image1', 'a1')];
  const first = rebindAgentMentions('@image1 和 @image1', [], attachments);
  assert.equal(first.mentions.length, 2);
  const second = rebindAgentMentions(first.text, first.mentions, attachments);
  assert.equal(second.changed, false);
  assert.deepEqual(second.mentions, first.mentions);
});

test('rebindAgentMentions leaves tokens without a matching attachment as plain text', () => {
  const rebound = rebindAgentMentions('@video2 和 @image1', [], [attachment('@image1', 'a1')]);
  assert.deepEqual(rebound.mentions.map((mention) => mention.token), ['@image1']);
  assert.equal(rebound.text, '@video2 和 @image1');
});

test('rebindAgentMentions does nothing without attachments', () => {
  const rebound = rebindAgentMentions('@image1', [], []);
  assert.equal(rebound.changed, false);
  assert.deepEqual(rebound.mentions, []);
});

test('insertAgentToken binds a canvas material reference to the inserted token', () => {
  const result = insertAgentToken('用 做海报', [], 2, 2, '@image1', { material: canvasMaterial });
  assert.equal(result.text, '用 @image1 做海报');
  assert.equal(result.mentions.length, 1);
  assert.deepEqual(result.mentions[0], {
    id: result.mentions[0].id,
    material: canvasMaterial,
    token: '@image1',
    start: 2,
    end: 9,
  });
  assert.equal(result.mentions[0].attachmentId, undefined);
  assert.equal(result.caret, 10);
});

test('rebindAgentMentions keeps canvas material references and does not steal their span', () => {
  const mentions: AgentInputMention[] = [{ id: 'canvas:1', token: '@image1', start: 3, end: 10, material: canvasMaterial }];
  const rebound = rebindAgentMentions('用它 @image1 做海报', mentions, [attachment('@image1', 'a1')]);
  assert.equal(rebound.changed, false);
  assert.deepEqual(rebound.mentions, mentions);
});

test('rebindAgentMentions rebinds attachment tokens without dropping canvas material references', () => {
  const mentions: AgentInputMention[] = [{ id: 'canvas:1', token: '@image1', start: 0, end: 7, material: canvasMaterial }];
  const rebound = rebindAgentMentions('@image1 和 @image2', mentions, [attachment('@image2', 'a2')]);
  assert.equal(rebound.changed, true);
  assert.deepEqual(
    rebound.mentions.map((mention) => [mention.token, mention.attachmentId || mention.material?.url]),
    [['@image1', '/files/output/board.png'], ['@image2', 'a2']],
  );
});

// 极简假 DOM：renderAgentMentionChip 只用到 createElement / dataset / style / replaceChildren。
type FakeNode = any;

function createFakeElement(tag: string): FakeNode {
  const element: FakeNode = {
    tagName: tag.toUpperCase(),
    dataset: {},
    style: { cssText: '' },
    children: [] as FakeNode[],
    textContent: '',
    title: '',
    alt: '',
    src: '',
    draggable: true,
    appendChild(child: FakeNode) { element.children.push(child); return child; },
    replaceChildren(...nodes: FakeNode[]) { element.children = nodes; },
  };
  return element;
}

test('renderAgentMentionChip draws image thumbnails and video / audio glyphs with the token number', () => {
  const previousDocument = (globalThis as any).document;
  (globalThis as any).document = { createElement: (tag: string) => createFakeElement(tag) };
  try {
    const imageSpan = createFakeElement('span');
    renderAgentMentionChip(imageSpan, { kind: 'image', url: '/files/input/a.png', name: 'a.png', token: '@image1' });
    const imageContent = imageSpan.children[0];
    const img = imageContent.children.find((child: FakeNode) => child.tagName === 'IMG');
    assert.equal(img?.src, '/files/input/a.png');
    assert.equal(img?.draggable, false);
    assert.equal(imageSpan.title, '@image1 · a.png');
    assert.match(imageSpan.style.cssText, /width:24px/);
    assert.equal(imageContent.children[imageContent.children.length - 1].textContent, '1');

    const videoSpan = createFakeElement('span');
    renderAgentMentionChip(videoSpan, { kind: 'video', url: '/files/input/v.mp4', token: '@video2' });
    assert.equal(videoSpan.children[0].textContent, '▶');
    assert.equal(videoSpan.children[0].children[videoSpan.children[0].children.length - 1].textContent, '2');

    const audioSpan = createFakeElement('span');
    renderAgentMentionChip(audioSpan, { kind: 'audio', url: '/files/input/a.wav', token: '@audio3' });
    assert.equal(audioSpan.children[0].textContent, '♫');
    assert.match(audioSpan.style.cssText, /rgba\(250,204,21/);
  } finally {
    (globalThis as any).document = previousDocument;
  }
});
