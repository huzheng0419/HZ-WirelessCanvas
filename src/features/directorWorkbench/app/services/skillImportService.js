/**
 * Skill 文件导入解析（05 Prompt 优化）
 *
 * 参考 D:\网页\网页 的 skill-import.ts / skill-zip.ts：
 * - 纯文本：.md / .txt / .markdown / .skill（frontmatter + 正文）
 * - JSON：单对象或 { skills: [] } / { data: [] }，支持内联 references
 * - ZIP：fflate 解压，自动找 SKILL.md/README.md 主文件 + references 文本参考
 *
 * 本模块不依赖任何浏览器 store / React，可在 Node 下直接单测。
 */

import { unzipSync, strFromU8 } from "fflate";

export const MAX_SKILL_BYTES = 5 * 1024 * 1024; // 单个 Skill 总大小上限 5MB
const TEXT_FILE_PATTERN = /\.(md|txt|markdown|json|yaml|yml)$/i;
const SKILL_MAIN_FILENAMES = ["skill.md", "readme.md"];

/** 解析 SKILL.md 风格 frontmatter（YAML 子集） */
export function parseFrontmatter(content) {
  const text = String(content || "");
  const match = text.match(/^---\s*\n([\s\S]*?)\n---\s*\n?/);
  if (!match) return { data: {}, body: text };
  const data = {};
  for (const line of match[1].split("\n")) {
    const m = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    let val = m[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    data[m[1].toLowerCase()] = val;
  }
  return { data, body: text.slice(match[0].length) };
}

function extractDescription(body) {
  let firstPara = "";
  for (const rawLine of String(body || "").split("\n")) {
    const line = rawLine.trim();
    if (!line) {
      if (firstPara) break;
      continue;
    }
    if (line.startsWith("#") || line.startsWith(">") || line.startsWith("-") || line.startsWith("*") || line.startsWith("```")) continue;
    firstPara += (firstPara ? " " : "") + line;
    if (firstPara.length > 120) break;
  }
  return firstPara.slice(0, 100);
}

function makeSkillFromParts({ name, description, systemPrompt, icon, welcomeMessage, references }) {
  if (!String(systemPrompt || "").trim()) return null;
  return {
    name: String(name || "未命名 Skill").trim() || "未命名 Skill",
    description: String(description || "").trim(),
    systemPrompt: String(systemPrompt),
    icon: icon || undefined,
    welcomeMessage: welcomeMessage || undefined,
    references: Array.isArray(references) && references.length ? references : undefined,
  };
}

function normalizeTextReferences(references) {
  return references
    .filter((ref) => ref && ref.type !== "image" && typeof ref.content === "string")
    .map((ref) => ({ name: String(ref.name || "reference").replace(/\\/g, "/"), type: "text", content: String(ref.content) }));
}

function parseSingleJson(item, fallbackName) {
  if (!item || typeof item !== "object") return null;
  const systemPrompt =
    (typeof item.systemPrompt === "string" && item.systemPrompt)
    || (typeof item.system_prompt === "string" && item.system_prompt)
    || (typeof item.prompt === "string" && item.prompt)
    || (typeof item.content === "string" && item.content)
    || "";
  if (!systemPrompt) return null;
  return makeSkillFromParts({
    name: (typeof item.name === "string" && item.name) || (typeof item.title === "string" && item.title) || fallbackName,
    description: (typeof item.description === "string" && item.description)
      || (typeof item.summary === "string" && item.summary) || "",
    systemPrompt,
    icon: typeof item.icon === "string" ? item.icon : undefined,
    welcomeMessage: typeof item.welcomeMessage === "string" ? item.welcomeMessage
      : (typeof item.welcome === "string" ? item.welcome : undefined),
    references: Array.isArray(item.references) ? normalizeTextReferences(item.references) : undefined,
  });
}

async function parsePlainFile(file) {
  const fallbackName = file.name.replace(/\.(md|txt|json|skill|markdown)$/i, "");
  const text = await file.text();

  if (/\.json$|\.skill$/i.test(file.name)) {
    try {
      const data = JSON.parse(text);
      const list = Array.isArray(data?.skills) ? data.skills : (Array.isArray(data?.data) ? data.data : null);
      if (list) {
        const parsed = list.map((item) => parseSingleJson(item, fallbackName)).filter(Boolean);
        if (parsed.length) return parsed;
      }
      const single = parseSingleJson(data, fallbackName);
      if (single) return [single];
    } catch {
      // JSON 解析失败则降级为纯文本
    }
  }

  const { data: fm, body } = parseFrontmatter(text);
  return [makeSkillFromParts({
    name: fm.name || fm.title || fallbackName,
    description: fm.description || fm.summary || extractDescription(body),
    systemPrompt: body.trim() || text.trim(),
    icon: fm.icon,
    welcomeMessage: fm.welcome || fm.welcomeMessage,
  })].filter(Boolean);
}

function isJunkPath(path) {
  const normalized = String(path || "").replace(/\\/g, "/");
  if (normalized.includes("__MACOSX") || normalized.includes(".DS_Store") || normalized.includes("Thumbs.db")) return true;
  return normalized.split("/").some((part) => part.startsWith(".") && part !== "." && part !== "..");
}

function depthOf(path) {
  return String(path || "").replace(/\\/g, "/").split("/").filter(Boolean).length - 1;
}

/** 解析 ZIP Skill 包：自动找 SKILL.md/README.md 主文件 + references 文本参考 */
async function parseZipFile(file) {
  const buffer = new Uint8Array(await file.arrayBuffer());
  let entries;
  try {
    entries = unzipSync(buffer);
  } catch (error) {
    throw new Error(`ZIP 解析失败：${error instanceof Error ? error.message : String(error)}`);
  }

  const files = Object.entries(entries)
    .map(([path, data]) => ({ path: path.replace(/\\/g, "/"), data }))
    .filter(({ path }) => path && !path.endsWith("/") && !isJunkPath(path));

  if (!files.length) throw new Error("压缩包内没有可用文件");

  const mainCandidates = files
    .filter(({ path }) => depthOf(path) <= 3 && SKILL_MAIN_FILENAMES.includes((path.split("/").pop() || "").toLowerCase()))
    .sort((a, b) => depthOf(a.path) - depthOf(b.path));
  let mainFile = mainCandidates.find(({ path }) => /(^|\/)skill\.md$/i.test(path)) || mainCandidates[0];

  // 没有标准主文件时，自动取最浅层的 markdown，避免卡住用户
  if (!mainFile) {
    mainFile = files
      .filter(({ path }) => depthOf(path) <= 3 && /\.md$/i.test(path))
      .sort((a, b) => depthOf(a.path) - depthOf(b.path))[0];
  }
  if (!mainFile) throw new Error("ZIP 包中未找到 SKILL.md / README.md 主文件");

  const mainText = strFromU8(mainFile.data);
  const { data: fm, body } = parseFrontmatter(mainText);
  const skillDir = mainFile.path.includes("/") ? mainFile.path.slice(0, mainFile.path.lastIndexOf("/") + 1) : "";
  const fallbackName = skillDir ? skillDir.split("/").filter(Boolean).pop() : file.name.replace(/\.zip$/i, "");

  const references = [];
  let totalBytes = new TextEncoder().encode(mainText).length;
  for (const item of files) {
    if (item.path === mainFile.path) continue;
    const relative = skillDir && item.path.startsWith(skillDir) ? item.path.slice(skillDir.length) : item.path;
    if (!relative || !TEXT_FILE_PATTERN.test(relative)) continue;
    if (!/(^|\/)(references|reference|assets|ref)\//i.test(relative)) continue;
    const content = strFromU8(item.data);
    totalBytes += new TextEncoder().encode(content).length;
    references.push({ name: relative, type: "text", content });
  }
  if (totalBytes > MAX_SKILL_BYTES) {
    throw new Error(`Skill 包总大小超过 ${Math.round(MAX_SKILL_BYTES / 1024 / 1024)}MB 上限，请精简参考文件`);
  }

  const parsed = makeSkillFromParts({
    name: fm.name || fm.title || fallbackName,
    description: fm.description || fm.summary || extractDescription(body),
    systemPrompt: body.trim() || mainText.trim(),
    icon: fm.icon,
    welcomeMessage: fm.welcome || fm.welcomeMessage,
    references,
  });
  return parsed ? [parsed] : [];
}

/** 批量解析上传文件，返回 skills 与 errors（不抛整体异常） */
export async function parseSkillFiles(fileList) {
  const skills = [];
  const errors = [];
  for (const file of Array.from(fileList || [])) {
    try {
      const parsed = /\.zip$/i.test(file.name) ? await parseZipFile(file) : await parsePlainFile(file);
      skills.push(...parsed);
    } catch (error) {
      errors.push(`${file.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { skills, errors };
}

export default { parseFrontmatter, parseSkillFiles, MAX_SKILL_BYTES };
