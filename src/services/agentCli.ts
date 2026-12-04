import { asAgentMaterialReferences, normalizeWorkBuddyTurn, type AgentModelMessage } from './agentMcp.ts';

export type AgentRuntime = 'api' | 'codex-cli' | 'doubao-cli' | 'workbuddy-cli' | 'antigravity-cli';
export type CliAgentRuntime = Exclude<AgentRuntime, 'api'>;
export type AgentCliStatus = { available: boolean; signedIn: boolean | null; message: string; setupSupported?: boolean };
export type AgentCliPhase = 'locating' | 'preparing' | 'waiting';

export class AgentCliLoginRequired extends Error {}

export const AGENT_RUNTIME_LABELS: Record<AgentRuntime, string> = {
  api: 'API 模型',
  'codex-cli': 'Codex CLI',
  'doubao-cli': '豆包 CLI',
  'workbuddy-cli': 'WorkBuddy Code CLI',
  'antigravity-cli': 'Antigravity CLI',
};

const RUNTIME_STORAGE_KEY = 't8-agent-runtime';

export function readAgentRuntime(): AgentRuntime {
  try {
    const saved = window.localStorage.getItem(RUNTIME_STORAGE_KEY);
    if (saved && Object.hasOwn(AGENT_RUNTIME_LABELS, saved)) return saved as AgentRuntime;
  } catch { /* The panel also works without local storage. */ }
  return 'api';
}

export function rememberAgentRuntime(runtime: AgentRuntime) {
  try { window.localStorage.setItem(RUNTIME_STORAGE_KEY, runtime); } catch { /* Preference is optional. */ }
}

export async function readAgentCliStatus(runtime: CliAgentRuntime, signal: AbortSignal): Promise<AgentCliStatus> {
  const response = await fetch(`/api/mcp/agent/cli/status?runtime=${encodeURIComponent(runtime)}`, { signal, cache: 'no-store' });
  return parseAgentCliStatus(response, runtime);
}

export async function detectAndConnectCodex(signal: AbortSignal): Promise<AgentCliStatus> {
  const response = await fetch('/api/mcp/agent/cli/codex/connect', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal, cache: 'no-store',
  });
  if (response.status === 404) return readAgentCliStatus('codex-cli', signal);
  return parseAgentCliStatus(response, 'codex-cli');
}

async function parseAgentCliStatus(response: Response, runtime: CliAgentRuntime): Promise<AgentCliStatus> {
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error || `检测 ${AGENT_RUNTIME_LABELS[runtime]} 失败（HTTP ${response.status}）`);
  const status = payload?.data;
  if (typeof status?.available !== 'boolean' || (status.signedIn !== null && typeof status.signedIn !== 'boolean')
    || typeof status.message !== 'string') throw new Error(`画布后端没有返回有效的 ${AGENT_RUNTIME_LABELS[runtime]} 登录状态。`);
  return status;
}

export async function requestAgentCliTurn(
  runtime: CliAgentRuntime,
  messages: AgentModelMessage[],
  signal: AbortSignal,
  doubaoConversationId?: string,
  onProgress?: (phase: AgentCliPhase) => void,
  currentMessageIndex?: number,
  onReasoning?: (chunk: string) => void,
): Promise<string> {
  const readTurn = (value: string) => runtime === 'workbuddy-cli' ? normalizeWorkBuddyTurn(value) : value;
  const content = runtime === 'workbuddy-cli' || runtime === 'antigravity-cli' ? asAgentMaterialReferences(messages) : messages.map((message) => {
    if (typeof message.content === 'string') return message;
    const parts = message.content.map((part) => part.type === 'audio_url'
      ? { type: 'text' as const, text: '前面的音频未随本轮 CLI 请求传输，本轮无法听取。' }
      : part);
    return { ...message, content: parts };
  });
  const response = await fetch('/api/mcp/agent/cli/turn', {
    method: 'POST', headers: {
      'Content-Type': 'application/json',
      ...(onProgress || onReasoning ? { Accept: 'application/x-ndjson' } : {}),
    }, signal,
    body: JSON.stringify({
      runtime, messages: content,
      ...(onReasoning ? { includeReasoning: true } : {}),
      ...(runtime === 'doubao-cli' && doubaoConversationId ? { doubaoConversationId } : {}),
      ...(runtime === 'doubao-cli' && currentMessageIndex !== undefined ? { currentMessageIndex } : {}),
    }),
  });
  if (response.ok && response.headers.get('content-type')?.includes('application/x-ndjson')) {
    if (!response.body) throw new Error('未收到 CLI 结果');
    for await (const event of readCliEvents<AgentCliTurnEvent>(response.body)) {
      if (event.type === 'progress') onProgress?.(event.phase);
      if (event.type === 'reasoning' && typeof event.content === 'string') onReasoning?.(event.content);
      if (event.type === 'error') {
        if (event.loginRequired) throw new AgentCliLoginRequired(event.message || '请重新连接助手');
        throw new Error(event.message || 'CLI 请求失败');
      }
      if (event.type === 'result' && typeof event.content === 'string' && event.content.trim()) return readTurn(event.content);
    }
    throw new Error('CLI 没有返回内容');
  }
  const payload = await response.json();
  if (response.status === 401) throw new AgentCliLoginRequired(payload.error || '请重新连接助手');
  if (!response.ok) throw new Error(payload.error || `HTTP ${response.status}`);
  if (typeof payload.data?.content !== 'string' || !payload.data.content.trim()) throw new Error('CLI 没有返回内容');
  return readTurn(payload.data.content);
}

