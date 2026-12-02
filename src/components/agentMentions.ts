/**
 * 智能体面板（右下角）@素材 的富文本引用模型。
 *
 * 与视频生成节点 prompt 的 @逻辑保持一致：正文里只保存稳定 token（@image1/@video1/@audio1），
 * 编辑器把这些 token 渲染成素材缩略图 chip，而不是显示文本。
 * 素材有两个来源：助手附件（上传 / 添加到 Agent，会随消息一起发送）和画布素材（画布节点里的图片、
 * 视频、音频，纯引用，只把地址交给助手）。
 */
import type { AgentAttachment, AgentMediaKind } from '../services/agentAttachments';

/** 画布素材引用：来自画布节点的图片 / 视频 / 音频，不随消息上传，只提供稳定地址。 */
export type AgentMentionMaterial = {
  kind: AgentMediaKind;
  url: string;
  name?: string;
  sourceNodeId?: string;
  sourceLabel?: string;
};

/** 能渲染成缩略图 chip 的素材（助手附件与画布素材都满足这个形状）。 */
export type AgentMentionMedia = AgentMentionMaterial & { token: string };

export type AgentInputMention = {
  id: string;
  /** 助手附件引用；与 material 至少有一个。 */
  attachmentId?: string;
  /** 画布素材引用。 */
  material?: AgentMentionMaterial;
  token: string;
  start: number;
  end: number;
};

export type AgentInlineMention = {
  mention: AgentInputMention;
  media: AgentMentionMedia;
  token: string;
};

const BLOCK_TAGS = new Set(['DIV', 'P', 'LI']);

export function escapeText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function agentMentionNumber(token: string): number | null {
  const match = /^@(?:image|video|audio)(\d+)$/.exec(token || '');
  return match ? Number(match[1]) : null;
}

function normalizeText(raw: string): string {
  return raw.replace(/\u00a0/g, ' ');
}

function isMentionChip(node: Node): node is HTMLElement {
  return node instanceof HTMLElement && !!node.dataset.agentMentionToken;
}

