const SUPPORTED_EXTENSIONS = new Set(["txt", "md", "markdown", "json", "fountain", "fdx", "srt", "docx", "doc"]);
const MAX_SCRIPT_BYTES = 5 * 1024 * 1024;

// ==================== Word (.docx) 解析 ====================
// .docx 本质是一个 ZIP 容器，正文存放在 word/document.xml。
// 为不引入额外依赖（离线 / Electron / 浏览器环境均可用）：
//  1. 手写 ZIP 中央目录解析，定位 word/document.xml 的压缩数据；
//  2. 用浏览器 / Node 内置的 DecompressionStream("deflate-raw") 解压；
//  3. 按 <w:p> 段落拆分 XML，提取每段的 <w:t> 文本（含 <w:tab> <w:br>）。
// 兼容“其实是 docx 但后缀名写成 .doc”的情况（按 ZIP 魔数识别）。
const ZIP_EOCD_SIG = 0x06054b50;
const ZIP_CENTRAL_SIG = 0x02014b50;
const ZIP_LOCAL_SIG = 0x04034b50;

function readU16(view, offset) {
  return view.getUint16(offset, true);
}

function readU32(view, offset) {
  return view.getUint32(offset, true);
}

// 从文件末尾向上扫描 End Of Central Directory 记录
function findZipEocd(view) {
  const min = Math.max(0, view.byteLength - 65557);
  for (let i = view.byteLength - 22; i >= min; i--) {
    if (readU32(view, i) === ZIP_EOCD_SIG) {
      const commentLen = readU16(view, i + 20);
      if (i + 22 + commentLen === view.byteLength) return i;
    }
  }
  return -1;
}

