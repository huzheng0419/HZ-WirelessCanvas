import type { AgentMentionMedia } from '../components/agentMentions';
import type { AgentAttachment, AgentContentPart } from './agentAttachments';
import type { AgentRuntime } from './agentCli';

export interface AgentChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  content: string;
  modelContent?: string | AgentContentPart[];
  reasoning?: string;
  attachments?: AgentAttachment[];
  materials?: AgentMentionMedia[];
  timestamp: Date;
  script?: { label: string; mode: string };
}

export type AgentChatScope = { canvasId: string; conversationId: string; runtime: AgentRuntime };
export type AgentChatHistory = { generation: string; messages: AgentChatMessage[] };
type AgentChatTab = { id: string; runtime: AgentRuntime };
export type AgentChatLayout = { tabs: AgentChatTab[]; activeId: string };
export type AgentChatLayoutChange =
  | { type: 'add'; tab: AgentChatTab }
  | { type: 'select'; tabId: string }
  | { type: 'runtime'; tabId: string; runtime: AgentRuntime };

const DATABASE_NAME = 't8-agent-chat-history';
const DATABASE_VERSION = 1;
const LAYOUT_STORE = 'layouts';
const HISTORY_STORE = 'histories';

let databasePromise: Promise<IDBDatabase> | undefined;

export function createAgentChatId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export function createAgentChatLayout(defaultRuntime: AgentRuntime): AgentChatLayout {
  const id = createAgentChatId();
  return { activeId: id, tabs: [{ id, runtime: defaultRuntime }] };
}

export function applyAgentChatLayoutChange(layout: AgentChatLayout, change: AgentChatLayoutChange): AgentChatLayout {
  if (change.type === 'add') {
    if (layout.tabs.some((tab) => tab.id === change.tab.id)) return layout;
    return { tabs: [...layout.tabs, change.tab], activeId: change.tab.id };
  }
  const tab = layout.tabs.find((item) => item.id === change.tabId);
  if (!tab) return layout;
  if (change.type === 'select') return tab.id === layout.activeId ? layout : { ...layout, activeId: tab.id };
  if (tab.runtime === change.runtime) return layout;
  return { ...layout, tabs: layout.tabs.map((item) => item.id === tab.id ? { ...tab, runtime: change.runtime } : item) };
}

export function createAgentChatHistory(): AgentChatHistory {
  return { generation: createAgentChatId(), messages: [] };
}

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise;
  databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    let blocked = false;
    request.onupgradeneeded = () => {
      request.result.createObjectStore(LAYOUT_STORE);
      request.result.createObjectStore(HISTORY_STORE);
    };
    request.onerror = () => reject(request.error ?? new Error('无法读取 Agent 聊天历史'));
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Agent 聊天存储正在由其他窗口更新'));
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) {
        db.close();
        return;
      }
      db.onversionchange = () => {
        db.close();
        databasePromise = undefined;
      };
      db.onclose = () => { databasePromise = undefined; };
      resolve(db);
    };
  }).catch((error) => {
    databasePromise = undefined;
    throw error;
  });
  return databasePromise;
}

async function updateRecord<T>(
  storeName: string,
  key: IDBValidKey,
  update: (current: T | undefined) => T,
): Promise<T> {
  const db = await openDatabase();
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(storeName, 'readwrite');
    const store = transaction.objectStore(storeName);
    const request = store.get(key);
    let result: T;
    request.onsuccess = () => {
      try {
        const current = request.result as T | undefined;
        result = update(current);
        if (result !== current) store.put(result, key);
      } catch (error) {
        transaction.abort();
        reject(error);
      }
    };
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(transaction.error ?? new Error('Agent 聊天存储事务中断'));
  });
}

export function readAgentChatLayout(canvasId: string, defaultRuntime: AgentRuntime): Promise<AgentChatLayout> {
  return updateRecord(LAYOUT_STORE, canvasId, (current) => current ?? createAgentChatLayout(defaultRuntime));
}

export function updateAgentChatLayout(canvasId: string, defaultRuntime: AgentRuntime, change: AgentChatLayoutChange): Promise<AgentChatLayout> {
  return updateRecord<AgentChatLayout>(LAYOUT_STORE, canvasId, (current) => (
    applyAgentChatLayoutChange(current ?? createAgentChatLayout(defaultRuntime), change)
  ));
}

function historyKey({ canvasId, conversationId, runtime }: AgentChatScope): IDBValidKey {
  return [canvasId, conversationId, runtime];
}

export function readAgentChatHistory(scope: AgentChatScope): Promise<AgentChatHistory> {
  return updateRecord(HISTORY_STORE, historyKey(scope), (current) => current ?? createAgentChatHistory());
}

const isTemporaryUrl = (url: string) => /^\s*(data|blob):/i.test(url);
const omitTemporaryUrls = (value: string) => value.replace(
  /\b(?:data:[^,\s"'<>()[\]{}]*,[^\s"'<>()[\]{}]+|blob:[^\s"'<>()[\]{}]+)/gi,
  '[本地临时素材]',
);

function removeTemporaryMedia(message: AgentChatMessage): AgentChatMessage {
  const modelContent = typeof message.modelContent === 'string' ? omitTemporaryUrls(message.modelContent) : message.modelContent?.flatMap((part): AgentContentPart[] => {
    if (part.type === 'text') return [{ ...part, text: omitTemporaryUrls(part.text) }];
    const url = part.type === 'image_url' ? part.image_url.url : part.type === 'video_url' ? part.video_url.url : part.audio_url.url;
    return isTemporaryUrl(url) ? [] : [part];
  });
  return {
    ...message,
    content: omitTemporaryUrls(message.content),
    reasoning: message.reasoning === undefined ? undefined : omitTemporaryUrls(message.reasoning),
    modelContent: Array.isArray(modelContent) && !modelContent.length ? undefined : modelContent,
    attachments: message.attachments?.filter((item) => !isTemporaryUrl(item.url)).map((item) => ({
      ...item,
      name: omitTemporaryUrls(item.name),
      sourceUrl: item.sourceUrl && !isTemporaryUrl(item.sourceUrl) ? item.sourceUrl : undefined,
    })),
    materials: message.materials?.filter((item) => !isTemporaryUrl(item.url)).map((item) => ({
      ...item,
      name: item.name === undefined ? undefined : omitTemporaryUrls(item.name),
      sourceLabel: item.sourceLabel === undefined ? undefined : omitTemporaryUrls(item.sourceLabel),
    })),
    script: message.script && { ...message.script, label: omitTemporaryUrls(message.script.label) },
  };
}

export function appendAgentChatMessage(
  scope: AgentChatScope,
  generation: string,
  message: AgentChatMessage,
): Promise<AgentChatHistory> {
  return updateRecord<AgentChatHistory>(HISTORY_STORE, historyKey(scope), (current) => {
    const history = current ?? createAgentChatHistory();
    if (history.generation !== generation || history.messages.some((item) => item.id === message.id)) return history;
    return { generation, messages: [...history.messages, removeTemporaryMedia(message)] };
  });
}

export function clearAgentChatHistory(scope: AgentChatScope): Promise<AgentChatHistory> {
  return updateRecord(HISTORY_STORE, historyKey(scope), () => createAgentChatHistory());
}
