// LLM 代理诊断工具
// 用法：cd backend && node test-llm-proxy.js
const fs = require('fs');
const config = require('./src/config');

console.log('========== LLM 代理诊断工具 ==========\n');

// 1. 读取 settings.json
let settings = null;
try {
  settings = JSON.parse(fs.readFileSync(config.SETTINGS_FILE, 'utf8'));
  console.log('[1] ✓ settings.json 读取成功');
} catch (e) {
  console.log('[1] ✗ 读取失败:', e.message);
  process.exit(1);
}

// 2. 解析 Base URL（与 proxy.js 相同的逻辑）
function _validHttpUrl(v) {
  if (typeof v !== 'string') return false;
  const s = v.trim();
  return /^https?:\/\/.+/i.test(s);
}
function _normalizeBaseUrl(raw) {
  if (typeof raw !== 'string') return raw;
  let s = raw.trim();
  const stripSuffixes = [
    '/v1/chat/completions', '/v1/images/generations', '/v1/images',
    '/v1/videos/generations', '/v1/videos', '/v1', '/'
  ];
  let changed = true;
  while (changed) {
    changed = false;
    for (const sfx of stripSuffixes) {
      if (s.length > sfx.length && s.endsWith(sfx)) {
        s = s.slice(0, -sfx.length);
        changed = true;
        break;
      }
    }
    if (!changed && s.endsWith('/')) { s = s.slice(0, -1); changed = true; }
  }
  return s;
}
function getBaseUrls(settings) {
  const zhenzhen = _validHttpUrl(settings?.zhenzhenBaseUrl)
    ? _normalizeBaseUrl(settings.zhenzhenBaseUrl)
    : '';
  const llm = _validHttpUrl(settings?.llmBaseUrl)
    ? _normalizeBaseUrl(settings.llmBaseUrl)
    : '';
  return { zhenzhen, llm };
}
function pickKeyForBaseUrl(settings, categoryKeyName, actualBaseUrl, defaultBaseUrl) {
  if (!settings) return '';
  const userCustomized = actualBaseUrl && actualBaseUrl !== defaultBaseUrl;
  const categoryKey = settings[categoryKeyName] || '';
  if (userCustomized) return categoryKey; // 自定义 URL 时，只用分类 key
  return categoryKey || settings.zhenzhenApiKey || ''; // 默认 URL 时，可 fallback 到通用 key
}

const bu = getBaseUrls(settings);
const upstreamBase = bu.llm;
const apiKey = pickKeyForBaseUrl(settings, 'llmApiKey', upstreamBase, '');
const upstream = upstreamBase + '/v1/chat/completions';

console.log('\n[2] 配置解析:');
console.log('    实际使用的 Base URL:     ', upstreamBase || '(未配置)');
console.log('    完整请求 URL:            ', upstream);
console.log('    使用的 Key 前缀:         ', apiKey ? String(apiKey).slice(0, 8) + '...' : '(空)');
console.log('    Key 长度:                ', apiKey ? apiKey.length : 0);

if (!upstreamBase) {
  console.log('\n✗ 未配置 LLM Base URL，请在 API 设置中填写');
  process.exit(1);
}
if (!apiKey) {
  console.log('\n✗ 没有可用的 API Key');
  process.exit(1);
}

// 3. 发送测试请求
console.log('\n[3] 正在发送测试请求到', upstream);
const payload = JSON.stringify({
  model: 'gemini-3.1-pro-preview',
  messages: [{ role: 'user', content: 'Hi，只回复一个字' }],
  max_tokens: 10,
  temperature: 0.1,
});
console.log('    请求体 (前200字):', payload.slice(0, 200));
console.log('');

(async () => {
  try {
    const t0 = Date.now();
    const r = await fetch(upstream, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: payload,
    });
    const elapsed = Date.now() - t0;
    const text = await r.text();

    console.log('[4] 中转站响应:');
    console.log('    HTTP 状态码:', r.status, r.statusText);
    console.log('    耗时:', elapsed, 'ms');
    console.log('    响应体 (前1000字):');
    console.log('    ' + text.slice(0, 1000).split('\n').join('\n    '));

    try {
      const data = JSON.parse(text);
      if (data?.error) {
        console.log('\n✗ 中转站返回错误:');
        console.log('    消息:', data.error?.message || data.error);
        console.log('    错误码:', data.error?.code || '(无)');
        console.log('    类型:', data.error?.type || '(无)');
        const errText = String(data.error?.message || data.error || '');
        if (errText.includes('额度') || errText.includes('quota') || errText.includes('balance')) {
          console.log('\n    → 问题定位：这个 key 在', upstreamBase, '的账户余额不足。');
          console.log('    → 解决方案：');
          console.log('       1. 登录该中转站控制台检查账户余额');
          console.log('       2. 更换为有余额的 key');
          console.log('       3. 或使用其他中转站（改 llmBaseUrl + 对应 key）');
        }
      } else if (data?.choices) {
        console.log('\n✓ 成功！模型回复:', data.choices[0]?.message?.content || '(空)');
      }
    } catch (e) {
      console.log('\n    (响应不是有效的 JSON)');
    }
  } catch (e) {
    console.log('\n✗ 网络错误:', e.message);
  }
})();
