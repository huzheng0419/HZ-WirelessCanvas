// cache-bust 2026-07-04 21:25:26
import { useEffect, useMemo, useRef, useState } from 'react';
import { Bot, Brain, ChevronDown, CircleDot, Crosshair, FileText, Focus, Maximize2, MousePointer2, Plus, Send, Sparkles, Trash2, X } from 'lucide-react';
import { NODE_REGISTRY } from '../config/nodeRegistry';
import type { NodeType } from '../types/canvas';
import { useApiKeysStore } from '../stores/apiKeys';
import { buildLlmModelOptions, type UiLlmModelOption } from '../utils/llmModels';

export type AgentCanvasSnapshot = {
  canvasId: string | null;
  canvasName: string;
  viewport: { x: number; y: number; zoom: number };
  nodeCount: number;
  edgeCount: number;
  selectedNodeIds: string[];
  nodes: Array<{
    id: string;
    type: string;
    label: string;
    position: { x: number; y: number };
    summary: string;
  }>;
  edges: Array<{
    id: string;
    source: string;
    target: string;
    sourceHandle?: string | null;
    targetHandle?: string | null;
  }>;
};

export type AgentCanvasCommand =
  | { action: 'add_node'; type: NodeType; data?: Record<string, any>; at?: 'center' | { x: number; y: number } }
  | { action: 'select_node'; nodeId?: string; nodeIds?: string[] }
  | { action: 'delete_selected' }
  | { action: 'focus_node'; nodeId: string; zoom?: number }
  | { action: 'fit_view' }
  | { action: 'set_viewport'; x: number; y: number; zoom?: number }
  | { action: 'update_node_data'; nodeId: string; data: Record<string, any> };

export type AgentCanvasCommandResult = {
  ok: boolean;
  action: string;
  message: string;
};

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  content: string;
  timestamp: Date;
}

interface AgentPanelProps {
  isOpen: boolean;
  onClose: () => void;
  snapshot: AgentCanvasSnapshot;
  onExecuteCommands: (commands: AgentCanvasCommand[]) => Promise<AgentCanvasCommandResult[]>;
}

const MODELS = [
  { id: 'gpt-5', label: 'GPT-5' },
  { id: 'gpt-4.1', label: 'GPT-4.1' },
  { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash Preview' },
  { id: 'qwen-max', label: 'Qwen Max' },
];

function mergeAgentFallbackModels(options: UiLlmModelOption[]): UiLlmModelOption[] {
  const out = [...options];
  const seen = new Set(out.map((item) => item.id));
  for (const item of MODELS) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push({ ...item, source: 'builtin' });
  }
  return out;
}

const TOOL_CARDS = [
  { icon: Plus, label: '创建节点', hint: 'add_node' },
  { icon: MousePointer2, label: '选择节点', hint: 'select_node' },
  { icon: Focus, label: '定位节点', hint: 'focus_node' },
  { icon: Maximize2, label: '总览画布', hint: 'fit_view' },
];

const VISIBLE_NODE_TYPES = NODE_REGISTRY.filter((item) => !item.hidden).map((item) => ({
  type: item.type,
  label: item.label,
  category: item.category,
  description: item.description,
}));

function buildSystemPrompt(snapshot: AgentCanvasSnapshot) {
  return `你是嵌入在无限画布右下角的 Agent 控制台。你可以聊天，也可以通过工具控制当前画布。

当前画布快照:
${JSON.stringify(snapshot, null, 2)}

可创建节点类型:
${JSON.stringify(VISIBLE_NODE_TYPES, null, 2)}

你只能输出以下 JSON 结构，不要输出 Markdown 代码块:
{
  "reply": "给用户看的中文回复",
  "commands": [
    { "action": "add_node", "type": "text", "data": { "prompt": "文本内容" }, "at": "center" },
    { "action": "select_node", "nodeIds": ["node-id"] },
    { "action": "focus_node", "nodeId": "node-id", "zoom": 1 },
    { "action": "fit_view" },
    { "action": "delete_selected" },
    { "action": "update_node_data", "nodeId": "node-id", "data": { "prompt": "新内容" } },
    { "action": "set_viewport", "x": 0, "y": 0, "zoom": 1 }
  ]
}

规则:
1. 用户要求控制画布时，把动作放入 commands。
2. 不确定节点 ID 时，先根据当前快照选择最可能的节点；仍不确定就回复让用户选中节点。
3. 创建文本、灵感、BP、LLM、图像、视频等节点时，尽量把用户输入写入 prompt/text/label 等节点 data。
4. 不要编造不存在的节点类型。`;
}

