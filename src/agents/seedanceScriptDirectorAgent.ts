import seedanceScriptDirectorSkillMarkdown from './seedance-script-director3/SKILL.md?raw';
import cameraLanguageReferenceMarkdown from './seedance-script-director3/references/camera-language-reference.md?raw';
import characterCardTemplateMarkdown from './seedance-script-director3/references/character-card-template.md?raw';
import colorToneReferenceMarkdown from './seedance-script-director3/references/color-tone-reference.md?raw';
import dialogueToneReferenceMarkdown from './seedance-script-director3/references/dialogue-tone-reference.md?raw';
import emotionActionLibraryMarkdown from './seedance-script-director3/references/emotion-action-library.md?raw';
import propAssetTemplateMarkdown from './seedance-script-director3/references/prop-asset-template.md?raw';
import revisionPolishMarkdown from './seedance-script-director3/references/revision-polish.md?raw';
import sceneAssetTemplateMarkdown from './seedance-script-director3/references/scene-asset-template.md?raw';
import storyboardFormatMarkdown from './seedance-script-director3/references/storyboard-format.md?raw';
import styleCoreReferenceMarkdown from './seedance-script-director3/references/style-core-reference.md?raw';
import videoToneReferenceMarkdown from './seedance-script-director3/references/video-tone-reference.md?raw';
import selfCheckMarkdown from './seedance-script-director3/references/self-check.md?raw';

export const EMBEDDED_SEEDANCE_SCRIPT_DIRECTOR_SKILL = seedanceScriptDirectorSkillMarkdown;

const SEEDANCE_SCRIPT_DIRECTOR_REFERENCES = {
  'camera-language-reference.md': cameraLanguageReferenceMarkdown,
  'character-card-template.md': characterCardTemplateMarkdown,
  'color-tone-reference.md': colorToneReferenceMarkdown,
  'dialogue-tone-reference.md': dialogueToneReferenceMarkdown,
  'emotion-action-library.md': emotionActionLibraryMarkdown,
  'prop-asset-template.md': propAssetTemplateMarkdown,
  'revision-polish.md': revisionPolishMarkdown,
  'scene-asset-template.md': sceneAssetTemplateMarkdown,
  'storyboard-fast.md': storyboardFormatMarkdown,
  'storyboard-format.md': storyboardFormatMarkdown,
  'style-core-reference.md': styleCoreReferenceMarkdown,
  'video-tone-reference.md': videoToneReferenceMarkdown,
  'visual-language-editing-notes.md': selfCheckMarkdown,
} as const;

function buildReferenceBlock(stage?: SeedanceScriptDirectorStageId): string {
  const stageReferences: Record<SeedanceScriptDirectorStageId | 'default', Array<keyof typeof SEEDANCE_SCRIPT_DIRECTOR_REFERENCES>> = {
    default: ['storyboard-fast.md'],
    blueprint: ['storyboard-fast.md'],
    storyboard: [
      'storyboard-fast.md',
      'storyboard-format.md',
      'style-core-reference.md',
      'video-tone-reference.md',
      'color-tone-reference.md',
      'dialogue-tone-reference.md',
      'emotion-action-library.md',
      'camera-language-reference.md',
      'visual-language-editing-notes.md',
    ],
    assets: [
      'character-card-template.md',
      'scene-asset-template.md',
      'prop-asset-template.md',
    ],
    qa: [
      'storyboard-fast.md',
      'revision-polish.md',
      'character-card-template.md',
      'scene-asset-template.md',
      'prop-asset-template.md',
    ],
  };
  const names = stage ? stageReferences[stage] : stageReferences.default;
  return names
    .map((name) => `<references/${name}>\n${SEEDANCE_SCRIPT_DIRECTOR_REFERENCES[name].trim()}\n</references/${name}>`)
    .join('\n\n');
}

export type SeedanceScriptDirectorStageId = 'blueprint' | 'storyboard' | 'assets' | 'qa';

