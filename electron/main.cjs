// ============================================================================
// T8-penguin-canvas Electron 主进程
// 设计要点 (与参考项目 gpt-image-2-web Python 方案的区别):
//   1. 本项目无 Python 依赖,直接复用 Electron 内置 Node.js runtime 启动 Express
//   2. 后端核心源码已被 bytenode 编译为 .jsc 字节码 + T8ENC1 加密 (.t8c)
//   3. 启动时通过 loader.js 内存解密 .t8c → 字节码,require 到主进程
//   4. 前端 Vite 产物 (dist/) 由 Express 静态托管;BrowserWindow 直接 loadURL
//   5. 打包模式数据目录指向 app.getPath('userData') 而非项目目录
// ============================================================================

const { app, BrowserWindow, shell, ipcMain, session, safeStorage, dialog, webContents, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const net = require('net');
const { spawn } = require('child_process');
const license = require('./license.cjs');

const APP_VERSION = require('../package.json').version;
const UPDATE_DISABLED_MESSAGE = '开发模式不会检查 GitHub Release 更新';
const UPDATER_CHECK_TIMEOUT_MS = 20000;
const UPDATER_DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;

// 允许在 Linux/某些机型上规避 GPU 沙盒导致的启动延迟
app.commandLine.appendSwitch('disable-features', 'OutOfBlinkCors');
if (process.platform === 'win32') {
  app.setAppUserModelId('cn.hz.wireless-canvas');
}

let mainWindow = null;
let logWindow = null;
let activationWindow = null;
let browserControlWindow = null;
let backendProcess = null;
let backendModule = null; // 后端 Express app(同进程加载) 或 子进程句柄
let backendPort = 18766;
let logBuffer = [];
let autoUpdater = null;
let initialUpdateCheckStarted = false;
let updaterCheckPromise = null;
let updaterDownloadPromise = null;
let authorizedBootstrapStarted = false;
const directorStageV4Windows = new Map();
let updaterState = {
  status: 'idle',
  currentVersion: APP_VERSION,
  availableVersion: null,
  message: '等待检查更新',
  progress: null,
  downloaded: false,
  error: null,
  packaged: false,
  updatedAt: null,
};

const PARSE_AUTH_PARTITION = 'persist:t8-parsehub-auth';
const PARSE_AUTH_PROFILES = [
  { id: 'douyin', label: '抖音', authUrl: 'https://www.douyin.com/', domains: ['douyin.com', 'iesdouyin.com'] },
  { id: 'tiktok', label: 'TikTok', authUrl: 'https://www.tiktok.com/', domains: ['tiktok.com'] },
  { id: 'xiaohongshu', label: '小红书', authUrl: 'https://www.xiaohongshu.com/', domains: ['xiaohongshu.com', 'xhslink.com'] },
  { id: 'bilibili', label: 'Bilibili', authUrl: 'https://www.bilibili.com/', domains: ['bilibili.com', 'b23.tv'] },
  { id: 'weibo', label: '微博', authUrl: 'https://weibo.com/', domains: ['weibo.com', 'weibo.cn'] },
  { id: 'kuaishou', label: '快手', authUrl: 'https://www.kuaishou.com/', domains: ['kuaishou.com', 'gifshow.com'] },
  { id: 'youtube', label: 'YouTube', authUrl: 'https://www.youtube.com/', domains: ['youtube.com', 'youtu.be', 'google.com'] },
  { id: 'twitter', label: 'X / Twitter', authUrl: 'https://x.com/', domains: ['x.com', 'twitter.com'] },
  { id: 'instagram', label: 'Instagram', authUrl: 'https://www.instagram.com/', domains: ['instagram.com'] },
  { id: 'facebook', label: 'Facebook', authUrl: 'https://www.facebook.com/', domains: ['facebook.com', 'fb.watch'] },
  { id: 'threads', label: 'Threads', authUrl: 'https://www.threads.net/', domains: ['threads.net'] },
  { id: 'tieba', label: '贴吧', authUrl: 'https://tieba.baidu.com/', domains: ['tieba.baidu.com'] },
];

function isSafeExternalUrl(url) {
  try {
    const u = new URL(String(url || ''));
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch (_) {
    return false;
  }
}

function openExternalUrl(url) {
  if (!isSafeExternalUrl(url)) {
    return Promise.resolve({ success: false, message: 'invalid external url' });
  }
  return shell.openExternal(url)
    .then(() => ({ success: true }))
    .catch((e) => ({ success: false, message: e && e.message ? e.message : String(e) }));
}

function getParseAuthProfile(profileId) {
  const id = String(profileId || '').trim();
  return PARSE_AUTH_PROFILES.find((profile) => profile.id === id) || null;
}

function hostnameMatchesDomain(hostname, domain) {
  const host = String(hostname || '').toLowerCase().replace(/^www\./, '');
  const cleanDomain = String(domain || '').toLowerCase().replace(/^www\./, '');
  return host === cleanDomain || host.endsWith(`.${cleanDomain}`);
}

function isParseAuthAllowedUrl(url, profile) {
  try {
    const parsed = new URL(String(url || ''));
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return profile.domains.some((domain) => hostnameMatchesDomain(parsed.hostname, domain));
  } catch (_) {
    return false;
  }
}

function parseAuthSession() {
  return session.fromPartition(PARSE_AUTH_PARTITION);
}

async function openParseAuthWindow(profileId) {
  const profile = getParseAuthProfile(profileId);
  if (!profile) {
    return { success: false, message: '未知平台，无法打开授权窗口' };
  }
  if (!app.isReady()) {
    return { success: false, message: '应用尚未初始化完成，请稍后再试' };
  }

  const authWindow = new BrowserWindow({
    width: 1120,
    height: 820,
    minWidth: 860,
    minHeight: 640,
    parent: mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined,
    modal: false,
    show: true,
    title: `${profile.label} 授权登录`,
    backgroundColor: '#111111',
    webPreferences: {
      partition: PARSE_AUTH_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  authWindow.removeMenu();

  authWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isParseAuthAllowedUrl(url, profile)) {
      authWindow.loadURL(url).catch((error) => {
        dbgLog(`[parse-auth] load popup url failed: ${normalizeError(error)}`);
      });
    } else if (isSafeExternalUrl(url)) {
      void openExternalUrl(url);
    }
    return { action: 'deny' };
  });

  authWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (isParseAuthAllowedUrl(targetUrl, profile)) return;
    event.preventDefault();
    if (isSafeExternalUrl(targetUrl)) {
      void openExternalUrl(targetUrl);
    }
  });

  try {
    await authWindow.loadURL(profile.authUrl);
    return { success: true, message: `已打开 ${profile.label} 官方登录窗口，请登录后回到节点点击“检测授权”` };
  } catch (error) {
    return { success: false, message: normalizeError(error) };
  }
}

