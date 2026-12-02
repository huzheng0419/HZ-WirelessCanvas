import { strFromU8, unzipSync } from 'fflate';

/**
 * 从上传文件里取出可用于改编的剧本正文。
 *
 * 为什么不用 `mammoth`：`.docx` 本质是个 zip，正文在 `word/document.xml`，
 * 只要按 `<w:p>` 分段、把 `<w:t>` 里的文本拼起来就够用了。
 * 项目里已经有 `fflate`（其它地方解压素材用的），不必为这一个功能新增依赖。
 *
 * 不支持的格式一律抛出带说明的错误，让 UI 原样展示，**不做静默降级**：
 * 改编拿不到原文就没法做，假装读到了比直接报错更糟。
 */

/** 单个文件上限：再大的剧本也不是一集短剧的体量，先挡住避免把页面卡死 */
export const SCRIPT_FILE_LIMIT_BYTES = 20 * 1024 * 1024;

/** 正文字数上限：超过就截断，避免一条消息把上下文撑爆 */
export const SCRIPT_TEXT_LIMIT_CHARS = 200_000;

const XML_ENTITY: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
};

/** 只解 Word 会产出的那几种实体，够用且不会误伤正文 */
function decodeXmlEntities(value: string): string {
  return value
    .replace(/&(amp|lt|gt|quot|apos);/g, (m) => XML_ENTITY[m] ?? m)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)));
}

/**
 * 段内取文本：在同一个正则里同时匹配 `<w:t>` 的内容与 `<w:br/>` `<w:cr/>` `<w:tab/>`。
 *
 * 不能先 replace 掉 br/tab 再单独抽 `<w:t>`：Word 的软换行常常写在两个 run 之间
 * （`<w:t>上一行</w:t><w:br/><w:t>下一行</w:t>`），替换出来的 `\n` 落在标签外，
 * 抽 `<w:t>` 时会被整段丢弃——台词被静默粘成一行，且没有任何报错。
 */
const PARAGRAPH_TOKEN = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(br|cr|tab)(?:\s[^>]*)?\/>/g;

const BREAK_TOKEN: Record<string, string> = { br: '\n', cr: '\n', tab: '\t' };

function readParagraphText(chunk: string): string {
  let out = '';
  for (const match of chunk.matchAll(PARAGRAPH_TOKEN)) {
    if (match[1] !== undefined) out += decodeXmlEntities(match[1]);
    else out += BREAK_TOKEN[match[2]] ?? '';
  }
  return out;
}

/**
 * 取 `.docx` 的正文。
 *
 * 以 `</w:p>` 切段落：Word 把一个段落写成 `<w:p>…<w:r><w:t>字</w:t></w:r>…</w:p>`，
 * 一个段落里可能有任意多个 run（换字体、改样式都会拆 run），所以段内要全部拼起来。
 * 表格单元格里也是 `<w:p>`，因此表格会退化成「一行一段」，对剧本够用了。
 *
 * 空段落 Word 会写成自闭合的 `<w:p/>`，先补成成对标签，否则场景之间的空行会被吞掉。
 */
export function extractDocxText(buffer: ArrayBuffer): string {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(new Uint8Array(buffer));
  } catch {
    throw new Error('这个 .docx 打不开，可能文件损坏或不是 Word 文档');
  }

  const entry = files['word/document.xml'];
  if (!entry) throw new Error('不是有效的 .docx（缺 word/document.xml）');

  const xml = strFromU8(entry).replace(/<w:p(?:\s[^>]*)?\/>/g, '<w:p></w:p>');
  const paragraphs = xml.split(/<\/w:p>/).map(readParagraphText);

  return paragraphs.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export interface ScriptFileText {
  name: string;
  text: string;
  /** 原文长度（按行切过，已归一成 \n） */
  chars: number;
  /** 被截断时给出提示语，未截断为 '' */
  warning: string;
}

/**
 * 中文 PDF 几乎都用 CID 字体。字体里没有 ToUnicode 表时，pdfjs 只能靠 CMap
 * 把字形编号映射回 Unicode —— 缺了 CMap 就取出一片乱码，而且不报错。
 * 这些 `.bcmap` 是 pdfjs 自带资源（Apache-2.0），由 `scripts/sync-pdfjs-assets.cjs`
 * 从 node_modules 拷到 public/pdfjs/cmaps/，随页面一起发布。
 *
 * `import.meta.env` 要加可选链：node 里直接跑单元测试时它不存在，
 * `import.meta.env.BASE_URL` 会在**模块加载阶段**就抛 TypeError，
 * 结果整个测试文件一条都跑不了（这个 bug 真发生过，见下面测试文件里的注释）。
 */
const PDF_CMAP_URL = `${import.meta.env?.BASE_URL ?? '/'}pdfjs/cmaps/`;

interface PdfTextRun {
  x: number;
  width: number;
  text: string;
}

interface PdfLine {
  y: number;
  size: number;
  runs: PdfTextRun[];
}