export function getCaretPlainOffset(root: HTMLElement): number {
  const selection = typeof window === 'undefined' ? null : window.getSelection();
  if (!selection || selection.rangeCount === 0) return 0;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer)) return 0;

  const nodePlainLength = (node: Node): number => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent?.length || 0;
    if (isMentionChip(node)) return node.dataset.agentMentionToken?.length || 0;
    if (node instanceof HTMLElement && node.tagName === 'BR') return 1;
    let len = 0;
    node.childNodes.forEach((child) => { len += nodePlainLength(child); });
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
    if (isMentionChip(node)) {
      offset += node.dataset.agentMentionToken?.length || 0;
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

export function setCaretPlainOffset(root: HTMLElement, targetOffset: number): void {
  const selection = typeof window === 'undefined' ? null : window.getSelection();
  if (!selection) return;
  if (targetOffset < 0) targetOffset = 0;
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
    if (isMentionChip(node)) {
      const len = node.dataset.agentMentionToken?.length || 0;
      if (offset + len >= targetOffset) {
        targetNode = node.parentNode || root;
        targetNodeOffset = Array.prototype.indexOf.call((targetNode as Node).childNodes, node) + 1;
        return;
      }
      offset += len;
      return;
    }
    if (node instanceof HTMLElement && node.tagName === 'BR') {
      if (offset + 1 >= targetOffset) {
        targetNode = node.parentNode || root;
        targetNodeOffset = Array.prototype.indexOf.call((targetNode as Node).childNodes, node) + 1;
        return;
      }
      offset += 1;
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

export function readAgentEditor(
  root: HTMLElement,
  fallbackMentions: AgentInputMention[],
): { text: string; mentions: AgentInputMention[] } {
  let text = '';
  const mentions: AgentInputMention[] = [];
  const byId = new Map(fallbackMentions.map((mention) => [mention.id, mention]));

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      text += normalizeText(node.textContent || '');
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (node.dataset.agentMentionToken) {
      const token = node.dataset.agentMentionToken;
      const id = node.dataset.agentMentionId || '';
      const prefix = byId.get(id);
      const start = text.length;
      text += token;
      // 只保留仍有附件记录的引用；找不到时按普通文本处理。
      if (prefix) mentions.push({ ...prefix, token, start, end: text.length });
      return;
    }
    if (node.tagName === 'BR') {
      text += '\n';
      return;
    }
    if (node !== root && BLOCK_TAGS.has(node.tagName) && text && !text.endsWith('\n')) {
      text += '\n';
    }
    node.childNodes.forEach(walk);
  };

  root.childNodes.forEach(walk);
  return { text, mentions };
}

export function insertPlainTextAtSelection(root: HTMLElement, text: string): number {
  const selection = typeof window === 'undefined' ? null : window.getSelection();
  if (!selection || selection.rangeCount === 0 || !root.contains(selection.anchorNode)) {
    root.appendChild(document.createTextNode(text));
    const caret = readAgentEditor(root, []).text.length;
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

export function editorDomMatchesValue(
  root: HTMLElement,
  value: string,
  fallbackMentions: AgentInputMention[],
  inlineMentions: AgentInlineMention[],
): boolean {
  // DOM 里存在正文/state 已经不认识的 chip（例如切换画布后附件被清空）时也必须重写，
  // 否则旧缩略图会继续留在编辑器里，但发送时已经没有对应素材。
  if (root.querySelectorAll('[data-agent-mention-token]').length !== inlineMentions.length) return false;
  const current = readAgentEditor(root, fallbackMentions);
  if (current.text !== value) return false;
  if (current.mentions.length !== inlineMentions.length) return false;
  return inlineMentions.every((item, index) => {
    const mention = current.mentions[index];
    return !!mention
      && mention.id === item.mention.id
      && mention.start === item.mention.start
      && mention.end === item.mention.end
      && mention.token === item.token;
  });
}

function readFragmentPlainText(fragment: Node): string {
  let text = '';
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      text += normalizeText(node.textContent || '');
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (node.dataset.agentMentionToken) {
      text += node.dataset.agentMentionToken;
      return;
    }
    if (node.tagName === 'BR') {
      text += '\n';
      return;
    }
    if (node !== fragment && BLOCK_TAGS.has(node.tagName) && text && !text.endsWith('\n')) {
      text += '\n';
    }
    node.childNodes.forEach(walk);
  };
  fragment.childNodes.forEach(walk);
  return text;
}

export function readSelectedPlainText(root: HTMLElement): string {
  const selection = typeof window === 'undefined' ? null : window.getSelection();
  if (!selection || selection.rangeCount === 0) return '';
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return '';
  return readFragmentPlainText(range.cloneContents());
}

export function isImeCompositionInput(event: Event | null | undefined): boolean {
  const native = event as (InputEvent & { isComposing?: boolean }) | null | undefined;
  return !!native?.isComposing || /Composition/i.test(String(native?.inputType || ''));
}

/** 文本变化后同步已有引用的位置；被编辑区域覆盖的引用会被丢弃。 */
export function updateAgentMentionRanges(
  prevText: string,
  nextText: string,
  mentions: AgentInputMention[],
): AgentInputMention[] {
  if (!mentions.length) return [];
  if (prevText === nextText) return mentions.filter((mention) => nextText.slice(mention.start, mention.end) === mention.token);

  let start = 0;
  const maxPrefix = Math.min(prevText.length, nextText.length);
  while (start < maxPrefix && prevText[start] === nextText[start]) start += 1;

  let prevEnd = prevText.length;
  let nextEnd = nextText.length;
  while (prevEnd > start && nextEnd > start && prevText[prevEnd - 1] === nextText[nextEnd - 1]) {
    prevEnd -= 1;
    nextEnd -= 1;
  }

  const delta = nextText.length - prevText.length;
  const nextMentions: AgentInputMention[] = [];
  for (const mention of mentions) {
    let nextStart = mention.start;
    let nextMentionEnd = mention.end;

    if (mention.end <= start) {
      // 编辑点在这个引用之后，位置不变。
    } else if (mention.start >= prevEnd) {
      nextStart += delta;
      nextMentionEnd += delta;
    } else {
      // 编辑穿过引用本身，解除绑定，保留为普通文本。
      continue;
    }

    if (nextText.slice(nextStart, nextMentionEnd) !== mention.token) continue;
    nextMentions.push({ ...mention, start: nextStart, end: nextMentionEnd });
  }
  return nextMentions;
}

/** 用素材 token 替换 [start, end)，并建立引用（attachmentId 为空时只插入文本，例如节点引用）。 */
export function insertAgentToken(
  text: string,
  mentions: AgentInputMention[],
  start: number,
  end: number,
  token: string,
  options?: { attachmentId?: string; material?: AgentMentionMaterial; prefix?: string },
): { text: string; mentions: AgentInputMention[]; caret: number } {
  const safeStart = Math.max(0, Math.min(start, text.length));
  const safeEnd = Math.max(safeStart, Math.min(end, text.length));
  const prefix = options?.prefix || '';
  const before = text.slice(0, safeStart);
  const after = text.slice(safeEnd);
  // 素材标记在编辑器里是一个 contenteditable="false" 的原子节点。它后面必须始终存在一个可编辑的
  // 文本节点，否则光标只能停在块级边界上：Chrome 在该位置输不进字符，中文输入法也无法起组合
  // （Chromium issue 40616072 / ProseMirror issue #1500）。与视频生成节点 prompt 保持一致。
  const needsSpace = !/^[ \t\u00a0]/.test(after);
  const insertText = `${prefix}${token}${needsSpace ? ' ' : ''}`;
  const nextText = `${before}${insertText}${after}`;
  const mentionStart = before.length + prefix.length;
  const shifted = updateAgentMentionRanges(text, nextText, mentions);
  const attachmentId = options?.attachmentId;
  const material = options?.material;
  const nextMentions = (attachmentId || material)
    ? [
        ...shifted,
        {
          id: `${attachmentId || material?.url || 'mention'}:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
          ...(attachmentId ? { attachmentId } : {}),
          ...(material ? { material } : {}),
          token,
          start: mentionStart,
          end: mentionStart + token.length,
        },
      ].sort((a, b) => a.start - b.start)
    : shifted;
  // 光标放到标记后面那个空格（或紧随标记的原有空白）内部，即文本节点里，而不是块级边界上。
  const caret = Math.min(mentionStart + token.length + 1, nextText.length);
  return { text: nextText, mentions: nextMentions, caret };
}

/**
 * 与视频生成节点 prompt 的 rebindMediaMentions 一致：
 * 正文里只要是完整的 @素材 token（用户手打、粘贴、工具/模板写入），就自动绑定到对应附件，
 * 于是编辑器把它渲染成素材缩略图而不是文本。token 本身仍在正文里，发送内容不变。
 * 画布素材引用（material）不参与附件绑定，但原样保留。
 */
export function rebindAgentMentions(
  text: string,
  mentions: AgentInputMention[],
  attachments: AgentAttachment[],
): { text: string; mentions: AgentInputMention[]; changed: boolean } {
  if (!text || (!mentions.length && !attachments.length)) return { text, mentions, changed: false };
  const materialMentions = mentions.filter((mention) => mention.material && text.slice(mention.start, mention.end) === mention.token);
  // 画布素材引用已经占据这些位置，附件绑定不能抢同一个 token。
  const materialSpans = new Set(materialMentions.map((mention) => `${mention.start}:${mention.end}`));
  const byToken = new Map<string, AgentAttachment>();
  for (const attachment of attachments) {
    if (attachment.token) byToken.set(attachment.token, attachment);
  }
  if (!byToken.size) return { text, mentions, changed: false };

  const existing = new Map(mentions.map((mention) => [`${mention.start}:${mention.end}`, mention]));
  const pattern = /@(?:image|video|audio)\d+/g;
  const next: AgentInputMention[] = [...materialMentions];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    const token = match[0];
    const attachment = byToken.get(token);
    if (!attachment) continue;
    const start = match.index;
    const end = start + token.length;
    // "@标签(nodeId)" 是节点引用，其中的 @image1 只是标签文本，不绑定成素材缩略图。
    if (text[end] === '(') continue;
    if (materialSpans.has(`${start}:${end}`)) continue;
    const current = existing.get(`${start}:${end}`);
    if (current && current.token === token && current.attachmentId === attachment.id) {
      next.push(current);
      continue;
    }
    next.push({ id: `rebind:${attachment.id}:${start}:${end}`, attachmentId: attachment.id, token, start, end });
  }
  next.sort((a, b) => a.start - b.start);
  const same = next.length === mentions.length && next.every((mention, index) => mention.id === mentions[index].id);
  if (same) return { text, mentions, changed: false };
  return { text, mentions: next, changed: true };
}

export function removeAgentMentionAtCaret(
  text: string,
  mentions: AgentInputMention[],
  caret: number,
  key: 'Backspace' | 'Delete',
): { text: string; mentions: AgentInputMention[]; caret: number } | null {
  const mention = mentions.find((candidate) => {
    if (text.slice(candidate.start, candidate.end) !== candidate.token) return false;
    if (key === 'Backspace') return caret > candidate.start && caret <= candidate.end;
    return caret >= candidate.start && caret < candidate.end;
  });
  if (!mention) return null;
  const nextText = `${text.slice(0, mention.start)}${text.slice(mention.end)}`;
  const removedLength = mention.end - mention.start;
  const nextMentions = mentions
    .filter((candidate) => candidate.id !== mention.id)
    .filter((candidate) => candidate.end <= mention.start || candidate.start >= mention.end)
    .map((candidate) => (
      candidate.start >= mention.end
        ? { ...candidate, start: candidate.start - removedLength, end: candidate.end - removedLength }
        : candidate
    ))
    .filter((candidate) => nextText.slice(candidate.start, candidate.end) === candidate.token);
  return { text: nextText, mentions: nextMentions, caret: mention.start };
}

/**
 * 把一个 @素材 引用渲染成和视频生成节点一致的缩略图 chip：
 * 图片显示缩略图，视频显示 ▶，音频显示 ♫，右下角是素材序号。
 */
export function renderAgentMentionChip(span: HTMLElement, media: AgentMentionMedia, borderColor?: string): void {
  const renderKey = `${media.kind}:${media.url}:${media.token}`;
  span.title = `${media.token} · ${media.name || media.url}`;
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
    'border-radius:5px',
    `border:1px solid ${borderColor || 'rgba(255,255,255,.22)'}`,
    `background:${media.kind === 'audio' ? 'rgba(250,204,21,.18)' : 'rgba(255,255,255,.10)'}`,
    'box-shadow:0 2px 8px rgba(0,0,0,.16)',
  ].join(';');
  if (span.dataset.agentMentionRenderedKey === renderKey) return;

  const content = document.createElement('span');
  content.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;overflow:hidden;line-height:1;';
  if (media.kind === 'image') {
    const img = document.createElement('img');
    img.src = media.url;
    img.alt = '';
    img.draggable = false;
    img.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block;';
    content.appendChild(img);
  } else {
    content.textContent = media.kind === 'video' ? '▶' : '♫';
    content.style.fontWeight = '900';
  }

  const number = agentMentionNumber(media.token);
  if (number !== null) {
    const badge = document.createElement('span');
    badge.textContent = String(number);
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
  span.dataset.agentMentionRenderedKey = renderKey;
}

/** 生成编辑器 HTML：引用位置输出空 chip 占位，内容由 renderAgentMentionChip 填充。 */
export function buildAgentEditorHtml(value: string, mentions: AgentInputMention[]): string {
  const ordered = mentions.slice().sort((a, b) => a.start - b.start);
  let html = '';
  let pos = 0;
  for (const mention of ordered) {
    if (mention.start > pos) html += escapeText(value.slice(pos, mention.start));
    html += `<span data-agent-mention-id="${escapeText(mention.id)}" data-agent-mention-token="${escapeText(mention.token)}" contenteditable="false"></span>`;
    pos = mention.end;
  }
  html += escapeText(value.slice(pos));
  return html.replace(/\n/g, '<br>');
}
