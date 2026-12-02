import { unzipSync } from 'fflate';

export type AgentSkillMarkdown = { path: string; content: string };
export type AgentSkillImport = { name: string; files: AgentSkillMarkdown[] };

const MAX_PACKAGE_BYTES = 1024 * 1024;
const MAX_ARCHIVE_BYTES = 20 * 1024 * 1024;
const MAX_MARKDOWN_FILES = 100;

function readMarkdown(bytes: Uint8Array, path: string): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error(`无法读取 ${path}，请将 Markdown 保存为 UTF-8。`);
  }
}

function markdownPath(rawPath: string): string | null {
  const path = rawPath.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
  if (!/\.md$/i.test(path)) return null;
  const parts = path.split('/');
  if (parts.some((part) => part === '__MACOSX' || part === '.git' || part.startsWith('._'))) return null;
  if (path.length > 400 || /[:\u0000-\u001f]/.test(path) || parts.some((part) => !part || part === '.' || part === '..')) {
    throw new Error(`技能包里有无效路径：${rawPath}`);
  }
  return path;
}

function skillRoot(paths: string[], name: string) {
  const entries = paths.filter((path) => /(?:^|\/)skill\.md$/i.test(path));
  if (!entries.length) throw new Error('找不到 SKILL.md，请选择技能文件夹或包含 SKILL.md 的压缩包。');
  const depth = Math.min(...entries.map((path) => path.split('/').length));
  const mainFiles = entries.filter((path) => path.split('/').length === depth);
  if (mainFiles.length !== 1) throw new Error('发现多个技能入口，请一次导入一个技能。');
  const main = mainFiles[0];
  const prefix = main.slice(0, main.lastIndexOf('/') + 1);
  const sourceFiles = paths.filter((path) => path.startsWith(prefix));
  if (sourceFiles.length > MAX_MARKDOWN_FILES) throw new Error('每个技能包最多导入 100 个 Markdown 文件。');
  return { name: prefix.slice(0, -1).split('/').at(-1) || name, main, prefix, sourceFiles };
}

function checkSize(bytes: number) {
  if (bytes > MAX_PACKAGE_BYTES) throw new Error('技能包的 Markdown 文本总大小不能超过 1 MB。');
}

function packageMarkdown(root: ReturnType<typeof skillRoot>, read: (path: string) => Promise<string>): Promise<AgentSkillImport> {
  return Promise.all(root.sourceFiles.map(async (path) => ({
    path: path === root.main ? 'SKILL.md' : path.slice(root.prefix.length),
    content: await read(path),
  }))).then((files) => ({ name: root.name, files }));
}

async function readFolder(files: File[]): Promise<AgentSkillImport> {
  const byPath = new Map<string, File>();
  for (const file of files) {
    const path = markdownPath(file.webkitRelativePath || file.name);
    if (!path) continue;
    if (byPath.has(path)) throw new Error(`技能包含有重复路径：${path}`);
    byPath.set(path, file);
  }
  const root = skillRoot([...byPath.keys()], '自定义技能');
  checkSize(root.sourceFiles.reduce((sum, path) => sum + byPath.get(path)!.size, 0));
  return packageMarkdown(root, async (path) => readMarkdown(new Uint8Array(await byPath.get(path)!.arrayBuffer()), path));
}

async function readArchive(file: File): Promise<AgentSkillImport> {
  if (file.size > MAX_ARCHIVE_BYTES) throw new Error('技能压缩包不能超过 20 MB。');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const entries = new Map<string, { name: string; size: number }>();
  try {
    unzipSync(bytes, { filter: (entry) => {
      const path = markdownPath(entry.name);
      if (path) {
        if (entries.has(path)) throw new Error(`技能包含有重复路径：${path}`);
        entries.set(path, { name: entry.name, size: entry.originalSize });
      }
      return false;
    } });
  } catch (error) {
    const message = error instanceof Error && error.message;
    throw new Error(`无法读取 ZIP 技能包${message ? `：${message}` : ''}`);
  }
  const root = skillRoot([...entries.keys()], file.name.replace(/\.[^.]+$/, ''));
  checkSize(root.sourceFiles.reduce((sum, path) => sum + entries.get(path)!.size, 0));
  const selected = new Set(root.sourceFiles.map((path) => entries.get(path)!.name));
  let unpacked: ReturnType<typeof unzipSync>;
  try {
    unpacked = unzipSync(bytes, { filter: (entry) => selected.has(entry.name) });
  } catch {
    throw new Error('ZIP 解压失败，请使用标准 ZIP 压缩方式。');
  }
  checkSize(Object.values(unpacked).reduce((sum, content) => sum + content.length, 0));
  return packageMarkdown(root, async (path) => readMarkdown(unpacked[entries.get(path)!.name], path));
}

export async function readAgentSkillImport(files: File[], selection: 'file' | 'folder'): Promise<AgentSkillImport> {
  if (!files.length) throw new Error('请选择要导入的技能。');
  if (selection === 'folder') return readFolder(files);
  const [file] = files;
  if (/\.(zip|skill)$/i.test(file.name)) return readArchive(file);
  if (!/\.md$/i.test(file.name)) throw new Error('请选择 Markdown 文件、ZIP 或 ZIP 格式的 .skill 文件。');
  checkSize(file.size);
  return {
    name: file.name.replace(/\.md$/i, ''),
    files: [{ path: 'SKILL.md', content: readMarkdown(new Uint8Array(await file.arrayBuffer()), file.name) }],
  };
}
