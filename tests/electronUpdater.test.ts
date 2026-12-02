import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function read(path: string) {
  return readFileSync(new URL(path, import.meta.url), 'utf8');
}

test('package config enables GitHub release updates and local release scripts', () => {
  const pkg = JSON.parse(read('../package.json'));
  const publish = pkg.build.publish?.[0];

  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.ok(pkg.dependencies['electron-updater']);
  assert.ok(pkg.dependencies['electron-log']);
  assert.equal(publish.provider, 'github');
  assert.equal(publish.owner, 'huzheng0419');
  assert.equal(publish.repo, 'HZ-WirelessCanvas');
  assert.match(pkg.scripts['dist:release'], /scripts\/dist-release\.cjs|scripts\\dist-release\.cjs/);
  assert.match(pkg.scripts['release:verify'], /verify-github-release\.cjs/);
});

test('electron main process owns updater checks, downloads, and install IPC', () => {
  const pkg = JSON.parse(read('../package.json'));
  const main = read('../electron/main.cjs');
  const installerNsh = read('../electron/build-resources/installer.nsh');
  const nsis = pkg.build.nsis;

  assert.match(main, /const APP_VERSION = require\('\.\.\/package\.json'\)\.version/);
  assert.equal(nsis.createDesktopShortcut, 'always');
  assert.equal(nsis.createStartMenuShortcut, true);
  assert.match(main, /require\('electron-updater'\)/);
  assert.match(main, /autoUpdater\.autoDownload\s*=\s*false/);
  assert.match(main, /autoUpdater\.autoInstallOnAppQuit\s*=\s*false/);
  assert.match(main, /autoUpdater\.on\('download-progress'/);
  assert.match(main, /ipcMain\.handle\('t8pc:updater:status'/);
  assert.match(main, /ipcMain\.handle\('t8pc:updater:check'/);
  assert.match(main, /ipcMain\.handle\('t8pc:updater:download'/);
  assert.match(main, /ipcMain\.handle\('t8pc:updater:install'/);
  assert.match(main, /quitAndInstall\(false,\s*true\)/);
  assert.match(main, /打开安装向导/);
  assert.match(installerNsh, /!macro customInit/);
  assert.match(installerNsh, /SetSilent\s+normal/);
  assert.match(installerNsh, /!macro customInstall/);
  assert.match(installerNsh, /CreateShortCut "\$newStartMenuLink"/);
  assert.match(installerNsh, /CreateShortCut "\$DESKTOP\\\$\{SHORTCUT_NAME\}\.lnk"/);
});

test('preload and frontend expose a narrow updater surface', () => {
  const preload = read('../electron/preload.cjs');
  const types = read('../src/vite-env.d.ts');
  const app = read('../src/App.tsx');
  const button = read('../src/components/AppUpdaterButton.tsx');

  assert.match(preload, /updater:\s*\{/);
  assert.match(preload, /ipcRenderer\.invoke\('t8pc:updater:check'\)/);
  assert.match(preload, /ipcRenderer\.on\('t8pc:updater-status'/);
  assert.match(types, /interface T8UpdaterStatus/);
  assert.match(types, /onStatus:\s*\(callback:/);
  assert.match(app, /<AppUpdaterButton isDark=\{isDark\} \/>/);
  assert.match(button, /status\.status === 'available'/);
  assert.match(button, /status\.status === 'downloaded'/);
  assert.match(button, /desktopShellDetected/);
  assert.match(button, /isElectronUserAgent/);
  assert.match(button, /UPDATER_BRIDGE_MISSING_MESSAGE/);
  assert.match(button, /setStatus\(webPreviewStatus\(\)\)/);
  assert.doesNotMatch(button, /if \(!hasUpdater\) return null/);
  assert.match(button, /打开安装向导/);
  assert.match(button, /const onToolbarAction = \(\) => \{[\s\S]*?setOpen\(true\);\s+void callUpdater\('check'\);/);
  assert.match(button, /onClick=\{onToolbarAction\}/);
});

test('the update dialog uses the browser top layer so canvas themes cannot cover it', () => {
  const button = read('../src/components/AppUpdaterButton.tsx');

  assert.match(button, /createPortal\(\s*<dialog/);
  assert.match(button, /dialog\.showModal\(\)/);
  assert.match(button, /<\/dialog>,\s*document\.body/);
  assert.match(button, /onCancel=\{\(event\) => \{\s*event\.preventDefault\(\);\s*setOpen\(false\);/);
});

test('browser mode keeps the desktop updater in its local service window', () => {
  const main = read('../electron/main.cjs');
  const source = main.match(/function shouldOpenCanvasInBrowser\(\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(source);
  const opensInBrowser = (env: Record<string, string>) => runInNewContext(`${source}\nshouldOpenCanvasInBrowser()`, {
    process: { env },
    isPackaged: () => true,
  });

  assert.equal(opensInBrowser({}), true);
  assert.equal(opensInBrowser({ HZ_CANVAS_OPEN_MODE: 'browser' }), true);
  assert.equal(opensInBrowser({ HZ_OPEN_IN_BROWSER: '1' }), true);
  assert.equal(opensInBrowser({ HZ_CANVAS_OPEN_MODE: 'electron', HZ_OPEN_IN_BROWSER: '1' }), false);
  assert.match(main, /\[mainWindow, browserControlWindow\]/);
  assert.match(main, /const updater = window\.t8pc\?\.updater;/);
  assert.match(main, /updater\.onStatus\(renderUpdate\)/);
  assert.match(main, /await updater\[action\]\(\)/);
  assert.match(read('../src/components/AppUpdaterButton.tsx'), /href=\{GITHUB_RELEASES_URL\}/);
});

test('release scripts verify installer, blockmap, latest.yml, and GitHub assets', () => {
  const postBuild = read('../electron/_post_build.cjs');
  const distRelease = read('../scripts/dist-release.cjs');
  const release = read('../scripts/release-github.cjs');
  const verify = read('../scripts/verify-github-release.cjs');

  assert.match(distRelease, /T8_REQUIRE_UPDATE_ARTIFACTS/);
  assert.match(distRelease, /release-github\.cjs/);
  assert.match(postBuild, /T8_REQUIRE_UPDATE_ARTIFACTS/);
  assert.match(postBuild, /latest\.yml/);
  assert.match(postBuild, /\.blockmap/);
  assert.match(release, /const createArgs = \[/);
  assert.match(release, /'create'/);
  assert.match(release, /gh', \['release', 'upload'/);
  assert.match(release, /latest\.yml version mismatch/);
  assert.match(verify, /release', 'download'/);
  assert.match(verify, /missing release asset/);
});