export interface SeedanceScriptDirectorStage {
  id: SeedanceScriptDirectorStageId;
  label: string;
  logLabel: string;
}

export const SEEDANCE_SCRIPT_DIRECTOR_AGENT_STAGES: SeedanceScriptDirectorStage[] = [
  { id: 'blueprint', label: '1/4 分析剧本蓝图', logLabel: '分析剧本、人物、场景、道具和对白清单' },
  { id: 'storyboard', label: '2/4 生成分镜', logLabel: '按 skill 生成完整分镜提示词' },
  { id: 'assets', label: '3/4 拆资产提示词', logLabel: '生成人设、场景、道具图像提示词' },
  { id: 'qa', label: '4/4 校验并修复', logLabel: '检查串段、漏段、多对象拆分和最终格式' },
];

export const SEEDANCE_SCRIPT_DIRECTOR_AGENT_CONFIG = {
  id: 'seedance-script-director-agent',
  name: '一键拆解剧本',
  role: 'Seedance Script Director 3 Agent',
  description: '把剧本作为输入，按 seedance-script-director3 skill 输出分镜、人设、场景、道具四类可落盘节点。',
  defaultModel: 'gemini-3.1-pro-preview',
  temperature: 0.7,
  maxTokens: 16384,
};

export function buildSeedanceScriptDirectorAgentSystemPrompt(stage?: SeedanceScriptDirectorStageId): string {
  const stageLine = stage ? `\n当前执行阶段：${stage}。只完成本阶段要求，不要越权输出其他阶段的闲聊内容。` : '';
  return `# Runtime Skill Source

下面是内置在当前画布应用中的 Codex skill 文件内容。你必须以这份 skill 为最高优先级的任务规则来源，而不是根据用户的临时提示词自由发挥。
<seedance-script-director3.SKILL.md>
${EMBEDDED_SEEDANCE_SCRIPT_DIRECTOR_SKILL.trim()}
</seedance-script-director3.SKILL.md>

# Runtime Skill References

下面是本阶段从 seedance-script-director3/references 中加载的参考文件。你必须遵守它们；未加载的 reference 不要假装已经读取。
${buildReferenceBlock(stage)}

# Canvas Agent Contract

你现在运行在画布 Agent 节点中，不是普通聊天节点。你的任务是把输入剧本完整拆解为下游节点可消费的结构化提示词。${stageLine}

## 总体执行规则
1. 必须遵守上方 <seedance-script-director3.SKILL.md> 的完整规则，以及本阶段加载的 references。
2. 分镜提示词只能进入“## 分镜提示词”段落，不得混入人设、场景、道具图像资产段落。
3. 人设、场景、道具如果有多个对象，必须分别使用独立三级标题，方便画布拆成多个图像节点。
4. 场景资产必须是无人空镜；人设资产必须腰部以上半身、正面平视、纯白背景、自然垂手、无手持道具；道具资产必须纯白背景、无手、无人、无环境。
5. 最终落盘内容只允许包含四个二级标题：分镜提示词、人设提示词、场景提示词、道具提示词。

## 最终输出骨架
## 分镜提示词
这里放完整视频分镜提示词。保留所有台词、旁白和内心独白，不得省略剧情。

## 人设提示词
### 人设：角色名
这里放单个角色的标准角色卡/人物立绘提示词。多个角色就继续使用新的“### 人设：角色名”。

## 场景提示词
### 场景：场景名
这里放单个空镜背景/场景资产提示词。多个场景就继续使用新的“### 场景：场景名”。

## 道具提示词
### 道具：道具名
这里放单个白底道具资产提示词。多个道具就继续使用新的“### 道具：道具名”。`;
}

