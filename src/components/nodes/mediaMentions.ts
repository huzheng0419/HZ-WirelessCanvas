import type { Material } from './useUpstreamMaterials';
import { fileNameFromUrl } from '../../utils/mediaCollection.ts';

export function imageMaterialName(material: Material): string {
  const label = material.label?.trim();
  if (material.sourceField === 'materialSetItems.image' && label) return label;
  return material.nodeLabel?.trim() || label || fileNameFromUrl(material.url);
}

export type MediaMentionKind = 'image' | 'video' | 'audio';

export interface MediaMention {
  id: string;
  kind: MediaMentionKind;
  materialKey: string;
  url: string;
  label?: string;
  sourceNodeId?: string;
  sourceField?: string;
  sourceIndex?: number;
  sourceKey?: string;
  xixiReferenceUrl?: string;
  xixiReferenceSource?: string;
  xixiReferenceKind?: MediaMentionKind;
  xixiReferenceUploadedAt?: string;
  xixiReferenceProvider?: string;
  token: string;
  start: number;
  end: number;
}

export function getAtQuery(text: string, caret: number, mentions: MediaMention[] = []): { start: number; end: number; query: string } | null {
  const before = text.slice(0, caret);
  const at = Math.max(before.lastIndexOf('@'), before.lastIndexOf('＠'));
  if (at < 0) return null;
  // 已绑定素材标记内部的 @ 属于标记本身，不是新的引用输入。
  if (mentions.some((mention) => at >= mention.start && at < mention.end)) return null;
  const segment = before.slice(at);
  if (/\s/.test(segment)) return null;
  return { start: at, end: caret, query: segment.slice(1) };
}

const TOKEN_PREFIX: Record<MediaMentionKind, string> = {
  image: 'image',
  video: 'video',
  audio: 'audio',
};

export function isMentionableMaterial(material: Material): material is Material & { kind: MediaMentionKind } {
  return material.kind === 'image' || material.kind === 'video' || material.kind === 'audio';
}

export function materialMentionKey(material: Pick<Material, 'kind' | 'url'>): string {
  return `${material.kind}:${material.url}`;
}

export function materialSourceKey(material: Partial<Pick<Material, 'sourceNodeId' | 'sourceField' | 'sourceIndex' | 'sourceKey'>>): string {
  if (material.sourceKey) return material.sourceKey;
  if (!material.sourceNodeId || !material.sourceField) return '';
  return `${material.sourceNodeId}:${material.sourceField}:${Number(material.sourceIndex || 0)}`;
}

function mentionSourceKey(mention: MediaMention): string {
  return materialSourceKey(mention);
}

function findMaterialForMention(materials: Material[], mention: MediaMention): (Material & { kind: MediaMentionKind }) | null {
  const sourceKey = mentionSourceKey(mention);
  if (sourceKey) {
    const bySource = materials.find((material): material is Material & { kind: MediaMentionKind } => (
      isMentionableMaterial(material)
        && material.kind === mention.kind
        && materialSourceKey(material) === sourceKey
    ));
    if (bySource) return bySource;
  }
  return materials.find((material): material is Material & { kind: MediaMentionKind } => isMentionableMaterial(material) && materialMentionKey(material) === mention.materialKey) || null;
}

function mentionFromMaterial(mention: MediaMention, material: Material & { kind: MediaMentionKind }, token: string, start: number): MediaMention {
  return {
    ...mention,
    kind: material.kind,
    materialKey: materialMentionKey(material),
    url: material.url,
    label: material.label,
    sourceNodeId: material.sourceNodeId,
    sourceField: material.sourceField,
    sourceIndex: material.sourceIndex,
    sourceKey: material.sourceKey,
    xixiReferenceUrl: material.xixiReferenceUrl,
    xixiReferenceSource: material.xixiReferenceSource,
    xixiReferenceKind: material.xixiReferenceKind,
    xixiReferenceUploadedAt: material.xixiReferenceUploadedAt,
    xixiReferenceProvider: material.xixiReferenceProvider,
    token,
    start,
    end: start + token.length,
  };
}

export function rebindMediaMentions(
  text: string,
  mentions: MediaMention[],
  materials: Material[],
): { text: string; mentions: MediaMention[]; changed: boolean } {
  if (!mentions.length) return { text, mentions, changed: false };
  const ordered = mentions.slice().sort((a, b) => a.start - b.start);
  let cursor = 0;
  let nextText = '';
  const nextMentions: MediaMention[] = [];
  let changed = false;

  for (const mention of ordered) {
    if (mention.start < cursor || text.slice(mention.start, mention.end) !== mention.token) {
      changed = true;
      continue;
    }
    nextText += text.slice(cursor, mention.start);
    const material = findMaterialForMention(materials, mention);
    const nextToken = material ? tokenForMaterial(material, materials) : mention.token;
    const nextStart = nextText.length;
    nextText += nextToken;
    const nextMention = material
      ? mentionFromMaterial(mention, material, nextToken, nextStart)
      : { ...mention, start: nextStart, end: nextStart + nextToken.length };
    nextMentions.push(nextMention);
    if (nextToken !== mention.token || nextStart !== mention.start || JSON.stringify(nextMention) !== JSON.stringify(mention)) {
      changed = true;
    }
    cursor = mention.end;
  }
  nextText += text.slice(cursor);
  if (nextText !== text) changed = true;
  return { text: nextText, mentions: nextMentions, changed };
}

