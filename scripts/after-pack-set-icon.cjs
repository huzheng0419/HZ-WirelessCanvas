#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

function walkFiles(dir, predicate, out = []) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, predicate, out);
    else if (predicate(full)) out.push(full);
  }
  return out;
}

function findRcedit() {
  const candidates = [];
  const cacheRoot = path.join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache', 'winCodeSign');
  if (cacheRoot && fs.existsSync(cacheRoot)) {
    candidates.push(...walkFiles(cacheRoot, (file) => path.basename(file).toLowerCase() === 'rcedit-x64.exe'));
  }
  candidates.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return candidates[0] || '';
}

module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;

  const root = context.packager.projectDir;
  const iconPath = path.join(root, 'electron', 'build-resources', 'icon.ico');
  const exeName = `${context.packager.appInfo.productFilename}.exe`;
  const exePath = path.join(context.appOutDir, exeName);

  if (!fs.existsSync(iconPath)) {
    throw new Error(`[afterPack:set-icon] missing icon: ${iconPath}`);
  }
  if (!fs.existsSync(exePath)) {
    throw new Error(`[afterPack:set-icon] missing exe: ${exePath}`);
  }

  const rcedit = findRcedit();
  if (!rcedit) {
    throw new Error('[afterPack:set-icon] rcedit-x64.exe was not found in electron-builder cache.');
  }

  const result = spawnSync(rcedit, [exePath, '--set-icon', iconPath], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`[afterPack:set-icon] rcedit failed: ${result.stderr || result.stdout || result.status}`);
  }

  console.log(`[afterPack:set-icon] applied ${path.relative(root, iconPath)} to ${path.relative(root, exePath)}`);
};
