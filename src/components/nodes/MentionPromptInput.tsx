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
import type { ClipboardEvent as ReactClipboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Image as ImageIcon, Library, Link2, Maximize2, Minus, Music, Plus, Video as VideoIcon } from 'lucide-react';
import SmartImage from '../SmartImage';
import PromptExpandModal from '../PromptExpandModal';
import { promptHistoryAction, usePromptEditHistory } from '../../hooks/usePromptEditHistory';
import PromptTemplateLibraryModal from '../PromptTemplateLibraryModal';
import { useShortcutStore } from '../../stores/shortcuts';
import { useThemeStore } from '../../stores/theme';
import { getTemplateMode, resolveThemeTemplate } from '../../theme/defaultTemplates';
import { formatShortcutList, matchesAnyShortcut } from '../../utils/keyboardShortcuts';
import { mapPromptBlankLineOffset, removePromptBlankLines, removePromptBlankLinesWithRanges } from '../../utils/promptText';
import type { PromptTemplateKind } from '../../data/promptTemplateLibrary';
import type { Material } from './useUpstreamMaterials';
import {
  getAtQuery,
  getUnresolvedMentionCount,
  imageMaterialName,
  insertMediaMention,
  isMentionableMaterial,
  materialKindNumber,
  materialMentionKey,
  mentionNumberFromToken,
  removeMediaMentionAtCaret,
  rebindMediaMentions,
  tokenForMaterial,
  type MediaMention,
  updateMentionRanges,
} from './mediaMentions';
import { findAutoLinkMatches, readAutoLinkEnabled, writeAutoLinkEnabled, type AutoLinkMatch } from './promptAutoLink';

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
  promptTemplateKind?: PromptTemplateKind | false;
  autoLink?: boolean;
  preservePromptTokens?: boolean;
}

const rejectedAutoLinks: string[] = [];
const autoLinkRejectKey = (match: AutoLinkMatch, text: string) =>
  `${materialMentionKey(match.material)}|${text.slice(Math.max(0, match.start - 6), match.end)}`;
const AUTO_LINK_PASSIVE_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'NumLock', 'ScrollLock']);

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
  const displayName = material.kind === 'image' ? imageMaterialName(material) : material.label || '';
  const name = `${displayName} ${material.label || ''} ${fileName(material.url)}`.toLowerCase();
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
  return readRichEditor(root, [], range).text.length;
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
    if (node instanceof HTMLElement && node.dataset.mentionSuggest !== undefined) return;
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

function insertPlainTextAtSelection(root: HTMLElement, text: string): number {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || !root.contains(selection.anchorNode)) {
    root.appendChild(document.createTextNode(text));
    const caret = readRichEditor(root, []).text.length;
    setCaretPlainOffset(root, caret);
    return caret;
  }
  const range = selection.getRangeAt(0);
  range.deleteContents();
  const node = document.createTextNode(text);
  range.insertNode(node);
  range.setStartAfter(node);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
  return getCaretPlainOffset(root);
}

function readRichEditor(root: Node, fallbackMentions: MediaMention[], endAt?: Range): { text: string; mentions: MediaMention[] } {
  let text = '';
  let reachedEnd = false;
  const mentions: MediaMention[] = [];
  const byId = new Map(fallbackMentions.map((mention) => [mention.id, mention]));
  const normalizeText = (raw: string) => raw.replace(/\u00a0/g, ' ');
  const blockTags = new Set(['DIV', 'P', 'LI']);

  const walkChildren = (node: Node) => {
    const endsHere = node === endAt?.startContainer;
    const count = endsHere ? endAt.startOffset : node.childNodes.length;
    for (let index = 0; index < count && !reachedEnd; index += 1) {
      walk(node.childNodes[index]);
    }
    if (endsHere) reachedEnd = true;
  };

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      reachedEnd = node === endAt?.startContainer;
      text += normalizeText((node.textContent || '').slice(0, reachedEnd ? endAt?.startOffset : undefined));
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (node.dataset.mentionSuggest !== undefined) return;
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
    if (blockTags.has(node.tagName) && text && !text.endsWith('\n')) {
      text += '\n';
    }
    walkChildren(node);
  };

  walkChildren(root);
  return { text, mentions };
}

function readFragmentPlainText(fragment: Node): string {
  return readRichEditor(fragment, []).text;
}

function readSelectedPlainText(root: HTMLElement): string {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return '';
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return '';
  return readFragmentPlainText(range.cloneContents());
}

function readClipboardPlainText(dataTransfer: DataTransfer | null | undefined): string {
  if (!dataTransfer || typeof document === 'undefined') return '';
  const plain = dataTransfer.getData('text/plain');
  if (plain.trim()) return plain;
  const html = dataTransfer.getData('text/html');
  if (!html) return '';
  const template = document.createElement('template');
  template.innerHTML = html;
  return readFragmentPlainText(template.content);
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
  return native?.isComposing ?? /CompositionText$/i.test(native?.inputType || '');
}

type MentionPromptSnapshot = { text: string; mentions: MediaMention[]; caret: number };

function sanitizeMentionPrompt(value: string, mentions: MediaMention[]): { text: string; mentions: MediaMention[] } {
  const sanitized = removePromptBlankLinesWithRanges(value, mentions);
  return { text: sanitized.value, mentions: sanitized.ranges };
}

