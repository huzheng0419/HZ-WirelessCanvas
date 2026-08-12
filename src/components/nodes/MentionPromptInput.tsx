import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type MutableRefObject,
  type Ref,
} from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, AtSign, Image as ImageIcon, Library, Maximize2, Minus, Music, Plus, Video as VideoIcon } from 'lucide-react';
import SmartImage from '../SmartImage';
import PromptExpandModal from '../PromptExpandModal';
import PromptTemplateLibraryModal from '../PromptTemplateLibraryModal';
import { useShortcutStore } from '../../stores/shortcuts';
import { formatShortcutList, matchesAnyShortcut } from '../../utils/keyboardShortcuts';
import type { PromptTemplateKind } from '../../data/promptTemplateLibrary';
import type { Material } from './useUpstreamMaterials';
import {
  getUnresolvedMentionCount,
  insertMediaMention,
  isMentionableMaterial,
  materialMentionKey,
  resolveMediaMentions,
  tokenForMaterial,
  type MediaMention,
} from './mediaMentions';

interface Props {
  value: string;
  mentions?: MediaMention[];
  materials: Material[];
  onChange: (value: string, mentions: MediaMention[]) => void;
  placeholder?: string;
  className?: string;
  style?: CSSProperties;
  isDark: boolean;
  isPixel?: boolean;
  editorRef?: Ref<HTMLDivElement>;
  title?: string;
  expandable?: boolean;
  autoSaveExpandedDraft?: boolean;
  promptTemplateKind?: PromptTemplateKind | false;
}

interface QueryState {
  open: boolean;
  start: number;
  end: number;
  query: string;
  activeIndex: number;
  contextText: string;
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (!ref) return;
  if (typeof ref === 'function') {
    ref(value);
    return;
  }
  (ref as MutableRefObject<T | null>).current = value;
}

