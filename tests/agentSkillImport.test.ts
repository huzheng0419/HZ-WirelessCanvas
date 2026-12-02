import assert from 'node:assert/strict';
import test from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { readAgentSkillImport } from '../src/skills/agentSkillImport.ts';

function folderFile(path: string, content: string): File {
  const file = new File([content], path.split('/').at(-1)!);
  Object.defineProperty(file, 'webkitRelativePath', { value: path });
  return file;
}

function zipFile(name: string, entries: Record<string, string>): File {
  const bytes = zipSync(Object.fromEntries(Object.entries(entries).map(([path, text]) => [path, strToU8(text)])));
  return new File([new Uint8Array(bytes)], name);
}

test('imports standalone Markdown under the canonical skill entry', async () => {
  const skill = await readAgentSkillImport([new File(['\uFEFF# 我的技能'], 'my-notes.md')], 'file');
  assert.deepEqual(skill, { name: 'my-notes', files: [{ path: 'SKILL.md', content: '# 我的技能' }] });
});

test('imports a selected skill directory with its Markdown references', async () => {
  const skill = await readAgentSkillImport([
    folderFile('collection/portrait/skill.md', '# Portrait'),
    folderFile('collection/portrait/references/examples.md', 'Examples'),
    folderFile('collection/portrait/scripts/run.js', 'executable contents'),
    folderFile('collection/README.md', 'outside the chosen skill'),
  ], 'folder');
  assert.deepEqual(skill, {
    name: 'portrait',
    files: [{ path: 'SKILL.md', content: '# Portrait' }, { path: 'references/examples.md', content: 'Examples' }],
  });
});

test('accepts nested ZIP and ZIP-based .skill packages', async () => {
  const entries = { './folder/SKILL.md': '# Skill', 'folder/references/风格.md': '内容', '__MACOSX/._SKILL.md': 'ignored' };
  for (const extension of ['zip', 'skill']) {
    const skill = await readAgentSkillImport([zipFile(`example.${extension}`, entries)], 'file');
    assert.deepEqual(skill.files, [
      { path: 'SKILL.md', content: '# Skill' },
      { path: 'references/风格.md', content: '内容' },
    ]);
  }
});

test('rejects invalid archives, ambiguous packages and paths outside the package', async () => {
  await assert.rejects(readAgentSkillImport([new File(['not a zip'], 'broken.zip')], 'file'), /无法读取 ZIP/);
  await assert.rejects(readAgentSkillImport([zipFile('none.zip', { 'README.md': 'no skill' })], 'file'), /找不到 SKILL\.md/);
  await assert.rejects(readAgentSkillImport([zipFile('many.zip', { 'one/SKILL.md': 'a', 'two/SKILL.md': 'b' })], 'file'), /多个技能入口/);
  await assert.rejects(readAgentSkillImport([zipFile('invalid.zip', { 'SKILL.md': 'ok', '../unrelated.md': 'outside' })], 'file'), /无效路径/);
});

test('checks ZIP expansion sizes before loading reference texts', async () => {
  const file = zipFile('large.zip', { 'SKILL.md': '# Skill', 'references/long.md': 'x'.repeat(1024 * 1024) });
  await assert.rejects(readAgentSkillImport([file], 'file'), /1 MB/);
});
