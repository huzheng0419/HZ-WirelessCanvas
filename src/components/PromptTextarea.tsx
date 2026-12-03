import {
  forwardRef,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useCallback,
  type CompositionEvent as ReactCompositionEvent,
  type InputEvent as ReactInputEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  type TextareaHTMLAttributes,
} from 'react';
import { Library, Maximize2, Minus, Plus } from 'lucide-react';
import { useThemeStore } from '../stores/theme';
import { useShortcutStore } from '../stores/shortcuts';
import { formatShortcutList, matchesAnyShortcut } from '../utils/keyboardShortcuts';
import { mapPromptBlankLineOffset, mapPromptEditOffset, removePromptBlankLines } from '../utils/promptText';
import type { PromptTemplateKind } from '../data/promptTemplateLibrary';
import PromptExpandModal, { type PromptExpandEditorKind } from './PromptExpandModal';
import PromptTemplateLibraryModal from './PromptTemplateLibraryModal';
import { promptHistoryAction, usePromptEditHistory, type PromptTextSnapshot } from '../hooks/usePromptEditHistory';

interface PromptTextareaProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> {
  value: string;
  onValueChange: (value: string) => void;
  title: string;
  containerClassName?: string;
  isDark?: boolean;
  mono?: boolean;
  editorKind?: PromptExpandEditorKind;
  promptTemplateKind?: PromptTemplateKind | false;
}

// font-size constants (shared localStorage key with PromptExpandModal)
const FONT_SIZE_KEY = 't8.promptExpandFontSize';
const FONT_SIZE_MIN = 12;
const FONT_SIZE_MAX = 28;
const FONT_SIZE_DEFAULT = 14;

function clampFontSize(v: number) {
  if (!Number.isFinite(v)) return FONT_SIZE_DEFAULT;
  return Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, Math.round(v)));
}

function readFontSize(): number {
  if (typeof window === 'undefined') return FONT_SIZE_DEFAULT;
  try {
    const saved = window.localStorage?.getItem(FONT_SIZE_KEY);
    return clampFontSize(saved ? Number(saved) : FONT_SIZE_DEFAULT);
  } catch { return FONT_SIZE_DEFAULT; }
}

