import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAgentReferenceItems,
  buildAgentReferencePrompt,
  buildAgentReferenceMentions,
  collectAgentReferenceUrls,
  isAgentReferenceImageNodeType,
} from '../src/utils/agentReferenceMaterials.ts';

test('collectAgentReferenceUrls keeps string and object urls once', () => {
  assert.deepEqual(
    collectAgentReferenceUrls([' /files/input/a.png ', { url: '/files/input/b.png' }, '/files/input/a.png', '', null, { url: 42 }]),
    ['/files/input/a.png', '/files/input/b.png'],
  );
  assert.deepEqual(collectAgentReferenceUrls(undefined), []);
  assert.deepEqual(collectAgentReferenceUrls('/files/input/a.png'), []);
});

test('only image node types may carry reference images', () => {
  assert.equal(isAgentReferenceImageNodeType('image-v4'), true);
  assert.equal(isAgentReferenceImageNodeType('image'), true);
  assert.equal(isAgentReferenceImageNodeType('seedance'), false);
  assert.equal(isAgentReferenceImageNodeType(undefined), false);
});

test('upload material node items keep reference order and labels', () => {
  assert.deepEqual(buildAgentReferenceItems(['/files/input/a.png', '/files/input/b.png']), [
    { kind: 'image', url: '/files/input/a.png', name: '参考图1' },
    { kind: 'image', url: '/files/input/b.png', name: '参考图2' },
  ]);
});

test('mentions rebind @imageN in the prompt to the upload material node', () => {
  const mentions = buildAgentReferenceMentions('把 @image1 和 @image2 融合成一张海报', ['/files/input/a.png', '/files/input/b.png'], 'upload-9');
  assert.deepEqual(mentions, [
    {
      id: 'mcp:upload-9:1', kind: 'image', materialKey: 'image:/files/input/a.png', url: '/files/input/a.png',
      label: '参考图1', sourceNodeId: 'upload-9', sourceField: 'imageUrls', sourceIndex: 0,
      token: '@image1', start: 2, end: 9,
    },
    {
      id: 'mcp:upload-9:2', kind: 'image', materialKey: 'image:/files/input/b.png', url: '/files/input/b.png',
      label: '参考图2', sourceNodeId: 'upload-9', sourceField: 'imageUrls', sourceIndex: 1,
      token: '@image2', start: 12, end: 19,
    },
  ]);
});

test('mentions are only created for tokens already present in the prompt', () => {
  const mentions = buildAgentReferenceMentions('只用 @image2', ['/files/input/a.png', '/files/input/b.png'], 'upload-1');
  assert.deepEqual(mentions.map((mention) => mention.token), ['@image2']);
  assert.equal(mentions[0].materialKey, 'image:/files/input/b.png');
  assert.equal(mentions[0].sourceIndex, 1);
});

test('reference prompt appends missing @image tokens and binds them to the upload node', () => {
  const result = buildAgentReferencePrompt('把主体改成电影海报', ['/files/input/a.png', '/files/input/b.png'], 'upload-2');
  assert.equal(result.prompt, '把主体改成电影海报 @image1 @image2');
  assert.deepEqual(result.mentions.map((mention) => [mention.token, mention.sourceNodeId, mention.sourceIndex]), [
    ['@image1', 'upload-2', 0],
    ['@image2', 'upload-2', 1],
  ]);
});

test('@image1 is not stolen by @image10 when locating mention ranges', () => {
  const urls = Array.from({ length: 10 }, (_, index) => `/files/input/${index + 1}.png`);
  const onlyTenth = buildAgentReferenceMentions('@image10', urls, 'upload-1');
  assert.deepEqual(onlyTenth.map((mention) => [mention.token, mention.start, mention.end]), [['@image10', 0, 8]]);

  const both = buildAgentReferenceMentions('@image10 和 @image1', urls, 'upload-1');
  assert.deepEqual(both.map((mention) => [mention.token, mention.start]), [['@image10', 0], ['@image1', 11]]);
});