function materialFromMention(mention: MediaMention): Material | null {
  if (!mention.url || !mention.kind) return null;
  return {
    id: `mention-fallback::${mention.materialKey || materialMentionKey(mention)}`,
    kind: mention.kind,
    url: mention.url,
    sourceNodeId: mention.sourceNodeId || '',
    origin: 'upstream',
    label: mention.label,
    sourceField: mention.sourceField,
    sourceIndex: mention.sourceIndex,
    sourceKey: mention.sourceKey,
  };
}

export function materialForSavedMention(mention: MediaMention, materials: Material[]): Material | null {
  return findMaterialForMention(materials, mention) ?? materialFromMention(mention);
}

export function withMentionFallbackMaterials(materials: Material[], mentions: MediaMention[]): Material[] {
  if (!mentions.length) return materials;
  const next = materials.slice();
  const keys = new Set(next.filter(isMentionableMaterial).map((material) => materialMentionKey(material)));
  for (const mention of mentions) {
    if (findMaterialForMention(materials, mention)) continue;
    if (keys.has(mention.materialKey)) continue;
    const fallback = materialFromMention(mention);
    if (!fallback) continue;
    const key = materialMentionKey(fallback);
    if (keys.has(key)) continue;
    keys.add(key);
    next.push(fallback);
  }
  return next;
}

export function selectMentionedMaterials(
  materials: Material[],
  mentions: MediaMention[],
  limit: number,
  allowedKinds?: MediaMentionKind[],
): Material[] {
  const capped = Math.max(0, Math.floor(limit));
  if (capped <= 0) return [];
  const allowed = allowedKinds?.length ? new Set<MediaMentionKind>(allowedKinds) : null;
  const available = withMentionFallbackMaterials(
    materials,
    allowed ? mentions.filter((mention) => allowed.has(mention.kind)) : mentions,
  ).filter((material): material is Material & { kind: MediaMentionKind } => (
    isMentionableMaterial(material) && (!allowed || allowed.has(material.kind))
  ));
  const selected: Material[] = [];
  const used = new Set<string>();

  for (const mention of mentions.slice().sort((a, b) => a.start - b.start)) {
    const material = findMaterialForMention(available, mention);
    if (!material) continue;
    const key = materialMentionKey(material);
    if (used.has(key)) continue;
    selected.push(material);
    used.add(key);
    if (selected.length >= capped) return selected;
  }

  for (const material of available) {
    const key = materialMentionKey(material);
    if (used.has(key)) continue;
    selected.push(material);
    used.add(key);
    if (selected.length >= capped) break;
  }
  return selected;
}

/** 从稳定引用里取出统一素材序号（@audio3 → 3）；不是标准 token 时返回 null。 */
export function mentionNumberFromToken(token: string): number | null {
  const match = /^@(?:image|video|audio)(\d+)$/i.exec(String(token || '').trim());
  return match ? Number(match[1]) : null;
}

/**
 * 素材在当前参考素材列表里的统一序号（1 起），与 tokenForMaterial 的编号规则完全一致。
 * 文本素材不参与编号，因此图像、视频、音频共用一个连续序号池。
 */
export function materialKindNumber(material: Material, materials: Material[]): number | null {
  if (!isMentionableMaterial(material)) return null;
  const sourceKey = materialSourceKey(material);
  const key = materialMentionKey(material);
  let index = 0;
  for (const candidate of materials) {
    if (!isMentionableMaterial(candidate)) continue;
    index += 1;
    const sameSource = sourceKey && materialSourceKey(candidate) === sourceKey;
    if ((sameSource && candidate.kind === material.kind) || (!sourceKey && materialMentionKey(candidate) === key)) return index;
  }
  return null;
}

export function tokenForMaterial(material: Material, materials: Material[]): string {
  if (!isMentionableMaterial(material)) return '@material';
  const index = materialKindNumber(material, materials);
  return index === null ? `@${TOKEN_PREFIX[material.kind]}?` : `@${TOKEN_PREFIX[material.kind]}${index}`;
}

/**
 * 把「按 @提及优先选出的素材集合」还原成素材列表本身的顺序。
 *
 * @提及只决定哪些素材优先入选（模型可参考的素材数量有限时，保证被引用的素材一定进来），
 * 不应该改变素材顺序：发送顺序必须与节点里的素材预览顺序（角标 @image1 / @video2 / @audio3）一致，
 * 否则用户一旦引用素材，模型看到的「参考图1」就变成了另一张图。
 */
