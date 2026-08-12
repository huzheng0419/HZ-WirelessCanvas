import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

function read(rel: string) {
  return readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
}

test('script director breakdown is registered as a shortfilm agent node', () => {
  const registry = read('src/config/nodeRegistry.ts');
  const ports = read('src/config/portTypes.ts');
  const types = read('src/types/canvas.ts');
  const canvas = read('src/components/Canvas.tsx');
  const sidebar = read('src/components/Sidebar.tsx');
  const placement = read('src/utils/nodePlacement.ts');

  assert.match(registry, /type:\s*'seedance-script-director-agent'[\s\S]*category:\s*'shortfilm'/);
  assert.match(registry, /type:\s*'llm-script-breakdown'[\s\S]*hidden:\s*true/);
  assert.match(registry, /'llm-script-breakdown':\s*`# [\s\S]*Seedance Script Director/);
  assert.match(ports, /'seedance-script-director-agent':\s*\{\s*inputs:\s*\['text', 'image', 'video'\],\s*outputs:\s*\['text'\]\s*\}/);
  assert.match(types, /\|\s*'seedance-script-director-agent'/);
  assert.match(canvas, /'llm-script-breakdown':\s*ScriptDirectorAgentNode/);
  assert.match(canvas, /'seedance-script-director-agent':\s*ScriptDirectorAgentNode/);
  assert.match(canvas, /'seedance-script-director-agent':\s*\{[\s\S]*label:/);
  assert.match(canvas, /'seedance-script-director-agent'[\s\S]*EXECUTABLE_NODE_TYPES_EXACT/);
  assert.match(sidebar, /'seedance-script-director-agent':\s*'Bot'/);
  assert.match(placement, /'seedance-script-director-agent':\s*\{\s*w:\s*320,\s*h:\s*520\s*\}/);
});

test('script breakdown LLM node can split reply into text and image prompt nodes', () => {
  const llm = read('src/components/nodes/LLMNode.tsx');

  assert.match(llm, /type ScriptBreakdownKind = 'storyboard' \| 'character' \| 'scene' \| 'prop'/);
  assert.match(llm, /extractScriptBreakdownSections/);
  assert.match(llm, /splitScriptBreakdownItems/);
  assert.match(llm, /headingLevel > 0 && headingLevel <= 2/);
  assert.match(llm, /scriptBreakdownSourceId:\s*id/);
  assert.match(llm, /scriptBreakdownKind:\s*'storyboard'/);
  assert.match(llm, /scriptBreakdownKind:\s*spec\.kind/);
  assert.match(llm, /scriptBreakdownItemKey:\s*spec\.item\.key/);
  assert.match(llm, /scriptBreakdownItemTitle:\s*spec\.item\.title/);
  assert.match(llm, /apiModel:\s*'gpt-image-2'/);
  assert.match(llm, /kind:\s*'character'\s+as const[\s\S]*col:\s*0/);
  assert.match(llm, /kind:\s*'scene'\s+as const[\s\S]*col:\s*1/);
  assert.match(llm, /kind:\s*'prop'\s+as const[\s\S]*col:\s*2/);
  assert.match(llm, /placeBatchNodes\(desired,\s*nodes/);
  assert.match(llm, /excludeIds:\s*new Set\(\[id,\s*\.\.\.controlledIds\]\)/);
  assert.match(llm, /type:\s*'text'/);
  assert.match(llm, /type:\s*'image'/);
  assert.match(llm, /if \(isScriptBreakdownNode\) createScriptBreakdownNodes\(replyText\)/);
});

test('script director agent uses embedded skill and multi-stage execution', () => {
  const agent = read('src/agents/seedanceScriptDirectorAgent.ts');
  const node = read('src/components/nodes/ScriptDirectorAgentNode.tsx');
  const api = read('src/services/api.ts');
  const server = read('backend/src/server.js');
  const embeddedSkill = read('src/agents/seedance-script-director.skill.md');
  const util = read('src/utils/scriptDirectorOutput.ts');

  assert.match(agent, /SEEDANCE_SCRIPT_DIRECTOR_AGENT_CONFIG/);
  assert.doesNotMatch(agent, /getPresetSystem\('llm-script-breakdown'\)/);
  assert.match(agent, /seedance-script-director\.skill\.md\?raw/);
  assert.match(agent, /EMBEDDED_SEEDANCE_SCRIPT_DIRECTOR_SKILL/);
  assert.match(agent, /SEEDANCE_SCRIPT_DIRECTOR_AGENT_STAGES/);
  assert.match(agent, /SeedanceScriptDirectorStageId = 'blueprint' \| 'storyboard' \| 'assets' \| 'qa'/);
  assert.match(agent, /buildSeedanceScriptDirectorAgentSystemPrompt/);
  assert.match(agent, /buildSeedanceScriptDirectorStageInstruction/);
  assert.match(agent, /<seedance-script-director\.SKILL\.md>/);
  assert.match(agent, /内置在当前画布应用中的 Codex skill 文件内容/);
  assert.match(agent, /Canvas Agent Contract/);
  assert.match(agent, /## 分镜提示词/);
  assert.match(agent, /### 人设：角色名/);
  assert.match(agent, /### 场景：场景名/);
  assert.match(agent, /### 道具：道具名/);
  assert.match(agent, /第 1 阶段：剧本导演蓝图/);
  assert.match(agent, /第 4 阶段：结构校验与自动修复/);
  assert.match(embeddedSkill, /^---\nname:\s*seedance-script-director/m);
  assert.match(embeddedSkill, /## Core Role/);
  assert.match(embeddedSkill, /## Final Check Before Responding/);

  assert.doesNotMatch(api, /getSkillMarkdown/);
  assert.doesNotMatch(api, /\/skills\//);
  assert.doesNotMatch(server, /skillsRouter/);
  assert.doesNotMatch(server, /\/api\/skills/);

  assert.match(node, /generateLlm/);
  assert.doesNotMatch(node, /getSkillMarkdown\('seedance-script-director'\)/);
  assert.match(node, /runStage/);
  assert.match(node, /buildSeedanceScriptDirectorAgentSystemPrompt\(stage\)/);
  assert.match(node, /buildSeedanceScriptDirectorStageInstruction\(stage,\s*payload\)/);
  assert.match(node, /runStage\('blueprint'/);
  assert.match(node, /runStage\('storyboard'/);
  assert.match(node, /runStage\('assets'/);
  assert.match(node, /runStage\('qa'/);
  assert.match(node, /skillSource:\s*'embedded'/);
  assert.match(node, /Skill 源：内置 seedance-script-director\/SKILL\.md/);
  assert.match(node, /蓝图 → 分镜 → 资产 → 校验修复 → 画布节点/);
  assert.match(node, /createScriptBreakdownOutputNodes/);
  assert.match(node, /useRunTrigger\(id,\s*handleRun,\s*'llm'\)/);
  assert.match(node, /上游文本/);

  assert.match(util, /export function extractScriptBreakdownSections/);
  assert.match(util, /export function splitScriptBreakdownItems/);
  assert.match(util, /createScriptBreakdownOutputNodes/);
  assert.match(util, /headingLevel > 0 && headingLevel <= 2/);
  assert.match(util, /apiModel:\s*'gpt-image-2'/);
  assert.match(util, /kind:\s*'character'\s+as const[\s\S]*col:\s*0/);
  assert.match(util, /kind:\s*'scene'\s+as const[\s\S]*col:\s*1/);
  assert.match(util, /kind:\s*'prop'\s+as const[\s\S]*col:\s*2/);
  assert.match(util, /placeBatchNodes\(desired,\s*nodes/);
});