function cookieUrlFor(cookie) {
  const domain = String(cookie.domain || '').replace(/^\./, '');
  if (!domain) return '';
  const protocol = cookie.secure ? 'https:' : 'http:';
  const cookiePath = String(cookie.path || '/');
  return `${protocol}//${domain}${cookiePath.startsWith('/') ? cookiePath : `/${cookiePath}`}`;
}

function summarizeCookie(cookieText, cookies, profile) {
  const expires = cookies
    .map((item) => Number(item.expirationDate || 0))
    .filter((value) => Number.isFinite(value) && value > 0)
    .sort((a, b) => a - b)[0];
  return {
    profileId: profile.id,
    label: profile.label,
    cookie: cookieText,
    count: cookies.length,
    length: cookieText.length,
    expiresAt: expires ? new Date(expires * 1000).toISOString() : null,
    domains: Array.from(new Set(cookies.map((item) => String(item.domain || '').replace(/^\./, '')).filter(Boolean))).slice(0, 8),
  };
}

function parseAuthStorePath() {
  return path.join(getUserDataDir(), 'data', 'parsehub-auth.json');
}

function defaultParseAuthStore() {
  return {
    schema: 't8-parsehub-auth',
    version: 1,
    records: {},
    updatedAt: new Date().toISOString(),
  };
}

function readParseAuthStore() {
  const file = parseAuthStorePath();
  if (!fs.existsSync(file)) return defaultParseAuthStore();
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf-8'));
    if (!data || data.schema !== 't8-parsehub-auth' || typeof data.records !== 'object') {
      return defaultParseAuthStore();
    }
    return {
      ...defaultParseAuthStore(),
      ...data,
      records: data.records || {},
    };
  } catch (_) {
    return defaultParseAuthStore();
  }
}

function writeParseAuthStore(store) {
  const file = parseAuthStorePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const next = {
    ...store,
    schema: 't8-parsehub-auth',
    version: 1,
    updatedAt: new Date().toISOString(),
  };
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(next, null, 2), 'utf-8');
  fs.renameSync(temp, file);
}

function normalizeCookieTextForStore(value) {
  const text = String(value || '')
    .replace(/\r?\n/g, '; ')
    .replace(/;\s*;/g, ';')
    .trim()
    .replace(/^;+|;+$/g, '');
  if (!text) return '';
  if (text.length > 12000) {
    throw new Error('Cookie 过长，请删掉无关字段后再保存');
  }
  if (!/(^|;\s*)[^=;\s]+=[^;]+/.test(text)) {
    throw new Error('Cookie 格式不正确，请粘贴 name=value; name2=value2 格式');
  }
  return text;
}

function ensureParseAuthEncryption() {
  if (!safeStorage || !safeStorage.isEncryptionAvailable()) {
    throw new Error('当前系统加密能力不可用，已拒绝明文保存 Cookie；可继续仅本次解析使用');
  }
}

function encryptParseAuthCookie(cookieText) {
  ensureParseAuthEncryption();
  return safeStorage.encryptString(cookieText).toString('base64');
}

function decryptParseAuthCookie(record) {
  ensureParseAuthEncryption();
  return safeStorage.decryptString(Buffer.from(String(record.cookieEnc || ''), 'base64'));
}

function maskParseAuthRecord(record) {
  return {
    profileId: record.profileId,
    label: record.label,
    saved: true,
    encrypted: record.encoding === 'electron-safeStorage:v1',
    savedAt: record.savedAt || null,
    updatedAt: record.updatedAt || record.savedAt || null,
    expiresAt: record.expiresAt || null,
    length: Number(record.length || 0),
    count: Number(record.count || 0),
    domains: Array.isArray(record.domains) ? record.domains.slice(0, 8) : [],
  };
}