function getAtQuery(text: string, caret: number, mentions: MediaMention[] = []): { start: number; end: number; query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf('@');
  if (at < 0) return null;
  const segment = before.slice(at);
  if (/\s/.test(segment)) return null;
  const afterMention = mentions.some((mention) => mention.end === at);
  if (!afterMention && at > 0 && /[A-Za-z0-9]/.test(text[at - 1])) return { start: at, end: caret, query: segment.slice(1) };
  if (!afterMention && at > 0 && !/[\s\(\[\{"'，。！？…、\u4e00-\u9fff\u3400-\u4dbf\u3000-\u303f\uff00-\uffef\u3040-\u309f\u30a0-\u30ff\uac00-\ud7af]/.test(text[at - 1])) return null;
  return { start: at, end: caret, query: segment.slice(1) };
}

function fileName(url: string): string {
  try {
    return decodeURIComponent((url.split('?')[0].split('/').pop() || url).slice(0, 42));
  } catch {
    return (url.split('?')[0].split('/').pop() || url).slice(0, 42);
  }
}

function inferMentionContext(text: string, atIndex: number): string {
  const before = text.slice(0, atIndex);
  const match = before.match(/([A-Za-z0-9_\-\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ff\uac00-\ud7af]{1,32})[\s,，.。:：;；、]*$/);
  return match?.[1] || '';
}

function displayKind(kind: Material['kind']): string {
  if (kind === 'image') return '图像';
  if (kind === 'video') return '视频';
  if (kind === 'audio') return '音频';
  return '文本';
}

function inferMentionContextSmart(text: string, atIndex: number): string {
  const before = text.slice(0, atIndex).replace(/[\s,，.。:：;；、]+$/u, '');
  const match = before.match(/([A-Za-z0-9_\-\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]{1,32})$/u);
  return match?.[1] || '';
}

function materialSearchText(material: Material, materials: Material[]): string {
  return `${tokenForMaterial(material, materials)} ${material.label || ''} ${fileName(material.url)} ${displayKind(material.kind)}`.toLowerCase();
}

function materialMentionRank(material: Material, materials: Material[], query: string, index: number): number {
  if (!query) return index;
  const normalizedQuery = query.toLowerCase();
  const token = tokenForMaterial(material, materials).toLowerCase();
  const name = `${material.label || ''} ${fileName(material.url)}`.toLowerCase();
  const haystack = `${token} ${name} ${displayKind(material.kind)}`.toLowerCase();
  if (!haystack.includes(normalizedQuery)) return 10000 + index;
  const exact = token === normalizedQuery || name.split(/\s+/).some((part) => part === normalizedQuery);
  const starts = token.startsWith(normalizedQuery) || name.startsWith(normalizedQuery);
  const imageBias = material.kind === 'image' ? 0 : 100;
  return imageBias + (exact ? 0 : starts ? 10 : 20) + index / 1000;
}

function escapeText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getCaretPlainOffset(root: HTMLElement): number {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return 0;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer)) return 0;

  const nodePlainLength = (node: Node): number => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent?.length || 0;
    if (node instanceof HTMLElement && node.dataset.mentionToken) return node.dataset.mentionToken.length;
    if (node instanceof HTMLElement && node.tagName === 'BR') return 1;
    let len = 0;
    node.childNodes.forEach((child) => {
      len += nodePlainLength(child);
    });
    return len;
  };

  let offset = 0;
  let found = false;
  const walk = (node: Node) => {
    if (found) return;
    if (node === range.startContainer) {
      if (node.nodeType === Node.TEXT_NODE) {
        offset += range.startOffset;
      } else {
        for (let i = 0; i < range.startOffset; i += 1) {
          const child = node.childNodes[i];
          if (child) offset += nodePlainLength(child);
        }
      }
      found = true;
      return;
    }
    if (node.nodeType === Node.TEXT_NODE) {
      offset += node.textContent?.length || 0;
      return;
    }
    if (node instanceof HTMLElement && node.dataset.mentionToken) {
      offset += node.dataset.mentionToken.length;
      return;
    }
    if (node instanceof HTMLElement && node.tagName === 'BR') {
      offset += 1;
      return;
    }
    node.childNodes.forEach(walk);
  };
  root.childNodes.forEach(walk);
  return offset;
}

function setCaretPlainOffset(root: HTMLElement, targetOffset: number) {
  const selection = window.getSelection();
  if (!selection) return;
  let offset = 0;
  let targetNode: Node | null = null;
  let targetNodeOffset = 0;

  const walk = (node: Node) => {
    if (targetNode) return;
    if (node.nodeType === Node.TEXT_NODE) {
      const len = node.textContent?.length || 0;
      if (offset + len >= targetOffset) {
        targetNode = node;
        targetNodeOffset = Math.max(0, Math.min(len, targetOffset - offset));
        return;
      }
      offset += len;
      return;
    }
    if (node instanceof HTMLElement && node.dataset.mentionToken) {
      const len = node.dataset.mentionToken.length;
      if (offset + len >= targetOffset) {
        targetNode = node.parentNode || root;
        targetNodeOffset = Array.prototype.indexOf.call((targetNode as Node).childNodes, node) + 1;
        return;
      }
      offset += len;
      return;
    }
    if (node instanceof HTMLElement && node.tagName === 'BR') {
      const len = 1;
      if (offset + len >= targetOffset) {
        targetNode = node.parentNode || root;
        targetNodeOffset = Array.prototype.indexOf.call((targetNode as Node).childNodes, node) + 1;
        return;
      }
      offset += len;
      return;
    }
    node.childNodes.forEach(walk);
  };

  root.childNodes.forEach(walk);
  if (!targetNode) {
    targetNode = root;
    targetNodeOffset = root.childNodes.length;
  }
  const range = document.createRange();
  range.setStart(targetNode, targetNodeOffset);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

function readRichEditor(root: HTMLElement, fallbackMentions: MediaMention[]): { text: string; mentions: MediaMention[] } {
  let text = '';
  const mentions: MediaMention[] = [];
  const byId = new Map(fallbackMentions.map((mention) => [mention.id, mention]));
  const normalizeText = (raw: string) => raw.replace(/\u00a0/g, ' ');

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      text += normalizeText(node.textContent || '');
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (node.dataset.mentionToken) {
      const token = node.dataset.mentionToken;
      const id = node.dataset.mentionId || '';
      const start = text.length;
      text += token;
      const prev = byId.get(id);
      if (prev) {
        mentions.push({ ...prev, token, start, end: text.length });
      }
      return;
    }
    if (node.tagName === 'BR') {
      text += '\n';
      return;
    }
    node.childNodes.forEach(walk);
  };

  root.childNodes.forEach(walk);
  return { text, mentions };
}

function editorDomMatchesValue(
  root: HTMLElement,
  value: string,
  fallbackMentions: MediaMention[],
  inlineMentions: Array<{ mention: MediaMention; material: Material; token: string }>,
) {
  const current = readRichEditor(root, fallbackMentions);
  if (current.text !== value) return false;
  if (current.mentions.length !== inlineMentions.length) return false;
  return inlineMentions.every((item, index) => {
    const mention = current.mentions[index];
    return !!mention && mention.id === item.mention.id && mention.start === item.mention.start && mention.end === item.mention.end && mention.token === item.mention.token;
  });
}

function isImeCompositionInput(event: Event | null | undefined) {
  const native = event as (InputEvent & { isComposing?: boolean }) | null | undefined;
  return !!native?.isComposing || /Composition/i.test(String(native?.inputType || ''));
}

const MentionPromptInput = ({
  value,
  mentions = [],
  materials,
  onChange,
  placeholder,
  className,
  style,
  isDark,
  editorRef,
  title = '提示词编辑器',
  expandable = true,
  autoSaveExpandedDraft = true,
  promptTemplateKind = false,
}: Props) => {
  const localRef = useRef<HTMLDivElement | null>(null);
  const composingRef = useRef(false);
  const pendingCaretRef = useRef<number | null>(null);
  const lastLocalInputValueRef = useRef<string | null>(null);
  const expandShortcuts = useShortcutStore((s) => s.shortcuts['editor.expand-prompt']);
  const [isFocused, setIsFocused] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [draftValue, setDraftValue] = useState(value || '');
  const [draftMentions, setDraftMentions] = useState<MediaMention[]>(mentions || []);
  const [queryState, setQueryState] = useState<QueryState>({
    open: false,
    start: 0,
    end: 0,
    query: '',
    activeIndex: 0,
    contextText: '',
  });
  const [popupRect, setPopupRect] = useState<{ left: number; top: number; width: number } | null>(null);
  const [mentionPreview, setMentionPreview] = useState<{ material: Material; left: number; top: number } | null>(null);
  const templateEnabled = expandable && promptTemplateKind !== false;
  const effectiveTemplateKind = promptTemplateKind || 'image';

  // font-size state (shared localStorage with PromptExpandModal & PromptTextarea)
  const [mentionFontSize, setMentionFontSize] = useState(readMentionFontSize);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try { window.localStorage?.setItem(MENTION_FONT_SIZE_KEY, String(mentionFontSize)); } catch {}
  }, [mentionFontSize]);

  const adjustMentionFontSize = useCallback((delta: number) => {
    setMentionFontSize((prev) => clampMentionFontSize(prev + delta));
  }, []);

  const handleEditorWheel = useCallback((event: React.WheelEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      event.stopPropagation();
      adjustMentionFontSize(event.deltaY < 0 ? 2 : -2);
    }
  }, [adjustMentionFontSize]);


  const mentionableMaterials = useMemo(
    () => materials.filter(isMentionableMaterial),
    [materials],
  );

  const filteredMaterials = useMemo(() => {
    const q = queryState.query.trim().toLowerCase();
    const contextQuery = !q ? queryState.contextText.trim().toLowerCase() : '';
    const effectiveQuery = q || contextQuery;
    if (!effectiveQuery) return mentionableMaterials;
    return mentionableMaterials
      .map((material, index) => ({ material, rank: materialMentionRank(material, mentionableMaterials, effectiveQuery, index) }))
      .sort((a, b) => a.rank - b.rank)
      .map((item) => item.material);
  }, [mentionableMaterials, queryState.contextText, queryState.query]);

  const mentionMaterialMap = useMemo(() => {
    const map = new Map<string, Material>();
    for (const material of mentionableMaterials) {
      map.set(materialMentionKey(material), material);
    }
    return map;
  }, [mentionableMaterials]);

  const inlineMentions = useMemo(
    () =>
      mentions
        .filter((mention) => value.slice(mention.start, mention.end) === mention.token)
        .map((mention) => {
          const material = mentionMaterialMap.get(mention.materialKey);
          return material ? { mention, material, token: tokenForMaterial(material, mentionableMaterials) } : null;
        })
        .filter((item): item is { mention: MediaMention; material: Material; token: string } => !!item),
    [mentions, value, mentionMaterialMap, mentionableMaterials],
  );

  const resolvedPreview = useMemo(
    () => resolveMediaMentions(value, mentions, mentionableMaterials),
    [value, mentions, mentionableMaterials],
  );
  const unresolvedCount = useMemo(
    () => getUnresolvedMentionCount(mentions, mentionableMaterials),
    [mentions, mentionableMaterials],
  );

  const setEditorRef = (el: HTMLDivElement | null) => {
    localRef.current = el;
    assignRef(editorRef, el);
  };

  const openExpanded = () => {
    setDraftValue(value || '');
    setDraftMentions(mentions || []);
    setQueryState((s) => ({ ...s, open: false }));
    setExpanded(true);
  };

  const closeExpanded = () => {
    if (autoSaveExpandedDraft) {
      onChange(draftValue, draftMentions);
    }
    setExpanded(false);
    setMentionFontSize(readMentionFontSize());
    window.setTimeout(() => localRef.current?.focus(), 0);
  };

  const applyExpanded = () => {
    onChange(draftValue, draftMentions);
    closeExpanded();
  };

  const editorHtml = useMemo(() => {
    const validMentions = inlineMentions.map((item) => item.mention).sort((a, b) => a.start - b.start);
    let html = '';
    let pos = 0;
    for (const mention of validMentions) {
      if (mention.start > pos) html += escapeText(value.slice(pos, mention.start));
      html += `<span data-mention-id="${escapeText(mention.id)}" data-mention-token="${escapeText(mention.token)}" contenteditable="false"></span>`;
      pos = mention.end;
    }
    html += escapeText(value.slice(pos));
    return html.replace(/\n/g, '<br>');
  }, [value, inlineMentions]);

  const syncPopupRect = () => {
    const el = localRef.current;
    if (!el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    const selection = window.getSelection();
    let anchorRect: DOMRect | null = null;
    if (selection && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0);
      if (el.contains(range.startContainer)) {
        const caretRange = range.cloneRange();
        caretRange.collapse(true);
        const caretRect = caretRange.getBoundingClientRect();
        if (caretRect.width || caretRect.height) anchorRect = caretRect;
      }
    }
    const targetRect = anchorRect || rect;
    const width = Math.min(Math.max(rect.width, 220), 360);
    const left = Math.min(Math.max(8, targetRect.left), Math.max(8, window.innerWidth - width - 8));
    const below = targetRect.bottom + 8;
    const top = below > window.innerHeight - 220 ? Math.max(8, targetRect.top - 228) : below;
    setPopupRect({ left, top, width });
  };

  const showMentionPreview = useCallback((material: Material, anchor: HTMLElement) => {
    if (material.kind !== 'image' || typeof window === 'undefined') return;
    const rect = anchor.getBoundingClientRect();
    const width = 220;
    const gap = 10;
    const left = Math.min(Math.max(8, rect.left + rect.width / 2 - width / 2), Math.max(8, window.innerWidth - width - 8));
    const belowTop = rect.bottom + gap;
    const top = belowTop > window.innerHeight - 260 ? Math.max(8, rect.top - 250) : belowTop;
    setMentionPreview({ material, left, top });
  }, []);

  const hideMentionPreview = useCallback(() => {
    setMentionPreview(null);
  }, []);

  useLayoutEffect(() => {
    if (!queryState.open) return;
    syncPopupRect();
  }, [queryState.open, queryState.query, value]);

  useLayoutEffect(() => {
    const el = localRef.current;
    if (!el) return;
    if (composingRef.current) return;
    const focused = document.activeElement === el;
    const current = readRichEditor(el, mentions);
    if (focused && lastLocalInputValueRef.current !== null && current.text === lastLocalInputValueRef.current && value !== lastLocalInputValueRef.current) return;
    if (value === lastLocalInputValueRef.current) lastLocalInputValueRef.current = null;
    const shouldSyncDom = !editorDomMatchesValue(el, value, mentions, inlineMentions);
    const keepCaret = focused && shouldSyncDom ? getCaretPlainOffset(el) : null;
    if (shouldSyncDom) el.innerHTML = editorHtml;
    for (const item of inlineMentions) {
      const span = Array.from(el.querySelectorAll<HTMLElement>('[data-mention-id]'))
        .find((candidate) => candidate.dataset.mentionId === item.mention.id);
      if (!span) continue;
      span.title = item.token;
      span.onmouseenter = item.material.kind === 'image' ? () => showMentionPreview(item.material, span) : null;
      span.onmouseleave = item.material.kind === 'image' ? hideMentionPreview : null;
      span.style.cssText = [
        'display:inline-block',
        'position:relative',
        'box-sizing:border-box',
        'width:24px',
        'height:24px',
        'min-width:24px',
        'vertical-align:middle',
        'margin:0 4px',
        'overflow:hidden',
        'line-height:24px',
        'font-size:14px',
        `border-radius:5px`,
        `border:1px solid rgba(255,255,255,.22)`,
        `background:${item.material.kind === 'audio' ? 'rgba(250,204,21,.18)' : 'rgba(15,23,42,.18)'}`,
        `box-shadow:0 2px 8px rgba(0,0,0,.16)`,
      ].join(';');
      const renderKey = `${item.mention.id}:${item.token}:${item.material.kind}:${item.material.url}`;
      if (span.dataset.mentionRenderedKey === renderKey) continue;
      const content = document.createElement('span');
      content.style.cssText = [
        'position:absolute',
        'inset:0',
        'display:flex',
        'align-items:center',
        'justify-content:center',
        'overflow:hidden',
        'line-height:1',
      ].join(';');
      if (item.material.kind === 'image') {
        const img = document.createElement('img');
        img.src = item.material.url;
        img.alt = '';
        img.draggable = false;
        img.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block;';
        content.appendChild(img);
      } else {
        content.textContent = item.material.kind === 'video' ? '▶' : '♫';
        content.style.fontWeight = '900';
      }
      span.replaceChildren(content);
      span.dataset.mentionRenderedKey = renderKey;
    }
    if (document.activeElement === el) {
      const caret = pendingCaretRef.current ?? keepCaret;
      pendingCaretRef.current = null;
      if (caret !== null) setCaretPlainOffset(el, caret);
    }
  }, [editorHtml, hideMentionPreview, inlineMentions, mentions, showMentionPreview, value]);

  const openFromCaret = (text: string, caret: number) => {
    const query = getAtQuery(text, caret, mentions);
    if (!query) {
      setQueryState((s) => (s.open ? { ...s, open: false } : s));
      return;
    }
    setQueryState((s) => (
      s.open && s.start === query.start && s.end === query.end && s.query === query.query && s.contextText === inferMentionContextSmart(text, query.start) && s.activeIndex === 0
        ? s
        : { ...query, open: true, activeIndex: 0, contextText: inferMentionContextSmart(text, query.start) }
    ));
  };

  const handleEditorInput = (event?: FormEvent<HTMLDivElement>) => {
    const el = localRef.current;
    if (!el) return;
    if (isImeCompositionInput(event?.nativeEvent)) {
      composingRef.current = true;
      return;
    }
    if (composingRef.current) return;
    const caret = getCaretPlainOffset(el);
    const { text: nextValue, mentions: nextMentions } = readRichEditor(el, mentions);
    lastLocalInputValueRef.current = nextValue;
    onChange(nextValue, nextMentions);
    if (composingRef.current) return;
    openFromCaret(nextValue, caret);
  };

  const selectMaterial = (material: Material) => {
    if (!localRef.current) return;
    const current = readRichEditor(localRef.current, mentions);
    const result = insertMediaMention(
      current.text,
      current.mentions,
      material,
      mentionableMaterials,
      queryState.start,
      queryState.end,
    );
    onChange(result.text, result.mentions);
    pendingCaretRef.current = result.caret;
    setQueryState((s) => ({ ...s, open: false }));
    window.setTimeout(() => {
      const el = localRef.current;
      if (!el) return;
      el.focus();
      setCaretPlainOffset(el, result.caret);
    }, 0);
  };

  const activeMaterial = filteredMaterials[Math.min(queryState.activeIndex, Math.max(0, filteredMaterials.length - 1))];

  const popup =
    queryState.open && popupRect && typeof document !== 'undefined'
      ? createPortal(
          <div
            data-canvas-floating-ui
            className="nodrag nowheel"
            style={{
              position: 'fixed',
              left: popupRect.left,
              top: popupRect.top,
              width: popupRect.width,
              zIndex: expandable ? 10050 : 10120,
              border: '1px solid rgba(255,255,255,.18)',
              borderRadius: 10,
              background: isDark
                ? 'rgba(16,18,24,.98)'
                : 'rgba(255,255,255,.98)',
              color: isDark ? '#f8fafc' : '#111827',
              boxShadow: '0 18px 48px rgba(0,0,0,.32)',
              padding: 6,
            }}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '4px 7px 7px',
                fontSize: 10,
                opacity: 0.72,
                fontWeight: 700,
              }}
            >
              <AtSign size={12} />
              可引用的当前素材
            </div>
            {filteredMaterials.length === 0 ? (
              <div style={{ padding: '10px 8px', fontSize: 11, opacity: 0.65 }}>暂无匹配素材</div>
            ) : (
              <div style={{ maxHeight: 210, overflowY: 'auto', display: 'grid', gap: 4 }}>
                {filteredMaterials.map((material, index) => {
                  const token = tokenForMaterial(material, mentionableMaterials);
                  const active = activeMaterial?.id === material.id;
                  return (
                    <button
                      key={`${material.id}:${index}`}
                      type="button"
                      className="nodrag"
                      onClick={() => selectMaterial(material)}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '38px 1fr auto',
                        alignItems: 'center',
                        gap: 8,
                        width: '100%',
                        minHeight: 44,
                        padding: 5,
                        borderRadius: 8,
                        border: active
                          ? '1px solid rgba(94,234,212,.65)'
                          : '1px solid transparent',
                        background: active
                          ? 'rgba(20,184,166,.16)'
                          : 'transparent',
                        color: 'inherit',
                        textAlign: 'left',
                        cursor: 'pointer',
                      }}
                    >
                      <span
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: 7,
                          border: '1px solid rgba(255,255,255,.16)',
                          overflow: 'hidden',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          background: material.kind === 'audio' ? 'rgba(250,204,21,.18)' : 'rgba(15,23,42,.18)',
                        }}
                      >
                        {material.kind === 'image' ? (
                          <SmartImage src={material.url} alt="" draggable={false} style={{ width: '100%', height: '100%', objectFit: 'cover' }} thumbSize={160} />
                        ) : material.kind === 'video' ? (
                          <VideoIcon size={18} />
                        ) : material.kind === 'audio' ? (
                          <Music size={18} />
                        ) : (
                          <ImageIcon size={18} />
                        )}
                      </span>
                      <span style={{ minWidth: 0 }}>
                        <span style={{ display: 'block', fontSize: 11, fontWeight: 800, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {material.label || fileName(material.url)}
                        </span>
                        <span style={{ display: 'block', fontSize: 10, opacity: 0.62 }}>
                          {displayKind(material.kind)}
                        </span>
                      </span>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, fontWeight: 900, opacity: 0.82 }}>
                        {index < 9 && (
                          <kbd
                            style={{
                              minWidth: 16,
                              height: 16,
                              padding: '0 4px',
                              borderRadius: 4,
                              border: '1px solid rgba(255,255,255,.22)',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontSize: 10,
                              lineHeight: 1,
                              opacity: 0.9,
                            }}
                          >
                            {index + 1}
                          </kbd>
                        )}
                        {token}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>,
          document.body,
        )
      : null;

  const mentionPreviewPortal =
    mentionPreview && mentionPreview.material.kind === 'image' && typeof document !== 'undefined'
      ? createPortal(
          <div
            data-canvas-floating-ui
            className="nodrag nowheel pointer-events-none"
            style={{
              position: 'fixed',
              left: mentionPreview.left,
              top: mentionPreview.top,
              width: 220,
              zIndex: expandable ? 10060 : 10130,
              border: '1px solid rgba(255,255,255,.22)',
              borderRadius: 10,
              background: isDark ? 'rgba(16,18,24,.98)' : 'rgba(255,255,255,.98)',
              boxShadow: '0 18px 46px rgba(0,0,0,.36)',
              padding: 6,
            }}
          >
            <div style={{ width: '100%', aspectRatio: '1 / 1', overflow: 'hidden', borderRadius: 7, background: 'rgba(15,23,42,.28)' }}>
              <SmartImage
                src={mentionPreview.material.url}
                alt={mentionPreview.material.label || '素材预览'}
                draggable={false}
                thumbSize={640}
                style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
              />
            </div>
            <div style={{ marginTop: 6, color: isDark ? 'rgba(248,250,252,.82)' : 'rgba(15,23,42,.82)', fontSize: 11, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {mentionPreview.material.label || fileName(mentionPreview.material.url)}
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <div className={`nodrag nowheel ${expandable ? '' : 'flex h-full min-h-0 flex-col'}`}>
      <div className={expandable ? 'relative' : 'relative flex min-h-0 flex-1 flex-col'}>
        <div
          ref={setEditorRef}
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          tabIndex={0}
          data-placeholder={placeholder || ''}
          data-prompt-expand-font-target
          onInput={handleEditorInput}
          onBeforeInput={(event) => {
            if (isImeCompositionInput(event.nativeEvent)) composingRef.current = true;
          }}
          onCompositionStart={() => {
            composingRef.current = true;
            setQueryState((s) => ({ ...s, open: false }));
          }}
          onCompositionEnd={() => {
            const el = localRef.current;
            window.setTimeout(() => {
              if (!el) return;
              composingRef.current = false;
              const caret = getCaretPlainOffset(el);
              const { text, mentions: nextMentions } = readRichEditor(el, mentions);
              lastLocalInputValueRef.current = text;
              onChange(text, nextMentions);
              pendingCaretRef.current = caret;
              openFromCaret(text, caret);
            }, 0);
          }}
          onFocus={() => {
            setIsFocused(true);
          }}
          onClick={() => {
            const el = localRef.current;
            if (!el || composingRef.current) return;
            openFromCaret(value, getCaretPlainOffset(el));
          }}
          onKeyUp={(e) => {
            const el = localRef.current;
            if (!el) return;
            if (composingRef.current || e.nativeEvent.isComposing) return;
            if (['Escape', 'Enter', 'Tab', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
            const { text } = readRichEditor(el, mentions);
            openFromCaret(text, getCaretPlainOffset(el));
          }}
          onKeyDown={(e) => {
            if (composingRef.current || e.nativeEvent.isComposing) return;
            if (expandable && matchesAnyShortcut(expandShortcuts, e.nativeEvent)) {
              e.preventDefault();
              e.stopPropagation();
              openExpanded();
              return;
            }
            if (!queryState.open) return;
            if (!e.ctrlKey && !e.metaKey && !e.altKey && /^[1-9]$/.test(e.key)) {
              const material = filteredMaterials[Number(e.key) - 1];
              if (material) {
                e.preventDefault();
                selectMaterial(material);
              }
              return;
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              setQueryState((s) => ({ ...s, open: false }));
              return;
            }
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setQueryState((s) => ({ ...s, activeIndex: Math.min(filteredMaterials.length - 1, s.activeIndex + 1) }));
              return;
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              setQueryState((s) => ({ ...s, activeIndex: Math.max(0, s.activeIndex - 1) }));
              return;
            }
            if ((e.key === 'Enter' || e.key === 'Tab') && activeMaterial) {
              e.preventDefault();
              selectMaterial(activeMaterial);
            }
          }}
          onBlur={() => {
            setIsFocused(false);
            window.setTimeout(() => setQueryState((s) => ({ ...s, open: false })), 120);
          }}
          onPaste={(e) => {
            e.preventDefault();
            const text = e.clipboardData.getData('text/plain');
            document.execCommand('insertText', false, text);
          }}
          onWheel={handleEditorWheel}
          className={className}
          style={{
            ...style,
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            wordBreak: 'break-word',
            overflowY: 'auto',
            height: expandable ? style?.height : '100%',
            minHeight: expandable ? (style?.minHeight ?? 56) : '100%',
            lineHeight: 1.45,
            caretColor: 'currentColor',
            cursor: 'text',
            fontSize: `${mentionFontSize}px`,
            paddingRight: expandable ? (templateEnabled ? 64 : 34) : style?.paddingRight,
          }}
        />
        {!value && !isFocused && placeholder && (
          <div
            data-prompt-expand-font-target
            className="pointer-events-none absolute left-2 top-1 text-[11px]"
            style={{
              color: isDark
                ? 'rgba(255,255,255,.30)'
                : 'rgba(15,23,42,.38)',
            }}
          >
            {placeholder}
          </div>
        )}
        {expandable && (
          <>
          {templateEnabled && (
            <button
              type="button"
              data-prompt-template-trigger
              className="nodrag nopan absolute right-[34px] top-1.5 z-10 inline-flex h-6 w-6 items-center justify-center rounded border border-white/10 bg-black/45 text-white/70 shadow-sm hover:text-white"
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
            className="nodrag nopan absolute right-1.5 top-1.5 z-10 inline-flex h-6 w-6 items-center justify-center rounded border border-white/10 bg-black/45 text-white/70 shadow-sm hover:text-white"
            onMouseDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              openExpanded();
            }}
            title={`放大编辑 (${formatShortcutList(expandShortcuts)})`}
            aria-label="放大编辑"
          >
            <Maximize2 size={12} />
          </button>
          </>
        )}
        {/* font-size controls — shown only in expanded modal */}
      </div>
      {mentions.length > 0 && (
        <div
        className="mt-1 rounded px-2 py-1 text-[10px]"
        style={{
          border: '1px solid rgba(255,255,255,.12)',
          background: isDark
            ? 'rgba(255,255,255,.06)'
            : 'rgba(15,23,42,.06)',
          color: isDark ? 'rgba(255,255,255,.78)' : 'rgba(15,23,42,.76)',
        }}
      >
          <span style={{ fontWeight: 800 }}>实际发送：</span>
          <span className="break-all">{resolvedPreview.length > 120 ? `${resolvedPreview.slice(0, 120)}...` : resolvedPreview}</span>
        </div>
      )}
      {unresolvedCount > 0 && (
        <div className="mt-1 flex items-center gap-1 rounded border border-amber-400/40 bg-amber-400/10 px-2 py-1 text-[10px] text-amber-200">
          <AlertTriangle size={11} />
          有 {unresolvedCount} 个 @ 素材已断开，生成时会按普通文本保留
        </div>
      )}
      {popup}
      {mentionPreviewPortal}
      <PromptExpandModal
        open={expanded}
        title={title}
        value={draftValue}
        onValueChange={setDraftValue}
        onApply={applyExpanded}
        onCancel={closeExpanded}
        placeholder={placeholder}
        isDark={isDark}
      >
        <MentionPromptInput
          value={draftValue}
          mentions={draftMentions}
          materials={materials}
          onChange={(nextValue, nextMentions) => {
            setDraftValue(nextValue);
            setDraftMentions(nextMentions);
            if (autoSaveExpandedDraft) {
              onChange(nextValue, nextMentions);
            }
          }}
          placeholder={placeholder}
          isDark={isDark}
          title={title}
          expandable={false}
          promptTemplateKind={promptTemplateKind}
          className="h-full w-full rounded border px-3 py-2 text-sm leading-relaxed outline-none"
          style={{
            background: isDark
              ? 'rgba(255,255,255,.055)'
              : 'rgba(15,23,42,.035)',
            color: isDark ? '#f8fafc' : '#111827',
            border: isDark
              ? '1px solid rgba(255,255,255,.14)'
              : '1px solid rgba(15,23,42,.14)',
          }}
        />
      </PromptExpandModal>
      <PromptTemplateLibraryModal
        open={templateOpen}
        initialKind={effectiveTemplateKind}
        value={value || ''}
        onApply={(nextValue) => {
          const keepMentions = nextValue.startsWith(value || '');
          onChange(nextValue, keepMentions ? mentions : []);
        }}
        onClose={() => {
          setTemplateOpen(false);
          window.setTimeout(() => localRef.current?.focus(), 0);
        }}
        isDark={isDark}
      />
    </div>
  );
};

export default memo(MentionPromptInput);

// font-size constants (shared with PromptExpandModal & PromptTextarea)
const MENTION_FONT_SIZE_KEY = 't8.promptExpandFontSize';
const MENTION_FONT_SIZE_MIN = 12;
const MENTION_FONT_SIZE_MAX = 28;
const MENTION_FONT_SIZE_DEFAULT = 14;

function clampMentionFontSize(v: number) {
  if (!Number.isFinite(v)) return MENTION_FONT_SIZE_DEFAULT;
  return Math.min(MENTION_FONT_SIZE_MAX, Math.max(MENTION_FONT_SIZE_MIN, Math.round(v)));
}

function readMentionFontSize(): number {
  if (typeof window === 'undefined') return MENTION_FONT_SIZE_DEFAULT;
  try {
    const saved = window.localStorage?.getItem(MENTION_FONT_SIZE_KEY);
    return clampMentionFontSize(saved ? Number(saved) : MENTION_FONT_SIZE_DEFAULT);
  } catch { return MENTION_FONT_SIZE_DEFAULT; }
}
