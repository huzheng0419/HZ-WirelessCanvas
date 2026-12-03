import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

const browser = [
  process.env.AGENT_CHAT_TEST_CHROMIUM,
  ...[process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].flatMap((directory) => (
    directory ? [
      join(directory, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      join(directory, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ] : []
  )),
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find((executable) => executable && existsSync(executable));

const runInBrowser = String.raw`
  const canvasId = 'canvas-first';
  const firstRuntime = 'codex-cli';
  const secondRuntime = 'workbuddy-cli';
  const timestamp = new Date('2026-12-01T04:30:00.000Z');
  const persistentUrl = '/api/files/input/fixture.png';
  const temporaryUrl = 'data:image/png;base64,YWdlbnQ=';
  const modelContent = [
    { type: 'text', text: 'A reusable local reference' },
    { type: 'image_url', image_url: { url: persistentUrl } },
  ];
  const equal = (actual, expected, note) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new Error(note + ': ' + JSON.stringify({ actual, expected }));
    }
  };

  async function run() {
    const module = await import('/agent-history.js');
    const peer = await import('/agent-history.js?second-connection');
    const layout = await module.readAgentChatLayout(canvasId, firstRuntime);
    const firstTab = layout.tabs[0];
    const scope = { canvasId, conversationId: firstTab.id, runtime: firstRuntime };
    const otherRuntime = { ...scope, runtime: secondRuntime };
    const apiScope = { ...scope, runtime: 'api' };
    if (location.search) {
      const remembered = JSON.parse(sessionStorage.getItem('test-layout'));
      equal(layout, remembered, 'layout and tab runtime after reload');
      const stored = await module.readAgentChatHistory(scope);
      equal(stored.messages.map((message) => message.id).sort(), ['message-first', 'message-second'], 'saved messages after reload');
      const original = stored.messages.find((message) => message.id === 'message-first');
      equal(original.timestamp instanceof Date, true, 'structured clone preserved Date');
      equal(original.timestamp.getTime(), timestamp.getTime(), 'original message timestamp');
      equal(original.modelContent, modelContent, 'stable attachment kept without temporary binary');
      equal((await module.readAgentChatHistory(otherRuntime)).messages, [], 'clear survives reload');
      const apiMessages = (await module.readAgentChatHistory(apiScope)).messages;
      equal(apiMessages.map((message) => message.content), ['API answer'], 'API reply restored on reload');
      equal(apiMessages[0]?.reasoning, 'API thinking [本地临时素材]', 'API reasoning stored without temporary binary');
      return true;
    }

    equal(layout, { activeId: firstTab.id, tabs: [{ id: firstTab.id, runtime: firstRuntime }] }, 'initial layout');
    const secondTab = { id: crypto.randomUUID(), runtime: firstRuntime };
    const thirdTab = { id: crypto.randomUUID(), runtime: secondRuntime };
    await Promise.all([
      module.updateAgentChatLayout(canvasId, firstRuntime, { type: 'add', tab: secondTab }),
      peer.updateAgentChatLayout(canvasId, firstRuntime, { type: 'add', tab: thirdTab }),
    ]);
    await module.updateAgentChatLayout(canvasId, firstRuntime, { type: 'runtime', tabId: secondTab.id, runtime: secondRuntime });
    await module.updateAgentChatLayout(canvasId, firstRuntime, { type: 'select', tabId: secondTab.id });
    const latestLayout = await peer.readAgentChatLayout(canvasId, 'api');
    equal(latestLayout.tabs.map((tab) => tab.id).sort(), [firstTab.id, secondTab.id, thirdTab.id].sort(), 'concurrent tab additions were preserved');
    equal(latestLayout.tabs.find((tab) => tab.id === secondTab.id), { ...secondTab, runtime: secondRuntime }, 'selected runtime retained');
    equal(latestLayout.activeId, secondTab.id, 'selected tab retained');

    const history = await module.readAgentChatHistory(scope);
    const firstMessage = {
      id: 'message-first', role: 'user', content: 'First question', timestamp,
      modelContent: [...modelContent, { type: 'image_url', image_url: { url: temporaryUrl } }],
    };
    const secondMessage = { id: 'message-second', role: 'assistant', content: 'First answer', timestamp };
    await Promise.all([
      module.appendAgentChatMessage(scope, history.generation, firstMessage),
      peer.appendAgentChatMessage(scope, history.generation, secondMessage),
    ]);
    await peer.appendAgentChatMessage(scope, history.generation, firstMessage);
    equal((await module.readAgentChatHistory(scope)).messages.map((message) => message.id).sort(), ['message-first', 'message-second'], 'concurrent distinct messages persisted once each');
    for (const isolatedScope of [otherRuntime, apiScope, { ...scope, conversationId: secondTab.id }, { ...scope, canvasId: 'canvas-other' }]) {
      equal((await peer.readAgentChatHistory(isolatedScope)).messages, [], 'other runtime, tab or canvas has independent history');
    }

    const apiHistory = await module.readAgentChatHistory(apiScope);
    await module.appendAgentChatMessage(apiScope, apiHistory.generation, {
      ...secondMessage, id: 'api-message', content: 'API answer', reasoning: 'API thinking ' + temporaryUrl,
    });
    equal((await peer.readAgentChatHistory({ ...apiScope, canvasId: 'canvas-other' })).messages, [], 'another canvas has separate API history');
    equal((await peer.readAgentChatHistory(apiScope)).messages.length, 1, 'returning to the canvas restores its API history');

    const otherHistory = await peer.readAgentChatHistory(otherRuntime);
    await peer.appendAgentChatMessage(otherRuntime, otherHistory.generation, secondMessage);
    const cleared = await module.clearAgentChatHistory(otherRuntime);
    equal(cleared.generation === otherHistory.generation, false, 'clear rotates write generation');
    await peer.appendAgentChatMessage(otherRuntime, otherHistory.generation, firstMessage);
    equal((await module.readAgentChatHistory(otherRuntime)).messages, [], 'a stale writer cannot undo clear');
    equal((await module.readAgentChatHistory(scope)).messages.length, 2, 'clear only affected selected runtime');
    sessionStorage.setItem('test-layout', JSON.stringify(latestLayout));
    location.replace('/?verify-restore');
    return false;
  }

  try {
    if (await run()) await fetch('/result', { method: 'POST', body: '' });
  } catch (error) {
    await fetch('/result', { method: 'POST', body: String(error?.stack || error) });
  }
`;

test('Agent history restores after browser reload, isolates scopes and serializes concurrent writes', { skip: !browser, timeout: 30_000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-agent-chat-history-test-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }));
  const source = await readFile(new URL('../src/services/agentChatHistory.ts', import.meta.url), 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const server = createServer((request, response) => {
    const pathname = new URL(request.url || '/', 'http://localhost').pathname;
    if (pathname === '/') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<script type="module" src="/test.js"></script>');
    } else if (pathname === '/test.js' || pathname === '/agent-history.js') {
      response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(pathname === '/test.js' ? runInBrowser : transpiled);
    } else if (pathname === '/result' && request.method === 'POST') {
      let result = '';
      request.setEncoding('utf8').on('data', (chunk: string) => { result += chunk; });
      request.on('end', () => {
        response.writeHead(204).end();
        resolve(result);
      });
    } else {
      response.writeHead(404).end();
    }
  }).listen(0, '127.0.0.1');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  const child = spawn(browser!, [
    '--headless=new', '--disable-gpu', '--disable-background-networking', '--no-first-run', '--no-default-browser-check',
    '--user-data-dir=' + root, 'http://127.0.0.1:' + address.port,
  ], { windowsHide: true, stdio: 'ignore' });
  child.once('error', reject);
  child.once('exit', (code) => reject(new Error('Isolated test Chromium exited before sending results: ' + code)));
  try {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for browser history test')), 20_000);
    try {
      assert.equal(await promise, '');
    } finally {
      clearTimeout(timer);
    }
  } finally {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      const exited = new Promise<void>((done) => child.once('exit', () => done()));
      if (process.platform === 'win32') {
        await new Promise<void>((done) => {
          execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, (error) => {
            if (error) child.kill();
            done();
          });
        });
      } else {
        child.kill();
      }
      await exited;
    }
  }
});
