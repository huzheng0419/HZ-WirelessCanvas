const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const config = require('../config');

const URL_PREFIX = /^\/(?:files\/)?output\//;
const LOCATION_PREFIX = '~storage-';
const LOCATION_ID = /^~storage-[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const DIRECTORY_NAME = 'HZ-WirelessCanvas-output';

function settingsPath() {
  return path.join(config.DATA_DIR, 'output-storage.json');
}

function readStorage() {
  try {
    return JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { activeId: null, locations: [] };
  }
}

function defaultLocation() {
  return { id: null, directory: path.resolve(config.OUTPUT_DIR) };
}

function activeLocation(storage = readStorage()) {
  return storage.locations.find(({ id }) => id === storage.activeId) || defaultLocation();
}

function getOutputDirectory() {
  const current = activeLocation();
  return { selectedFolder: current.folder || '', effectiveDirectory: current.directory };
}

function samePath(a, b) {
  return path.relative(a, b) === '';
}

function containsPath(root, target) {
  const relative = path.relative(root, target);
  return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep);
}

function setOutputDirectory(selectedFolder) {
  const storage = readStorage();
  const supplied = selectedFolder.trim();
  if (!supplied) {
    storage.activeId = null;
  } else {
    if (!path.isAbsolute(supplied) || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(supplied))) {
      throw new Error('请输入本机绝对路径，例如 D:\\生成结果。');
    }
    const requested = path.resolve(supplied);
    fs.mkdirSync(requested, { recursive: true });
    const folder = fs.realpathSync(requested);
    const original = defaultLocation().directory;
    const roots = [fs.existsSync(original) ? fs.realpathSync(original) : original, ...storage.locations.map((item) => item.directory)];
    if (roots.some((directory) => containsPath(directory, folder))) {
      throw new Error('请选择生成结果目录之外的位置。留空可恢复默认目录。');
    }
    let location = storage.locations.find((item) => samePath(item.folder, folder));
    if (!location) {
      const id = LOCATION_PREFIX + randomUUID();
      const standard = path.join(folder, DIRECTORY_NAME);
      const directory = fs.existsSync(standard) ? path.join(folder, `${DIRECTORY_NAME}-${id.slice(-8)}`) : standard;
      fs.mkdirSync(directory);
      location = { id, folder, directory: fs.realpathSync(directory) };
      storage.locations.push(location);
    }
    if (!samePath(fs.realpathSync(location.directory), location.directory)) throw new Error('原输出目录已被重定向。');
    fs.accessSync(location.directory, fs.constants.W_OK);
    storage.activeId = location.id;
  }
  const statePath = settingsPath();
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  const temp = `${statePath}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(storage), { flag: 'wx' });
    fs.renameSync(temp, statePath);
  } finally {
    fs.rmSync(temp, { force: true });
  }
  return getOutputDirectory();
}

function outputLocations() {
  const available = readStorage().locations.filter(({ directory }) => {
    try { return samePath(fs.realpathSync(directory), directory); } catch { return false; }
  });
  return [defaultLocation(), ...available];
}

function safeParts(relative) {
  const parts = relative.split(/[\\/]/);
  return parts.every((part) => part && !part.startsWith('.') && !/[:\0]/.test(part)) ? parts : null;
}

function outputUrl(location, relative) {
  const parts = safeParts(relative);
  if (!parts) throw new Error('生成文件路径无效。');
  if (location.id) parts.unshift(location.id);
  return '/files/output/' + parts.map(encodeURIComponent).join('/');
}

function outputDirectoryForWrite(location = activeLocation()) {
  if (location.id && !samePath(fs.realpathSync(location.directory), location.directory)) {
    throw new Error('原输出目录已被重定向。');
  }
  return location.directory;
}

function newOutputFile(relative, location = activeLocation()) {
  const url = outputUrl(location, relative);
  const directory = outputDirectoryForWrite(location);
  return { path: path.join(directory, ...safeParts(relative)), url, directory };
}

function outputUrlFromFile(file) {
  for (const location of outputLocations()) {
    const relative = path.relative(location.directory, file);
    if (containsPath(location.directory, file) && safeParts(relative)) return outputUrl(location, relative);
  }
  return '';
}

function resolveOutputPath(url, { existing = false } = {}) {
  const clean = String(url || '').trim().split(/[?#]/)[0];
  const match = URL_PREFIX.exec(clean);
  if (!match) return '';
  let parts;
  try { parts = safeParts(decodeURIComponent(clean.slice(match[0].length))); } catch { return ''; }
  if (!parts) return '';
  const locationId = LOCATION_ID.test(parts[0]) && parts.length > 1 ? parts.shift() : null;
  const location = locationId ? readStorage().locations.find(({ id }) => id === locationId) : defaultLocation();
  if (!location || !parts.length) return '';
  const file = path.join(location.directory, ...parts);
  if (!existing && !location.id) return file;
  try {
    const root = fs.realpathSync(location.directory);
    if (location.id && !samePath(root, location.directory)) return '';
    const resolved = fs.realpathSync(file);
    const relative = path.relative(root, resolved);
    if (path.isAbsolute(relative) || !safeParts(relative) || !fs.statSync(resolved).isFile()) return '';
    return resolved;
  } catch {
    return '';
  }
}

function sendManagedOutput(req, res, next) {
  let parts;
  try { parts = decodeURIComponent(req.path).split('/'); } catch { return next(); }
  if (parts.length < 3 || !LOCATION_ID.test(parts[1])) return next();
  const file = resolveOutputPath('/files/output' + req.path, { existing: true });
  if (!file) return res.sendStatus(404);
  return res.sendFile(file, { dotfiles: 'deny' });
}

module.exports = {
  activeLocation, getOutputDirectory, newOutputFile, outputDirectoryForWrite, outputLocations, outputUrl, outputUrlFromFile,
  resolveOutputPath, sendManagedOutput, setOutputDirectory,
};
