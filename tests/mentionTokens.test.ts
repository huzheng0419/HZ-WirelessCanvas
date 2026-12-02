import test from 'node:test';
import assert from 'node:assert/strict';
import { findMentionTokenIndex, hasMentionToken, mentionTokenPattern } from '../src/utils/mentionTokens.ts';

test('@image1 never matches inside @image10', () => {
  assert.equal(hasMentionToken('只有 @image10', '@image1'), false);
  assert.equal(hasMentionToken('只有 @image10', '@image10'), true);
  assert.equal(findMentionTokenIndex('只有 @image10', '@image1'), -1);
});

test('findMentionTokenIndex locates the real token after a longer number', () => {
  const text = '用 @image10 和 @image1';
  assert.equal(findMentionTokenIndex(text, '@image1'), text.indexOf('@image1', 8));
  assert.equal(findMentionTokenIndex(text, '@image10'), 2);
  assert.equal(findMentionTokenIndex(text, '@image2'), -1);
});

test('mention tokens still match before punctuation and CJK text', () => {
  assert.equal(hasMentionToken('见 @image1，再生成', '@image1'), true);
  assert.equal(hasMentionToken('见 @image1的图', '@image1'), true);
  assert.equal(hasMentionToken('@image1', '@image1'), true);
});

test('mentionTokenPattern escapes special characters in the token', () => {
  assert.equal(mentionTokenPattern('@image1').test('@image1'), true);
  assert.equal(mentionTokenPattern('@image1').test('@image10'), false);
});