function extractContent(payload: any): string {
  if (typeof payload?.content === 'string') return payload.content;
  if (typeof payload?.data?.content === 'string') return payload.data.content;
  if (typeof payload?.choices?.[0]?.message?.content === 'string') return payload.choices[0].message.content;
  if (typeof payload?.data?.choices?.[0]?.message?.content === 'string') return payload.data.choices[0].message.content;
  return '';
}

function parseAgentJson(text: string): { reply: string; commands: AgentCanvasCommand[] } {
  const cleaned = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
  const first = cleaned.indexOf('{');
  const last = cleaned.lastIndexOf('}');
  const jsonText = first >= 0 && last > first ? cleaned.slice(first, last + 1) : cleaned;
  const parsed = JSON.parse(jsonText);
  return {
    reply: typeof parsed.reply === 'string' ? parsed.reply : '',
    commands: Array.isArray(parsed.commands) ? parsed.commands : [],
  };
}

function commandSummary(results: AgentCanvasCommandResult[]) {
  if (results.length === 0) return '';
  return results.map((item) => `${item.ok ? 'OK' : '失败'} · ${item.message}`).join('\n');
}

function getMentionQuery(text: string, caret: number): { start: number; end: number; query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf('@');
  if (at < 0) return null;
  const query = before.slice(at + 1);
  if (/[\r\n]/.test(query)) return null;
  if (/\s/.test(query)) return null;
  return { start: at, end: caret, query };
}

function nodeMentionToken(node: AgentCanvasSnapshot['nodes'][number]) {
  const label = (node.label || node.type || 'node').replace(/[()\r\n]/g, '').slice(0, 24);
  return `@${label}(${node.id})`;
}

function findMentionTokenForDelete(text: string, caret: number, key: 'Backspace' | 'Delete') {
  const mentionPattern = /@[^\s@()]+\([^)]+\)/g;
  let match: RegExpExecArray | null;
  while ((match = mentionPattern.exec(text))) {
    const start = match.index;
    const end = start + match[0].length;
    if (key === 'Backspace' && caret > start && caret <= end) return { start, end };
    if (key === 'Delete' && caret >= start && caret < end) return { start, end };
  }
  return null;
}

