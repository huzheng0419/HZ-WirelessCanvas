import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, CheckCircle2, Copy, ListFilter, Minus, Plus, Wand2, X } from 'lucide-react';
import { mapPromptBlankLineOffset, removePromptBlankLines } from '../utils/promptText';
import { promptHistoryAction, usePromptEditHistory, type PromptTextSnapshot } from '../hooks/usePromptEditHistory';

export type PromptExpandEditorKind = 'text' | 'json' | 'lines';

const PROMPT_EXPAND_FONT_SIZE_STORAGE_KEY = 't8.promptExpandFontSize';
const PROMPT_EXPAND_MIN_FONT_SIZE = 12;
const PROMPT_EXPAND_MAX_FONT_SIZE = 28;
const PROMPT_EXPAND_DEFAULT_FONT_SIZE = 14;

interface PromptExpandModalProps {
  open: boolean;
  title: string;
  value: string;
  onValueChange: (value: string) => void;
  onClose: () => void;
  onCancel: () => void;
  onApply?: () => void;
  placeholder?: string;
  isDark: boolean;
  readOnly?: boolean;
  mono?: boolean;
  editorKind?: PromptExpandEditorKind;
  children?: ReactNode;
}

function promptStats(value: string) {
  const text = String(value || '');
  const lines = text.length === 0 ? 1 : text.split(/\r\n|\r|\n/).length;
  return { chars: text.length, lines };
}

function clampPromptExpandFontSize(value: number) {
  if (!Number.isFinite(value)) return PROMPT_EXPAND_DEFAULT_FONT_SIZE;
  return Math.min(PROMPT_EXPAND_MAX_FONT_SIZE, Math.max(PROMPT_EXPAND_MIN_FONT_SIZE, Math.round(value)));
}

function readPromptExpandFontSize() {
  if (typeof window === 'undefined') return PROMPT_EXPAND_DEFAULT_FONT_SIZE;
  try {
    const saved = window.localStorage?.getItem(PROMPT_EXPAND_FONT_SIZE_STORAGE_KEY);
    return clampPromptExpandFontSize(saved ? Number(saved) : PROMPT_EXPAND_DEFAULT_FONT_SIZE);
  } catch {
    return PROMPT_EXPAND_DEFAULT_FONT_SIZE;
  }
}

async function copyText(value: string) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  if (typeof window !== 'undefined') window.prompt('复制文本:', value);
}

function formatJson(value: string) {
  const parsed = JSON.parse(value || '{}');
  return JSON.stringify(parsed, null, 2);
}

function validateJson(value: string) {
  JSON.parse(value || '{}');
}