/** 中文与标点自带视觉分隔，不需要再补空格 */
const CJK_PATTERN = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/;

/**
 * 把 pdfjs 吐出的文本片段按坐标重建成行。
 *
 * pdfjs 给的是「一个片段 + 它的变换矩阵」，片段边界跟语义无关：改个字体、换个
 * 排字方向都会切开，所以不能直接把 str 拼起来 —— 那会把一段台词、甚至整页
 * 粘成一行。做法是按 y 聚成行、行内按 x 排序，再根据几何间隙决定补不补空格。
 */
function joinPdfItems(items: readonly unknown[]): string {
  const lines: PdfLine[] = [];

  for (const raw of items) {
    const item = raw as { str?: string; transform?: number[]; width?: number };
    if (typeof item.str !== 'string' || !item.str) continue;
    const transform = item.transform;
    if (!Array.isArray(transform) || transform.length < 6) continue;

    const x = transform[4];
    const y = transform[5];
    // 矩阵的 (b, d) 是基向量的纵向分量，取模长得到字号；退化时给个兜底
    const size = Math.hypot(transform[1] ?? 0, transform[3] ?? 0) || 10;

    // 同一行的判定阈值取半个字高：小于它一定是同一行，
    // 大于它基本就是上下两行（即使行距很紧）
    let line = lines.find((candidate) => Math.abs(candidate.y - y) <= Math.max(candidate.size, size) * 0.5);
    if (!line) {
      line = { y, size, runs: [] };
      lines.push(line);
    }
    line.size = Math.max(line.size, size);
    line.runs.push({ x, width: item.width ?? 0, text: item.str });
  }

  // PDF 的 y 轴朝上，所以降序就是从上往下读
  lines.sort((a, b) => b.y - a.y);

  return lines
    .map((line) => {
      const runs = [...line.runs].sort((a, b) => a.x - b.x);
      let text = '';
      let previous: PdfTextRun | null = null;
      for (const run of runs) {
        if (previous) {
          const gap = run.x - (previous.x + previous.width);
          // 两边都是拉丁/数字：间隙明显大于字距才补空格（kerning 切出来的片段间隙≈0，
          // 补空格会把 hello 拆成 hel lo）
          const needsSpace = CJK_PATTERN.test(previous.text) || CJK_PATTERN.test(run.text)
            ? gap > line.size * 0.4
            : gap > line.size * 0.18;
          if (needsSpace && !/\s$/.test(previous.text) && !/^\s/.test(run.text)) text += ' ';
        }
        text += run.text;
        previous = run;
      }
      return text;
    })
    .join('\n');
}

/** PDF 取出来的文字要先收拾：去零宽字符、合并多余空白、压掉连续空行 */
function tidyPdfText(raw: string): string {
  return raw
    .replace(/\u0000/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/[ ]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * 部首区：U+2E80–U+2EFF（CJK 部首补充）+ U+2F00–U+2FDF（康熙部首）。
 *
 * 这两段是「字形」不是「字」—— 宋体一类字体把 页/小/门/风 的偏旁单独做了字形，
 * PDF 里缺 ToUnicode 映射时，提取出来的就是这些部首而不是正字。
 */
const RADICAL_RANGE = /[\u2e80-\u2fdf]/;

/** NFKC 之后的落点必须还是个汉字，否则宁可不换（避免把标点、符号顺手改掉） */
const CJK_IDEOGRAPH = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

/**
 * 把部首字形还原成正字。
 *
 * 只对上面那两段里的字符调 NFKC，**不能对整篇调**：NFKC 会把全角冒号 `：`(U+FF1A)
 * 压成 ASCII `:`（实测），台词里的中文标点会被悄悄改掉。
 *
 * 两段的归一能力不一样（都是实测）：
 * - U+2F00 段（康熙部首）：NFKC 能转 —— `⼩`(U+2F29)→`小`、`⼀`(U+2F00)→`一`；
 * - U+2E80 段（部首补充）：NFKC **转不了** —— `⻚`(U+2EDA) 原样返回，
 *   pdfjs 自带的归一表里也没有这一段。
 *
 * 所以这里只做「能确定的还原」，转不了的留着不当猜。猜一个形近字糊进去，
 * 等于往正文里注入错字，而且用户完全看不出来 —— 比留着部首更糟。
 * 残留的数量由 `countRadicalGlyphs` 统计，最终变成给用户的提示。
 */
export function normalizeCjkRadicals(text: string): string {
  let changed = false;
  let out = '';
  for (const char of text) {
    if (!RADICAL_RANGE.test(char)) {
      out += char;
      continue;
    }
    const composed = char.normalize('NFKC');
    if (composed !== char && composed.length === 1 && CJK_IDEOGRAPH.test(composed)) {
      out += composed;
      changed = true;
      continue;
    }
    out += char;
  }
  return changed ? out : text;
}

/** 归一之后还剩多少个部首字形 —— 留下来的说明那份 PDF 的字体没给标准映射 */
export function countRadicalGlyphs(text: string): { count: number; samples: string[] } {
  let count = 0;
  const samples: string[] = [];
  for (const char of text) {
    if (!RADICAL_RANGE.test(char)) continue;
    count += 1;
    if (samples.length < 3 && !samples.includes(char)) samples.push(char);
  }
  return { count, samples };
}

/**
 * 取出文字之后再判断「这堆东西能不能用」。
 *
 * 不判断的话，扫描件会得到空字符串、缺 ToUnicode 的字体静默产出乱码，
 * 两种都比直接报错更糟：改编会拿半页垃圾去写，用户以为读到了。
 */
function assertUsablePdfText(text: string): void {
  const meaningful = text.replace(/\s/g, '');
  if (meaningful.length < 20) {
    throw new Error('这个 PDF 没有文字层（多半是扫描件或图片版），转成 .docx / .txt 再上传');
  }

  const chars = [...text];
  const broken = chars.filter(
    (char) => char === '\ufffd' || (char >= '\ue000' && char <= '\uf8ff'),
  ).length;
  if (broken / chars.length > 0.05) {
    throw new Error('这个 PDF 的字体缺少字符映射，取出来是乱码；请用 Word / WPS 另存为 .docx 再上传');
  }
}

/**
 * 取 `.pdf` 的正文。
 *
 * pdfjs 走动态 `import()`：不上传 PDF 就不会下载这个约 1MB 的解析器，
 * 首次上传时多花一次下载，之后走缓存。
 */
export async function extractPdfText(buffer: ArrayBuffer): Promise<string> {
  const [pdfjs, workerModule] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;

  // destroy 要调在 loadingTask 上（v6 的 PDFDocumentProxy 没有这个方法），
  // 否则 worker 和页面缓存会一直挂着，连续上传几个 PDF 之后内存只涨不落
  const task = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    cMapUrl: PDF_CMAP_URL,
    cMapPacked: true,
  });
  const pdf = await task.promise;

  try {
    const pages: string[] = [];
    let total = 0;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      // 已经够长了就不必再往后翻：后面全都会被截断，白等
      if (total >= SCRIPT_TEXT_LIMIT_CHARS) break;
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const text = tidyPdfText(joinPdfItems(content.items));
      if (text) {
        pages.push(text);
        total += text.length;
      }
      page.cleanup();
    }
    const merged = normalizeCjkRadicals(pages.join('\n\n').trim());
    assertUsablePdfText(merged);
    return merged;
  } finally {
    await task.destroy();
  }
}