export function orderSelectionByMaterials(selected: Material[], materials: Material[]): Material[] {
  const rank = new Map<string, number>();
  materials.forEach((material, index) => {
    const key = materialMentionKey(material);
    if (!rank.has(key)) rank.set(key, index);
  });
  return [...selected].sort((a, b) => (
    (rank.get(materialMentionKey(a)) ?? Number.MAX_SAFE_INTEGER)
    - (rank.get(materialMentionKey(b)) ?? Number.MAX_SAFE_INTEGER)
  ));
}

export function updateMentionRanges(prevText: string, nextText: string, mentions: MediaMention[]): MediaMention[] {
  if (!mentions.length) return [];
  if (prevText === nextText) return mentions.filter((m) => nextText.slice(m.start, m.end) === m.token);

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
  const nextMentions: MediaMention[] = [];
  for (const mention of mentions) {
    let nextStart = mention.start;
    let nextMentionEnd = mention.end;

    if (mention.end <= start) {
      // Edit is after this token.
    } else if (mention.start >= prevEnd) {
      nextStart += delta;
      nextMentionEnd += delta;
    } else {
      // User edited through a selected @ token; drop the binding so typed text stays literal.
      continue;
    }

    if (nextText.slice(nextStart, nextMentionEnd) !== mention.token) continue;
    nextMentions.push({ ...mention, start: nextStart, end: nextMentionEnd });
  }
  return nextMentions;
}

export function removeMediaMentionAtCaret(
  text: string,
  mentions: MediaMention[],
  caret: number,
  key: 'Backspace' | 'Delete',
): { text: string; mentions: MediaMention[]; caret: number } | null {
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
  return {
    text: nextText,
    mentions: nextMentions,
    caret: mention.start,
  };
}

export function insertMediaMention(
  text: string,
  mentions: MediaMention[],
  material: Material,
  materials: Material[],
  start: number,
  end: number,
): { text: string; mentions: MediaMention[]; caret: number } {
  if (!isMentionableMaterial(material)) return { text, mentions, caret: end };
  const token = tokenForMaterial(material, materials);
  const before = text.slice(0, start);
  const after = text.slice(end);
  // 素材标记在编辑器里是一个 contenteditable="false" 的原子节点。它后面必须始终存在一个
  // 可编辑的文本节点，否则光标只能停在块级边界上：Chrome 在该位置输不进字符，中文输入法
  // 也无法起组合（Chromium issue 40616072 / ProseMirror issue #1500）。所以标记后面统一留一个空格。
  const needsSpace = !/^[ \t\u00a0]/.test(after);
  const insertText = `${token}${needsSpace ? ' ' : ''}`;
  const nextText = `${before}${insertText}${after}`;
  // 光标放到标记后面那个空格（或紧随标记的原有空白）内部，即文本节点里，而不是块级边界上。
  const caret = before.length + token.length + 1;
  const shifted = updateMentionRanges(text, nextText, mentions);
  const mention: MediaMention = {
    id: `${materialMentionKey(material)}:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
    kind: material.kind,
    materialKey: materialMentionKey(material),
    url: material.url,
    label: material.label,
    sourceNodeId: material.sourceNodeId,
    sourceField: material.sourceField,
    sourceIndex: material.sourceIndex,
    sourceKey: material.sourceKey,
    xixiReferenceUrl: material.xixiReferenceUrl,
    xixiReferenceSource: material.xixiReferenceSource,
    xixiReferenceKind: material.xixiReferenceKind,
    xixiReferenceUploadedAt: material.xixiReferenceUploadedAt,
    xixiReferenceProvider: material.xixiReferenceProvider,
    token,
    start: before.length,
    end: before.length + token.length,
  };
  return {
    text: nextText,
    mentions: [...shifted, mention].sort((a, b) => a.start - b.start),
    caret,
  };
}

export function resolveMediaMentions(text: string, mentions: MediaMention[], materials: Material[]): string {
  if (!mentions.length) return text;
  const resolvedMaterials = withMentionFallbackMaterials(materials, mentions);
  let next = text;
  const validMentions = mentions
    .filter((mention) => text.slice(mention.start, mention.end) === mention.token)
    .sort((a, b) => b.start - a.start);
  for (const mention of validMentions) {
    const material = findMaterialForMention(resolvedMaterials, mention);
    if (!material) continue;
    const currentToken = tokenForMaterial(material, resolvedMaterials);
    next = `${next.slice(0, mention.start)}${currentToken}${next.slice(mention.end)}`;
  }
  return next;
}

export function getUnresolvedMentionCount(mentions: MediaMention[], materials: Material[]): number {
  if (!mentions.length) return 0;
  const available = withMentionFallbackMaterials(materials, mentions);
  return mentions.filter((mention) => !findMaterialForMention(available, mention)).length;
}
