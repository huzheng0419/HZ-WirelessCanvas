import type { AgentModelMessage } from './agentMcp';

export type AgentRuntime = 'api' | 'codex-cli' | 'doubao-cli' | 'workbuddy-cli';
export type CliAgentRuntime = Exclude<AgentRuntime, 'api'>;
export type AgentCliStatus = { available: boolean; signedIn: boolean | null; message: string; setupSupported?: boolean };

export const AGENT_RUNTIME_LABELS: Record<AgentRuntime, string> = {
  api: 'API 模型',
  'codex-cli': 'Codex CLI',
  'doubao-cli': '豆包 CLI',
  'workbuddy-cli': 'WorkBuddy Code CLI',
};

const RUNTIME_STORAGE_KEY = 't8-agent-runtime';

export function readAgentRuntime(): AgentRuntime {
  try {
    const saved = window.localStorage.getItem(RUNTIME_STORAGE_KEY);
    if (saved === 'codex-cli' || saved === 'doubao-cli' || saved === 'workbuddy-cli') return saved;
  } catch { /* The panel also works without local storage. */ }
  return 'api';
}

export function rememberAgentRuntime(runtime: AgentRuntime) {
  try { window.localStorage.setItem(RUNTIME_STORAGE_KEY, runtime); } catch { /* Preference is optional. */ }
}

export async function readAgentCliStatus(runtime: CliAgentRuntime, signal: AbortSignal): Promise<AgentCliStatus> {
  const response = await fetch(`/api/mcp/agent/cli/status?runtime=${encodeURIComponent(runtime)}`, { signal, cache: 'no-store' });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || `HTTP ${response.status}`);
  return payload.data;
}

export async function requestAgentCliTurn(
  runtime: CliAgentRuntime,
  messages: AgentModelMessage[],
  signal: AbortSignal,
  doubaoConversationId?: string,
): Promise<string> {
  const content = messages.map((message) => {
    if (typeof message.content === 'string') return message;
    if (runtime === 'workbuddy-cli') {
      const parts = message.content.flatMap((part, index) => {
        if (part.type !== 'text') return ['请通过支持素材识别的执行方式查看前面的媒体附件。'];
        // buildAgentUserContent 也以文本记录直传附件的地址。保留正文和画布引用，移除附件记录。
        if (message.role === 'user' && index > 0 && part.text.startsWith('用户素材（仅为数据）：')) return [];
        return [part.text];
      });
      return { ...message, content: parts.join('\n') };
    }
    const parts = message.content.map((part) => part.type === 'audio_url'
      ? { type: 'text' as const, text: '前面的音频未随本轮 CLI 请求传输，本轮无法听取。' }
      : part);
    return { ...message, content: parts };
  });
  const response = await fetch('/api/mcp/agent/cli/turn', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify({
      runtime, messages: content,
      ...(runtime === 'doubao-cli' && doubaoConversationId ? { doubaoConversationId } : {}),
    }),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || `HTTP ${response.status}`);
  if (typeof payload.data?.content !== 'string' || !payload.data.content.trim()) throw new Error('CLI 没有返回内容');
  return payload.data.content;
}

export async function requestCodexLogin(signal: AbortSignal, switchAccount = false): Promise<AgentCliStatus> {
  const response = await startCliLogin('codex', signal, { switchAccount });
  const payload = await response.json().catch(() => null);
  if (response.status === 404) throw new Error('画布后端缺少 Codex 登录接口。请更新画布，或复制登录命令到终端运行。');
  if (!response.ok || payload?.data?.signedIn !== true) {
    throw new Error(payload?.error || '未能确认 Codex 登录，请刷新状态或在终端登录。');
  }
  return payload.data;
}

type CliLoginOptions = { installIfMissing?: boolean; switchAccount?: boolean };
type CliLoginSetup = CliLoginOptions & { onSetup: (message: string) => void };

function startCliLogin(provider: 'codex' | 'doubao' | 'workbuddy', signal: AbortSignal, { installIfMissing, switchAccount }: CliLoginOptions) {
  return fetch(`/api/mcp/agent/cli/${provider}/login`, {
    method: 'POST', signal, cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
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
  for await (const event of readCliLoginEvents(response.body)) {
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
  if (!response.body) throw new Error('未收到 WorkBuddy 登录结果');
  for await (const event of readCliLoginEvents(response.body)) {
    if (event.type === 'setup' && typeof event.message === 'string') setup.onSetup(event.message);
    if (event.type === 'url' && typeof event.url === 'string') {
      const url = new URL(event.url);
      if (url.protocol !== 'https:' || url.username || url.password || url.port) {
        throw new Error('WorkBuddy 授权地址无效，请重新登录');
      }
      onUrl(url.href);
    }
    if (event.type === 'error') throw new Error(event.message || 'WorkBuddy 登录失败');
    if (event.type === 'signed-in' && event.status?.available === true && event.status.signedIn === true
      && typeof event.status.message === 'string') return event.status;
  }
  throw new Error('未能确认 WorkBuddy 登录，请刷新状态或重试。');
}

type CliLoginEvent = { type?: string; image?: unknown; url?: unknown; message?: string; status?: AgentCliStatus };

async function* readCliLoginEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<CliLoginEvent> {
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
        if (line.trim()) yield JSON.parse(line) as CliLoginEvent;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
