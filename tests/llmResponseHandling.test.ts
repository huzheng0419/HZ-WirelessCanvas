import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractLlmText } from '../src/services/generation.ts';
import { orderConfiguredLlmModels, resolveConfiguredLlmModel } from '../src/utils/configuredLlmModel.ts';
import { isLlmBalanceError, uniqueCinematicLlmCandidates } from '../src/utils/cinematicLlmFallback.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('extracts text from OpenAI-compatible LLM response variants', () => {
  assert.equal(
    extractLlmText({ choices: [{ message: { content: [{ type: 'output_text', text: '第一段' }, { type: 'text', text: '第二段' }] } }] }),
    '第一段\n第二段',
  );
  assert.equal(extractLlmText({ output_text: '备用文本字段' }), '备用文本字段');
  assert.equal(extractLlmText({ data: { choices: [{ delta: { content: '流式片段' } }] } }), '流式片段');
});

test('extracts text from newer and nested LLM response variants', () => {
  assert.equal(
    extractLlmText({ output: [{ type: 'reasoning', content: [] }, { type: 'message', content: [{ type: 'output_text', text: 'responses text' }] }] }),
    'responses text',
  );
  assert.equal(
    extractLlmText({ candidates: [{ content: { parts: [{ text: 'gemini text' }] } }] }),
    'gemini text',
  );
  assert.equal(
    extractLlmText({ data: { data: { choices: [{ message: { reasoning_content: 'reasoning fallback' } }] } } }),
    'reasoning fallback',
  );
});

test('streaming LLM proxy returns upstream HTTP errors as JSON', () => {
  const source = fs.readFileSync(path.join(root, 'backend/src/routes/proxy.js'), 'utf8');

  assert.match(source, /if \(isStream && !r\.ok\)/);
  assert.match(source, /LLM upstream error HTTP \$\{r\.status\}/);
});

test('uses a configured direct model when the shared selection has no provider', () => {
  assert.equal(resolveConfiguredLlmModel('kimi-k3', ['deepseek-v4-pro']), 'deepseek-v4-pro');
  assert.equal(resolveConfiguredLlmModel('deepseek-v4-pro', ['deepseek-v4-pro']), 'deepseek-v4-pro');
  assert.equal(resolveConfiguredLlmModel('kimi-k3', []), '');
});

test('cinematic LLM tries the selected configured model before the other configured models', () => {
  assert.deepEqual(orderConfiguredLlmModels('selected', ['fallback-a', 'selected', 'fallback-b']), [
    'selected', 'fallback-a', 'fallback-b',
  ]);
  assert.deepEqual(orderConfiguredLlmModels('unconfigured', 'fallback-a, fallback-b'), ['fallback-a', 'fallback-b']);
});

test('detects balance errors that may safely fall back', () => {
  assert.equal(isLlmBalanceError(new Error('Insufficient Balance')), true);
  assert.equal(isLlmBalanceError(new Error('quota exceeded')), true);
  assert.equal(isLlmBalanceError(new Error('invalid prompt')), false);
});

test('cinematic LLM keeps fallback order and removes duplicates', () => {
  const provider = { id: 'volcengine' };
  const candidates = uniqueCinematicLlmCandidates([
    { source: 'direct', model: 'deepseek-v4-pro', label: 'default' },
    {
      source: 'external',
      model: 'doubao-seed-1-6-250615',
      label: 'volcengine',
      provider,
    },
    { source: 'direct', model: 'deepseek-v4-pro', label: 'duplicate' },
  ]);

  assert.deepEqual(candidates.map((candidate) => [candidate.source, candidate.model]), [
    ['direct', 'deepseek-v4-pro'],
    ['external', 'doubao-seed-1-6-250615'],
  ]);
});