function normalizeLines(value: string) {
  const seen = new Set<string>();
  const lines = String(value || '')
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => {
      const key = line.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  return lines.join('\n');
}

export default function PromptExpandModal({
  open,
  title,
  value,
  onValueChange,
  onClose,
  onCancel,
  onApply = onClose,
  placeholder,
  isDark,
  readOnly = false,
  mono = false,
  editorKind = 'text',
  children,
}: PromptExpandModalProps) {
  const stats = useMemo(() => promptStats(value), [value]);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const draftValueRef = useRef(value);
  const [compositionText, setCompositionText] = useState<string | null>(null);
  const [editingText, setEditingText] = useState<string | null>(null);
  const [toolMessage, setToolMessage] = useState('');
  const [fontSize, setFontSize] = useState(readPromptExpandFontSize);
  const editHistory = usePromptEditHistory<PromptTextSnapshot>();
  const readSnapshot = (text: string): PromptTextSnapshot => {
    const input = textareaRef.current;
    return {
      text,
      start: input ? Math.min(mapPromptBlankLineOffset(input.value, input.selectionStart), text.length) : text.length,
      end: input ? Math.min(mapPromptBlankLineOffset(input.value, input.selectionEnd), text.length) : text.length,
    };
  };

  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    const pending = pendingSelectionRef.current;
    if (!textarea || !pending || document.activeElement !== textarea) return;
    pendingSelectionRef.current = null;
    textarea.setSelectionRange(pending.start, pending.end);
  }, [value]);

  const handleValueChange = useCallback((nextValue: string, keepDraft = false) => {
    const sanitizedValue = removePromptBlankLines(nextValue);
    setEditingText(keepDraft ? nextValue : null);
    if (draftValueRef.current !== sanitizedValue) editHistory.record(readSnapshot(draftValueRef.current));
    draftValueRef.current = sanitizedValue;
    onValueChange(sanitizedValue);
  }, [editHistory, onValueChange]);

  useLayoutEffect(() => {
    if (value !== draftValueRef.current) setEditingText(null);
    draftValueRef.current = value;
  }, [value]);

  useEffect(() => {
    if (open) setToolMessage('');
  }, [open]);

  useEffect(() => {
    if (!open) {
      editHistory.clear();
      pendingSelectionRef.current = null;
      setCompositionText(null);
      setEditingText(null);
    }
  }, [editHistory, open]);

  useEffect(() => {
    if (open) setFontSize(readPromptExpandFontSize());
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (typeof window === 'undefined') return;
    try {
      window.localStorage?.setItem(PROMPT_EXPAND_FONT_SIZE_STORAGE_KEY, String(fontSize));
    } catch {
    }
  }, [fontSize, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        if (!readOnly) onApply();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onApply, onClose, open, readOnly]);

  const shellClass = `rounded-lg border shadow-2xl ${
        isDark ? 'border-white/10 bg-zinc-950 text-zinc-100' : 'border-black/10 bg-white text-zinc-900'
      }`;
  const btnBase = `inline-flex h-8 items-center justify-center gap-1.5 rounded-md border px-3 text-xs font-semibold transition-colors ${
        isDark ? 'border-white/10 hover:bg-white/10' : 'border-black/10 hover:bg-black/5'
      }`;
  const primaryBtn = 'inline-flex h-8 items-center justify-center gap-1.5 rounded-md bg-cyan-400 px-3 text-xs font-bold text-slate-950 hover:bg-cyan-300';
  const textareaCls = `h-full w-full resize-none rounded-md border px-3 py-2 leading-relaxed outline-none ${
        isDark
          ? 'border-white/10 bg-white/5 text-white placeholder:text-white/30 focus:border-cyan-300/60'
          : 'border-black/10 bg-black/[0.03] text-zinc-900 placeholder:text-zinc-400 focus:border-cyan-500/70'
      } ${mono ? 'font-mono' : ''}`;
  const toolBtn = `inline-flex h-8 items-center justify-center gap-1.5 rounded-md border px-3 text-xs font-semibold transition-colors ${
        isDark ? 'border-white/10 bg-white/[0.03] hover:bg-white/10' : 'border-black/10 bg-black/[0.02] hover:bg-black/5'
      }`;

  const adjustFontSize = useCallback((delta: number) => {
    setFontSize((prev) => clampPromptExpandFontSize(prev + delta));
  }, []);

  const handleTextareaWheel = useCallback((event: React.WheelEvent<HTMLTextAreaElement>) => {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      event.stopPropagation();
      adjustFontSize(event.deltaY < 0 ? 2 : -2);
    }
  }, [adjustFontSize]);

  if (!open || typeof document === 'undefined') return null;

  const handleFormatJson = () => {
    try {
      const formatted = formatJson(value);
      handleValueChange(formatted);
      setToolMessage('JSON 已格式化');
    } catch (error: any) {
      setToolMessage(`JSON 格式错误：${error?.message || '无法解析'}`);
    }
  };

  const handleValidateJson = () => {
    try {
      validateJson(value);
      setToolMessage('JSON 格式正确');
    } catch (error: any) {
      setToolMessage(`JSON 格式错误：${error?.message || '无法解析'}`);
    }
  };

  const handleNormalizeLines = () => {
    handleValueChange(normalizeLines(value));
    setToolMessage('已整理为空白去重列表');
  };

  return createPortal(
    <div
      data-canvas-floating-ui="prompt-expand-editor"
      className="fixed inset-0 z-[10080] flex items-center justify-center bg-black/45 p-3"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className={`${shellClass} flex h-[min(82vh,860px)] w-[min(1080px,calc(100vw-24px))] flex-col overflow-hidden`}
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (children || readOnly || compositionText !== null || event.nativeEvent.isComposing) return;
          const historyAction = promptHistoryAction(event);
          if (!historyAction) return;
          event.preventDefault();
          event.stopPropagation();
          const snapshot = editHistory.move(historyAction, readSnapshot(draftValueRef.current));
          if (snapshot) {
            textareaRef.current?.focus();
            pendingSelectionRef.current = snapshot;
            draftValueRef.current = snapshot.text;
            setEditingText(null);
            onValueChange(snapshot.text);
          }
        }}
        role="dialog"
        aria-modal="true"
        aria-label={title || '放大编辑提示词'}
      >
        <header
          className={`flex items-center justify-between gap-3 px-4 py-3 ${
            isDark ? 'border-b border-white/10' : 'border-b border-black/10'
          }`}
        >
          <div className="min-w-0">
            <div className="truncate text-sm font-bold">{title || '放大编辑提示词'}</div>
            <div className={`mt-0.5 text-[11px] ${isDark ? 'text-white/45' : 'text-zinc-500'}`}>
              {stats.chars} 字 · {stats.lines} 行 · Ctrl+滚轮 调字号 · Ctrl+Enter 完成 · Esc 关闭
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {/* font-size controls — always visible in header */}
            <div
              className={`nodrag nowheel inline-flex h-8 items-center gap-0.5 rounded border ${
                isDark ? 'border-white/10 bg-white/[0.06] text-white/70' : 'border-black/10 bg-black/[0.04] text-zinc-600'
              }`}
              style={{ fontSize: '11px' }}
            >
              <button
                type="button"
                className={`inline-flex h-7 w-7 items-center justify-center rounded-l font-bold ${fontSize <= PROMPT_EXPAND_MIN_FONT_SIZE ? 'opacity-25 cursor-default' : 'hover:bg-white/10 hover:text-white'}`}
                disabled={fontSize <= PROMPT_EXPAND_MIN_FONT_SIZE}
                onClick={() => adjustFontSize(-1)}
                title="缩小字号 (Ctrl+滚轮)"
                aria-label="缩小字号"
              >
                <Minus size={12} />
              </button>
              <span className="tabular-nums min-w-[28px] text-center select-none font-semibold" title={`字号 ${fontSize}px`}>{fontSize}px</span>
              <button
                type="button"
                className={`inline-flex h-7 w-7 items-center justify-center rounded-r font-bold ${fontSize >= PROMPT_EXPAND_MAX_FONT_SIZE ? 'opacity-25 cursor-default' : 'hover:bg-white/10 hover:text-white'}`}
                disabled={fontSize >= PROMPT_EXPAND_MAX_FONT_SIZE}
                onClick={() => adjustFontSize(1)}
                title="放大字号 (Ctrl+滚轮)"
                aria-label="放大字号"
              >
                <Plus size={12} />
              </button>
            </div>
            <button type="button" className={btnBase} onClick={onClose} title="关闭">
              <X size={14} />
            </button>
          </div>
        </header>

        <main className="flex min-h-0 flex-1 flex-col p-4">
          {editorKind !== 'text' && (
            <div className="mb-3 flex flex-wrap items-center gap-2">
              {editorKind === 'json' && (
                <>
                  <button type="button" className={toolBtn} onClick={handleFormatJson} disabled={readOnly}>
                    <Wand2 size={13} /> 格式化 JSON
                  </button>
                  <button type="button" className={toolBtn} onClick={handleValidateJson}>
                    <CheckCircle2 size={13} /> 校验 JSON
                  </button>
                </>
              )}
              {editorKind === 'lines' && (
                <button type="button" className={toolBtn} onClick={handleNormalizeLines} disabled={readOnly}>
                  <ListFilter size={13} /> 整理列表
                </button>
              )}
              {toolMessage && (
                <span className={`text-[11px] ${toolMessage.includes('错误') ? 'text-red-400' : isDark ? 'text-cyan-200' : 'text-cyan-700'}`}>
                  {toolMessage}
                </span>
              )}
            </div>
          )}
          <div className="min-h-0 flex-1 relative">
            {children ? (
              <>
                {/* Inject font-size into children via CSS */}
                <style>{`
                  [data-prompt-expand-font-target] {
                    font-size: ${fontSize}px !important;
                  }
                  [data-prompt-expand-font-target]::placeholder,
                  [data-placeholder]::before {
                    font-size: ${fontSize}px !important;
                  }
                `}</style>
                {children}
              </>
            ) : (
              <textarea
                autoFocus
                ref={textareaRef}
                readOnly={readOnly}
                wrap="soft"
                value={compositionText ?? editingText ?? value}
                onCompositionStart={(event) => setCompositionText(event.currentTarget.value)}
                onCompositionEnd={(event) => {
                  setCompositionText(null);
                  handleValueChange(event.currentTarget.value, true);
                }}
                onChange={(event) => {
                  const input = event.currentTarget;
                  if (compositionText !== null || (event.nativeEvent as InputEvent).isComposing) {
                    setCompositionText(input.value);
                    return;
                  }
                  handleValueChange(input.value, true);
                }}
                onBlur={(event) => {
                  if (compositionText !== null) {
                    setCompositionText(null);
                    handleValueChange(event.currentTarget.value);
                  } else {
                    setEditingText(null);
                  }
                }}
                onWheel={handleTextareaWheel}
                placeholder={placeholder}
                className={textareaCls}
                style={{
                  fontSize: `${fontSize}px`,
                  whiteSpace: 'pre-wrap',
                  overflowWrap: 'break-word',
                  wordBreak: 'normal',
                  overflowX: 'hidden',
                  overflowY: 'auto',
                }}
                data-prompt-expand-font-target
                spellCheck={false}
              />
            )}
          </div>
        </main>

        <footer
          className={`flex flex-wrap items-center justify-between gap-2 px-4 py-3 ${
            isDark ? 'border-t border-white/10' : 'border-t border-black/10'
          }`}
        >
          <div className={`text-[11px] ${isDark ? 'text-white/45' : 'text-zinc-500'}`}>
            {readOnly
              ? '当前字段为只读，可查看或复制。'
              : editorKind === 'text'
                ? '编辑自动保存，点「取消」可恢复打开前的内容。'
                : '点「完成」后应用修改。'}
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className={btnBase} onClick={() => copyText(value)} title="复制当前文本">
              <Copy size={13} /> 复制
            </button>
            {!readOnly && (
              <>
                <button type="button" className={btnBase} onClick={onCancel}>
                  取消
                </button>
                <button type="button" className={primaryBtn} onClick={onApply}>
                  <Check size={13} /> 完成
                </button>
              </>
            )}
          </div>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
