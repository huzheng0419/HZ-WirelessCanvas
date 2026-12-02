#!/usr/bin/env node
/**
 * data/ 目录的增量备份。
 *
 * 为什么不是全量快照：data/ 里 80MB 中约 78MB 是两张带 base64 媒体的画布，
 * gzip 只能压到 72%。每次全量存一份，一周就上 GB。所以按内容哈希做增量：
 * 只有内容变了的文件才写进新快照，恢复时从新到旧逐层取每个文件的最新版本。
 *
 * 用法：
 *   node scripts/backup-data.cjs                  # 有变化才建快照
 *   node scripts/backup-data.cjs --quiet          # 启动脚本里用，安静模式
 *   node scripts/backup-data.cjs --keep 30        # 建完顺手只保留最近 30 份
 *   node scripts/backup-data.cjs --list           # 看已有快照
 *   node scripts/backup-data.cjs --restore 2026-11-04_110233 --to D:/tmp/restore
 *   node scripts/backup-data.cjs --prune 20       # 只保留最近 20 个快照
 *
 * 恢复永远写到指定目录，不覆盖 data/ —— 误恢复比不恢复更可怕。
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(PROJECT_ROOT, 'data');
const BACKUP_ROOT = path.join(PROJECT_ROOT, 'backups', 'data');
const STATE_FILE = path.join(BACKUP_ROOT, 'state.json');

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const valueOf = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const QUIET = flag('--quiet');

function log(...args) {
  if (!QUIET) console.log(...args);
}

/**
 * 安静模式下也输出的一行。用在「这次真的建了快照」这种值得留痕的事件上：
 * 启动脚本每次都会调这个工具，全都静音的话就再也看不出它到底有没有干活。
 */
function announce(...args) {
  console.log(...args);
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function stamp(date = new Date()) {
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return (
    `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}` +
    `_${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`
  );
}

/** 递归列出 data/ 下所有普通文件（相对路径，正斜杠） */
function listDataFiles(dir = DATA_DIR, base = DATA_DIR, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      listDataFiles(full, base, out);
    } else if (entry.isFile()) {
      out.push(path.relative(base, full).split(path.sep).join('/'));
    }
  }
  return out;
}

function readState() {
  if (!fs.existsSync(STATE_FILE)) return { files: {}, snapshots: [] };
  try {
    const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    return {
      files: parsed.files || {},
      snapshots: parsed.snapshots || [],
      lastCheck: parsed.lastCheck,
    };
  } catch {
    return { files: {}, snapshots: [] };
  }
}

function writeState(state) {
  fs.mkdirSync(BACKUP_ROOT, { recursive: true });
  const tmp = STATE_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 1));
  fs.renameSync(tmp, STATE_FILE);
}

/**
 * 快照里文件名压平，避免在备份目录里再造一棵树；manifest 记原始路径。
 * 尾部挂 rel 的短哈希：否则 `a/b` 和顶层文件 `a__b` 都会压成 `a__b.gz`，
 * 悄无声息地互相覆盖 —— 备份工具最不能犯的就是这种错。
 */
function packedName(rel) {
  return `${rel.replace(/[\\/]/g, '__')}.${sha256(rel).slice(0, 8)}.gz`;
}

function snapshot() {
  if (!fs.existsSync(DATA_DIR)) {
    console.error(`没有找到 ${DATA_DIR}`);
    process.exit(1);
  }

  const state = readState();
  const files = listDataFiles();
  const onDisk = new Set(files);
  // 快照里出现过、但现在盘上已经没有的文件 —— 必须记下来，否则恢复时会把
  // 用户早就删掉的垃圾一并捞回来。state.files 只增不删，正好当作「曾经存在」的名单。
  const removed = Object.keys(state.files || {}).filter((rel) => !onDisk.has(rel));
  const changed = [];
  let totalRaw = 0;

  for (const rel of files) {
    const full = path.join(DATA_DIR, rel.split('/').join(path.sep));
    const buf = fs.readFileSync(full);
    totalRaw += buf.length;
    const hash = sha256(buf);
    if (state.files[rel]?.hash !== hash) {
      changed.push({ rel, hash, buf });
    }
  }

  if (changed.length === 0 && removed.length === 0) {
    log(`没有变化，跳过（${files.length} 个文件，${(totalRaw / 1048576).toFixed(1)}MB）`);
    state.lastCheck = new Date().toISOString();
    writeState(state);
    return;
  }

  const id = stamp();
  const dir = path.join(BACKUP_ROOT, id);
  fs.mkdirSync(dir, { recursive: true });

  const manifest = [];
  let packedBytes = 0;
  for (const item of changed) {
    const gz = zlib.gzipSync(item.buf, { level: 6 });
    fs.writeFileSync(path.join(dir, packedName(item.rel)), gz);
    packedBytes += gz.length;
    manifest.push({ path: item.rel, hash: item.hash, bytes: item.buf.length, packed: gz.length });
  }

  fs.writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify(
      { id, createdAt: new Date().toISOString(), files: manifest, removed },
      null,
      1
    )
  );

  for (const item of changed) {
    state.files[item.rel] = { hash: item.hash, snap: id };
  }
  for (const rel of removed) delete state.files[rel];
  state.snapshots = [
    ...(state.snapshots || []),
    { id, files: changed.length, removed: removed.length, packed: packedBytes },
  ];
  state.lastCheck = new Date().toISOString();
  writeState(state);

  announce(
    `快照 ${id}：${changed.length}/${files.length} 个文件有变化` +
      (removed.length ? `，${removed.length} 个已删除` : '') +
      `，压缩后 ${(packedBytes / 1048576).toFixed(2)}MB（原始 ${(totalRaw / 1048576).toFixed(1)}MB）`
  );
  for (const item of changed.slice(0, 8)) {
    log(`  - ${item.rel} (${(item.buf.length / 1024).toFixed(0)}KB)`);
  }
  if (changed.length > 8) log(`  ... 另外 ${changed.length - 8} 个`);
  for (const rel of removed.slice(0, 8)) log(`  x ${rel}`);
  if (removed.length > 8) log(`  ... 另外 ${removed.length - 8} 个已删除`);
}

