export interface CinematicPromptPackage {
  direction: string;
  visualInterpretation: string;
  aestheticAnchor: string;
  completePrompt: string;
  negativePrompt: string;
  retouchPrompt: string;
  generationNotes: string;
  expectedResult: string;
  waitingForConfirmation: string;
  rawOutput: string;
}

const SECTIONS = [
  ['direction', ['Cinematic Direction', 'Direction', '电影感方向', '电影方向']],
  ['visualInterpretation', ['Visual Interpretation', 'Interpretation', '视觉解读', '画面解读']],
  ['aestheticAnchor', ['Aesthetic Anchor', 'Style Anchor', '美学锚点', '美学参考']],
  ['completePrompt', ['Complete Generation Prompt', 'Generation Prompt', 'Final Prompt', 'Prompt', '完整生成提示词', '完整提示词', '生成提示词']],
  ['negativePrompt', ['Negative Prompt', 'Negative Constraints', '负面提示词', '反向提示词']],
  ['retouchPrompt', ['Retouch / Edit Prompt', 'Retouch/Edit Prompt', 'Edit Prompt', '修图提示词', '编辑提示词']],
  ['generationNotes', ['Generation Notes', 'Notes', '生成备注', '生成说明']],
  ['expectedResult', ['实际效果预判', 'Expected Result', 'Expected Results', 'Result Prediction', '效果预判']],
  ['waitingForConfirmation', ['Waiting for Confirmation', 'Confirmation', '等待确认', '确认生成']],
] as const;

const SECTION_LABELS: Record<keyof Omit<CinematicPromptPackage, 'rawOutput'>, string> = {
  direction: 'Cinematic Direction',
  visualInterpretation: 'Visual Interpretation',
  aestheticAnchor: 'Aesthetic Anchor',
  completePrompt: 'Complete Generation Prompt',
  negativePrompt: 'Negative Prompt',
  retouchPrompt: 'Retouch / Edit Prompt',
  generationNotes: 'Generation Notes',
  expectedResult: '实际效果预判',
  waitingForConfirmation: 'Waiting for Confirmation',
};

function clean(value: string) {
  return value
    .replace(/^\s*[:：-]\s*/, '')
    .replace(/^\s*[-*+]\s+/, '')
    .replace(/^\s*\*\*|\*\*\s*$/g, '')
    .trim();
}

function stripCodeFence(content: string) {
  return String(content || '')
    .trim()
    .replace(/^```(?:text|markdown|json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sectionValue(output: string, aliases: readonly string[], allAliases: readonly string[]) {
  const headingPattern = aliases.map(escapeRegExp).join('|');
  const nextPattern = allAliases
    .filter((item) => !aliases.includes(item))
    .map(escapeRegExp)
    .join('|');
  const headingPrefix = String.raw`(?:^|\n)\s*(?:[-*+]\s+)?(?:#{1,6}\s*)?(?:\d+[.)]\s*)?(?:\*\*)?`;
  const headingSuffix = String.raw`(?:\*\*)?\s*(?:[:：-]|\n)`;
  const match = new RegExp(`${headingPrefix}(?:${headingPattern})${headingSuffix}([\\s\\S]*?)(?=${headingPrefix}(?:${nextPattern})${headingSuffix}|$)`, 'i').exec(output);
  return clean(match?.[1] || '');
}

function emptyValues(): Omit<CinematicPromptPackage, 'rawOutput'> {
  return {
    direction: '',
    visualInterpretation: '',
    aestheticAnchor: '',
    completePrompt: '',
    negativePrompt: '',
    retouchPrompt: '',
    generationNotes: '',
    expectedResult: '',
    waitingForConfirmation: '',
  };
}

function keyToken(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');
}

function parseJsonLikePackage(rawOutput: string): Partial<Omit<CinematicPromptPackage, 'rawOutput'>> {
  const jsonSource = rawOutput.match(/\{[\s\S]*\}/)?.[0] || rawOutput;
  try {
    const parsed = JSON.parse(jsonSource);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const entries = Object.entries(parsed as Record<string, unknown>).map(([key, value]) => [keyToken(key), value] as const);
    const findValue = (names: readonly string[]) => {
      const tokens = names.map(keyToken);
      const match = entries.find(([key]) => tokens.includes(key));
      return typeof match?.[1] === 'string' ? clean(match[1]) : '';
    };
    const values = emptyValues();
    for (const [key, aliases] of SECTIONS) {
      values[key] = findValue(aliases);
    }
    return values;
  } catch {
    return {};
  }
}

function hasEnoughPackageShape(values: Omit<CinematicPromptPackage, 'rawOutput'>) {
  const supportingSections = [
    values.direction,
    values.visualInterpretation,
    values.aestheticAnchor,
    values.negativePrompt,
    values.retouchPrompt,
    values.generationNotes,
    values.expectedResult,
    values.waitingForConfirmation,
  ].filter(Boolean).length;
  return !!values.completePrompt && supportingSections >= 2;
}

export function parseCinematicPromptPackage(content: string): CinematicPromptPackage | null {
  const rawOutput = stripCodeFence(content);
  if (!rawOutput) return null;
  const allAliases = SECTIONS.flatMap(([, aliases]) => aliases);
  const values = emptyValues();
  for (const [key, aliases] of SECTIONS) {
    values[key] = sectionValue(rawOutput, aliases, allAliases);
  }
  const jsonValues = parseJsonLikePackage(rawOutput);
  for (const key of Object.keys(values) as Array<keyof typeof values>) {
    values[key] ||= jsonValues[key] || '';
  }
  if (!values.waitingForConfirmation && hasEnoughPackageShape(values)) {
    values.waitingForConfirmation = 'Ready to generate with the Complete Generation Prompt.';
  }
  if (!hasEnoughPackageShape(values)) return null;
  return { ...values, rawOutput };
}

export function formatCinematicPromptPackage(promptPackage: CinematicPromptPackage) {
  return (Object.keys(SECTION_LABELS) as Array<keyof Omit<CinematicPromptPackage, 'rawOutput'>>)
    .map((key) => {
      const value = promptPackage[key];
      return value ? `${SECTION_LABELS[key]}\n${value}` : '';
    })
    .filter(Boolean)
    .join('\n\n');
}