function countCookiePairs(cookieText) {
  return String(cookieText || '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => /^[^=;\s]+=[^;]+/.test(part))
    .length;
}

async function listSavedParseAuth(profileId) {
  const store = readParseAuthStore();
  const id = String(profileId || '').trim();
  const records = Object.values(store.records || {})
    .filter((record) => record && (!id || record.profileId === id))
    .map(maskParseAuthRecord);
  return { success: true, data: { records, encryptionAvailable: !!(safeStorage && safeStorage.isEncryptionAvailable()) } };
}

async function saveParseAuthRecord(profileId, cookieText, meta = {}) {
  const profile = getParseAuthProfile(profileId);
  if (!profile) {
    return { success: false, message: '未知平台，无法保存授权 Cookie' };
  }
  let normalized = '';
  try {
    normalized = normalizeCookieTextForStore(cookieText);
    const now = new Date().toISOString();
    const store = readParseAuthStore();
    const previous = store.records?.[profile.id] || null;
    const domains = Array.isArray(meta?.domains) && meta.domains.length
      ? meta.domains.map((item) => String(item || '').replace(/^\./, '')).filter(Boolean).slice(0, 8)
      : profile.domains;
    const record = {
      profileId: profile.id,
      label: profile.label,
      domains,
      encoding: 'electron-safeStorage:v1',
      cookieEnc: encryptParseAuthCookie(normalized),
      length: normalized.length,
      count: Number(meta?.count || 0) || countCookiePairs(normalized),
      expiresAt: meta?.expiresAt || null,
      savedAt: previous?.savedAt || now,
      updatedAt: now,
    };
    writeParseAuthStore({
      ...store,
      records: {
        ...(store.records || {}),
        [profile.id]: record,
      },
    });
    return { success: true, data: maskParseAuthRecord(record), message: `${profile.label} 授权已加密保存到本机` };
  } catch (error) {
    return { success: false, message: normalizeError(error) };
  }
}

async function loadParseAuthRecord(profileId) {
  const profile = getParseAuthProfile(profileId);
  if (!profile) {
    return { success: false, message: '未知平台，无法读取本机授权' };
  }
  try {
    const store = readParseAuthStore();
    const record = store.records?.[profile.id];
    if (!record) {
      return { success: false, message: `本机没有保存 ${profile.label} 授权` };
    }
    const cookie = decryptParseAuthCookie(record);
    if (!cookie) {
      return { success: false, message: `${profile.label} 授权为空，请重新登录保存` };
    }
    return {
      success: true,
      data: {
        ...maskParseAuthRecord(record),
        cookie,
      },
      message: `已载入 ${profile.label} 本机授权`,
    };
  } catch (error) {
    return { success: false, message: normalizeError(error) };
  }
}

function removeSavedParseAuthRecord(profileId) {
  const profile = getParseAuthProfile(profileId);
  if (!profile) return 0;
  const store = readParseAuthStore();
  if (!store.records?.[profile.id]) return 0;
  const nextRecords = { ...(store.records || {}) };
  delete nextRecords[profile.id];
  writeParseAuthStore({ ...store, records: nextRecords });
  return 1;
}

async function getParseAuthCookie(profileId) {
  const profile = getParseAuthProfile(profileId);
  if (!profile) {
    return { success: false, message: '未知平台，无法读取授权 Cookie' };
  }
  const ses = parseAuthSession();
  const all = [];
  for (const domain of profile.domains) {
    const variants = [domain, `.${domain}`];
    for (const variant of variants) {
      try {
        const cookies = await ses.cookies.get({ domain: variant });
        all.push(...cookies);
      } catch (_) {}
    }
  }
  const seen = new Set();
  const cookies = all.filter((cookie) => {
    if (!cookie?.name || !cookie?.value) return false;
    const domainOk = profile.domains.some((domain) => hostnameMatchesDomain(cookie.domain, domain));
    if (!domainOk) return false;
    const key = `${cookie.domain}\0${cookie.path}\0${cookie.name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const cookieText = cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ');
  if (!cookieText) {
    return { success: false, message: `还没有读取到 ${profile.label} Cookie，请先在授权窗口登录官方账号` };
  }
  return { success: true, data: summarizeCookie(cookieText, cookies, profile) };
}

async function clearParseAuthCookie(profileId) {
  const profile = getParseAuthProfile(profileId);
  if (!profile) {
    return { success: false, message: '未知平台，无法清除授权 Cookie' };
  }
  const ses = parseAuthSession();
  const all = [];
  for (const domain of profile.domains) {
    try {
      all.push(...await ses.cookies.get({ domain }));
      all.push(...await ses.cookies.get({ domain: `.${domain}` }));
    } catch (_) {}
  }
  let removed = 0;
  for (const cookie of all) {
    if (!profile.domains.some((domain) => hostnameMatchesDomain(cookie.domain, domain))) continue;
    const url = cookieUrlFor(cookie);
    if (!url || !cookie.name) continue;
    try {
      await ses.cookies.remove(url, cookie.name);
      removed += 1;
    } catch (_) {}
  }
  const savedRemoved = removeSavedParseAuthRecord(profile.id);
  return {
    success: true,
    data: { profileId: profile.id, label: profile.label, removed, savedRemoved },
    message: `已清除 ${profile.label} 授权缓存${savedRemoved ? '和本机授权库' : ''}`,
  };
}

// ---------- 路径解析 (开发/打包双模式) ----------
function isPackaged() {
  return app.isPackaged;
}

function getResourcePath(rel) {
  if (isPackaged()) {
    return path.join(process.resourcesPath, rel);
  }
  return path.join(__dirname, '..', rel);
}

function getUserDataDir() {
  if (isPackaged()) {
    return app.getPath('userData');
  }
  return path.resolve(__dirname, '..');
}

function shouldEnforceLicense() {
  // Packaged releases require activation; development runs remain license-free.
  if (isPackaged()) return true;
  if (process.env.HZ_LICENSE_BYPASS === '1') return false;
  return process.env.HZ_LICENSE_FORCE === '1';
}

function licenseOptions() {
  return {
    publicKeyPath: path.join(__dirname, 'license-public.pem'),
    licensePath: path.join(getUserDataDir(), 'license.json'),
  };
}

function getLicenseStatus() {
  if (!shouldEnforceLicense()) {
    const machineInfo = license.getMachineInfo();
    return {
      valid: true,
      bypassed: true,
      message: 'License check bypassed for development.',
      machineInfo,
      machineCode: machineInfo.machineCode,
      licensePath: licenseOptions().licensePath,
      license: { licenseId: 'development', customer: 'Developer', features: ['canvas'] },
    };
  }
  return license.getLocalLicenseStatus(licenseOptions());
}

function activationHtml() {
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>HZ Wireless Canvas Activation</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      background:
        linear-gradient(135deg, rgba(23, 35, 39, 0.96), rgba(12, 14, 16, 0.98)),
        repeating-linear-gradient(90deg, rgba(255,255,255,0.035) 0 1px, transparent 1px 18px);
      color: #f3f0e8;
      font-family: "Microsoft YaHei", "Segoe UI", sans-serif;
    }
    main {
      width: min(720px, calc(100vw - 40px));
      padding: 34px;
      border: 1px solid rgba(255,255,255,0.14);
      border-radius: 10px;
      background: rgba(15, 18, 19, 0.84);
      box-shadow: 0 24px 80px rgba(0,0,0,0.45);
    }
    h1 { margin: 0 0 10px; font-size: 26px; letter-spacing: 0; }
    p { margin: 0 0 18px; color: #beb8a9; line-height: 1.6; }
    label { display: block; margin: 18px 0 8px; color: #e4dac6; font-size: 13px; }
    .machine { display: flex; gap: 10px; align-items: stretch; }
    code {
      flex: 1;
      display: block;
      padding: 13px 14px;
      border: 1px solid rgba(255,255,255,0.16);
      border-radius: 8px;
      background: #111719;
      color: #c9f1df;
      font: 16px/1.4 Consolas, monospace;
      word-break: break-all;
    }
    textarea {
      width: 100%;
      min-height: 138px;
      resize: vertical;
      padding: 14px;
      border: 1px solid rgba(255,255,255,0.16);
      border-radius: 8px;
      outline: none;
      background: #101315;
      color: #f7f0df;
      font: 13px/1.5 Consolas, monospace;
    }
    textarea:focus { border-color: #c9f1df; }
    button {
      height: 42px;
      border: 0;
      border-radius: 8px;
      padding: 0 16px;
      background: #d8b45f;
      color: #14110a;
      font-weight: 700;
      cursor: pointer;
    }
    button.secondary { background: #2a3234; color: #f3f0e8; border: 1px solid rgba(255,255,255,0.14); }
    .actions { display: flex; gap: 10px; justify-content: flex-end; margin-top: 18px; }
    .status { min-height: 22px; margin-top: 14px; color: #e8c36d; }
    .status.ok { color: #95e4bf; }
    .status.bad { color: #ff9e8f; }
  </style>
</head>
<body>
  <main>
    <h1>HZ Wireless Canvas Activation</h1>
    <p>此电脑尚未激活。请把机器码发给授权方，收到激活码后粘贴到下方。</p>
    <label>机器码</label>
    <div class="machine">
      <code id="machineCode">Loading...</code>
      <button class="secondary" id="copyBtn">复制</button>
    </div>
    <label for="token">激活码</label>
    <textarea id="token" spellcheck="false" placeholder="粘贴 HZC1 开头的激活码"></textarea>
    <div class="actions">
      <button class="secondary" id="refreshBtn">刷新状态</button>
      <button id="activateBtn">激活并启动</button>
    </div>
    <div class="status" id="status"></div>
  </main>
  <script>
    const machineCodeEl = document.getElementById('machineCode');
    const tokenEl = document.getElementById('token');
    const statusEl = document.getElementById('status');
    const setStatus = (text, kind = '') => {
      statusEl.textContent = text || '';
      statusEl.className = 'status ' + kind;
    };
    async function refresh() {
      const status = await window.t8pc.license.getStatus();
      machineCodeEl.textContent = status.machineCode || status.machineInfo?.machineCode || '';
      setStatus(status.valid ? '已激活，正在启动...' : status.message, status.valid ? 'ok' : 'bad');
    }
    document.getElementById('copyBtn').addEventListener('click', async () => {
      const result = await window.t8pc.license.copyMachineCode();
      setStatus(result.success ? '机器码已复制。' : '复制失败，请手动选择机器码。', result.success ? 'ok' : 'bad');
    });
    document.getElementById('refreshBtn').addEventListener('click', refresh);
    document.getElementById('activateBtn').addEventListener('click', async () => {
      setStatus('正在校验激活码...');
      const cleanToken = String(tokenEl.value || '').replace(/[^A-Za-z0-9_.-]+/g, '');
      tokenEl.value = cleanToken;
      const result = await window.t8pc.license.activate(cleanToken);
      setStatus(result.message, result.success ? 'ok' : 'bad');
    });
    refresh().catch((error) => setStatus(error.message || String(error), 'bad'));
  </script>
</body>
</html>`;
}

function closeActivationWindow() {
  if (activationWindow && !activationWindow.isDestroyed()) {
    activationWindow.close();
  }
  activationWindow = null;
}

async function bootstrapAuthorizedApp() {
  if (authorizedBootstrapStarted) return;
  authorizedBootstrapStarted = true;
  createLogWindow();
  try {
    await startBackend();
    await waitForBackend(backendPort, 30);
    const appUrl = getLocalAppUrl();
    if (shouldOpenCanvasInBrowser()) {
      createBrowserControlWindow(appUrl);
      await shell.openExternal(appUrl);
      dbgLog(`[browser] opened ${appUrl}`);
    } else {
      createMainWindow();
    }
    closeActivationWindow();
    setTimeout(() => {
      if (logWindow && !logWindow.isDestroyed()) logWindow.close();
    }, 600);
  } catch (e) {
    dbgLog(`[fatal] ${e && e.stack ? e.stack : e}`);
  }
}

function createActivationWindow() {
  activationWindow = new BrowserWindow({
    width: 760,
    height: 620,
    minWidth: 640,
    minHeight: 520,
    show: true,
    backgroundColor: '#101315',
    title: 'HZ Wireless Canvas Activation',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  activationWindow.removeMenu();
  activationWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(activationHtml())}`);
  activationWindow.on('closed', () => {
    activationWindow = null;
    if (!mainWindow && !authorizedBootstrapStarted) app.quit();
  });
}

// ---------- 日志 ----------
function dbgLog(msg) {
  const ts = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  const line = `[${ts}] ${msg}`;
  console.log(line);
  logBuffer.push(line);
  if (logBuffer.length > 500) logBuffer.shift();
  appendToLogWindow(line);
}

function appendToLogWindow(msg) {
  if (logWindow && !logWindow.isDestroyed()) {
    const safe = JSON.stringify(msg + '\n');
    logWindow.webContents
      .executeJavaScript(
        `(function(){var e=document.getElementById('log');if(e){e.textContent+=${safe};e.scrollTop=e.scrollHeight;}})()`
      )
      .catch(() => {});
  }
}

function normalizeError(error) {
  if (!error) return 'unknown error';
  if (error.message) return error.message;
  return String(error);
}

function withTimeout(promise, timeoutMs, message) {
  let timeoutId = null;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timeoutId) clearTimeout(timeoutId);
  });
}

function emitUpdaterStatus(patch = {}) {
  updaterState = {
    ...updaterState,
    ...patch,
    currentVersion: APP_VERSION,
    packaged: isPackaged(),
    updatedAt: new Date().toISOString(),
  };
  for (const window of [mainWindow, browserControlWindow]) {
    if (window && !window.isDestroyed()) window.webContents.send('t8pc:updater-status', updaterState);
  }
  return updaterState;
}

function ensureAutoUpdater() {
  if (!isPackaged()) {
    return { ok: false, message: UPDATE_DISABLED_MESSAGE };
  }
  if (autoUpdater) return { ok: true, updater: autoUpdater };
  try {
    const updaterModule = require('electron-updater');
    autoUpdater = updaterModule.autoUpdater;
    try {
      const log = require('electron-log');
      autoUpdater.logger = log;
      if (log.transports && log.transports.file) {
        log.transports.file.level = 'info';
      }
    } catch (logError) {
      dbgLog(`[updater] electron-log unavailable: ${normalizeError(logError)}`);
    }

    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.allowPrerelease = false;

    autoUpdater.on('checking-for-update', () => {
      dbgLog('[updater] checking GitHub Releases');
      emitUpdaterStatus({
        status: 'checking',
        availableVersion: null,
        message: '正在检查更新',
        progress: null,
        downloaded: false,
        error: null,
      });
    });
    autoUpdater.on('update-available', (info) => {
      const version = info && info.version ? info.version : null;
      dbgLog(`[updater] update available: ${version || 'unknown'}`);
      emitUpdaterStatus({
        status: 'available',
        availableVersion: version,
        message: version ? `发现新版本 v${version}` : '发现新版本',
        progress: null,
        downloaded: false,
        error: null,
      });
    });
    autoUpdater.on('update-not-available', () => {
      dbgLog('[updater] no update available');
      emitUpdaterStatus({
        status: 'not-available',
        availableVersion: null,
        message: '未发现可用更新',
        progress: null,
        downloaded: false,
        error: null,
      });
    });
    autoUpdater.on('download-progress', (progress) => {
      emitUpdaterStatus({
        status: 'downloading',
        message: '正在下载更新',
        progress: {
          percent: Number(progress && progress.percent ? progress.percent : 0),
          transferred: Number(progress && progress.transferred ? progress.transferred : 0),
          total: Number(progress && progress.total ? progress.total : 0),
          bytesPerSecond: Number(progress && progress.bytesPerSecond ? progress.bytesPerSecond : 0),
        },
        downloaded: false,
        error: null,
      });
    });
    autoUpdater.on('update-downloaded', (info) => {
      const version = info && info.version ? info.version : updaterState.availableVersion;
      dbgLog(`[updater] update downloaded: ${version || 'unknown'}`);
      emitUpdaterStatus({
        status: 'downloaded',
        availableVersion: version || null,
        message: '更新已下载，点击后会打开安装向导',
        progress: null,
        downloaded: true,
        error: null,
      });
    });
    autoUpdater.on('error', (error) => {
      const message = normalizeError(error);
      dbgLog(`[updater] error: ${message}`);
      emitUpdaterStatus({
        status: 'error',
        message: '更新失败',
        error: message,
        progress: null,
      });
    });

    return { ok: true, updater: autoUpdater };
  } catch (error) {
    const message = normalizeError(error);
    dbgLog(`[updater] init failed: ${message}`);
    return { ok: false, message };
  }
}

async function checkForUpdatesByUser() {
  const ready = ensureAutoUpdater();
  if (!ready.ok) {
    return {
      success: false,
      message: ready.message,
      status: emitUpdaterStatus({ status: 'disabled', message: ready.message, error: null }),
    };
  }
  try {
    if (!updaterCheckPromise) {
      updaterCheckPromise = withTimeout(
        ready.updater.checkForUpdates(),
        UPDATER_CHECK_TIMEOUT_MS,
        '检查更新超时，请检查网络后再试'
      ).finally(() => {
        updaterCheckPromise = null;
      });
    }
    const result = await updaterCheckPromise;
    return { success: true, info: result && result.updateInfo ? result.updateInfo : null, status: updaterState };
  } catch (error) {
    const message = normalizeError(error);
    return {
      success: false,
      message,
      status: emitUpdaterStatus({ status: 'error', message: '更新检查失败', error: message }),
    };
  }
}

async function downloadAvailableUpdate() {
  const ready = ensureAutoUpdater();
  if (!ready.ok) {
    return {
      success: false,
      message: ready.message,
      status: emitUpdaterStatus({ status: 'disabled', message: ready.message, error: null }),
    };
  }
  try {
    if (!updaterDownloadPromise) {
      updaterDownloadPromise = withTimeout(
        ready.updater.downloadUpdate(),
        UPDATER_DOWNLOAD_TIMEOUT_MS,
        '下载更新超时，请检查网络后再试'
      ).finally(() => {
        updaterDownloadPromise = null;
      });
    }
    await updaterDownloadPromise;
    return { success: true, status: updaterState };
  } catch (error) {
    const message = normalizeError(error);
    return {
      success: false,
      message,
      status: emitUpdaterStatus({ status: 'error', message: '更新下载失败', error: message }),
    };
  }
}

function installDownloadedUpdate() {
  const ready = ensureAutoUpdater();
  if (!ready.ok) {
    return {
      success: false,
      message: ready.message,
      status: emitUpdaterStatus({ status: 'disabled', message: ready.message, error: null }),
    };
  }
  if (!updaterState.downloaded) {
    return {
      success: false,
      message: '还没有已下载的更新',
      status: emitUpdaterStatus({ message: '还没有已下载的更新' }),
    };
  }
  // Keep the NSIS installer visible. Silent install made the app disappear with
  // no obvious installer window, which is confusing for normal users.
  setImmediate(() => ready.updater.quitAndInstall(false, true));
  return { success: true, status: emitUpdaterStatus({ status: 'installing', message: '正在打开安装向导，请按提示完成安装' }) };
}

function startInitialUpdateCheck() {
  if (initialUpdateCheckStarted) return;
  initialUpdateCheckStarted = true;
  if (!isPackaged()) {
    emitUpdaterStatus({ status: 'disabled', message: UPDATE_DISABLED_MESSAGE, error: null });
    return;
  }
  emitUpdaterStatus({ status: 'idle', message: '等待检查更新', error: null });
  setTimeout(() => {
    void checkForUpdatesByUser();
  }, 2500);
}

// ---------- 端口探测 ----------
function isPortFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => {
      server.close();
      resolve(true);
    });
    server.listen(port, '127.0.0.1');
  });
}

async function findFreePort(preferred, maxTries = 20) {
  for (let i = 0; i < maxTries; i++) {
    if (await isPortFree(preferred + i)) return preferred + i;
  }
  return preferred + Math.floor(Math.random() * 900) + 100;
}

// ---------- 启动后端 ----------
async function startBackend() {
  backendPort = await findFreePort(18766);
  dbgLog(`[backend] picked port=${backendPort}`);

  // 把环境变量传给后端
  process.env.PORT = String(backendPort);
  process.env.HOST = '127.0.0.1';
  process.env.T8PC_USER_DATA = getUserDataDir();
  process.env.T8PC_PACKAGED = isPackaged() ? '1' : '0';
  process.env.T8PC_RES = isPackaged() ? process.resourcesPath : path.resolve(__dirname, '..');
  // 生产模式让 Express 同时托管前端 dist/
  process.env.T8PC_FRONTEND_DIST = isPackaged()
    ? path.join(process.resourcesPath, 'frontend')
    : path.resolve(__dirname, '..', 'dist');

  // 同进程内加载后端,先注册 T8ENC1 + bytenode loader
  try {
    require('./loader.cjs');
    if (isPackaged()) {
      // 打包后:加载加密的字节码入口
      const entry = path.join(process.resourcesPath, 'backend-enc', 'server.t8c');
      dbgLog(`[backend] loading encrypted entry: ${entry}`);
      require(entry);
    } else {
      // 开发模式:直接 require 源码
      const entry = path.resolve(__dirname, '..', 'backend', 'src', 'server.js');
      dbgLog(`[backend] loading dev entry: ${entry}`);
      require(entry);
    }
    dbgLog(`[backend] started in-process on http://127.0.0.1:${backendPort}`);
  } catch (e) {
    dbgLog(`[backend] FAILED to start: ${e && e.stack ? e.stack : e}`);
    throw e;
  }
}

// ---------- 创建主窗口 ----------
function getLocalAppUrl() {
  const url = new URL(`http://127.0.0.1:${backendPort}/`);
  if (isPackaged()) url.searchParams.set('__hz_app', APP_VERSION);
  return url.href;
}

function shouldOpenCanvasInBrowser() {
  const mode = String(process.env.HZ_CANVAS_OPEN_MODE || '').trim().toLowerCase();
  if (mode === 'electron') return false;
  if (mode === 'browser') return true;
  if (process.env.HZ_OPEN_IN_BROWSER === '0') return false;
  if (process.env.HZ_OPEN_IN_BROWSER === '1') return true;
  return isPackaged();
}

function browserControlHtml(appUrl) {
  const safeUrl = String(appUrl || '');
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>HZ Local Web Service</title>
  <style>
    html,body{margin:0;padding:0;background:#101315;color:#eef7f8;font-family:Segoe UI,Arial,sans-serif;}
    .wrap{padding:24px;}
    h1{font-size:18px;margin:0 0 12px;}
    p{margin:8px 0;color:#b7c4c7;line-height:1.55;font-size:13px;}
    code{display:block;margin:14px 0;padding:10px;border-radius:8px;background:#071011;color:#8ff5d2;word-break:break-all;}
    button{border:0;border-radius:8px;padding:9px 13px;margin-right:8px;cursor:pointer;background:#19c37d;color:#04110b;font-weight:700;}
    button:disabled{opacity:.55;cursor:default;}
    .updates{margin-top:16px;padding-top:12px;border-top:1px solid #354448;}
    #updateBtn{background:#16343b;color:#c2f8ff;}
    #updateStatus{min-height:19px;max-height:65px;overflow:auto;overflow-wrap:anywhere;}
    .muted{font-size:12px;color:#7f8d91;}
  </style>
</head>
<body>
  <div class="wrap">
    <h1>HZ Wireless Canvas is running in browser mode</h1>
    <p>The local backend is running. The canvas has been opened in your default browser.</p>
    <code id="url"></code>
    <button id="openBtn">Open Browser Again</button>
    <p class="muted">Keep this small window open while using the browser page. Closing it will stop the local backend service.</p>
    <section class="updates" aria-label="桌面更新">
      <button id="updateBtn" type="button">检查更新</button>
      <p id="updateStatus" role="status">正在读取当前版本…</p>
    </section>
  </div>
  <script>
    const appUrl = ${JSON.stringify(safeUrl)};
    document.getElementById('url').textContent = appUrl;
    document.getElementById('openBtn').addEventListener('click', () => {
      if (window.t8pc && window.t8pc.openExternal) window.t8pc.openExternal(appUrl);
      else location.href = appUrl;
    });

    const updater = window.t8pc?.updater;
    const updateButton = document.getElementById('updateBtn');
    const updateStatus = document.getElementById('updateStatus');
    let state = { status: 'idle', message: '等待检查更新' };
    let pending = false;

    function renderUpdate(next) {
      if (next) state = next;
      const { status, currentVersion, availableVersion, progress, downloaded, error, message } = state;
      const version = currentVersion ? '当前 v' + currentVersion + ' · ' : '';
      const percentage = status === 'downloading' && progress ? ' ' + Math.round(progress.percent) + '%' : '';
      updateStatus.textContent = version + (error || message) + percentage;
      if (status === 'checking') updateButton.textContent = '检查中…';
      else if (status === 'downloading') updateButton.textContent = '下载中…';
      else if (status === 'installing') updateButton.textContent = '正在打开安装向导…';
      else if (downloaded) updateButton.textContent = '打开安装向导';
      else if (status === 'available') updateButton.textContent = availableVersion ? '下载 v' + availableVersion : '下载更新';
      else updateButton.textContent = '检查更新';
      updateButton.disabled = !updater || pending || ['checking', 'downloading', 'installing', 'disabled'].includes(status);
    }

    if (updater) {
      updater.onStatus(renderUpdate);
      updater.getStatus().then(renderUpdate).catch(() => renderUpdate({ ...state, status: 'error', message: '读取更新状态失败，请点击检查更新。' }));
      updateButton.addEventListener('click', async () => {
        if (pending) return;
        const action = state.downloaded ? 'install' : state.status === 'available' ? 'download' : 'check';
        pending = true;
        renderUpdate();
        try {
          const result = await updater[action]();
          if (result?.status) renderUpdate(result.status);
        } catch (error) {
          renderUpdate({ ...state, status: 'error', error: error?.message || '更新操作失败，请重试。' });
        } finally {
          pending = false;
          renderUpdate();
        }
      });
    } else {
      renderUpdate({ status: 'disabled', message: '桌面更新接口不可用。' });
    }
  </script>
</body>
</html>`;
}

function createBrowserControlWindow(appUrl) {
  if (browserControlWindow && !browserControlWindow.isDestroyed()) {
    browserControlWindow.show();
    browserControlWindow.focus();
    return;
  }
  browserControlWindow = new BrowserWindow({
    width: 560,
    height: 385,
    minWidth: 460,
    minHeight: 350,
    show: true,
    backgroundColor: '#101315',
    title: 'HZ Local Web Service',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  browserControlWindow.removeMenu();
  browserControlWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(browserControlHtml(appUrl))}`);
  browserControlWindow.on('closed', () => {
    browserControlWindow = null;
  });
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    backgroundColor: '#0b0b0d',
    title: `睿江数字 v${APP_VERSION}`,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.removeMenu();

  const url = getLocalAppUrl();
  dbgLog(`[main] loading ${url}`);
  mainWindow.loadURL(url);

  mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    void openExternalUrl(targetUrl);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (String(targetUrl || '').startsWith(url)) return;
    if (!isSafeExternalUrl(targetUrl)) return;
    event.preventDefault();
    void openExternalUrl(targetUrl);
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    startInitialUpdateCheck();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // F12 打开 DevTools
  mainWindow.webContents.on('before-input-event', (e, input) => {
    if (input.key === 'F12') {
      mainWindow.webContents.toggleDevTools();
    }
  });
}

function resolveBundledFfmpeg() {
  const binary = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const candidates = [
    isPackaged() ? path.join(process.resourcesPath, 'tools', 'ffmpeg', binary) : null,
    path.resolve(__dirname, '..', 'tools', 'ffmpeg-runtime', binary),
    path.resolve(__dirname, '..', 'node_modules', '@ffmpeg-installer', process.platform === 'win32' ? 'win32-x64' : 'linux-x64', binary),
  ].filter(Boolean);
  try {
    const installer = require('@ffmpeg-installer/ffmpeg');
    if (installer && installer.path) candidates.unshift(installer.path);
  } catch (_) {}
  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
}

function createDirectorStageV4Window(owner, payload) {
  const nodeId = String(payload?.nodeId || '').trim();
  if (!nodeId) throw new Error('缺少导演台节点 ID');
  const existing = directorStageV4Windows.get(nodeId);
  if (existing && !existing.window.isDestroyed()) {
    existing.context = payload;
    existing.ownerId = owner.id;
    existing.window.webContents.send('t8pc:director-stage-v4:context', payload);
    existing.window.show();
    existing.window.focus();
    return { success: true, reused: true };
  }
  const child = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    backgroundColor: '#0f1012',
    title: '导演台V4',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  child.removeMenu();
  const record = { window: child, ownerId: owner.id, context: payload };
  directorStageV4Windows.set(nodeId, record);
  child.webContents.on('did-finish-load', () => child.webContents.send('t8pc:director-stage-v4:context', record.context));
  child.once('ready-to-show', () => child.show());
  child.on('closed', () => {
    directorStageV4Windows.delete(nodeId);
    const target = webContents.fromId(record.ownerId);
    if (target && !target.isDestroyed()) target.send('t8pc:director-stage-v4:closed', { nodeId });
  });
  child.loadURL(`http://127.0.0.1:${backendPort}/?directorStageV4=1&nodeId=${encodeURIComponent(nodeId)}`);
  return { success: true, reused: false };
}

async function transcodeDirectorStageV4(sender, payload) {
  const bytes = payload?.webmBytes;
  if (!bytes || (!Array.isArray(bytes) && !ArrayBuffer.isView(bytes))) throw new Error('录像数据无效');
  const ffmpeg = resolveBundledFfmpeg();
  if (!ffmpeg) throw new Error('未找到内置 FFmpeg');
  const parent = BrowserWindow.fromWebContents(sender);
  const defaultName = String(payload?.outputFileName || `导演台V4-${Date.now()}.mp4`).replace(/[<>:"/\\|?*]/g, '_');
  const choice = await dialog.showSaveDialog(parent || undefined, {
    title: '导出导演台录像',
    defaultPath: path.join(app.getPath('videos'), defaultName.toLowerCase().endsWith('.mp4') ? defaultName : `${defaultName}.mp4`),
    filters: [{ name: 'MP4 视频', extensions: ['mp4'] }],
  });
  if (choice.canceled || !choice.filePath) return { success: false, canceled: true };
  const inputPath = path.join(app.getPath('temp'), `director-stage-v4-${Date.now()}-${Math.random().toString(36).slice(2)}.webm`);
  fs.writeFileSync(inputPath, Buffer.from(bytes));
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', inputPath];
  if (Number.isFinite(Number(payload?.targetDurationMs)) && Number(payload.targetDurationMs) > 0) args.push('-t', String(Number(payload.targetDurationMs) / 1000));
  args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', choice.filePath);
  try {
    await new Promise((resolve, reject) => {
      const child = spawn(ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      let stderr = '';
      child.stderr.on('data', (chunk) => { stderr += String(chunk); });
      child.on('error', reject);
      child.on('close', (code) => code === 0 ? resolve() : reject(new Error(stderr.trim() || `FFmpeg 退出码 ${code}`)));
    });
    return { success: true, path: choice.filePath };
  } finally {
    try { fs.unlinkSync(inputPath); } catch (_) {}
  }
}

// ---------- 启动时显示加载窗 ----------
function createLogWindow() {
  const tmpDir = app.getPath('temp');
  const logHtmlPath = path.join(tmpDir, 'hz-wireless-canvas-app-log.html');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>启动中...</title>
<style>html,body{margin:0;padding:0;background:#0b0b0d;color:#9be9ff;font-family:Consolas,monospace;}
.h{padding:14px 18px;border-bottom:1px solid #222;font-size:14px;}
.h b{color:#ffd76b;}
#log{padding:12px 18px;white-space:pre-wrap;line-height:1.5;font-size:12px;}
</style></head><body>
<div class="h">RJ <b>睿江数字</b><span style="float:right;color:#666;">v${APP_VERSION}</span></div>
<div id="log">[启动] 正在初始化内核 + Express 后端...\n</div>
</body></html>`;
  fs.writeFileSync(logHtmlPath, html, 'utf-8');

  logWindow = new BrowserWindow({
    width: 720,
    height: 360,
    show: true,
    frame: true,
    backgroundColor: '#0b0b0d',
    title: 'HZ 启动中…',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  logWindow.removeMenu();
  logWindow.loadFile(logHtmlPath);
  logWindow.on('closed', () => {
    logWindow = null;
  });
}

// ---------- IPC ----------
ipcMain.handle('t8pc:license:status', () => getLicenseStatus());
ipcMain.handle('t8pc:license:activate', async (_event, token) => {
  try {
    const status = license.activateLicense(token, licenseOptions());
    if (status.valid) {
      setTimeout(() => {
        void bootstrapAuthorizedApp();
      }, 150);
    }
    return { success: status.valid, ...status, message: status.valid ? '激活成功，正在启动画布。' : status.message };
  } catch (error) {
    const status = getLicenseStatus();
    return { success: false, ...status, message: normalizeError(error) };
  }
});
ipcMain.handle('t8pc:license:deactivate', () => license.deactivateLicense(licenseOptions()));
ipcMain.handle('t8pc:license:copy-machine-code', () => {
  try {
    const status = getLicenseStatus();
    clipboard.writeText(status.machineCode || status.machineInfo?.machineCode || '');
    return { success: true };
  } catch (error) {
    return { success: false, message: normalizeError(error) };
  }
});

ipcMain.handle('t8pc:get-info', () => ({
  packaged: isPackaged(),
  backendPort,
  userData: getUserDataDir(),
  version: APP_VERSION,
  updater: updaterState,
}));

ipcMain.handle('t8pc:open-external', async (_event, url) => openExternalUrl(url));
ipcMain.handle('t8pc:clipboard:read-image', () => {
  try {
    const image = clipboard.readImage();
    if (!image || image.isEmpty()) {
      return { success: false, message: '剪贴板里没有图片' };
    }
    const bytes = image.toPNG();
    if (!bytes || bytes.length === 0) {
      return { success: false, message: '剪贴板图片读取为空' };
    }
    return {
      success: true,
      dataUrl: `data:image/png;base64,${bytes.toString('base64')}`,
      mime: 'image/png',
      name: `clipboard-${Date.now()}.png`,
      size: bytes.length,
    };
  } catch (error) {
    return { success: false, message: normalizeError(error) };
  }
});
ipcMain.handle('t8pc:parse-auth:login', async (_event, profileId) => openParseAuthWindow(profileId));
ipcMain.handle('t8pc:parse-auth:get-cookie', async (_event, profileId) => getParseAuthCookie(profileId));
ipcMain.handle('t8pc:parse-auth:list-saved', async (_event, profileId) => listSavedParseAuth(profileId));
ipcMain.handle('t8pc:parse-auth:save', async (_event, profileId, cookieText, meta) => saveParseAuthRecord(profileId, cookieText, meta));
ipcMain.handle('t8pc:parse-auth:load', async (_event, profileId) => loadParseAuthRecord(profileId));
ipcMain.handle('t8pc:parse-auth:clear', async (_event, profileId) => clearParseAuthCookie(profileId));
ipcMain.handle('t8pc:updater:status', () => emitUpdaterStatus());
ipcMain.handle('t8pc:updater:check', async () => checkForUpdatesByUser());
ipcMain.handle('t8pc:updater:download', async () => downloadAvailableUpdate());
ipcMain.handle('t8pc:updater:install', () => installDownloadedUpdate());
ipcMain.handle('t8pc:director-stage-v4:open', (event, payload) => createDirectorStageV4Window(event.sender, payload));
ipcMain.handle('t8pc:director-stage-v4:context', (event) => {
  for (const record of directorStageV4Windows.values()) {
    if (!record.window.isDestroyed() && record.window.webContents.id === event.sender.id) return record.context;
  }
  return null;
});
ipcMain.handle('t8pc:director-stage-v4:patch', (event, payload) => {
  const nodeId = String(payload?.nodeId || '').trim();
  const record = directorStageV4Windows.get(nodeId);
  if (!record) return { success: false };
  const target = webContents.fromId(record.ownerId);
  if (target && !target.isDestroyed()) target.send('t8pc:director-stage-v4:patch', payload);
  return { success: true };
});
ipcMain.handle('t8pc:director-stage-v4:transcode', (event, payload) => transcodeDirectorStageV4(event.sender, payload));

// ---------- 生命周期 ----------
app.whenReady().then(async () => {
  const status = getLicenseStatus();
  if (!status.valid) {
    createActivationWindow();
    return;
  }
  await bootstrapAuthorizedApp();
});

function waitForBackend(port, maxTries = 30) {
  return new Promise((resolve) => {
    let n = 0;
    const tick = () => {
      n += 1;
      const sock = net.createConnection({ port, host: '127.0.0.1' }, () => {
        sock.end();
        resolve(true);
      });
      sock.on('error', () => {
        if (n >= maxTries) return resolve(false);
        setTimeout(tick, 200);
      });
    };
    tick();
  });
}

app.on('window-all-closed', () => {
  // Windows / Linux 关闭所有窗口直接退出
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (backendProcess) {
    try {
      if (process.platform === 'win32') {
        spawn('taskkill', ['/pid', String(backendProcess.pid), '/f', '/t'], {
          windowsHide: true,
        });
      } else {
        backendProcess.kill('SIGTERM');
      }
    } catch (_) {}
  }
});