function listSnapshots() {
  const state = readState();
  if (!state.snapshots?.length) {
    console.log('还没有任何快照。');
    return;
  }
  let packed = 0;
  for (const s of state.snapshots) {
    packed += s.packed || 0;
    const rm = s.removed ? `  -${s.removed} 删除` : '';
    console.log(
      `${s.id}  ${String(s.files).padStart(3)} 个文件  ${((s.packed || 0) / 1048576)
        .toFixed(2)
        .padStart(7)}MB${rm}`
    );
  }
  console.log(`共 ${state.snapshots.length} 个快照，压缩后合计 ${(packed / 1048576).toFixed(1)}MB`);
  console.log(`最近一次检查：${state.lastCheck || '-'}`);
}

/**
 * 恢复：从最新的快照往回走，每个文件取「不晚于目标快照」的最新版本。
 * 必须写到 --to 指定的目录，不允许直接覆盖 data/。
 */
function restore(targetId, toDir) {
  const state = readState();
  const snaps = state.snapshots || [];
  const idx = snaps.findIndex((s) => s.id === targetId);
  if (idx < 0) {
    console.error(`找不到快照 ${targetId}，用 --list 看可用的。`);
    process.exit(1);
  }
  const usable = snaps.slice(0, idx + 1);

  const byPath = new Map();
  for (const s of usable) {
    const manifest = readManifest(s.id);
    // 先处理删除，再处理写入：同一快照里删掉的文件不该出现。
    for (const rel of manifest.removed) byPath.delete(rel);
    for (const f of manifest.files) byPath.set(f.path, { ...f, snap: s.id });
  }

  fs.mkdirSync(toDir, { recursive: true });
  let count = 0;
  for (const [rel, meta] of byPath) {
    const packed = path.join(BACKUP_ROOT, meta.snap, packedName(rel));
    const out = path.join(toDir, rel.split('/').join(path.sep));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, zlib.gunzipSync(fs.readFileSync(packed)));
    count += 1;
  }
  console.log(`已恢复到 ${toDir}：${count} 个文件（快照 ${targetId}）`);
  console.log('注意：这是副本，data/ 没有被改动。核对无误后再自己替换。');
}

function readManifest(id) {
  const p = path.join(BACKUP_ROOT, id, 'manifest.json');
  if (!fs.existsSync(p)) return { files: [], removed: [] };
  const m = JSON.parse(fs.readFileSync(p, 'utf8'));
  return { files: m.files || [], removed: m.removed || [] };
}

function writeManifest(id, manifest) {
  const p = path.join(BACKUP_ROOT, id, 'manifest.json');
  fs.writeFileSync(
    p,
    JSON.stringify(
      { id, createdAt: manifest.createdAt, files: manifest.files || [], removed: manifest.removed || [] },
      null,
      1
    )
  );
}

/**
 * 清理旧快照。
 *
 * 坑在这里：快照是增量的，一个快照可能只记「某文件变了」或「某文件删了」，
 * 它自己并不完整。直接剪掉老快照，剩下的快照就会缺依赖 —— 恢复出来是残的，
 * 而且不报错。备份工具最不能犯的就是这种错（你以为有，真出事才发现是空的）。
 *
 * 所以剪之前先做「抢救」：被剪快照里独有的文件，把它的 gz 直接拷进最老的
 * 保留快照。拷的是压缩后的字节，不重新压缩，成本只是文件复制。
 * 代价是最老的那个保留快照从此代表「剪枝时刻」而不是「它原本的时刻」 ——
 * 这在灾难恢复里是对的取舍：你需要的永远是「最新的完整状态」。
 */
