#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const env = {
  ...process.env,
  T8_REQUIRE_UPDATE_ARTIFACTS: process.env.T8_REQUIRE_UPDATE_ARTIFACTS || '1',
};

function command(name) {
  return process.platform === 'win32' ? `${name}.cmd` : name;
}

function run(label, executable, args) {
  console.log(`[build:win] ${label}`);
  const shell = process.platform === 'win32' && /\.cmd$/i.test(executable);
  const result = spawnSync(executable, args, {
    cwd: ROOT,
    env,
    stdio: 'inherit',
    shell,
    windowsHide: true,
  });
  if (result.error) {
    console.error(`[build:win] ${label} failed: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`[build:win] ${label} exited with ${result.status}`);
    process.exit(result.status || 1);
  }
}

function assertFile(filePath, hint) {
  if (fs.existsSync(filePath)) return;
  console.error(`[build:win] missing ${path.relative(ROOT, filePath)}`);
  if (hint) console.error(`  ${hint}`);
  process.exit(1);
}

function main() {
  assertFile(path.join(ROOT, 'electron', 'license-public.pem'), 'Run: npm run license:keys');
  assertFile(path.join(ROOT, 'tools', 'ffmpeg-runtime', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'), 'Bundle ffmpeg before release.');

  const electronBuilder = path.join(
    ROOT,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder',
  );
  assertFile(electronBuilder, 'Run npm install on the build machine once.');

  run('build frontend + encrypted backend', command('npm'), ['run', 'prepack:enc']);
  run('prepare optional runtime archives', command('npm'), ['run', 'prepack:runtimes']);
  run('create Windows installer', electronBuilder, ['--win', '--x64']);
  run('verify packaged resources', process.execPath, [path.join(ROOT, 'electron', '_post_build.cjs')]);

  const pkg = require(path.join(ROOT, 'package.json'));
  const installer = path.join(ROOT, 'dist_electron', `${pkg.build.productName}-Setup-${pkg.version}.exe`);
  console.log('');
  console.log('[build:win] done');
  console.log(`  installer: ${path.relative(ROOT, installer)}`);
  console.log('  user only needs to run the installer; Node.js and npm are not required on their computer.');
}

main();