export default function AgentPanel({ isOpen, onClose, snapshot, onExecuteCommands }: AgentPanelProps) {
  const [model, setModel] = useState(MODELS[0].id);
  const apiSettings = useApiKeysStore((s) => s.settings);
  const modelOptions = useMemo(() => {
    const options = mergeAgentFallbackModels(
      buildLlmModelOptions(apiSettings, 'agent', { includeImageOutput: false, includeAdvanced: false }),
    );
    return options.some((item) => item.id === model)
      ? options
      : [{ id: model, label: model, source: 'settings' as const }, ...options];
  }, [apiSettings, model]);
  const [input, setInput] = useState('');
  const [caretIndex, setCaretIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<ChatMessage[]>([]);
  const endRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const selectedLabel = useMemo(() => {
    if (snapshot.selectedNodeIds.length === 0) return '未选中节点';
    if (snapshot.selectedNodeIds.length === 1) return `已选中 ${snapshot.selectedNodeIds[0]}`;
    return `已选中 ${snapshot.selectedNodeIds.length} 个节点`;
  }, [snapshot.selectedNodeIds]);

  const mentionQuery = useMemo(() => getMentionQuery(input, caretIndex), [input, caretIndex]);
  const mentionCandidates = useMemo(() => {
    if (!mentionQuery) return [];
    const q = mentionQuery.query.trim().toLowerCase();
    return snapshot.nodes
      .filter((node) => {
        if (!q) return true;
        return [node.id, node.type, node.label, node.summary].some((value) => String(value || '').toLowerCase().includes(q));
      })
      .slice(0, 8);
  }, [mentionQuery, snapshot.nodes]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [history, busy]);

  const pushMessage = (message: Omit<ChatMessage, 'id' | 'timestamp'>) => {
    setHistory((prev) => [
      ...prev,
      { ...message, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, timestamp: new Date() },
    ]);
  };

  const sendMessage = async () => {
    const text = input.trim();
    if (!text || busy) return;

    const userMessage: ChatMessage = {
      id: `${Date.now()}-user`,
      role: 'user',
      content: text,
      timestamp: new Date(),
    };
    setHistory((prev) => [...prev, userMessage]);
    setInput('');
    setBusy(true);

    try {
      const messages = [
        { role: 'system', content: buildSystemPrompt(snapshot) },
        ...history
          .filter((item) => item.role !== 'tool')
          .slice(-8)
          .map((item) => ({ role: item.role, content: item.content })),
        { role: 'user', content: text },
      ];

      const response = await fetch('/api/proxy/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages,
          temperature: 0.2,
          max_tokens: 1800,
          stream: false,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || `HTTP ${response.status}`);

      const content = extractContent(payload);
      if (!content) throw new Error('模型没有返回内容');

      let parsed: { reply: string; commands: AgentCanvasCommand[] };
      try {
        parsed = parseAgentJson(content);
      } catch {
        parsed = { reply: content, commands: [] };
      }

      const results = parsed.commands.length > 0 ? await onExecuteCommands(parsed.commands) : [];
      pushMessage({
        role: 'assistant',
        content: parsed.reply || (results.length > 0 ? '已执行画布操作。' : '我收到了。'),
      });
      if (results.length > 0) {
        pushMessage({ role: 'tool', content: commandSummary(results) });
      }
    } catch (error: any) {
      pushMessage({ role: 'assistant', content: `请求失败: ${error?.message || String(error)}` });
    } finally {
      setBusy(false);
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.key === 'Backspace' || event.key === 'Delete') && event.currentTarget.selectionStart === event.currentTarget.selectionEnd) {
      const caret = event.currentTarget.selectionStart ?? caretIndex;
      const token = findMentionTokenForDelete(input, caret, event.key);
      if (token) {
        event.preventDefault();
        const next = `${input.slice(0, token.start)}${input.slice(token.end)}`;
        setInput(next);
        setCaretIndex(token.start);
        window.requestAnimationFrame(() => {
          textareaRef.current?.focus();
          textareaRef.current?.setSelectionRange(token.start, token.start);
        });
        return;
      }
    }
    if (mentionCandidates.length > 0 && (event.key === 'Escape' || event.key === 'Tab')) {
      event.preventDefault();
      setCaretIndex(-1);
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void sendMessage();
    }
  };

  const syncCaret = (target: HTMLTextAreaElement) => {
    setCaretIndex(target.selectionStart ?? target.value.length);
  };

  const insertMention = (node: AgentCanvasSnapshot['nodes'][number]) => {
    if (!mentionQuery) return;
    const token = nodeMentionToken(node);
    const next = `${input.slice(0, mentionQuery.start)}${token} ${input.slice(mentionQuery.end)}`;
    const nextCaret = mentionQuery.start + token.length + 1;
    setInput(next);
    setCaretIndex(nextCaret);
    window.requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(nextCaret, nextCaret);
    });
  };

  if (!isOpen) return null;

  return (
    <div
      className="t8-agent-panel t8-panel fixed bottom-6 right-6 z-50 flex h-[680px] w-[420px] max-h-[calc(100vh-72px)] flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-950/95 text-white shadow-2xl backdrop-blur-xl nodrag nowheel"
      data-canvas-floating-ui="agent-panel"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="t8-agent-panel__section flex items-center justify-between border-b border-white/10 px-4 py-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="t8-agent-panel__accent-icon flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-300">
            <Bot size={20} />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">智能体助手</div>
            <div className="t8-agent-panel__muted truncate text-xs text-zinc-400">带工具权限的 Agent 控制台</div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button className="t8-agent-panel__icon-button rounded-lg p-2 text-zinc-400 hover:bg-white/10 hover:text-white" title="清空对话" onClick={() => setHistory([])}>
            <Trash2 size={16} />
          </button>
          <button className="t8-agent-panel__icon-button rounded-lg p-2 text-zinc-400 hover:bg-white/10 hover:text-white" title="关闭" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
      </div>

      <div className="t8-agent-panel__section border-b border-white/10 px-4 py-3">
        <div className="grid grid-cols-4 gap-2">
          {TOOL_CARDS.map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.hint} className="t8-agent-panel__card rounded-xl border border-white/10 bg-white/[0.04] px-2 py-2">
                <Icon size={15} className="t8-agent-panel__accent-text mb-1 text-cyan-300" />
                <div className="truncate text-[11px] text-zinc-200">{item.label}</div>
                <div className="t8-agent-panel__muted truncate text-[10px] text-zinc-500">{item.hint}</div>
              </div>
            );
          })}
        </div>
        <div className="t8-agent-panel__muted mt-3 flex items-center justify-between gap-2 text-xs text-zinc-400">
          <span className="inline-flex items-center gap-1">
            <CircleDot size={12} className="text-emerald-400" />
            {snapshot.nodeCount} 节点 / {snapshot.edgeCount} 连线
          </span>
          <span className="inline-flex min-w-0 items-center gap-1 truncate">
            <Crosshair size={12} />
            <span className="truncate">{selectedLabel}</span>
          </span>
        </div>
      </div>

      <div className="t8-agent-panel__body flex-1 overflow-y-auto px-4 py-4">
        {history.length === 0 ? (
          <div className="t8-agent-panel__empty flex h-full flex-col items-center justify-center text-center text-zinc-400">
            <Sparkles className="t8-agent-panel__accent-text mb-3 text-cyan-300" size={30} />
            <div className="text-sm text-zinc-200">可以直接让它控制画布</div>
            <div className="mt-2 max-w-[300px] text-xs leading-relaxed">
              例如: “创建一个文本节点写入这段剧情”、“定位到第一个图像节点”、“选中所有 LLM 节点”。
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {history.map((item) => (
              <div key={item.id} className={`flex ${item.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`t8-agent-panel__message max-w-[86%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm leading-relaxed ${
                    item.role === 'user'
                      ? 't8-agent-panel__message--user bg-cyan-500 text-zinc-950'
                      : item.role === 'tool'
                        ? 't8-agent-panel__message--tool border border-emerald-500/30 bg-emerald-500/10 text-emerald-100'
                        : 't8-agent-panel__message--assistant bg-white/10 text-zinc-100'
                  }`}
                >
                  {item.content}
                </div>
              </div>
            ))}
            {busy && (
              <div className="flex justify-start">
                <div className="t8-agent-panel__message t8-agent-panel__message--assistant rounded-2xl bg-white/10 px-3 py-2 text-sm text-zinc-300">正在思考并准备工具调用...</div>
              </div>
            )}
            <div ref={endRef} />
          </div>
        )}
      </div>

      <div className="t8-agent-panel__section border-t border-white/10 p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <label className="t8-agent-panel__muted flex items-center gap-1 text-xs text-zinc-400">
            <Brain size={13} />
            模型
          </label>
          <div className="relative">
            <select
              value={model}
              onChange={(event) => setModel(event.target.value)}
              className="t8-agent-panel__select appearance-none rounded-lg border border-white/10 bg-white/10 py-1 pl-2 pr-7 text-xs text-zinc-100 outline-none"
            >
              {modelOptions.map((item) => (
                <option key={item.id} value={item.id} className="t8-agent-panel__select-option bg-zinc-900">
                  {item.label}
                </option>
              ))}
            </select>
            <ChevronDown size={13} className="t8-agent-panel__muted pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400" />
          </div>
        </div>
        <div className="flex items-end gap-2">
          <div className="relative flex-1">
            {mentionCandidates.length > 0 && (
              <div className="t8-agent-panel__mention-menu absolute bottom-full left-0 z-10 mb-2 max-h-56 w-full overflow-y-auto rounded-xl border border-white/10 bg-zinc-900 p-1 shadow-2xl">
                {mentionCandidates.map((node) => (
                  <button
                    key={node.id}
                    type="button"
                    className="t8-agent-panel__mention-item flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-xs hover:bg-white/10"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => insertMention(node)}
                  >
                    <span className="t8-agent-panel__badge shrink-0 rounded-md bg-cyan-500/15 px-1.5 py-0.5 text-[10px] text-cyan-200">{node.type}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-zinc-100">{node.label || node.id}</span>
                      <span className="t8-agent-panel__muted block truncate text-zinc-500">{node.id}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(event) => {
                setInput(event.target.value);
                syncCaret(event.target);
              }}
              onClick={(event) => syncCaret(event.currentTarget)}
              onKeyUp={(event) => syncCaret(event.currentTarget)}
              onSelect={(event) => syncCaret(event.currentTarget)}
              onKeyDown={handleKeyDown}
              placeholder="输入指令或问题，输入 @ 可选择节点..."
              className="t8-agent-panel__textarea h-20 w-full resize-none rounded-xl border border-white/10 bg-white/[0.06] px-3 py-2 text-sm text-white outline-none placeholder:text-zinc-500 focus:border-cyan-400/60"
            />
          </div>
          <button
            className="t8-agent-panel__send flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-cyan-400 text-zinc-950 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!input.trim() || busy}
            onClick={() => void sendMessage()}
            title="发送"
          >
            {busy ? <FileText size={16} /> : <Send size={16} />}
          </button>
        </div>
      </div>
    </div>
  );
}
