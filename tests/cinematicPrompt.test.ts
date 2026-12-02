import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatCinematicPromptPackage,
  parseCinematicPromptPackage,
} from '../src/utils/cinematicPrompt.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skillDir = path.join(root, 'public/skills/soul-cinema-prompt-director');

test('cinematic director Skill ships as a standalone Skill package', () => {
  const skill = fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8');
  const canvasContract = fs.readFileSync(path.join(skillDir, 'agents/canvas.md'), 'utf8');
  assert.match(skill, /^---\nname: soul-cinema-prompt-director\n/);
  assert.match(skill, /Film Aesthetic Composition Layer/);
  assert.match(skill, /Reference \/ Image-to-Image Identity Lock/);
  assert.match(skill, /Prompt Density/);
  assert.match(skill, /Subtraction Pass/);
  assert.match(canvasContract, /Canvas Agent Execution Contract/);
  assert.match(canvasContract, /The user's 电影感 button click is explicit confirmation/);
});

test('cinematic director agent loads the Skill files at runtime', () => {
  const source = fs.readFileSync(path.join(root, 'src/agents/cinematicDirectorAgent.ts'), 'utf8');
  assert.match(source, /SOUL_CINEMA_SKILL_ID = 'soul-cinema-prompt-director'/);
  assert.match(source, /readSkillFile\('SKILL\.md'\)/);
  assert.match(source, /readSkillFile\('agents\/canvas\.md'\)/);
  assert.match(source, /await generateLlm\(\{\s*model:\s*candidate\.model/s);
  assert.equal(fs.existsSync(path.join(root, 'src/agents/soulCinemaPromptDirectorAgent.ts')), false);
});

test('Image V4 cinematic button delegates to the director agent', () => {
  const source = fs.readFileSync(path.join(root, 'src/components/nodes/ImageV4Node.tsx'), 'utf8');
  assert.doesNotMatch(source, /generateExternalLlm/);
  assert.doesNotMatch(source, /CINEMATIC_DIRECTOR_SYSTEM_PROMPT/);
  assert.match(source, /await runCinematicDirectorAgent\(\{/);
  const handler = source.slice(source.indexOf('const handleCinematicGenerate'), source.indexOf('const pollRhTask'));
  assert.doesNotMatch(handler, /buildFinalPrompt|promptMentions\b(?!: \[\])|sourcePrompt/);
  assert.match(handler, /const images = \[\.\.\.new Set\(\[previewImage, \.\.\.orderedImages\.map/);
});
test('cinematic director accepts the Skill default output format', () => {
  const promptPackage = parseCinematicPromptPackage(`Cinematic Direction
Rain-night location still

Visual Interpretation
A solitary cyclist stops by a neon shop.

Aesthetic Anchor
Neo-noir street realism

Complete Generation Prompt
Live-action film still of a solitary cyclist at night.

Negative Prompt
fake HDR, glossy AI look

Retouch / Edit Prompt
Keep the scene grounded.

Generation Notes
Use the shop sign as the motivated key light.

实际效果预判
The cyclist remains the primary focus.

Waiting for Confirmation
Confirm to generate with Complete Generation Prompt.`);

  assert.ok(promptPackage);
  assert.match(formatCinematicPromptPackage(promptPackage), /Waiting for Confirmation/);
  assert.equal(promptPackage.aestheticAnchor, 'Neo-noir street realism');
});

test('cinematic director rejects output without confirmation gate', () => {
  const promptPackage = parseCinematicPromptPackage('Complete Generation Prompt\nA cinematic image.');
  assert.equal(promptPackage, null);
});

test('cinematic director accepts numbered markdown headings from stricter models', () => {
  const promptPackage = parseCinematicPromptPackage(`### 1. **Cinematic Direction:**
Rain-night location still

### 2. **Visual Interpretation:**
A solitary cyclist stops by a neon shop.

### 3. **Complete Generation Prompt:**
Live-action film still of a solitary cyclist at night.

### 4. **Negative Prompt:**
fake HDR, glossy AI look

### 5. **Generation Notes:**
Use the shop sign as the motivated key light.`);

  assert.ok(promptPackage);
  assert.equal(promptPackage.completePrompt, 'Live-action film still of a solitary cyclist at night.');
  assert.equal(promptPackage.waitingForConfirmation, 'Ready to generate with the Complete Generation Prompt.');
  assert.match(formatCinematicPromptPackage(promptPackage), /Waiting for Confirmation/);
});

test('cinematic director accepts json package output', () => {
  const promptPackage = parseCinematicPromptPackage(JSON.stringify({
    cinematicDirection: 'Natural-light editorial portrait',
    completeGenerationPrompt: 'Live-action cinematic portrait with soft window light.',
    negativePrompt: 'plastic skin, fake HDR',
    generationNotes: 'Primary focus is the face.',
  }));

  assert.ok(promptPackage);
  assert.equal(promptPackage.direction, 'Natural-light editorial portrait');
  assert.equal(promptPackage.negativePrompt, 'plastic skin, fake HDR');
});
