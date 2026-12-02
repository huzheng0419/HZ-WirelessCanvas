'use strict';

/**
 * 剧本 Copilot 路由
 *
 * 职责边界：**只做「结构化 → prompt」的确定性编译，不发起任何模型调用**。
 * 真正的模型请求仍走 `/api/proxy/agent`，原因：
 *   - 画布快照（节点/连线/选中态）是前端实时状态，只有前端拿得到；
 *   - 把生成链路和传输链路分开，改 prompt 不碰网络代码，换模型不碰 prompt。
 *
 * 端点：
 *   POST /api/script/compose   { mode?, preset?, adapt?, direct? } → { prompt_block, ... }
 *   GET  /api/script/schema    返回语义表，便于前端/调试核对 key 是否漂移
 */

const express = require('express');
const { composeScriptPrompt, SCHEMA_VERSION, AGENT_NAME } = require('../prompts/scriptCopilot');
const {
  GENRES,
  STRUCTURES,
  FIELDS,
  ADAPT_DIRECTIONS,
  DIRECTOR_ACTIONS,
  DIRECTOR_ROLES,
} = require('../prompts/scriptPresetSemantics');

const router = express.Router();

router.post('/compose', function (req, res) {
  try {
    const payload = req.body || {};
    const result = composeScriptPrompt(payload);
    if (result.modes.length === 0) {
      return res.status(400).json({
        success: false,
        error: '至少需要 preset / adapt / direct 其中一段',
      });
    }
    if (result.unknown_keys.length > 0) {
      // 不阻断请求：语义表可能落后于前端，先让流程能走，但把漂移暴露出来
      console.warn('[script/compose] unknown keys:', JSON.stringify(result.unknown_keys));
    }
    res.json({
      success: true,
      agent_name: result.agent_name,
      schema_version: result.schema_version,
      modes: result.modes,
      summary: result.summary,
      prompt_block: result.promptBlock,
      unknown_keys: result.unknown_keys,
    });
  } catch (e) {
    console.error('[script/compose] error:', e);
    res.status(500).json({ success: false, error: e.message });
  }
});

router.get('/schema', function (_req, res) {
  res.json({
    success: true,
    agent_name: AGENT_NAME,
    schema_version: SCHEMA_VERSION,
    genres: GENRES,
    structures: STRUCTURES,
    fields: FIELDS,
    adapt_directions: ADAPT_DIRECTIONS,
    director_actions: DIRECTOR_ACTIONS,
    director_roles: DIRECTOR_ROLES,
  });
});

module.exports = router;