function parseZipCentralDirectory(view, eocdOffset) {
  const entryCount = readU16(view, eocdOffset + 10);
  const cdOffset = readU32(view, eocdOffset + 16);
  const entries = [];
  let offset = cdOffset;
  for (let i = 0; i < entryCount; i++) {
    if (offset + 46 > view.byteLength || readU32(view, offset) !== ZIP_CENTRAL_SIG) break;
    const flags = readU16(view, offset + 8);
    const method = readU16(view, offset + 10);
    const compressedSize = readU32(view, offset + 20);
    const nameLen = readU16(view, offset + 28);
    const extraLen = readU16(view, offset + 30);
    const commentLen = readU16(view, offset + 32);
    const localOffset = readU32(view, offset + 42);
    const nameBytes = new Uint8Array(view.buffer, view.byteOffset + offset + 46, nameLen);
    const name = new TextDecoder().decode(nameBytes);
    entries.push({ name, flags, method, compressedSize, localOffset });
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function inflateDeflateRaw(bytes) {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("当前环境不支持解压 Word 文档，请将剧本另存为 TXT 或 Markdown 后再导入");
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

// 读取 .docx 中的 word/document.xml 原始 XML
async function readDocxXml(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  const eocd = findZipEocd(view);
  if (eocd < 0) throw new Error("不是有效的 Word (.docx) 文件：缺少 ZIP 目录");
  const entries = parseZipCentralDirectory(view, eocd);
  const docEntry = entries.find((entry) => entry.name === "word/document.xml")
    || entries.find((entry) => /^word\/document[^/]*\.xml$/i.test(entry.name));
  if (!docEntry) throw new Error("该 Word 文件不包含正文（word/document.xml），无法解析");
  if (docEntry.flags & 0x1) throw new Error("不支持加密的 Word 文档，请先取消文档加密后再导入");
  if (readU32(view, docEntry.localOffset) !== ZIP_LOCAL_SIG) throw new Error("Word 文档结构异常，无法解析");

  const nameLen = readU16(view, docEntry.localOffset + 26);
  const extraLen = readU16(view, docEntry.localOffset + 28);
  const dataStart = docEntry.localOffset + 30 + nameLen + extraLen;
  const compressed = new Uint8Array(arrayBuffer, dataStart, docEntry.compressedSize);

  let xmlBytes;
  if (docEntry.method === 0) {
    xmlBytes = compressed; // 未压缩存储
  } else if (docEntry.method === 8) {
    xmlBytes = await inflateDeflateRaw(compressed);
  } else {
    throw new Error(`不支持的 Word 压缩方式（method=${docEntry.method}）`);
  }
  return new TextDecoder("utf-8").decode(xmlBytes);
}

// 按 <w:p> 段落拆分正文 XML（w:p 在 OOXML 中不会自嵌套，但文本框内可能嵌套，
// 因此用深度计数扫描，避免正则贪婪匹配截断）
function splitDocxParagraphs(body) {
  const paragraphs = [];
  let depth = 0;
  let start = -1;
  let i = 0;
  const len = body.length;
  while (i < len) {
    const lt = body.indexOf("<", i);
    if (lt === -1) break;
    const gt = body.indexOf(">", lt);
    if (gt === -1) break;
    const tag = body.slice(lt, gt + 1);
    if (/^<w:p[\s>]/.test(tag)) {
      if (depth === 0) start = lt;
      depth += 1;
    } else if (/^<\/w:p>/.test(tag)) {
      depth -= 1;
      if (depth === 0 && start !== -1) {
        paragraphs.push(body.slice(start, gt + 1));
        start = -1;
      }
    }
    i = gt + 1;
  }
  return paragraphs;
}

// 提取单个 <w:p> 段落的纯文本
function docxParagraphText(paragraphXml) {
  return paragraphXml
    .replace(/<w:instrText\b[^>]*>[\s\S]*?<\/w:instrText>/gi, "")   // 域指令代码
    .replace(/<w:fldChar\b[^>]*\/?>/gi, "")                          // 域开始/结束标记
    .replace(/<w:tab\b[^>]*\/?>/gi, "\t")                            // 制表符
    .replace(/<w:br\b[^>]*\/?>/gi, "\n")                             // 软换行
    .replace(/<w:cr\b[^>]*\/?>/gi, "\n")                             // 回车
    .replace(/<[^>]+>/g, "")                                          // 去掉其余标签（w:t 文本自带空白）
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\u00A0/g, " ")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

async function docxToText(arrayBuffer) {
  let xml = await readDocxXml(arrayBuffer);
  xml = xml.replace(/<!--[\s\S]*?-->/g, ""); // 先去掉注释，避免干扰段落扫描
  const bodyMatch = xml.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/i);
  const body = bodyMatch ? bodyMatch[1] : xml;
  return splitDocxParagraphs(body)
    .map(docxParagraphText)
    .join("\n");
}

// 判断是否为 ZIP 容器（用于识别“后缀 .doc 实为 docx”的文件）
function isZipArchive(buffer) {
  if (!buffer || buffer.byteLength < 4) return false;
  const u8 = new Uint8Array(buffer, 0, 4);
  return u8[0] === 0x50 && u8[1] === 0x4b && u8[2] === 0x03 && u8[3] === 0x04;
}

function extensionOf(name = "") {
  return name.toLowerCase().split(".").pop() || "txt";
}

function stripXml(text) {
  return text
    .replace(/<Paragraph[^>]*>/gi, "\n")
    .replace(/<Text[^>]*>/gi, "")
    .replace(/<\/Text>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

// ==================== 场次拆解逻辑说明 ====================
//
// 1. 场景标题识别（主规则）
//    以下列任一格式的行作为新场次的起点：
//    - 中文场次号：第 1 场 / 第1幕 / 第一集
//    - 中文场景：场景 1 / 场景一
//    - 英文场景：SCENE 1
//    - 标准剧本格式：INT. / EXT. / INT./EXT. / EST.
//    - 中文景别：内景 / 外景 / 内外景
//
// 2. 地点与时间提取
//    从场景标题中进一步解析：
//    - 内/外景（INT/EXT/内景/外景）
//    - 地点（如：废弃影院、放映厅、公司会议室）
//    - 时间（如：日、夜、清晨、黄昏、DAY、NIGHT）
//    解析后写入 scene.intExt / scene.location / scene.time，用于卡片展示和后续资产提取。
//
// 3. 回退策略
//    若整篇剧本没有明显的场景标题，则按双空行（段落）切分，
//    并把每一块的第一行当作潜在标题；如果第一行仍不含地点/时间信息，则生成“场景 01/02/...”。
//
// 4. 对白提取
//    每场内识别“人名（情绪）：台词”或“人名：台词”格式的行，汇总为 scene.dialogue，
//    供角色与场景提取步骤使用。
//
// 5. 为什么这样拆？
//    场景切换、地点变化、时间变化是划分场次的三要素。
//    标题识别覆盖了明确的场景切换；地点/时间字段提取让系统能感知“同一地点不同时间”
//    这类隐性场次边界，也方便导演快速浏览拍摄计划。
// ==========================================================

const NUMBER_CN = "[\\d一二三四五六七八九十百千万]+";
const HEADING_PATTERNS = [
  `^第\\s*${NUMBER_CN}\\s*[场幕集]`,                       // 第1场 / 第 1 场 / 第一场
  `^场景\\s*${NUMBER_CN}`,                                // 场景1 / 场景 一
  `^场\\s*${NUMBER_CN}`,                                  // 场1 / 场 1 / 场一
  `^SCENE\\s*\\d+`,                                       // SCENE 1 / SCENE 01
  `^(?:INT|EXT|INT\\.?\\/EXT|EXT\\.?\\/INT|EST)[\\.\\s:：]`, // INT. / EXT.
  `^(?:内景|外景|内外景)[\\.\\s:：]`,                     // 内景 / 外景
  `^[\\[【（(]?\\s*场景\\s*${NUMBER_CN}\\s*[\\]】）)]?`,   // 【场景1】 / （场景一）
  `^(?:淡入|切入|切至|转场|叠化)\\s*[:：]?`,                // 淡入 / 切至 / 转场
  `^(?:FADE IN|CUT TO|DISSOLVE TO|FADE TO|SM CUT TO)\\s*[:：]?`, // 英文转场
];
const COMBINED_HEADING = new RegExp(HEADING_PATTERNS.join("|"), "i");
const TRANSITION_ONLY_HEADING = /^(?:淡入|切入|切至|转场|叠化|FADE IN|CUT TO|DISSOLVE TO|FADE TO|SM CUT TO)\s*[:：]?\s*$/i;

const TIME_WORDS = [
  "日", "夜", "白天", "晚上", "清晨", "早晨", "黄昏", "傍晚", "黎明", "拂晓",
  "午夜", "凌晨", "晌午", "午后", "夜间", "白昼",
  "DAY", "NIGHT", "DAWN", "DUSK", "MORNING", "EVENING", "NOON", "AFTERNOON",
];
const INT_EXT_WORDS = [
  { word: "内景", value: "int" },
  { word: "外景", value: "ext" },
  { word: "内外景", value: "int/ext" },
  { word: "INT", value: "int" },
  { word: "EXT", value: "ext" },
  { word: "EST", value: "est" },
];

function normalizeText(input) {
  return String(input || "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .trim();
}

function isHeadingLine(line) {
  return COMBINED_HEADING.test(line.trim());
}

function normalizeHeadingPunctuation(heading) {
  // 把中文标点统一替换成半角或空格，方便正则解析
  return heading
    .replace(/[：:；;]/g, " ")
    .replace(/[，,、]/g, " ")
    .replace(/[－—]/g, "-")
    .replace(/[．。]/g, ".")
    .trim();
}

function extractSceneMeta(heading) {
  let working = normalizeHeadingPunctuation(heading);
  const original = heading.trim();

  // 1. 去掉场次号前缀，如“第1场”“第 1 场”“第一场”
  working = working.replace(/^第\s*[\d一二三四五六七八九十百千万]+\s*[场幕集]\s*/, "");
  // 2. 去掉通用“场景 1”“【场景1】”“（场景一）”前缀
  working = working.replace(/^[\[【（(]?\s*场景\s*[\d一二三四五六七八九十百千万]+\s*[\]】）)]?\s*/i, "");
  // 3. 去掉“场1”“场 1”“场一”前缀
  working = working.replace(/^场\s*[\d一二三四五六七八九十百千万]+\s*/, "");
  // 4. 去掉 SCENE 1 / SCENE 01 前缀
  working = working.replace(/^SCENE\s*\d+\s*/i, "");
  // 5. 去掉转场标记前缀，如“淡入”“切至”“FADE IN”“CUT TO”
  working = working.replace(/^(?:淡入|切入|切至|转场|叠化|FADE IN|CUT TO|DISSOLVE TO|FADE TO|SM CUT TO)\s*[:：]?\s*/i, "");

  // 4. 识别时间（优先匹配行尾，也兼容 “- 夜”“—夜” 等分隔）
  let time = "";
  for (const tw of TIME_WORDS) {
    const trailing = new RegExp(`[\\s\\-_]+${tw}$`, "i");
    if (trailing.test(working)) {
      time = tw;
      working = working.replace(trailing, "").trim();
      break;
    }
  }
  // 若行尾没有，尝试在行内寻找第一个独立的时间词
  if (!time) {
    for (const tw of TIME_WORDS) {
      const inner = new RegExp(`(^|[\\s\\-_/])${tw}([\\s\\-_/]|$)`, "i");
      const match = working.match(inner);
      if (match) {
        time = tw;
        working = working.replace(match[0], (match[1] || match[2] || " ").trim()).trim();
        break;
      }
    }
  }

  // 5. 识别内/外景（可在行首、行尾或行中，如“废弃影院 内景 夜”）
  let intExt = "";
  for (const { word, value } of INT_EXT_WORDS) {
    const pattern = new RegExp(`(^|[\\s\\-_/])${word}\\.?([\\s\\-_/]|$)`, "i");
    const match = working.match(pattern);
    if (match) {
      intExt = value;
      working = working.replace(match[0], (match[1] || match[2] || " ").trim()).trim();
      break;
    }
  }

  // 6. 清理多余分隔符，剩余部分作为地点；若地点为空则回退到原标题
  const location = working.replace(/[\s\-_/]+/g, " ").trim() || original;

  return { intExt, location, time };
}

function splitByHeadings(text) {
  const blocks = [];
  let current = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (isHeadingLine(trimmed) && current.length) {
      blocks.push(current);
      current = [];
    }
    if (trimmed || current.length) current.push(line);
  }
  if (current.length) blocks.push(current);
  return blocks;
}

function splitByParagraphs(text) {
  return text
    .split(/\n{2,}/)
    .filter(Boolean)
    .map((block) => block.split("\n"));
}

function extractDialogue(bodyLines) {
  return bodyLines
    .filter((line) => (
      /^[\p{Script=Han}A-Za-z0-9_·]{1,16}[（(][^）)]*[）)]/u.test(line)
      || /^[\p{Script=Han}A-Za-z0-9_·]{1,16}\s*[：:]/u.test(line)
    ))
    .join("\n");
}

export function parseScriptText(input, options = {}) {
  const normalized = normalizeText(input);
  if (!normalized) return [];

  // 主规则：按场景标题切分
  let blocks = splitByHeadings(normalized);

  // 回退规则：若未切出多段，按双空行（段落）切分
  const usableBlocks = blocks.length > 1 ? blocks : splitByParagraphs(normalized);

  const scenes = usableBlocks.map((lines, index) => {
    const cleanLines = lines.map((line) => line.trim()).filter(Boolean);
    const first = cleanLines[0] || `场景 ${index + 1}`;
    const hasHeading = isHeadingLine(first);
    const bodyLines = hasHeading ? cleanLines.slice(1) : cleanLines;
    const rawText = cleanLines.join("\n");

    const meta = hasHeading ? extractSceneMeta(first) : { intExt: "", location: "", time: "" };
    const title = hasHeading ? first : `场景 ${String(index + 1).padStart(2, "0")}`;

    return {
      id: `scene-${Date.now()}-${index + 1}`,
      title,
      beat: bodyLines.join(" ").slice(0, 600) || title,
      intent: "来自导入剧本，保留原始台词与场景信息。",
      rawText,
      dialogue: extractDialogue(bodyLines),
      order: index + 1,
      source: options.source || "import",
      // 新增：结构化场次信息
      intExt: meta.intExt,
      location: meta.location,
      time: meta.time,
    };
  });

  // 过滤掉只有转场标记、没有实际内容的空场次（如单独一行的“FADE IN:”）
  return scenes.filter((scene) => (
    !TRANSITION_ONLY_HEADING.test(scene.title) || scene.beat !== scene.title
  ));
}

function normalizeJsonScript(parsed) {
  const candidates = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.script)
      ? parsed.script
      : Array.isArray(parsed?.script?.scenes)
        ? parsed.script.scenes
        : Array.isArray(parsed?.scenes)
          ? parsed.scenes
          : null;
  if (!candidates) return null;
  return candidates.map((scene, index) => {
    const heading = scene.title || scene.heading || `场景 ${String(index + 1).padStart(2, "0")}`;
    const meta = extractSceneMeta(heading);
    return {
      id: String(scene.id || `scene-${Date.now()}-${index + 1}`),
      title: heading,
      beat: scene.beat || scene.description || scene.action || "",
      intent: scene.intent || "来自导入剧本。",
      rawText: scene.rawText || [scene.heading, scene.description, scene.dialogue].filter(Boolean).join("\n"),
      dialogue: scene.dialogue || "",
      order: index + 1,
      source: "import",
      intExt: scene.intExt || meta.intExt,
      location: scene.location || meta.location,
      time: scene.time || meta.time,
    };
  });
}

export async function readScriptFile(file) {
  if (!file) throw new Error("请选择剧本文件");
  if (file.size > MAX_SCRIPT_BYTES) throw new Error("剧本文件不能超过 5MB");
  const extension = extensionOf(file.name);
  if (!SUPPORTED_EXTENSIONS.has(extension)) {
    throw new Error("支持 TXT、Markdown、JSON、Fountain、FDX、SRT 和 Word（.docx）剧本文件");
  }
  let text;
  if (extension === "docx" || extension === "doc") {
    const buffer = await file.arrayBuffer();
    if (extension === "doc" && !isZipArchive(buffer)) {
      throw new Error("暂不支持旧版 .doc 二进制格式，请在 Word 中「另存为」.docx 后再导入");
    }
    text = await docxToText(buffer);
  } else {
    text = await file.text();
  }
  let scenes = null;
  if (extension === "json") {
    try {
      const parsed = JSON.parse(text);
      scenes = normalizeJsonScript(parsed);
      if (!scenes) throw new Error("JSON 中没有 script 或 scenes 数组");
      text = scenes.map((scene) => scene.rawText || `${scene.title}\n${scene.beat}`).join("\n\n");
    } catch (error) {
      throw new Error(`JSON 剧本解析失败：${error.message}`);
    }
  } else {
    if (extension === "fdx") text = stripXml(text);
    scenes = parseScriptText(text, { source: "import" });
  }
  if (!scenes.length) throw new Error("没有从文件中识别到有效剧本内容");
  return {
    source: {
      fileName: file.name,
      format: extension,
      text,
      importedAt: new Date().toISOString(),
      charCount: text.length,
      sceneCount: scenes.length,
    },
    scenes,
  };
}

export const scriptImportConfig = {
  accept: ".txt,.md,.markdown,.json,.fountain,.fdx,.srt,.docx,.doc,text/plain,text/markdown,application/json,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword",
  maxBytes: MAX_SCRIPT_BYTES,
};
