import test from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';

import {
  SCRIPT_FILE_LIMIT_BYTES,
  SCRIPT_TEXT_LIMIT_CHARS,
  countRadicalGlyphs,
  extractDocxText,
  normalizeCjkRadicals,
  readScriptFile,
} from '../src/utils/scriptFileText.ts';

/**
 * `.docx` 解析的护栏。
 *
 * 为什么要有这组测试：`.docx` 是 zip，解析逻辑全靠「按 `</w:p>` 切段 + 拼 `<w:t>`」
 * 这一条约定。它不像 JSON 解析那样错会立刻报错——切错了只会安静地少几段、或者把
 * 整个 XML 当正文吐出来。而改编任务把这段文本直接塞给模型，错得无声无息。
 *
 * 测试里现造 docx（`zipSync` 拼一个最小 zip），不放二进制夹具：
 * 夹具看不出断言意图，改了也看不出哪里坏。
 */

/** 造一个只含正文的最小 docx（Word 真正产出的结构比这复杂，但解析只需要这一段） */
function makeDocx(bodyXml: string): Uint8Array {
  return zipSync({
    'word/document.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:body>${bodyXml}</w:body></w:document>`,
    ),
  });
}

const toArrayBuffer = (bytes: Uint8Array): ArrayBuffer =>
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

const makeFile = (bytes: Uint8Array, name: string): File =>
  new File([bytes as BlobPart], name, {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });

test('一个段落里的多个 run 会被拼成一行', () => {
  const xml = '<w:p><w:r><w:t>第1集</w:t></w:r><w:r><w:t>：</w:t></w:r><w:r><w:t>开场</w:t></w:r></w:p>';
  assert.equal(extractDocxText(toArrayBuffer(makeDocx(xml))), '第1集：开场');
});

test('多个段落按行切开，顺序不变', () => {
  const xml = '<w:p><w:r><w:t>第一段</w:t></w:r></w:p><w:p><w:r><w:t>第二段</w:t></w:r></w:p>';
  assert.equal(extractDocxText(toArrayBuffer(makeDocx(xml))), '第一段\n第二段');
});

test('<w:br/> 保留为软换行，<w:tab/> 保留为制表符', () => {
  const xml = '<w:p><w:r><w:t>台词一</w:t><w:br/><w:t>台词二</w:t><w:tab/><w:t>旁白</w:t></w:r></w:p>';
  assert.equal(extractDocxText(toArrayBuffer(makeDocx(xml))), '台词一\n台词二\t旁白');
});

test('XML 实体被还原，不会把 &amp; 原样喂给模型', () => {
  const xml = '<w:p><w:r><w:t>A&amp;B &lt;对比&gt; &quot;引号&quot; &#x4E2D;&#25991;</w:t></w:r></w:p>';
  assert.equal(extractDocxText(toArrayBuffer(makeDocx(xml))), 'A&B <对比> "引号" 中文');
});

test('带属性的 <w:t> 也能取到文本', () => {
  const xml = '<w:p><w:r><w:t xml:space="preserve">  前置空格 </w:t></w:r></w:p>';
  assert.equal(extractDocxText(toArrayBuffer(makeDocx(xml))), '前置空格');
});

test('连续空段落塌成一个空行，首尾空白被去掉', () => {
  const xml =
    '<w:p><w:r><w:t>上</w:t></w:r></w:p><w:p/><w:p/><w:p/><w:p><w:r><w:t>下</w:t></w:r></w:p>';
  assert.equal(extractDocxText(toArrayBuffer(makeDocx(xml))), '上\n\n下');
});

test('不是 zip 的文件给出「打不开」而不是抛底层异常', () => {
  const junk = toArrayBuffer(strToU8('这其实是一段纯文本，不是 zip'));
  assert.throws(() => extractDocxText(junk), /打不开/);
});

test('是 zip 但没有 word/document.xml 时明确说缺文件', () => {
  const other = toArrayBuffer(zipSync({ 'foo.txt': strToU8('bar') }));
  assert.throws(() => extractDocxText(other), /缺 word\/document\.xml/);
});

test('readScriptFile 读 .docx 并给出字数', async () => {
  const xml = '<w:p><w:r><w:t>第一场 雨夜</w:t></w:r></w:p><w:p><w:r><w:t>他推门进来。</w:t></w:r></w:p>';
  const result = await readScriptFile(makeFile(makeDocx(xml), '雨夜.docx'));

  assert.equal(result.name, '雨夜.docx');
  assert.equal(result.text, '第一场 雨夜\n他推门进来。');
  assert.equal(result.chars, result.text.length);
  assert.equal(result.warning, '');
});

test('readScriptFile 把 CRLF 归一成 LF', async () => {
  const result = await readScriptFile(new File(['一行\r\n二行\r三行'], 'a.txt'));
  assert.equal(result.text, '一行\n二行\n三行');
  assert.ok(!result.text.includes('\r'));
});

