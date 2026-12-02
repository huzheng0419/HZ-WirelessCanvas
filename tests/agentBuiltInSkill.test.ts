import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { AGENT_SKILLS, SD25V5_SKILL_ID, loadAgentSkill } from '../src/skills/agentSkills.ts';
import { runAgentToolLoop } from '../src/services/agentMcp.ts';

test('the built-in SD2.5V5 loads the entry and reads requested reference sections during a turn', async (t) => {
  const requests: string[] = [];
  const library = new URL('../public/skills/sd2-5-v5/', import.meta.url);
  const fetchAsset = t.mock.method(globalThis, 'fetch', async (url: string) => {
    requests.push(url);
    const prefix = '/skills/sd2-5-v5/';
    if (!url.startsWith(prefix)) throw new Error(`Unexpected URL: ${url}`);
    return new Response(readFileSync(new URL(url.slice(prefix.length), library), 'utf8'));
  });

  assert.deepEqual(await loadAgentSkill('none'), { context: '' });
  assert.deepEqual(AGENT_SKILLS.map(({ label }) => label), ['SD2.5V5']);
  const controller = new AbortController();
  const skill = await loadAgentSkill(SD25V5_SKILL_ID, controller.signal);
  assert.match(skill.context, /version: "5\.9\.0"/);
  assert.match(skill.context, /默认30秒一组/);
  assert.match(skill.context, /5200字/);
  assert.deepEqual(requests, ['/skills/sd2-5-v5/SKILL.md']);
  const reader = skill.references;
  assert.ok(reader);
  const properties = reader.tool.inputSchema.properties as { path: { enum: string[] } };
  assert.deepEqual([...properties.path.enum].sort(), readdirSync(new URL('references/', library)).map((name) => `references/${name}`).sort());

  let turn = 0;
  const replies: string[] = [];
  await runAgentToolLoop({
    signal: controller.signal,
    messages: [{ role: 'user', content: '把这段剧本转成分镜提示词' }],
    request: async (messages) => {
      if (turn++ === 0) {
        return JSON.stringify({ reply: '', tools: [{ name: reader.tool.name, arguments: {
          path: 'references/camera-language-reference.md', sections: ['0'],
        } }] });
      }
      const result = String(messages.at(-1)?.content);
      assert.match(result, /## 0\. 开始设计前的核心预读/);
      assert.doesNotMatch(result, /## 1\. 从整场戏确定取舍/);
      return JSON.stringify({ reply: '已读取预读段', tools: [] });
    },
    execute: (call) => reader.read(call.arguments),
    onReply: (reply) => { replies.push(reply); },
    onToolResult: () => {},
  });
  assert.deepEqual(replies, ['已读取预读段']);

  const lighting = await reader.read({ path: 'references/visual-style-reference.md', sections: ['剧情到光线'] });
  assert.match(lighting.content, /^### 剧情到光线/);
  assert.doesNotMatch(lighting.content, /### 按观看需要选择操作/);
  const format = await reader.read({ path: 'references/storyboard-format.md', sections: ['1', '4', '6'] });
  assert.match(format.content, /## 6\. 字数限制与检查/);
  assert.doesNotMatch(format.content, /## 7\. 常见格式错误/);
  await assert.rejects(reader.read({ path: '../seedance-script-director3/SKILL.md' }), /只能读取/);
  assert.equal(fetchAsset.mock.callCount(), 4);
  controller.abort();
  await assert.rejects(reader.read({ path: 'references/visual-style-reference.md' }), { name: 'AbortError' });
});
