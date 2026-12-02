#!/usr/bin/env node
/**
 * 把 pdfjs-dist 自带的 CMap 拷到 public/pdfjs/cmaps/。
 *
 * 为什么要拷：中文 PDF 基本都是 CID 字体，字体里没有 ToUnicode 表时，pdfjs 只能靠
 * CMap 把字形编号映射回 Unicode。缺了这些 `.bcmap`，取出来的是一屏乱码 —— 不报错，
 * 只是没法读。Vite 不会把 node_modules 里的目录自动搬进 dist，所以必须放进 public/。
 *
 * 为什么要在事后也能跑：升级 pdfjs-dist 之后 CMap 可能有增删，重跑一次即可对齐。
 * 直接拷进仓库（1.4MB / 169 个文件）而不是挂 prebuild 钩子，是因为
 * `scripts/run-canvas.ps1` 直接调 `vite build`，不经过 npm 的 prebuild ——
 * 靠钩子的话，构建产物会静默缺文件，中文 PDF 在线上才炸。
 *
 * 用法：node scripts/sync-pdfjs-assets.cjs
 */
const fs = require('fs');
const path = require('path');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const SOURCE = path.join(PROJECT_ROOT, 'node_modules', 'pdfjs-dist', 'cmaps');
const TARGET = path.join(PROJECT_ROOT, 'public', 'pdfjs', 'cmaps');

if (!fs.existsSync(SOURCE)) {
  console.error('找不到 node_modules/pdfjs-dist/cmaps，先 npm install。');
  process.exit(1);
}

const entries = fs.readdirSync(SOURCE).filter((name) => name.endsWith('.bcmap'));
if (entries.length === 0) {
  console.error(`${SOURCE} 里没有 .bcmap 文件，pdfjs-dist 版本可能变了。`);
  process.exit(1);
}

fs.mkdirSync(TARGET, { recursive: true });

let copied = 0;
let skipped = 0;
let bytes = 0;
for (const name of entries) {
  const from = path.join(SOURCE, name);
  const to = path.join(TARGET, name);
  const size = fs.statSync(from).size;
  if (fs.existsSync(to) && fs.statSync(to).size === size) {
    skipped += 1;
    bytes += size;
    continue;
  }
  fs.copyFileSync(from, to);
  copied += 1;
  bytes += size;
}

// 源里已经没有的旧文件要清掉，否则升版后会残留一堆用不上的 CMap
const stale = fs.readdirSync(TARGET).filter((name) => name.endsWith('.bcmap') && !entries.includes(name));
for (const name of stale) fs.rmSync(path.join(TARGET, name), { force: true });

const version = require(path.join(PROJECT_ROOT, 'node_modules', 'pdfjs-dist', 'package.json')).version;
console.log(
  `pdfjs-dist ${version}：${entries.length} 个 CMap，` +
    `新增/更新 ${copied}，已是最新 ${skipped}，` +
    `删除过期 ${stale.length}，合计 ${(bytes / 1048576).toFixed(2)}MB`,
);
