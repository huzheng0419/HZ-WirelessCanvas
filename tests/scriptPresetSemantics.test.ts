import test from 'node:test';
import assert from 'node:assert/strict';

import { GENRES, STRUCTURES, PRESET_FIELDS } from '../src/data/scriptPreset.ts';
import { ADAPT_DIRECTIONS, ADAPT_EPISODE_DEFAULT, ADAPT_PLACEHOLDER, ADAPT_WELCOME_TITLE, buildAdaptText } from '../src/data/scriptAdapt.ts';
import { DIRECTOR_ROLES, DIRECTOR_ACTIONS } from '../src/data/scriptDirector.ts';
import semantics from '../backend/src/prompts/scriptPresetSemantics.js';

/**
 * 前后端 key 交叉校验。
 *
 * 背景：后端需要一份 key → 中文名/语义 的表来编译 prompt，前端也有一份用于渲染 UI。
 * 两份表天然有漂移风险。这个测试就是那道闸门：任何一边加了 key 另一边没跟上，测试立即失败。
 *
 * 为什么不在前端直接 import 后端表来消灭重复：
 *   - 前端表带 UI 专用字段（渐变 tint、封面 URL、maxSelect），混在一起反而更乱；
 *   - 后端是 commonjs 独立包，让前端反向依赖 backend 目录会打乱构建边界。
 * 所以选择「允许受控重复 + 自动校验」。
 */

const keysOf = (list) => list.map((item) => item.key).sort();
const objKeys = (obj) => Object.keys(obj).sort();

test('题材 key：前后端完全一致', () => {
  assert.deepEqual(keysOf(GENRES), objKeys(semantics.GENRES));
});

test('剧本结构 key：前后端完全一致', () => {
  assert.deepEqual(keysOf(STRUCTURES), objKeys(semantics.STRUCTURES));
});

test('六个设定字段的 field_key 一致', () => {
  assert.deepEqual(keysOf(PRESET_FIELDS.map((f) => ({ key: f.fieldKey }))), objKeys(semantics.FIELDS));
});

test('每个设定字段的选项 key 一一对应', () => {
  for (const field of PRESET_FIELDS) {
    const backend = semantics.FIELDS[field.fieldKey];
    assert.ok(backend, `后端缺少字段 ${field.fieldKey}`);
    assert.deepEqual(keysOf(field.options), objKeys(backend.options), `字段 ${field.fieldKey} 的选项 key 不一致`);
  }
});

test('改编方向 key 一致', () => {
  assert.deepEqual(keysOf(ADAPT_DIRECTIONS), objKeys(semantics.ADAPT_DIRECTIONS));
});

test('执导动作 key 一致', () => {
  assert.deepEqual(keysOf(DIRECTOR_ACTIONS), objKeys(semantics.DIRECTOR_ACTIONS));
});

test('执导角色 key 一致', () => {
  assert.deepEqual(keysOf(DIRECTOR_ROLES), objKeys(semantics.DIRECTOR_ROLES));
});

test('选项中文名一致（防止只改了一边文案）', () => {
  for (const field of PRESET_FIELDS) {
    const backend = semantics.FIELDS[field.fieldKey];
    for (const option of field.options) {
      assert.equal(backend.options[option.key], option.name, `字段 ${field.fieldKey} 选项 ${option.key} 文案不一致`);
    }
  }
  for (const genre of GENRES) {
    assert.equal(semantics.GENRES[genre.key].label, genre.name, `题材 ${genre.key} 文案不一致`);
  }
  for (const structure of STRUCTURES) {
    assert.equal(semantics.STRUCTURES[structure.key].label, structure.name, `结构 ${structure.key} 文案不一致`);
  }
  for (const direction of ADAPT_DIRECTIONS) {
    assert.equal(semantics.ADAPT_DIRECTIONS[direction.key].label, direction.name, `改编方向 ${direction.key} 不一致`);
  }
  for (const action of DIRECTOR_ACTIONS) {
    assert.equal(semantics.DIRECTOR_ACTIONS[action.key].label, action.name, `执导动作 ${action.key} 不一致`);
  }
  for (const role of DIRECTOR_ROLES) {
    assert.equal(semantics.DIRECTOR_ROLES[role.key].label, role.name, `执导角色 ${role.key} 不一致`);
  }
});

/**
 * 改编 UI 的文案全部来自实机采集，这里写死第二份作为防回归闸门：
 * 任何人想「顺手优化」措辞，都会在这里被拦下来，必须先改采集记录。
 * 采集来源见 docs/script-copilot.md 第 5 节。
 */
test('改编文案与站点实测一致', () => {
  // 4 条指令行的标题 = 站点 button[title] 原值，顺序也照抄
  assert.deepEqual(
    ADAPT_DIRECTIONS.map((d) => d.action),
    ['强化剧本里情节冲突', '浓缩剧本', '基于我的设定扩写剧本', '强化剧本里每集开头钩子'],
  );
  // 灌进输入框的方向词 ≠ 指令行标题（浓缩剧本 → 剧本浓缩，这是最容易写错的一处）
  assert.deepEqual(
    ADAPT_DIRECTIONS.map((d) => d.name),
    ['强化冲突', '剧本浓缩', '故事扩写', '强化钩子'],
  );
  assert.equal(ADAPT_WELCOME_TITLE, '让 TV Director 辅助你改编剧本');
  assert.equal(ADAPT_PLACEHOLDER, '输入你的改编想法...');
  assert.equal(ADAPT_EPISODE_DEFAULT, 100);
  assert.equal(buildAdaptText('强化冲突'), '往 强化冲突 方向改编，一共 100 集');
});
