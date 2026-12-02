// 校验备份恢复的完整性：把 data/ 与恢复出来的目录逐个文件比 sha256。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const A = process.argv[2];
const B = process.argv[3];

function walk(dir, base = dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, base, out);
    else if (e.isFile()) out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

const hashOf = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

const fa = new Set(walk(A));
const fb = new Set(walk(B));
const onlyA = [...fa].filter((x) => !fb.has(x));
const onlyB = [...fb].filter((x) => !fa.has(x));
const diff = [];
let same = 0;
let bytes = 0;

for (const rel of fa) {
  if (!fb.has(rel)) continue;
  const pa = path.join(A, rel.split('/').join(path.sep));
  const pb = path.join(B, rel.split('/').join(path.sep));
  if (hashOf(pa) === hashOf(pb)) {
    same += 1;
    bytes += fs.statSync(pa).size;
  } else {
    diff.push(rel);
  }
}

console.log(`原始 ${fa.size} 个 / 恢复 ${fb.size} 个`);
console.log(`一致 ${same} 个，共 ${(bytes / 1048576).toFixed(1)}MB`);
if (onlyA.length) console.log(`只在原始里: ${onlyA.join(', ')}`);
if (onlyB.length) console.log(`只在恢复里: ${onlyB.join(', ')}`);
if (diff.length) console.log(`内容不同: ${diff.join(', ')}`);
const ok = !onlyA.length && !onlyB.length && !diff.length;
console.log(ok ? 'PASS 逐字节一致' : 'FAIL');
process.exit(ok ? 0 : 1);
