import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AgentRuntime } from '../services/agentCli';
import {
  appendAgentChatMessage,
  clearAgentChatHistory,
  createAgentChatHistory,
  readAgentChatHistory,
  type AgentChatHistory,
  type AgentChatMessage,
  type AgentChatScope,
} from '../services/agentChatHistory';

type ChatRecord = {
  history: AgentChatHistory | null;
  memoryOnly: boolean;
  error: string | null;
  pending: Promise<void>;
};

type ActiveChat = {
  key: string;
  scope: AgentChatScope | null;
  record: ChatRecord;
  loading: boolean;
  clearing: boolean;
};

type ChatView = {
  chat: ActiveChat;
  history: AgentChatHistory | null;
  ready: boolean;
  error: string | null;
};

const EMPTY_MESSAGES: AgentChatMessage[] = [];
const SAVE_ERROR = '无法保存 Agent 聊天记忆。新消息仅保留在当前页面。';

function queueHistoryChange<T>(record: ChatRecord, operation: () => Promise<T>): Promise<T> {
  const result = record.pending.then(operation);
  record.pending = result.then(() => undefined, () => undefined);
  return result;
}

export function useAgentChatHistory(
  canvasId: string | null,
  conversationId: string,
  runtime: AgentRuntime,
  isOpen: boolean,
) {
  const scope = useMemo<AgentChatScope | null>(() => (
    canvasId && runtime !== 'api' ? { canvasId, conversationId, runtime } : null
  ), [canvasId, conversationId, runtime]);
  const key = JSON.stringify([canvasId, conversationId, runtime]);
  const records = useRef(new Map<string, ChatRecord>());
  const active = useRef<ActiveChat | null>(null);
  const [view, setView] = useState<ChatView | null>(null);

  const publish = useCallback((chat: ActiveChat) => {
    if (active.current !== chat) return;
    setView({
      chat,
      history: chat.record.history,
      ready: !chat.loading && !chat.clearing && chat.record.history !== null,
      error: chat.record.error,
    });
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) return;
    let record = records.current.get(key);
    if (!record) {
      record = {
        history: scope ? null : createAgentChatHistory(),
        memoryOnly: !scope,
        error: null,
        pending: Promise.resolve(),
      };
      records.current.set(key, record);
    }

    const chat: ActiveChat = { key, scope, record, loading: Boolean(scope && !record.memoryOnly), clearing: false };
    active.current = chat;
    publish(chat);
    if (scope && chat.loading) {
      void queueHistoryChange(chat.record, async () => {
        if (active.current !== chat) return;
        try {
          // A write from the previous open view may have fallen back while this read was queued.
          if (chat.record.memoryOnly) return;
          const history = await readAgentChatHistory(scope);
          if (active.current !== chat) return;
          chat.record.history = history;
          chat.record.error = null;
        } catch {
          if (active.current !== chat) return;
          chat.record.history ??= createAgentChatHistory();
          chat.record.memoryOnly = true;
          chat.record.error = '无法恢复已保存的 Agent 对话。新消息仅保留在当前页面。';
        } finally {
          chat.loading = false;
          publish(chat);
        }
      });
    }
    return () => {
      if (active.current === chat) active.current = null;
    };
  }, [isOpen, key, publish, scope]);

  const current = isOpen && view?.chat.key === key ? view : null;
  const historyGeneration = current?.history?.generation;

  const appendMessage = async (message: AgentChatMessage): Promise<boolean> => {
    const chat = current?.chat;
    if (!chat || chat !== active.current || chat.loading || chat.clearing || !historyGeneration) return false;
    const { record } = chat;
    return queueHistoryChange(record, async () => {
      const history = record.history;
      if (history?.generation !== historyGeneration) return false;
      if (chat.scope && !record.memoryOnly) {
        try {
          record.history = await appendAgentChatMessage(chat.scope, historyGeneration, message);
          record.error = null;
          publish(chat);
          return active.current === chat && record.history.generation === historyGeneration;
        } catch {
          record.memoryOnly = true;
          record.error = SAVE_ERROR;
        }
      }
      if (!history.messages.some((item) => item.id === message.id)) {
        record.history = { ...history, messages: [...history.messages, message] };
      }
      publish(chat);
      return active.current === chat;
    });
  };

  const clearHistory = async (): Promise<boolean> => {
    const chat = current?.chat;
    if (!chat || chat !== active.current || chat.loading || chat.clearing) return false;
    chat.clearing = true;
    publish(chat);
    const { record } = chat;
    return queueHistoryChange(record, async () => {
      try {
        record.history = chat.scope ? await clearAgentChatHistory(chat.scope) : createAgentChatHistory();
        record.memoryOnly = !chat.scope;
        record.error = null;
        return active.current === chat;
      } catch {
        if (record.memoryOnly) {
          record.history = createAgentChatHistory();
          record.error = '已清空当前页面的对话。暂时无法删除之前保存的聊天记录。';
          return active.current === chat;
        }
        record.error = '无法清空已保存的 Agent 对话。请重试。';
        return false;
      } finally {
        chat.clearing = false;
        publish(chat);
      }
    });
  };

  return {
    history: current?.history?.messages ?? EMPTY_MESSAGES,
    historyReady: current?.ready ?? false,
    historyError: current?.error ?? null,
    historyGeneration,
    appendMessage,
    clearHistory,
  };
}