function prune(keep) {
  const state = readState();
  const snaps = state.snapshots || [];
  if (snaps.length <= keep) {
    log(`只有 ${snaps.length} 个快照，不需要清理（保留 ${keep} 个）。`);
    return;
  }

  const kept = snaps.slice(snaps.length - keep);
  const drop = snaps.slice(0, snaps.length - keep);
  const keptIds = new Set(kept.map((s) => s.id));
  const anchor = kept[0].id;
  const anchorManifest = readManifest(anchor);
  const anchorPaths = new Set(anchorManifest.files.map((f) => f.path));

  // 锚点自己记录的删除同样要挡住：抢救是往锚点里写，如果锚点写着「此刻已删」，
  // 再把它补回去就自相矛盾（恢复时先应用删除再写文件，文件又会冒出来）。
  // 更晚的保留快照里的删除不用管，它们自己会在恢复时生效。
  const removedBlocked = new Set(anchorManifest.removed);
  for (const s of drop) for (const rel of readManifest(s.id).removed) removedBlocked.add(rel);

  // 从新到旧扫被剪的快照，每个路径只取它最新的那一版；锚点已有的不覆盖
  // （锚点本来就更晚，它自己那份才是当时的真实状态）
  let rescued = 0;
  let rescuedBytes = 0;
  for (let i = drop.length - 1; i >= 0; i -= 1) {
    const fromId = drop[i].id;
    for (const f of readManifest(fromId).files) {
      if (anchorPaths.has(f.path) || removedBlocked.has(f.path)) continue;
      const src = path.join(BACKUP_ROOT, fromId, packedName(f.path));
      if (!fs.existsSync(src)) {
        console.warn(`  跳过 ${f.path}：${fromId} 里找不到打包文件`);
        continue;
      }
      fs.copyFileSync(src, path.join(BACKUP_ROOT, anchor, packedName(f.path)));
      anchorManifest.files.push(f);
      anchorPaths.add(f.path);
      rescued += 1;
      rescuedBytes += f.packed || 0;
    }
  }

  if (rescued > 0) {
    anchorManifest.createdAt = anchorManifest.createdAt || new Date().toISOString();
    writeManifest(anchor, anchorManifest);
    const anchorStat = state.snapshots.find((s) => s.id === anchor);
    if (anchorStat) {
      anchorStat.files = (anchorStat.files || 0) + rescued;
      anchorStat.packed = (anchorStat.packed || 0) + rescuedBytes;
    }
    log(`抢救 ${rescued} 个文件进 ${anchor}（${(rescuedBytes / 1048576).toFixed(2)}MB）`);
  }

  for (const s of drop) {
    const dir = path.join(BACKUP_ROOT, s.id);
    if (fs.existsSync(dir)) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // 这台机器的 node 删目录会 EPERM，退回系统 rmdir
        const { execFileSync } = require('child_process');
        try {
          execFileSync('cmd', ['/c', 'rmdir', '/s', '/q', dir], { stdio: 'ignore' });
        } catch {}
      }
    }
    if (!fs.existsSync(dir)) log(`已删除快照 ${s.id}`);
    else log(`删不掉 ${s.id}（可能有句柄占用），下次再试`);
  }

  // state.files 一律从留下来的 manifest 重建，不手工记账 —— 手工维护一份「每个
  // 文件最新版本在哪个快照」的映射，剪枝后一定会偏向某一边。
  const files = {};
  for (const s of kept) {
    const m = readManifest(s.id);
    for (const rel of m.removed) delete files[rel];
    for (const f of m.files) files[f.path] = { hash: f.hash, snap: s.id };
  }
  state.files = files;
  state.snapshots = snaps.filter((s) => keptIds.has(s.id));
  writeState(state);
}

if (flag('--list')) {
  listSnapshots();
} else if (flag('--restore')) {
  const to = valueOf('--to');
  if (!to) {
    console.error('--restore 需要配合 --to <目录>');
    process.exit(1);
  }
  restore(valueOf('--restore'), path.resolve(to));
} else if (flag('--prune')) {
  prune(Number(valueOf('--prune')) || 20);
} else {
  snapshot();
  // --keep N：建完快照顺手把总量压到 N 份。启动脚本用这个，省得定时任务再跑一遍。
  const keep = valueOf('--keep');
  if (keep !== undefined) {
    const n = Number(keep);
    if (Number.isFinite(n) && n > 0) prune(Math.floor(n));
  }
}
