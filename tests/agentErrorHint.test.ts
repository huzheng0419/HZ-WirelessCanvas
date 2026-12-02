import test from 'node:test';
import assert from 'node:assert/strict';

import { agentErrorHint } from '../src/utils/agentErrorHint.ts';

/**
 * 报错翻译的护栏：这几条都是实际抓到的上游原文，不是编的样例。
 * 重点盯「认错类型」——把额度问题说成 key 错，会让人白折腾一轮。
 */

test('DeepSeek 401 原文 → 指向 Key 与 Base URL', () => {
  const raw =
    'Authentication Fails, Your api key: ****9587 is invalid (request_id: d35e7462-a493-45fb-8f5e-1c0a2b3c4d5e)';
  const hint = agentErrorHint(raw);
  assert.match(hint, /API Key 无效/);
  assert.match(hint, /同一家服务商/);
});

test('new-api 的额度不足不能被当成 key 无效', () => {
  const raw = '{"error":{"message":"用户额度不足, 剩余额度: ＄-0.007642","code":"insufficient_user_quota"}}';
  const hint = agentErrorHint(raw);
  assert.match(hint, /额度不足/);
  assert.doesNotMatch(hint, /API Key 无效/);
});

test('渠道 / 模型名问题指向模型列表', () => {
  assert.match(agentErrorHint('No available channel for model gpt-5 under group default'), /没有这个模型名/);
  assert.match(agentErrorHint('{"error":{"message":"Model Not Exist"}}'), /没有这个模型名/);
});

test('限流单独一类', () => {
  assert.match(agentErrorHint('429 Too Many Requests'), /限流/);
});

test('上下文超长指向分段', () => {
  assert.match(agentErrorHint('This model maximum context length is 64000 tokens'), /上下文长度/);
});

test('网络问题指向 Base URL 与代理', () => {
  assert.match(agentErrorHint('TypeError: fetch failed'), /连不上网关/);
});

test('认不出来的错误什么都不加，不硬塞猜测', () => {
  assert.equal(agentErrorHint('模型没有返回内容'), '');
  assert.equal(agentErrorHint(''), '');
  assert.equal(agentErrorHint(undefined), '');
  assert.equal(agentErrorHint(null), '');
});

test('提示以两个换行开头，保证拼在原文后面时分行', () => {
  assert.ok(agentErrorHint('401 Unauthorized').startsWith('\n\n'));
});
