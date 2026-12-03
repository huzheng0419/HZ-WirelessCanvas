const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { promisify } = require('node:util');
const config = require('../config');

const RUNTIMES = {
  // OpenAI's standalone package and the matching codex-package_SHA256SUMS entry.
  'codex-cli': {
    name: 'Codex CLI',
    version: '0.173.0',
    target: 'x86_64-pc-windows-msvc',
    folder: 'codex-cli-0.173.0-win-x64',
    archiveFolder: '',
    binary: 'bin/codex.exe',
    url: 'https://releases.openai.com/codex/releases/0.173.0/codex-package-x86_64-pc-windows-msvc.tar.gz',
    sha256: '898c1f28feb61d663993a101c2f63c6880fa8922e87e0933cfa3e88f7479f9c0',
  },
  // From @bytedance/doubao-cli's published artifacts.json.
  'doubao-cli': {
    name: '豆包 CLI',
    version: '2.39.1',
    folder: 'doubao-cli-2.39.1-win-x64',
    archiveFolder: 'doubao-cli-2.39.1-win-x64',
    binary: 'doubao.exe',
    url: 'https://lf-flow-web-cdn.doubao.com/obj/flow-doubao/doubao_cli/2.39.1/doubao-cli-2.39.1-win-x64-signed.zip',
    sha256: 'c1f6a7478bba82a738fc6a2348d90f0a896919fafd2dd6184b1793c5df292444',
  },
  // From Tencent's Windows native installer and corresponding checksums.txt.
  'workbuddy-cli': {
    name: 'WorkBuddy Code CLI',
    folder: 'workbuddy-cli-2.188.1-win-x64',
    archiveFolder: '',
    binary: 'codebuddy.exe',
    url: 'https://acc-1258344699.cos.accelerate.myqcloud.com/@tencent-ai/codebuddy-code/releases/download/2.188.1/codebuddy-code_Windows_x86_64.zip',
    sha256: '756db30013b3d917568400179213f66ef92765102b019b2ea976772f6ed41d9f',
  },
};
const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
const runFile = promisify(execFile);

function runtimeCache() {
  return path.resolve(config.BASE_DIR, 'runtime-cache');
}

function supportsManagedAgentCli(runtime) {
  return process.platform === 'win32' && process.arch === 'x64' && Object.hasOwn(RUNTIMES, runtime);
}

function findManagedAgentCli(runtime) {
  if (!supportsManagedAgentCli(runtime)) return null;
  const { folder, binary } = RUNTIMES[runtime];
  const executable = path.join(runtimeCache(), folder, binary);
  try {
    return fs.lstatSync(executable, { throwIfNoEntry: false })?.isFile() ? executable : null;
  } catch {
    return null;
  }
}

async function downloadArchive(spec, file, signal) {
  const response = await fetch(spec.url, { signal, redirect: 'error' });
  if (!response.ok || !response.body) {
    throw new Error(`无法下载 ${spec.name} 官方组件（HTTP ${response.status}）`);
  }
  const digest = createHash('sha256');
  let bytes = 0;
  const checksum = new Transform({
    transform(chunk, _encoding, done) {
      bytes += chunk.length;
      if (bytes > MAX_ARCHIVE_BYTES) return done(new Error(`${spec.name} 下载文件过大`));
      digest.update(chunk);
      done(null, chunk);
    },
  });
  await pipeline(response.body, checksum, fs.createWriteStream(file, { flags: 'wx' }), { signal });
  if (digest.digest('hex') !== spec.sha256) throw new Error(`${spec.name} 安装包校验失败，请重试`);
}

async function installManagedAgentCli(runtime, signal, onProgress) {
  if (!supportsManagedAgentCli(runtime)) {
    throw new Error('当前仅支持在 Windows x64 上自动准备此 CLI');
  }
  signal.throwIfAborted();
  const existing = findManagedAgentCli(runtime);
  if (existing) return existing;

  const cache = runtimeCache();
  const spec = RUNTIMES[runtime];
  await fs.promises.mkdir(cache, { recursive: true });
  const staging = await fs.promises.mkdtemp(path.join(cache, `.${runtime}-`));
  const archive = path.join(staging, 'runtime.archive');
  const contents = path.join(staging, 'contents');
  const downloadSignal = AbortSignal.any([signal, AbortSignal.timeout(600_000)]);
  try {
    onProgress(`首次使用，正在下载 ${spec.name} 官方组件…`);
    await downloadArchive(spec, archive, downloadSignal);
    onProgress(`下载校验通过，正在准备 ${spec.name}…`);
    await fs.promises.mkdir(contents);
    const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    // Only unpack the exact byte-for-byte archive pinned above.
    await runFile(tar, ['-xf', archive, '-C', contents], { signal: downloadSignal, windowsHide: true }).catch((error) => {
      if (error.code === 'ENOENT') throw new Error(`系统解压工具不可用，无法准备 ${spec.name}`);
      throw error;
    });
    downloadSignal.throwIfAborted();
    const unpacked = path.join(contents, spec.archiveFolder);
    if (!(await fs.promises.lstat(path.join(unpacked, spec.binary), { throwIfNoEntry: false }))?.isFile()) {
      throw new Error(`${spec.name} 安装包内容不完整`);
    }
    if (runtime === 'codex-cli') {
      const manifest = JSON.parse(await fs.promises.readFile(path.join(unpacked, 'codex-package.json'), 'utf8'));
      if (manifest.version !== spec.version || manifest.target !== spec.target || manifest.entrypoint !== spec.binary) {
        throw new Error('Codex CLI 的版本或平台与预期不符');
      }
    }
    if (runtime === 'doubao-cli') {
      const manifest = JSON.parse(await fs.promises.readFile(path.join(unpacked, 'manifest.json'), 'utf8'));
      if (manifest.version !== spec.version || manifest.target !== 'win-x64' || manifest.entrypoint !== spec.binary) {
        throw new Error('豆包 CLI 的版本或平台与预期不符');
      }
    }
    try {
      await fs.promises.rename(unpacked, path.join(cache, spec.folder));
    } catch (error) {
      // Another desktop session may have finished the same version first.
      if (!findManagedAgentCli(runtime)) throw error;
    }
    return findManagedAgentCli(runtime);
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    if (downloadSignal.aborted) throw new Error(`准备 ${spec.name} 超时，请检查网络后重试`);
    if (error instanceof TypeError) throw new Error(`连接 ${spec.name} 下载服务失败，请检查网络后重试`);
    throw error;
  } finally {
    if (path.dirname(staging) === cache && path.basename(staging).startsWith(`.${runtime}-`)) {
      await fs.promises.rm(staging, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    }
  }
}

module.exports = { supportsManagedAgentCli, findManagedAgentCli, installManagedAgentCli };