test('.doc 指出该另存为 .docx，而不是笼统一句不支持', async () => {
  await assert.rejects(() => readScriptFile(new File(['x'], 'a.doc')), /另存为 \.docx/);
});

/**
 * 这条以前还断言「`.pdf` 报暂不支持」—— PDF 支持上线后没人改，断言就一直是错的。
 * 而当时的失败被另一件事盖住了：`PDF_CMAP_URL` 在模块顶层读 `import.meta.env.BASE_URL`，
 * node 里没有这个对象，整个测试文件在 import 阶段就抛 TypeError，
 * 12 条 docx 用例一条都没跑起来，「测试是绿的」是错觉。
 *
 * 现在 `.pdf` 的解析路径（pdfjs + `?url` 资源）在 node 里跑不了，所以这里只钉住
 * 「模块能干净导入 + .pdf 不再被当成不支持的格式」，真正的 PDF 质量用浏览器探针验。
 */
test('.pdf 不再被当成不支持的格式', async () => {
  await assert.rejects(
    () => readScriptFile(new File(['x'], 'a.pdf')),
    (error: unknown) => !/只支持 \.txt/.test(String(error)),
  );
});

test('未知后缀说明支持哪些格式', async () => {
  await assert.rejects(() => readScriptFile(new File(['x'], 'a.rtf')), /只支持 \.txt \/ \.md \/ \.docx/);
});

test('空文件不当作成功', async () => {
  await assert.rejects(() => readScriptFile(new File(['   \n\n  '], 'empty.txt')), /没有可读的文字/);
});

test('超过字数上限时截断并给出提示', async () => {
  const long = '字'.repeat(SCRIPT_TEXT_LIMIT_CHARS + 500);
  const result = await readScriptFile(new File([long], 'long.txt'));

  assert.equal(result.chars, SCRIPT_TEXT_LIMIT_CHARS);
  assert.equal(result.text.length, SCRIPT_TEXT_LIMIT_CHARS);
  assert.match(result.warning, /已截断/);
});

test('超过体积上限时在读文件之前就拒绝', async () => {
  // 造 21MB 真实 File 没必要，readScriptFile 只读 size / name，用最小桩即可
  const huge = {
    name: 'huge.txt',
    size: SCRIPT_FILE_LIMIT_BYTES + 1,
    text: async () => '',
  } as unknown as File;

  await assert.rejects(() => readScriptFile(huge), /20MB/);
});

/**
 * 部首归一的护栏。
 *
 * 为什么需要：宋体一类字体把偏旁单独做了字形，PDF 缺 ToUnicode 时提取出来的是
 * 部首而不是正字（`⻚` 而不是 `页`）。这些字符**都是合法的 Unicode**，
 * 现有的乱码检测（U+FFFD / 私用区）一个都抓不到，正文就这么带着错字被送去改编。
 *
 * 这里钉两件事：能标准还原的要还原；还原不了的不许瞎猜。
 */
test('康熙部首段（U+2F00–U+2FDF）还原成正字', () => {
  assert.equal(normalizeCjkRadicals('林\u2f29满'), '林小满');
  assert.equal(normalizeCjkRadicals('\u2f00声'), '一声');
  assert.equal(normalizeCjkRadicals('\u2f7c爷'), '老爷');
  assert.equal(normalizeCjkRadicals('\u2f08'), '人');
});

test('部首补充段（U+2E80–U+2EFF）NFKC 转不了，原样留着而不是猜成形近字', () => {
  // ⻚ ⻔ ⻛ 的 NFKC 就是自身，硬猜「页/门/风」等于往正文里注入错字
  assert.equal(normalizeCjkRadicals('第1\u2eda'), '第1\u2eda');
  assert.equal(normalizeCjkRadicals('\u2ed4口'), '\u2ed4口');
});

test('只动部首区，全角标点不会被 NFKC 顺手改成 ASCII', () => {
  // 整篇套 NFKC 会把 ：(U+FF1A) 压成 :(U+3A)，台词标点全变
  const text = '小满：你来了。（沉默）';
  assert.equal(normalizeCjkRadicals(text), text);
  assert.ok(normalizeCjkRadicals(text).includes('\uff1a'));
});

test('本来就没有部首的文本原样返回', () => {
  const text = '第 1 页 · 场景1\n林小满推开咖啡店的门。';
  assert.equal(normalizeCjkRadicals(text), text);
});

test('countRadicalGlyphs 只数归一之后剩下的，并给出最多 3 个样例', () => {
  const mixed = '第1\u2eda\u2eda\u2ed4\u2edb\u2ed4';
  const result = countRadicalGlyphs(mixed);
  assert.equal(result.count, 5);
  assert.deepEqual(result.samples, ['\u2eda', '\u2ed4', '\u2edb']);

  assert.deepEqual(countRadicalGlyphs('干净正文，没有部首'), { count: 0, samples: [] });
});