/** 按扩展名分派解析器，并把换行统一成 LF */
export async function readScriptFile(file: File): Promise<ScriptFileText> {
  if (file.size > SCRIPT_FILE_LIMIT_BYTES) {
    throw new Error(`文件超过 ${Math.round(SCRIPT_FILE_LIMIT_BYTES / 1024 / 1024)}MB，先拆分再上传`);
  }

  const name = file.name;
  const lower = name.toLowerCase();
  let raw: string;
  let isPdf = false;

  if (/\.(txt|md|markdown)$/.test(lower)) {
    raw = await file.text();
  } else if (/\.docx$/.test(lower)) {
    raw = extractDocxText(await file.arrayBuffer());
  } else if (/\.doc$/.test(lower)) {
    throw new Error('.doc 是老版二进制格式，请另存为 .docx 再上传');
  } else if (/\.pdf$/.test(lower)) {
    isPdf = true;
    raw = await extractPdfText(await file.arrayBuffer());
  } else {
    throw new Error('只支持 .txt / .md / .docx / .pdf');
  }

  // Windows 记事本与 Word 都可能给 CRLF，统一成 LF，避免模型看到满屏 \r
  const normalized = raw.replace(/\r\n?/g, '\n').trim();
  if (!normalized) throw new Error('这个文件里没有可读的文字');

  // 提示语可能有两条（截断 + 字体缺映射），别互相盖掉
  const warnings: string[] = [];
  if (isPdf) {
    // 归一之后还在的部首字形说明字体真没给映射。不猜、不拦，但必须说出来 ——
    // 正文里夹着 ⻚/⻔ 这种字，用户多半扫一眼看不出来，直接拿去改编就会带进错字。
    const radicals = countRadicalGlyphs(normalized);
    if (radicals.count > 0) {
      warnings.push(
        `PDF 里有 ${radicals.count} 个部首字形（如 ${radicals.samples.join(' ')}），字体缺字符映射，正文可能有错字；用 Word 另存为 .docx 再上传更稳妥`,
      );
    }
  }
  if (normalized.length > SCRIPT_TEXT_LIMIT_CHARS) {
    warnings.push(`原文超过 ${SCRIPT_TEXT_LIMIT_CHARS.toLocaleString()} 字，已截断`);
  }

  const clipped = normalized.length > SCRIPT_TEXT_LIMIT_CHARS
    ? normalized.slice(0, SCRIPT_TEXT_LIMIT_CHARS)
    : normalized;

  return {
    name,
    text: clipped,
    chars: clipped.length,
    warning: warnings.join('；'),
  };
}
