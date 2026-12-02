import test from 'node:test';
import assert from 'node:assert/strict';

import { buildSummaryLabel, emptyDraft } from '../src/data/scriptPreset.ts';

/**
 * 摘要行（回填到输入区 chip 的那句）。
 *
 * 站点实测（2026-11-03，实机走查）：
 *   未融合 → 「玄幻修仙 · 20 集」
 *   融合   → 「玄幻修仙 + 悬疑推理 · 20 集」（chip 的 title 属性里读到同样一句）
 * 两个题材之间是「空格 + 空格」，不是 ×。这条一开始猜成了 ×，被实测纠正。
 */

test('未融合时摘要只有主题材与集数', () => {
  const draft = { ...emptyDraft(), genreKey: 'fantasy_xianxia', episodeCount: 20 };
  assert.equal(buildSummaryLabel(draft), '玄幻修仙 · 20 集');
});

test('融合题材出现在摘要里，用「空格 + 空格」连接（与站点 chip 一致）', () => {
  const draft = {
    ...emptyDraft(),
    genreKey: 'fantasy_xianxia',
    fusionGenreKey: 'suspense_mystery',
    episodeCount: 20,
  };
  assert.equal(buildSummaryLabel(draft), '玄幻修仙 + 悬疑推理 · 20 集');
});

test('融合题材与主题材相同时不重复拼接', () => {
  const draft = {
    ...emptyDraft(),
    genreKey: 'horror_weird',
    fusionGenreKey: 'horror_weird',
    episodeCount: 20,
  };
  assert.equal(buildSummaryLabel(draft), '惊悚怪谈 · 20 集');
});

test('没有主题材时摘要为空（确认按钮也因此不可用）', () => {
  const draft = { ...emptyDraft(), genreKey: null, fusionGenreKey: 'comedy' };
  assert.equal(buildSummaryLabel(draft), '');
});