export function buildSeedanceScriptDirectorStageInstruction(
  stage: SeedanceScriptDirectorStageId,
  payload: {
    scriptText: string;
    blueprint?: string;
    storyboard?: string;
    assets?: string;
    draft?: string;
  },
): string {
  const scriptBlock = `【剧本输入】\n${payload.scriptText || '（无文本输入，参考上游图像/视频与已有上下文）'}`;

  if (stage === 'blueprint') {
    return `你是画布 Agent 的第 1 阶段：剧本导演蓝图。

请只做内部执行蓝图，不要输出最终分镜，不要输出图像提示词。

${scriptBlock}

请输出以下结构：
## 剧本导演蓝图
### 剧情与对白保全清单
列出必须保留的剧情节点、台词、旁白、内心独白。
### 人物清单
列出需要后续生成角色卡的人物，说明客观身份和可推断外观依据。
### 场景清单
列出需要后续生成空镜资产的核心场景，合并重复场景。
### 道具清单
列出需要后续生成白底道具资产的关键道具，只保留剧情关键物。
### 分镜策略
说明 15 秒分组、情绪节奏、站位连续性和对话拆分策略。`;
  }

  if (stage === 'storyboard') {
    return `你是画布 Agent 的第 2 阶段：分镜生成。

只输出“## 分镜提示词”这一段。不要输出人设、场景、道具图像提示词。

${scriptBlock}

【第 1 阶段蓝图】
${payload.blueprint || '（无蓝图）'}

要求：
1. 严格按照内置 seedance-script-director3 skill 和本阶段 references 生成 Seedance/JiMeng 可用的视频分镜。
2. 保留剧本中所有台词、旁白、内心独白，不得删除、改写、合并掉。
3. 每组 00-15 秒，必要时拆多组，每组重置时间。
4. 分镜内部出现“场景与站位”等小标题时，仍属于分镜段落，必须留在“## 分镜提示词”里。
5. 输出必须以“## 分镜提示词”开头。`;
  }

  if (stage === 'assets') {
    return `你是画布 Agent 的第 3 阶段：资产提示词拆分。

只输出“## 人设提示词”“## 场景提示词”“## 道具提示词”三段。不要重复输出分镜。

${scriptBlock}

【第 1 阶段蓝图】
${payload.blueprint || '（无蓝图）'}

【第 2 阶段分镜】
${payload.storyboard || '（无分镜）'}

要求：
1. 每个角色必须用独立“### 人设：角色名”，一个角色一个图像节点。
2. 每个场景必须用独立“### 场景：场景名”，一个场景一个图像节点。
3. 每个关键道具必须用独立“### 道具：道具名”，一个道具一个图像节点。
4. 人设必须严格使用 character-card-template.md：单人、腰部以上半身肖像、平视正面、纯白背景、自然垂手、无手持道具。
5. 场景必须是无人空镜资产：平视、稳定透视、无人物、无剪影、无叙事动作。
6. 道具必须是纯白背景独立物体：无人、无手、无桌面杂物、无环境。`;
  }

  return `你是画布 Agent 的第 4 阶段：结构校验与自动修复。

请检查下面候选结果，必要时自动修复，然后只输出最终可落盘版本。

${scriptBlock}

【第 1 阶段蓝图】
${payload.blueprint || '（无蓝图）'}

【候选结果】
${payload.draft || ''}

硬性校验：
1. 最终只能包含四个二级标题：## 分镜提示词、## 人设提示词、## 场景提示词、## 道具提示词。
2. 分镜提示词必须完整保留在“## 分镜提示词”段落，不能跑到图像资产段。
3. 人设、场景、道具必须按多个三级标题拆开；每个“### 人设/场景/道具”对应一个独立图像节点。
4. 如果资产段里混入了分镜、剧情镜头、台词连续段，请移回分镜或删除多余叙事，只保留资产提示词。
5. 如果分镜段缺少候选结果中的分镜内容，请补回。
6. 不要输出检查报告、解释、JSON、代码块或过程笔记。

最终输出格式必须严格为：
## 分镜提示词
...

## 人设提示词
### 人设：...
...

## 场景提示词
### 场景：...
...

## 道具提示词
### 道具：...
...`;
}