const PromptTextarea = forwardRef<HTMLTextAreaElement, PromptTextareaProps>(function PromptTextarea({
  value,
  onValueChange,
  title,
  containerClassName = 'relative',
  isDark: propIsDark,
  mono = false,
  editorKind = 'text',
  promptTemplateKind = false,
  className,
  style: textareaStyle,
  onKeyDown,
  onBeforeInput,
  onCompositionStart,
  onCompositionEnd,
  onBlur,
  placeholder,
  readOnly,
  ...rest
}: PromptTextareaProps, forwardedRef) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const composingRef = useRef(false);
  const committedValueRef = useRef(removePromptBlankLines(value || ''));
  const editHistory = usePromptEditHistory<PromptTextSnapshot>();
  const { theme } = useThemeStore();
  const shortcuts = useShortcutStore((s) => s.shortcuts);
  const expandCombos = shortcuts['editor.expand-prompt'];
  const isDark = propIsDark ?? theme === 'dark';
  const [expanded, setExpanded] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [localValue, setLocalValue] = useState(value || '');
  const [draft, setDraft] = useState(value || '');
  const draftRef = useRef(draft);
  const expandedStartRef = useRef<PromptTextSnapshot | null>(null);
  const saveExpandedOnEdit = editorKind === 'text';
  const [fontSize, setFontSize] = useState(readFontSize);
  const shortcutText = formatShortcutList(expandCombos);
  const templateEnabled = promptTemplateKind !== false;
  const effectiveTemplateKind = promptTemplateKind || 'image';

  useEffect(() => {
    if (composingRef.current) return;
    const next = removePromptBlankLines(value || '');
    const input = textareaRef.current;
    if (input && document.activeElement === input) {
      if (next === committedValueRef.current) return;
      const previous = removePromptBlankLines(input.value);
      const map = (position: number) => mapPromptEditOffset(previous, next, mapPromptBlankLineOffset(input.value, position));
      pendingSelectionRef.current = { start: map(input.selectionStart), end: map(input.selectionEnd) };
    }
    if (next !== committedValueRef.current) editHistory.clear();
    committedValueRef.current = next;
    setLocalValue(next);
  }, [editHistory, value]);

  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    const pending = pendingSelectionRef.current;
    if (!textarea || !pending || document.activeElement !== textarea) return;
    pendingSelectionRef.current = null;
    textarea.setSelectionRange(pending.start, pending.end);
  }, [localValue]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try { window.localStorage?.setItem(FONT_SIZE_KEY, String(fontSize)); } catch {}
  }, [fontSize]);

  const adjustFontSize = useCallback((delta: number) => {
    setFontSize((prev) => clampFontSize(prev + delta));
  }, []);

  const handleWheel = useCallback((event: React.WheelEvent<HTMLTextAreaElement>) => {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      event.stopPropagation();
      adjustFontSize(event.deltaY < 0 ? 2 : -2);
    }
  }, [adjustFontSize]);

  const readSnapshot = (): PromptTextSnapshot => {
    const text = committedValueRef.current;
    const input = textareaRef.current;
    return {
      text,
      start: input ? Math.min(mapPromptBlankLineOffset(input.value, input.selectionStart), text.length) : text.length,
      end: input ? Math.min(mapPromptBlankLineOffset(input.value, input.selectionEnd), text.length) : text.length,
    };
  };

  const commitValue = (nextValue: string, record = true, keepDraft = false) => {
    if (readOnly) return;
    const sanitizedValue = removePromptBlankLines(nextValue);
    if (record && sanitizedValue !== committedValueRef.current) editHistory.record(readSnapshot());
    committedValueRef.current = sanitizedValue;
    setLocalValue(keepDraft ? nextValue : sanitizedValue);
    onValueChange(sanitizedValue);
  };

  const isImeCompositionInput = (event: Event | null | undefined) => {
    const native = event as (InputEvent & { isComposing?: boolean }) | null | undefined;
    return !!native?.isComposing || /Composition/i.test(String(native?.inputType || ''));
  };

  const openExpanded = () => {
    const original = readSnapshot();
    expandedStartRef.current = original;
    draftRef.current = original.text;
    setDraft(original.text);
    setExpanded(true);
  };

  const finishExpanded = (cancel: boolean) => {
    const original = expandedStartRef.current;
    if (!original) return;
    expandedStartRef.current = null;
    if (draftRef.current !== original.text) {
      if (saveExpandedOnEdit) {
        if (cancel) commitValue(original.text, false);
        else editHistory.record(original);
      } else if (!cancel) {
        commitValue(draftRef.current);
      }
    }
    setExpanded(false);
    setFontSize(readFontSize());
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  };

  const updateExpandedDraft = (nextValue: string) => {
    if (!expandedStartRef.current || readOnly) return;
    const next = removePromptBlankLines(nextValue);
    if (next === draftRef.current) return;
    draftRef.current = next;
    setDraft(next);
    if (saveExpandedOnEdit) commitValue(next, false);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (composingRef.current || event.nativeEvent.isComposing) {
      onKeyDown?.(event);
      return;
    }
    const historyAction = !readOnly && promptHistoryAction(event);
    if (historyAction) {
      event.preventDefault();
      event.stopPropagation();
      const snapshot = editHistory.move(historyAction, readSnapshot());
      if (snapshot) {
        pendingSelectionRef.current = snapshot;
        commitValue(snapshot.text, false);
      }
      return;
    }
    if (matchesAnyShortcut(expandCombos, event.nativeEvent)) {
      event.preventDefault();
      event.stopPropagation();
      openExpanded();
      return;
    }
    onKeyDown?.(event);
  };

  const handleBeforeInput = (event: ReactInputEvent<HTMLTextAreaElement>) => {
    if (isImeCompositionInput(event.nativeEvent)) composingRef.current = true;
    onBeforeInput?.(event);
  };

  const handleCompositionStart = (event: ReactCompositionEvent<HTMLTextAreaElement>) => {
    composingRef.current = true;
    onCompositionStart?.(event);
  };

  const handleCompositionEnd = (event: ReactCompositionEvent<HTMLTextAreaElement>) => {
    onCompositionEnd?.(event);
    const fallbackValue = event.currentTarget.value;
    window.setTimeout(() => {
      const nextValue = textareaRef.current?.value ?? fallbackValue;
      composingRef.current = false;
      commitValue(nextValue, true, document.activeElement === textareaRef.current);
    }, 0);
  };

  const expandButtonCls = `rounded border p-1 shadow-sm ${
    isDark ? 'border-white/10 bg-zinc-950/80 text-white/70 hover:text-white' : 'border-black/10 bg-white/90 text-zinc-600 hover:text-zinc-900'
  }`;

  const setTextareaRef = (el: HTMLTextAreaElement | null) => {
    textareaRef.current = el;
    if (typeof forwardedRef === 'function') {
      forwardedRef(el);
    } else if (forwardedRef) {
      (forwardedRef as MutableRefObject<HTMLTextAreaElement | null>).current = el;
    }
  };

  return (
    <div className={containerClassName}>
      <textarea
        {...rest}
        ref={setTextareaRef}
        wrap={rest.wrap ?? 'soft'}
        value={localValue}
        readOnly={readOnly}
        onBeforeInput={handleBeforeInput}
        onCompositionStart={handleCompositionStart}
        onCompositionEnd={handleCompositionEnd}
        onChange={(event) => {
          const nextValue = event.target.value;
          if (composingRef.current || isImeCompositionInput(event.nativeEvent)) {
            setLocalValue(nextValue);
            return;
          }
          commitValue(nextValue, true, true);
        }}
        onBlur={(event) => {
          pendingSelectionRef.current = null;
          if (composingRef.current) {
            composingRef.current = false;
            commitValue(event.currentTarget.value);
          } else {
            setLocalValue(committedValueRef.current);
          }
          onBlur?.(event);
        }}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        className={className}
        onWheel={handleWheel}
        style={{
          ...(templateEnabled ? { ...textareaStyle, paddingRight: textareaStyle?.paddingRight ?? 64 } : textareaStyle),
          fontSize: `${fontSize}px`,
          whiteSpace: 'pre-wrap',
          overflowWrap: 'break-word',
          wordBreak: 'normal',
          overflowX: 'hidden',
          overflowY: 'auto',
        }}
        spellCheck={false}
      />
      {templateEnabled && (
        <button
          type="button"
          data-prompt-template-trigger
          className={`nodrag nopan absolute top-1.5 z-10 inline-flex h-6 w-6 items-center justify-center ${expandButtonCls}`}
          style={{ right: 34 }}
          onMouseDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setTemplateOpen(true);
          }}
          title="提示词模板库"
          aria-label="提示词模板库"
        >
          <Library size={12} />
        </button>
      )}
      <button
        type="button"
        data-prompt-expand-trigger
        className={`nodrag nopan absolute right-1.5 top-1.5 z-10 inline-flex h-6 w-6 items-center justify-center ${expandButtonCls}`}
        onMouseDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          openExpanded();
        }}
        title={`放大编辑 (${shortcutText})`}
        aria-label="放大编辑"
      >
        <Maximize2 size={12} />
      </button>
      {/* font-size controls */}
      <div
        className={`nodrag nopan absolute bottom-1.5 right-1.5 z-10 inline-flex h-6 items-center gap-0.5 rounded border shadow-sm ${
          isDark ? 'border-white/10 bg-zinc-950/80 text-white/70' : 'border-black/10 bg-white/90 text-zinc-600'
        }`}
        style={{ fontSize: '10px' }}
      >
        <button
          type="button"
          className={`inline-flex h-5 w-5 items-center justify-center rounded-l ${fontSize <= FONT_SIZE_MIN ? 'opacity-30 cursor-default' : 'hover:text-white'}`}
          disabled={fontSize <= FONT_SIZE_MIN}
          onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); adjustFontSize(-2); }}
          title="缩小字号 (Ctrl+滚轮)"
          aria-label="缩小字号"
        >
          <Minus size={10} />
        </button>
        <span className="tabular-nums min-w-[24px] text-center select-none" title={`字号 ${fontSize}px`}>{fontSize}</span>
        <button
          type="button"
          className={`inline-flex h-5 w-5 items-center justify-center rounded-r ${fontSize >= FONT_SIZE_MAX ? 'opacity-30 cursor-default' : 'hover:text-white'}`}
          disabled={fontSize >= FONT_SIZE_MAX}
          onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); adjustFontSize(2); }}
          title="放大字号 (Ctrl+滚轮)"
          aria-label="放大字号"
        >
          <Plus size={10} />
        </button>
      </div>
      <PromptExpandModal
        open={expanded}
        title={title}
        value={draft}
        onValueChange={updateExpandedDraft}
        onClose={() => finishExpanded(!saveExpandedOnEdit)}
        onCancel={() => finishExpanded(true)}
        onApply={() => finishExpanded(false)}
        placeholder={typeof placeholder === 'string' ? placeholder : undefined}
        isDark={isDark}
        readOnly={!!readOnly}
        mono={mono || editorKind === 'json'}
        editorKind={editorKind}
      />
      <PromptTemplateLibraryModal
        open={templateOpen}
        initialKind={effectiveTemplateKind}
        value={value || ''}
        onApply={(nextValue) => {
          commitValue(nextValue);
        }}
        onClose={() => {
          setTemplateOpen(false);
          window.setTimeout(() => textareaRef.current?.focus(), 0);
        }}
        isDark={isDark}
      />
    </div>
  );
});

export default PromptTextarea;