function hasClipboardMediaFile(dataTransfer: DataTransfer | null | undefined): boolean {
  if (!dataTransfer) return false;
  const isMediaFile = (file: File | null) => !!file && /^(image|video|audio)\//i.test(file.type || '');
  if (Array.from(dataTransfer.files || []).some(isMediaFile)) return true;
  return Array.from(dataTransfer.items || []).some((item) => (
    item.kind === 'file' && /^(image|video|audio)\//i.test(item.type || '')
  ));
}

function hasClipboardImageHtml(dataTransfer: DataTransfer | null | undefined): boolean {
  if (!dataTransfer || !Array.from(dataTransfer.types || []).includes('text/html')) return false;
  return /<img\b/i.test(dataTransfer.getData('text/html') || '');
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
  promptTemplateKind = false,
  autoLink = false,
  preservePromptTokens = false,
}: Props) => {
  const localRef = useRef<HTMLDivElement | null>(null);
  const expandedEditorRef = useRef<HTMLDivElement | null>(null);
  const editHistory = usePromptEditHistory<MentionPromptSnapshot>();
  const autoLinkRef = useRef<{ matches: AutoLinkMatch[]; batch: boolean } | null>(null);
  const autoLinkTimerRef = useRef<number | null>(null);
  const [autoLinkEnabled, setAutoLinkEnabled] = useState(readAutoLinkEnabled);
  const composingRef = useRef(false);
  const pendingCaretRef = useRef<number | null>(null);
  const lastLocalInputValueRef = useRef<string | null>(null);
  const lastAppliedValueRef = useRef(value);
  const latestValueRef = useRef(value);
  const [compositionSync, setCompositionSync] = useState(0);
  const lastRebindInputRef = useRef<string | null>(null);
  const trailingMentionPadRef = useRef<string | null>(null);
  const editorStateRef = useRef<{ text: string; mentions: MediaMention[] }>({ text: value || '', mentions: mentions || [] });
  const previewHideTimerRef = useRef<number | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const expandShortcuts = useShortcutStore((s) => s.shortcuts['editor.expand-prompt']);
  const themeMode = useThemeStore((state) => state.theme);
  const themeTemplateId = useThemeStore((state) => state.templateId);
  const customThemeTemplates = useThemeStore((state) => state.customTemplates);
  const themeTokens = useMemo(
    () => getTemplateMode(resolveThemeTemplate(themeTemplateId, customThemeTemplates), themeMode).tokens,
    [customThemeTemplates, themeMode, themeTemplateId],
  );
  const [isFocused, setIsFocused] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const expandedDraftRef = useRef({ text: value || '', mentions: mentions || [] });
  const expandedStartRef = useRef<MentionPromptSnapshot | null>(null);
  const [expandedDraft, setExpandedDraft] = useState(expandedDraftRef.current);
  const [queryState, setQueryState] = useState<QueryState>({
    open: false,
    start: 0,
    end: 0,
    query: '',
    activeIndex: 0,
    contextText: '',
  });
  const queryStateOpenRef = useRef(false);
  queryStateOpenRef.current = queryState.open;
  useEffect(() => {
    const sync = () => setAutoLinkEnabled(readAutoLinkEnabled());
    window.addEventListener('t8-prompt-autolink-change', sync);
    return () => {
      window.removeEventListener('t8-prompt-autolink-change', sync);
      if (autoLinkTimerRef.current) window.clearTimeout(autoLinkTimerRef.current);
    };
  }, []);
  const [popupRect, setPopupRect] = useState<{ left: number; top: number; width: number } | null>(null);
  const [mentionPreview, setMentionPreview] = useState<{ material: Material; left: number; top: number } | null>(null);
  const templateEnabled = expandable && promptTemplateKind !== false;
  const effectiveTemplateKind = promptTemplateKind || 'image';

  useEffect(() => {
    if (value !== editorStateRef.current.text) editHistory.clear();
    editorStateRef.current = { text: value || '', mentions: mentions || [] };
  }, [editHistory, mentions, value]);

  useEffect(() => {
    if (expanded) expandedEditorRef.current?.focus();
  }, [expanded]);

  const recordEditorChange = (nextText: string, nextMentions: MediaMention[], caret?: number) => {
    const before = editorStateRef.current;
    if (before.text === nextText && JSON.stringify(before.mentions) === JSON.stringify(nextMentions)) return;
    const el = localRef.current;
    const offset = caret ?? (el && document.activeElement === el ? getCaretPlainOffset(el) : before.text.length);
    editHistory.record({ ...before, caret: Math.min(offset, before.text.length) });
  };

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

  const reboundMentions = useMemo(
    () => rebindMediaMentions(value || '', mentions || [], mentionableMaterials),
    [mentionableMaterials, mentions, value],
  );

  useEffect(() => {
    if (expanded || !reboundMentions.changed || (preservePromptTokens && reboundMentions.text !== value)) return;
    const signature = `${value}\u0000${JSON.stringify(mentions)}\u0000${mentionableMaterials.map((material) => `${material.kind}:${material.url}:${material.sourceKey || ''}`).join('|')}`;
    if (lastRebindInputRef.current === signature) return;
    lastRebindInputRef.current = signature;
    editorStateRef.current = { text: reboundMentions.text, mentions: reboundMentions.mentions };
    lastLocalInputValueRef.current = reboundMentions.text;
    onChange(reboundMentions.text, reboundMentions.mentions);
  }, [expanded, mentionableMaterials, mentions, onChange, preservePromptTokens, reboundMentions, value]);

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
          if (!material) return null;
          const token = tokenForMaterial(material, mentionableMaterials);
          if (preservePromptTokens && token !== mention.token) return null;
          return { mention, material, token };
        })
        .filter((item): item is { mention: MediaMention; material: Material; token: string } => !!item),
    [mentions, value, mentionMaterialMap, mentionableMaterials, preservePromptTokens],
  );

  const unresolvedCount = useMemo(
    () => getUnresolvedMentionCount(mentions, mentionableMaterials),
    [mentions, mentionableMaterials],
  );

  const setEditorRef = (el: HTMLDivElement | null) => {
    localRef.current = el;
    assignRef(editorRef, el);
  };

  const updateExpandedDraft = (nextValue: string, nextMentions: MediaMention[]) => {
    if (!expandedStartRef.current) return;
    const sanitized = sanitizeMentionPrompt(nextValue, nextMentions);
    const current = expandedDraftRef.current;
    if (current.text === sanitized.text && JSON.stringify(current.mentions) === JSON.stringify(sanitized.mentions)) return;
    expandedDraftRef.current = sanitized;
    setExpandedDraft(sanitized);
    editorStateRef.current = sanitized;
    onChange(sanitized.text, sanitized.mentions);
  };

  const openExpanded = () => {
    const original = editorStateRef.current;
    const el = localRef.current;
    const caret = el && document.activeElement === el ? getCaretPlainOffset(el) : original.text.length;
    expandedStartRef.current = { ...original, caret };
    expandedDraftRef.current = original;
    setExpandedDraft(original);
    setQueryState((s) => ({ ...s, open: false }));
    setExpanded(true);
  };

  const finishExpanded = (cancel: boolean) => {
    const original = expandedStartRef.current;
    if (!original) return;
    const draft = expandedDraftRef.current;
    expandedStartRef.current = null;
    if (draft.text !== original.text || JSON.stringify(draft.mentions) !== JSON.stringify(original.mentions)) {
      if (cancel) {
        editorStateRef.current = { text: original.text, mentions: original.mentions };
        onChange(original.text, original.mentions);
      } else {
        editHistory.record(original);
      }
    }
    setExpanded(false);
    setMentionFontSize(readMentionFontSize());
    window.setTimeout(() => localRef.current?.focus(), 0);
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
    const width = Math.min(568, Math.max(280, window.innerWidth - 16));
    const left = Math.min(Math.max(8, targetRect.left), Math.max(8, window.innerWidth - width - 8));
    setPopupRect({ left, top: targetRect.bottom + 8, width });
  };

  const clearAutoLink = useCallback(() => {
    if (autoLinkTimerRef.current) {
      window.clearTimeout(autoLinkTimerRef.current);
      autoLinkTimerRef.current = null;
    }
    autoLinkRef.current = null;
    localRef.current?.querySelectorAll('[data-mention-suggest]').forEach((node) => node.remove());
  }, []);

  const showMentionPreview = useCallback((material: Material, anchor: HTMLElement) => {
    if ((material.kind !== 'image' && material.kind !== 'audio') || typeof window === 'undefined') return;
    if (previewHideTimerRef.current) {
      window.clearTimeout(previewHideTimerRef.current);
      previewHideTimerRef.current = null;
    }
    const rect = anchor.getBoundingClientRect();
    const width = material.kind === 'audio' ? 280 : 220;
    const previewHeight = material.kind === 'audio' ? 128 : 260;
    const gap = 10;
    const left = Math.min(Math.max(8, rect.left + rect.width / 2 - width / 2), Math.max(8, window.innerWidth - width - 8));
    const belowTop = rect.bottom + gap;
    const top = belowTop > window.innerHeight - previewHeight ? Math.max(8, rect.top - previewHeight + 10) : belowTop;
    setMentionPreview({ material, left, top });
  }, []);

  const hideMentionPreview = useCallback(() => {
    if (previewHideTimerRef.current) {
      window.clearTimeout(previewHideTimerRef.current);
      previewHideTimerRef.current = null;
    }
    setMentionPreview(null);
  }, []);

  const scheduleHideMentionPreview = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (previewHideTimerRef.current) window.clearTimeout(previewHideTimerRef.current);
    previewHideTimerRef.current = window.setTimeout(() => {
      setMentionPreview(null);
      previewHideTimerRef.current = null;
    }, 180);
  }, []);

  useEffect(() => () => {
    if (previewHideTimerRef.current) window.clearTimeout(previewHideTimerRef.current);
  }, []);

  const handleEditorCopy = useCallback((event: ReactClipboardEvent<HTMLDivElement>) => {
    const el = localRef.current;
    if (!el || composingRef.current) return;
    const selectedText = readSelectedPlainText(el);
    if (!selectedText) return;
    event.preventDefault();
    event.clipboardData.setData('text/plain', selectedText);
    event.clipboardData.setData('text/html', escapeText(selectedText).replace(/\n/g, '<br>'));
  }, []);

  // @素材提示弹层：点击弹层或输入框之外的任意位置自动关闭（兼容 Shadow DOM 的 composedPath）。
  useEffect(() => {
    if (!queryState.open) return undefined;
    const onDocMouseDown = (event: MouseEvent) => {
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
      const insideInput = Boolean(localRef.current && path.includes(localRef.current));
      const insidePopup = Boolean(popupRef.current && path.includes(popupRef.current));
      if (!insideInput && !insidePopup) {
        setQueryState((s) => ({ ...s, open: false }));
      }
    };
    document.addEventListener('mousedown', onDocMouseDown, true);
    return () => document.removeEventListener('mousedown', onDocMouseDown, true);
  }, [queryState.open]);

  useLayoutEffect(() => {
    if (!queryState.open) return;
    syncPopupRect();
  }, [queryState.open, queryState.start, queryState.end, value]);

  useLayoutEffect(() => {
    latestValueRef.current = value;
    const el = localRef.current;
    if (!el) return;
    if (composingRef.current) return;
    const focused = document.activeElement === el;
    const current = readRichEditor(el, mentions);
    const pendingLocalValue = lastLocalInputValueRef.current;
    const propChanged = value !== lastAppliedValueRef.current;
    // Keep browser input while its previous prop is still being echoed. A new prop can be an Agent edit.
    if (focused && !propChanged && pendingLocalValue !== null && current.text === pendingLocalValue && value !== pendingLocalValue) return;
    const echoedLocalInput = pendingLocalValue !== null && value === pendingLocalValue;
    lastAppliedValueRef.current = value;
    lastLocalInputValueRef.current = null;
    if (propChanged && !echoedLocalInput) {
      pendingCaretRef.current = null;
      clearAutoLink();
      setQueryState((state) => state.open ? { ...state, open: false } : state);
    }
    // 末尾悬空的素材标记（例如 MCP 工具/模板生成的 "……@image1"）：先补一个空格再同步 DOM。
    // 标记是 contenteditable="false" 的原子节点，若它正好在文本末尾，光标只能停在块级边界上，
    // Chrome 在该位置无法输入字符；补上空格后末尾就是可编辑的文本节点。用户自己删掉空格时不补回。
    const mentionAtEnd = !!value && mentions.some((mention) => (
      mention.end === value.length && value.slice(mention.start, mention.end) === mention.token
    ));
    if (!expanded && mentionAtEnd && !echoedLocalInput && trailingMentionPadRef.current !== value) {
      trailingMentionPadRef.current = value;
      editorStateRef.current = { text: value + ' ', mentions };
      onChange(`${value} `, mentions);
      return;
    }
    if (!mentionAtEnd) trailingMentionPadRef.current = null;
    const mentionSpans = Array.from(el.querySelectorAll<HTMLElement>('[data-mention-id]'));
    const willPatchMentionSpans = inlineMentions.some((item) => {
      const span = mentionSpans.find((candidate) => candidate.dataset.mentionId === item.mention.id);
      if (!span) return false;
      const renderKey = `${item.mention.id}:${item.token}:${item.material.kind}:${item.material.url}`;
      return span.dataset.mentionRenderedKey !== renderKey;
    });
    const shouldSyncDom = !editorDomMatchesValue(el, value, mentions, inlineMentions);
    const keepCaret = focused && (shouldSyncDom || willPatchMentionSpans) ? getCaretPlainOffset(el) : null;
    if (shouldSyncDom) el.innerHTML = editorHtml;
    for (const item of inlineMentions) {
      const span = Array.from(el.querySelectorAll<HTMLElement>('[data-mention-id]'))
        .find((candidate) => candidate.dataset.mentionId === item.mention.id);
      if (!span) continue;
      span.title = item.token;
      const canPreview = item.material.kind === 'image' || item.material.kind === 'audio';
      span.onmouseenter = canPreview ? () => showMentionPreview(item.material, span) : null;
      span.onmouseleave = canPreview ? scheduleHideMentionPreview : null;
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
      // 角标必须是素材的稳定引用序号（@audio3 → 3），图像、视频、音频共用连续序号。
      const materialNumber = mentionNumberFromToken(item.mention.token)
        ?? materialKindNumber(item.material, mentionableMaterials);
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
      if (materialNumber !== null) {
        const badge = document.createElement('span');
        badge.textContent = String(materialNumber);
        badge.style.cssText = [
          'position:absolute',
          'right:1px',
          'bottom:1px',
          'min-width:12px',
          'height:12px',
          'padding:0 2px',
          'display:flex',
          'align-items:center',
          'justify-content:center',
          'border-radius:999px',
          'background:rgba(15,23,42,.88)',
          'color:#fff',
          'font-size:9px',
          'font-weight:900',
          'line-height:1',
          'text-shadow:0 1px 1px rgba(0,0,0,.55)',
          'pointer-events:none',
        ].join(';');
        content.appendChild(badge);
      }
      span.replaceChildren(content);
      span.dataset.mentionRenderedKey = renderKey;
    }
    if (document.activeElement === el) {
      const caret = pendingCaretRef.current ?? keepCaret;
      pendingCaretRef.current = null;
      if (caret !== null) setCaretPlainOffset(el, caret);
    }
  }, [clearAutoLink, compositionSync, editorHtml, expanded, inlineMentions, isFocused, mentions, scheduleHideMentionPreview, showMentionPreview, value]);

  const openFromCaret = (text: string, caret: number, currentMentions: MediaMention[] = editorStateRef.current.mentions) => {
    const query = getAtQuery(text, caret, currentMentions);
    if (!query) {
      setQueryState((s) => (s.open ? { ...s, open: false } : s));
      return false;
    }
    const contextText = inferMentionContextSmart(text, query.start);
    setQueryState((s) => (
      s.open && s.start === query.start && s.end === query.end && s.query === query.query && s.contextText === contextText
        ? s
        : { ...query, open: true, activeIndex: 0, contextText }
    ));
    return true;
  };

  const acceptAutoLinks = (accepted: AutoLinkMatch[]) => {
    const el = localRef.current;
    if (!el || !accepted.length) return;
    const caret = getCaretPlainOffset(el);
    clearAutoLink();
    const base = editorStateRef.current;
    let text = base.text;
    let nextMentions = base.mentions;
    for (const match of [...accepted].sort((a, b) => b.start - a.start)) {
      let start = match.replace ? match.start : match.end;
      let end = match.end;
      if (start > 0 && !/\s/.test(text[start - 1])) {
        const spaced = `${text.slice(0, start)} ${text.slice(start)}`;
        nextMentions = updateMentionRanges(text, spaced, nextMentions);
        text = spaced;
        start += 1;
        end += 1;
      }
      const result = insertMediaMention(text, nextMentions, match.material, mentionableMaterials, start, end);
      text = result.text;
      nextMentions = result.mentions;
    }
    const nextCaret = Math.max(0, caret + text.length - base.text.length);
    recordEditorChange(text, nextMentions, caret);
    editorStateRef.current = { text, mentions: nextMentions };
    lastLocalInputValueRef.current = text;
    pendingCaretRef.current = nextCaret;
    onChange(text, nextMentions);
    window.setTimeout(() => {
      const node = localRef.current;
      if (!node) return;
      node.focus();
      setCaretPlainOffset(node, nextCaret);
    }, 0);
  };

  const showAutoLinks = (matches: AutoLinkMatch[], batch: boolean) => {
    const el = localRef.current;
    if (!el || !matches.length || document.activeElement !== el) return;
    const caret = getCaretPlainOffset(el);
    for (const match of [...matches].sort((a, b) => b.end - a.end)) {
      setCaretPlainOffset(el, match.end);
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0) continue;
      const range = selection.getRangeAt(0);
      const ghost = document.createElement('span');
      ghost.dataset.mentionSuggest = '';
      ghost.contentEditable = 'false';
      ghost.title = batch ? '点击或按 Tab 键插入，Shift+Tab 插入全部' : '点击或按 Tab 键插入';
      ghost.style.cssText = 'display:inline-block;position:relative;box-sizing:border-box;width:24px;height:24px;vertical-align:middle;margin:0 4px;overflow:hidden;border-radius:5px;border:1px dashed rgba(255,255,255,.45);background:rgba(15,23,42,.18);opacity:.5;cursor:pointer;';
      if (match.material.kind === 'image') {
        const img = document.createElement('img');
        img.src = match.material.url;
        img.alt = '';
        img.draggable = false;
        img.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block;pointer-events:none;';
        ghost.appendChild(img);
      } else {
        ghost.textContent = match.material.kind === 'video' ? '▶' : '♫';
        ghost.style.textAlign = 'center';
        ghost.style.lineHeight = '22px';
        ghost.style.fontWeight = '900';
      }
      const index = mentionableMaterials.findIndex((material) => materialMentionKey(material) === materialMentionKey(match.material));
      if (index >= 0) {
        const badge = document.createElement('span');
        badge.textContent = String(index + 1);
        badge.style.cssText = 'position:absolute;right:1px;bottom:1px;min-width:12px;height:12px;padding:0 2px;display:flex;align-items:center;justify-content:center;border-radius:999px;background:rgba(15,23,42,.88);color:#fff;font-size:9px;font-weight:900;line-height:1;pointer-events:none;';
        ghost.appendChild(badge);
      }
      ghost.onmousedown = (event) => {
        event.preventDefault();
        event.stopPropagation();
        acceptAutoLinks([match]);
      };
      range.insertNode(ghost);
    }
    setCaretPlainOffset(el, caret);
    autoLinkRef.current = { matches, batch };
  };

  const detectAutoLinks = (range?: { start: number; end: number }) => {
    const el = localRef.current;
    if (!autoLink || !autoLinkEnabled || !el || composingRef.current || document.activeElement !== el) return;
    const { text, mentions: currentMentions } = editorStateRef.current;
    const caret = getCaretPlainOffset(el);
    const candidates = findAutoLinkMatches(text, mentionableMaterials, currentMentions)
      .filter((match) => !rejectedAutoLinks.includes(autoLinkRejectKey(match, text)));
    clearAutoLink();
    if (range) {
      showAutoLinks(candidates.filter((match) => match.start >= range.start && match.end <= range.end), true);
      return;
    }
    const atCaret = candidates.filter((match) => match.end === caret).sort((a, b) => (b.end - b.start) - (a.end - a.start));
    if (atCaret[0]) showAutoLinks([atCaret[0]], false);
  };

  const scheduleAutoLink = () => {
    if (!autoLink || !autoLinkEnabled) return;
    clearAutoLink();
    const expectedText = editorStateRef.current.text;
    autoLinkTimerRef.current = window.setTimeout(() => {
      autoLinkTimerRef.current = null;
      if (editorStateRef.current.text !== expectedText || queryStateOpenRef.current) return;
      detectAutoLinks();
    }, 200);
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
    const { text: nextValue, mentions: nextMentions } = readRichEditor(el, editorStateRef.current.mentions);
    const sanitized = sanitizeMentionPrompt(nextValue, nextMentions);
    const nextCaret = mapPromptBlankLineOffset(nextValue, caret);
    recordEditorChange(sanitized.text, sanitized.mentions);
    editorStateRef.current = { text: sanitized.text, mentions: sanitized.mentions };
    lastLocalInputValueRef.current = sanitized.text;
    pendingCaretRef.current = nextCaret;
    onChange(sanitized.text, sanitized.mentions);
    if (openFromCaret(sanitized.text, nextCaret, sanitized.mentions)) clearAutoLink();
    else scheduleAutoLink();
  };

  const selectMaterial = (material: Material) => {
    if (!localRef.current) return;
    const currentRaw = readRichEditor(localRef.current, editorStateRef.current.mentions);
    const current = sanitizeMentionPrompt(currentRaw.text, currentRaw.mentions);
    const result = insertMediaMention(
      current.text,
      current.mentions,
      material,
      mentionableMaterials,
      queryState.start,
      queryState.end,
    );
    recordEditorChange(result.text, result.mentions);
    editorStateRef.current = { text: result.text, mentions: result.mentions };
    lastLocalInputValueRef.current = result.text;
    pendingCaretRef.current = result.caret;
    onChange(result.text, result.mentions);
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
            ref={popupRef}
            className="nodrag nowheel"
            style={{
              position: 'fixed',
              left: popupRect.left,
              top: popupRect.top,
              width: popupRect.width,
              zIndex: expandable ? 10050 : 10120,
              border: `1px solid ${themeTokens.borderStrong || themeTokens.border}`,
              borderRadius: 12,
              background: themeTokens.nodeBg,
              color: themeTokens.textMain,
              boxShadow: 'var(--t8-node-shadow, 0 18px 48px rgba(0,0,0,.32))',
              padding: 8,
            }}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            {filteredMaterials.length === 0 ? (
              <div style={{ padding: '10px 8px', fontSize: 11, color: themeTokens.textMuted }}>暂无匹配素材</div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(9, minmax(0, 1fr))', alignItems: 'start', gap: 6 }}>
                {filteredMaterials.map((material, index) => {
                  const active = activeMaterial?.id === material.id;
                  // 角标和数字快捷键都使用素材真正的 @引用序号。
                  const materialToken = tokenForMaterial(material, mentionableMaterials);
                  const materialNumber = mentionNumberFromToken(materialToken);
                  const isImage = material.kind === 'image';
                  const name = isImage ? imageMaterialName(material) : material.label || fileName(material.url);
                  return (
                    <button
                      key={`${material.id}:${index}`}
                      type="button"
                      className="nodrag"
                      onClick={() => selectMaterial(material)}
                      title={`${materialNumber}. ${materialToken} · ${name}`}
                      aria-label={`引用素材 ${materialToken} ${name}`}
                      style={{
                        display: 'block',
                        width: '100%',
                        minWidth: 0,
                        padding: 0,
                        border: 0,
                        background: 'transparent',
                        color: 'inherit',
                        cursor: 'pointer',
                      }}
                    >
                      <span
                        style={{
                          position: 'relative',
                          aspectRatio: '1 / 1',
                          overflow: 'hidden',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          background: themeTokens.canvasBg,
                          borderRadius: 8,
                          border: active
                            ? `2px solid ${themeTokens.borderStrong || themeTokens.border}`
                            : `1px solid ${themeTokens.border}`,
                        }}
                      >
                        {isImage ? (
                          <SmartImage src={material.url} alt="" draggable={false} style={{ width: '100%', height: '100%', objectFit: 'cover' }} thumbSize={160} />
                        ) : material.kind === 'video' ? (
                          <VideoIcon size={18} />
                        ) : material.kind === 'audio' ? (
                          <Music size={18} />
                        ) : (
                          <ImageIcon size={18} />
                        )}
                        <span
                          style={{
                            position: 'absolute',
                            right: 3,
                            bottom: 3,
                            minWidth: 17,
                            height: 17,
                            padding: '0 4px',
                            borderRadius: 999,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            background: themeTokens.borderStrong || themeTokens.border,
                            color: themeTokens.nodeBg,
                            fontSize: 10,
                            fontWeight: 900,
                            lineHeight: 1,
                            boxShadow: '0 1px 4px rgba(0,0,0,.28)',
                          }}
                        >
                          {materialNumber ?? index + 1}
                        </span>
                      </span>
                      {isImage && (
                        <span className="mt-0.5 block truncate text-center text-[10px] leading-[14px]">
                          {name}
                        </span>
                      )}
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
    mentionPreview && (mentionPreview.material.kind === 'image' || mentionPreview.material.kind === 'audio') && typeof document !== 'undefined'
      ? createPortal(
          <div
            data-canvas-floating-ui
            className="nodrag nowheel"
            onMouseEnter={() => {
              if (previewHideTimerRef.current) {
                window.clearTimeout(previewHideTimerRef.current);
                previewHideTimerRef.current = null;
              }
            }}
            onMouseLeave={scheduleHideMentionPreview}
            style={{
              position: 'fixed',
              left: mentionPreview.left,
              top: mentionPreview.top,
              width: mentionPreview.material.kind === 'audio' ? 280 : 220,
              zIndex: expandable ? 10060 : 10130,
              border: '1px solid rgba(255,255,255,.22)',
              borderRadius: 10,
              background: isDark ? 'rgba(16,18,24,.98)' : 'rgba(255,255,255,.98)',
              boxShadow: '0 18px 46px rgba(0,0,0,.36)',
              padding: 6,
            }}
          >
            {mentionPreview.material.kind === 'image' ? (
              <div style={{ width: '100%', aspectRatio: '1 / 1', overflow: 'hidden', borderRadius: 7, background: 'rgba(15,23,42,.28)' }}>
                <SmartImage
                  src={mentionPreview.material.url}
                  alt={mentionPreview.material.label || '素材预览'}
                  draggable={false}
                  thumbSize={640}
                  style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
                />
              </div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, borderRadius: 8, background: isDark ? 'rgba(250,204,21,.10)' : 'rgba(180,83,9,.08)', padding: 10 }}>
                <div style={{ width: 38, height: 38, borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', background: isDark ? 'rgba(250,204,21,.18)' : 'rgba(180,83,9,.14)', color: isDark ? '#fde68a' : '#92400e', flexShrink: 0 }}>
                  <Music size={18} />
                </div>
                <audio src={mentionPreview.material.url} controls preload="metadata" style={{ width: '100%', minWidth: 0 }} />
              </div>
            )}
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
          data-prompt-text-editor
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          tabIndex={0}
          data-placeholder={placeholder || ''}
          data-prompt-expand-font-target
          onCopy={handleEditorCopy}
          onInput={handleEditorInput}
          onBeforeInput={(event) => {
            if (isImeCompositionInput(event.nativeEvent)) composingRef.current = true;
          }}
          onCompositionStart={() => {
            composingRef.current = true;
            clearAutoLink();
            setQueryState((s) => ({ ...s, open: false }));
          }}
          onCompositionEnd={() => {
            composingRef.current = false;
            if (latestValueRef.current !== lastAppliedValueRef.current) {
              setCompositionSync((version) => version + 1);
              return;
            }
            handleEditorInput();
          }}
          onFocus={() => {
            setIsFocused(true);
          }}
          onClick={() => {
            const el = localRef.current;
            if (!el || composingRef.current) return;
            const caret = getCaretPlainOffset(el);
            const currentRaw = readRichEditor(el, editorStateRef.current.mentions);
            const current = sanitizeMentionPrompt(currentRaw.text, currentRaw.mentions);
            editorStateRef.current = { text: current.text, mentions: current.mentions };
            const queryOpen = openFromCaret(current.text, mapPromptBlankLineOffset(currentRaw.text, caret), current.mentions);
            clearAutoLink();
            if (!queryOpen) detectAutoLinks();
          }}
          onKeyUp={(e) => {
            const el = localRef.current;
            if (!el) return;
            if (composingRef.current || e.nativeEvent.isComposing) return;
            if (['Escape', 'Enter', 'Tab', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
            const currentRaw = readRichEditor(el, editorStateRef.current.mentions);
            const current = sanitizeMentionPrompt(currentRaw.text, currentRaw.mentions);
            editorStateRef.current = { text: current.text, mentions: current.mentions };
            const caret = mapPromptBlankLineOffset(currentRaw.text, getCaretPlainOffset(el));
            const queryOpen = openFromCaret(current.text, caret, current.mentions);
            clearAutoLink();
            if (!queryOpen) detectAutoLinks();
          }}
          onKeyDown={(e) => {
            if (composingRef.current || e.nativeEvent.isComposing) return;
            const historyAction = promptHistoryAction(e);
            if (historyAction) {
              e.preventDefault();
              e.stopPropagation();
              const caret = localRef.current ? getCaretPlainOffset(localRef.current) : 0;
              const snapshot = editHistory.move(historyAction, { ...editorStateRef.current, caret });
              if (snapshot) {
                clearAutoLink();
                setQueryState((current) => ({ ...current, open: false }));
                editorStateRef.current = snapshot;
                lastLocalInputValueRef.current = snapshot.text;
                pendingCaretRef.current = snapshot.caret;
                onChange(snapshot.text, snapshot.mentions);
              }
              return;
            }
            const pendingAutoLink = autoLinkRef.current;
            if (pendingAutoLink && !AUTO_LINK_PASSIVE_KEYS.has(e.key)) {
              if (e.key === 'Tab') {
                e.preventDefault();
                e.stopPropagation();
                acceptAutoLinks(e.shiftKey ? pendingAutoLink.matches : [pendingAutoLink.matches[pendingAutoLink.matches.length - 1]]);
                return;
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                const text = editorStateRef.current.text;
                pendingAutoLink.matches.forEach((match) => rejectedAutoLinks.push(autoLinkRejectKey(match, text)));
                rejectedAutoLinks.splice(0, Math.max(0, rejectedAutoLinks.length - 200));
                clearAutoLink();
                return;
              }
              clearAutoLink();
            }
            if (expandable && matchesAnyShortcut(expandShortcuts, e.nativeEvent)) {
              e.preventDefault();
              e.stopPropagation();
              openExpanded();
              return;
            }
            if (e.key === 'Backspace' || e.key === 'Delete') {
              const el = localRef.current;
              if (el) {
                const currentRaw = readRichEditor(el, editorStateRef.current.mentions);
                const current = sanitizeMentionPrompt(currentRaw.text, currentRaw.mentions);
                const result = removeMediaMentionAtCaret(
                  current.text,
                  current.mentions,
                  getCaretPlainOffset(el),
                  e.key,
                );
                if (result) {
                  e.preventDefault();
                  e.stopPropagation();
                  const sanitized = sanitizeMentionPrompt(result.text, result.mentions);
                  const nextCaret = mapPromptBlankLineOffset(result.text, result.caret);
                  recordEditorChange(sanitized.text, sanitized.mentions);
                  editorStateRef.current = { text: sanitized.text, mentions: sanitized.mentions };
                  lastLocalInputValueRef.current = sanitized.text;
                  pendingCaretRef.current = nextCaret;
                  onChange(sanitized.text, sanitized.mentions);
                  setQueryState((s) => ({ ...s, open: false }));
                  return;
                }
              }
            }
            if (!queryState.open) return;
            if (!e.ctrlKey && !e.metaKey && !e.altKey && /^[1-9]$/.test(e.key)) {
              const material = filteredMaterials.find((candidate) => materialKindNumber(candidate, mentionableMaterials) === Number(e.key));
              if (material) {
                e.preventDefault();
                e.stopPropagation();
                selectMaterial(material);
              }
              return;
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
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
            if (!e.ctrlKey && !e.metaKey && (e.key === 'Enter' || e.key === 'Tab') && activeMaterial) {
              e.preventDefault();
              selectMaterial(activeMaterial);
            }
          }}
          onBlur={() => {
            setIsFocused(false);
            clearAutoLink();
            setQueryState((s) => (s.open ? { ...s, open: false } : s));
          }}
          onPaste={(e) => {
            if (hasClipboardMediaFile(e.clipboardData)) return;
            if (hasClipboardImageHtml(e.clipboardData)) {
              e.preventDefault();
              return;
            }
            e.preventDefault();
            if (!localRef.current) return;
            const text = removePromptBlankLines(readClipboardPlainText(e.clipboardData));
            clearAutoLink();
            const caret = insertPlainTextAtSelection(localRef.current, text);
            const currentRaw = readRichEditor(localRef.current, editorStateRef.current.mentions);
            const sanitized = sanitizeMentionPrompt(currentRaw.text, currentRaw.mentions);
            const nextCaret = mapPromptBlankLineOffset(currentRaw.text, caret);
            recordEditorChange(sanitized.text, sanitized.mentions);
            editorStateRef.current = { text: sanitized.text, mentions: sanitized.mentions };
            lastLocalInputValueRef.current = sanitized.text;
            pendingCaretRef.current = nextCaret;
            onChange(sanitized.text, sanitized.mentions);
            if (!openFromCaret(sanitized.text, nextCaret, sanitized.mentions)) {
              const pastedRange = { start: Math.max(0, nextCaret - text.length), end: nextCaret };
              window.setTimeout(() => {
                if (!queryStateOpenRef.current && editorStateRef.current.text === sanitized.text) detectAutoLinks(pastedRange);
              }, 0);
            }
          }}
          onWheel={handleEditorWheel}
          className={className}
          style={{
            ...style,
            whiteSpace: 'pre-wrap',
            overflowWrap: 'break-word',
            wordBreak: 'normal',
            overflowX: 'hidden',
            overflowY: 'auto',
            height: expandable ? style?.height : '100%',
            minHeight: expandable ? (style?.minHeight ?? 56) : '100%',
            lineHeight: 1.45,
            caretColor: 'currentColor',
            cursor: 'text',
            fontSize: `${mentionFontSize}px`,
            paddingRight: expandable ? 34 + (templateEnabled ? 30 : 0) + (autoLink ? 30 : 0) : style?.paddingRight,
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
          {autoLink && (
            <button
              type="button"
              data-prompt-autolink-toggle
              className={`nodrag nopan absolute top-1.5 z-10 inline-flex h-6 w-6 items-center justify-center rounded border border-white/10 bg-black/45 shadow-sm hover:text-white ${autoLinkEnabled ? 'text-sky-300' : 'text-white/40'}`}
              style={{ right: templateEnabled ? 64 : 34 }}
              onMouseDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                writeAutoLinkEnabled(!autoLinkEnabled);
                clearAutoLink();
                window.dispatchEvent(new Event('t8-prompt-autolink-change'));
              }}
              title={autoLinkEnabled ? '智能引用：已开启（输入素材名或“图片1”时提示，Tab 插入）' : '智能引用：已关闭'}
              aria-label="智能引用"
              aria-pressed={autoLinkEnabled}
            >
              <Link2 size={12} />
            </button>
          )}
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
        value={expandedDraft.text}
        onValueChange={(text) => updateExpandedDraft(text, expandedDraftRef.current.mentions)}
        onClose={() => finishExpanded(false)}
        onCancel={() => finishExpanded(true)}
        placeholder={placeholder}
        isDark={isDark}
      >
        <MentionPromptInput
          value={expandedDraft.text}
          mentions={expandedDraft.mentions}
          materials={materials}
          onChange={updateExpandedDraft}
          placeholder={placeholder}
          isDark={isDark}
          title={title}
          expandable={false}
          editorRef={expandedEditorRef}
          preservePromptTokens={preservePromptTokens}
          autoLink={autoLink}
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
          const sanitizedValue = removePromptBlankLines(nextValue);
          const keepMentions = sanitizedValue.startsWith(removePromptBlankLines(value || ''));
          const sanitized = sanitizeMentionPrompt(sanitizedValue, keepMentions ? mentions : []);
          recordEditorChange(sanitized.text, sanitized.mentions);
          editorStateRef.current = sanitized;
          onChange(sanitized.text, sanitized.mentions);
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