export async function requestCodexLogin(signal: AbortSignal, switchAccount = false, setup?: Omit<CliLoginSetup, 'switchAccount'> & { onUrl: (url: string) => void }): Promise<AgentCliStatus> {
  const response = await startCliLogin('codex', signal, { switchAccount, installIfMissing: setup?.installIfMissing }, Boolean(setup));
  if (response.status === 404) throw new Error('画布后端缺少 Codex 登录接口。请更新画布，或复制登录命令到终端运行。');
  if (setup && response.ok && response.headers.get('Content-Type')?.includes('application/x-ndjson')) {
    return readBrowserCliLogin(response, 'Codex', setup.onUrl, setup.onSetup);
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.data?.signedIn !== true) {
    throw new Error(payload?.error || '未能确认 Codex 登录，请刷新状态或在终端登录。');
  }
  return payload.data;
}

type CliLoginOptions = { installIfMissing?: boolean; switchAccount?: boolean };
type CliLoginSetup = CliLoginOptions & { onSetup: (message: string) => void };

function startCliLogin(provider: 'codex' | 'doubao' | 'workbuddy', signal: AbortSignal, { installIfMissing, switchAccount }: CliLoginOptions, stream = false) {
  return fetch(`/api/mcp/agent/cli/${provider}/login`, {
    method: 'POST', signal, cache: 'no-store',
    headers: { 'Content-Type': 'application/json', ...(stream ? { Accept: 'application/x-ndjson' } : {}) },
    body: JSON.stringify({ installIfMissing, switchAccount }),
  });
}

export async function requestDoubaoLogin(signal: AbortSignal, onQr: (image: string) => void, setup: CliLoginSetup): Promise<void> {
  const response = await startCliLogin('doubao', signal, setup);
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(payload?.error || `HTTP ${response.status}`);
  }
  if (!response.body) throw new Error('未收到豆包登录结果');
  for await (const event of readCliEvents<CliLoginEvent>(response.body)) {
    if (event.type === 'setup' && typeof event.message === 'string') setup.onSetup(event.message);
    if (event.type === 'qr' && typeof event.image === 'string' && event.image.startsWith('data:image/png;base64,')) onQr(event.image);
    if (event.type === 'error') throw new Error(event.message || '登录失败');
    if (event.type === 'signed-in') return;
  }
  throw new Error('登录连接已结束，请刷新状态或重新获取二维码');
}

export async function requestWorkbuddyLogin(signal: AbortSignal, onUrl: (url: string) => void, setup: CliLoginSetup): Promise<AgentCliStatus> {
  const response = await startCliLogin('workbuddy', signal, setup);
  if (response.status === 404) throw new Error('画布后端缺少 WorkBuddy 登录接口，请更新画布。');
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(payload?.error || `HTTP ${response.status}`);
  }
  return readBrowserCliLogin(response, 'WorkBuddy', onUrl, setup.onSetup);
}

async function readBrowserCliLogin(response: Response, name: 'Codex' | 'WorkBuddy', onUrl: (url: string) => void, onSetup: (message: string) => void): Promise<AgentCliStatus> {
  if (!response.body) throw new Error(`未收到 ${name} 登录结果`);
  for await (const event of readCliEvents<CliLoginEvent>(response.body)) {
    if (event.type === 'setup' && typeof event.message === 'string') onSetup(event.message);
    if (event.type === 'url' && typeof event.url === 'string') {
      const url = new URL(event.url);
      if (url.protocol !== 'https:' || url.username || url.password || url.port
        || name === 'Codex' && (url.hostname !== 'auth.openai.com' || url.pathname !== '/oauth/authorize')) {
        throw new Error(`${name} 授权地址无效，请重新登录`);
      }
      onUrl(url.href);
    }
    if (event.type === 'error') throw new Error(event.message || `${name} 登录失败`);
    if (event.type === 'signed-in' && event.status?.available === true && event.status.signedIn === true
      && typeof event.status.message === 'string') return event.status;
  }
  throw new Error(`未能确认 ${name} 登录，请刷新状态或重试。`);
}

type CliLoginEvent = { type?: string; image?: unknown; url?: unknown; message?: string; status?: AgentCliStatus };
type AgentCliTurnEvent =
  | { type: 'progress'; phase: AgentCliPhase }
  | { type: 'reasoning'; content: string }
  | { type: 'result'; content: string }
  | { type: 'error'; message: string; loginRequired?: boolean };

async function* readCliEvents<T>(body: ReadableStream<Uint8Array>): AsyncGenerator<T> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let remaining = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      remaining += decoder.decode(value, { stream: true });
      const lines = remaining.split('\n');
      remaining = lines.pop() || '';
      for (const line of lines) {
        if (line.trim()) yield JSON.parse(line) as T;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
