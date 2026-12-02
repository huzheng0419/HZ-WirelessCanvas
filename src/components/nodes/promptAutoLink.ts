import type { Material } from './useUpstreamMaterials.ts';
import { NODE_LABEL_REPAIRS, PLACEHOLDER_NODE_LABELS } from '../../utils/nodeLabels.ts';
import { isMentionableMaterial, materialMentionKey, type MediaMention, type MediaMentionKind } from './mediaMentions.ts';

export interface AutoLinkMatch {
  material: Material;
  start: number;
  end: number;
  replace: boolean;
}

export const AUTO_LINK_STORAGE_KEY = 't8.promptAutoLink.enabled';

export function readAutoLinkEnabled(): boolean {
  try {
    return globalThis.localStorage?.getItem(AUTO_LINK_STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
}

export function writeAutoLinkEnabled(enabled: boolean) {
  try {
    globalThis.localStorage?.setItem(AUTO_LINK_STORAGE_KEY, enabled ? '1' : '0');
  } catch {}
}

const STOP_WORDS = new Set([
  '副本', '备份', '最终', '最终版', '终稿', '定稿', '初稿', '未命名', '新建', '原图', '大图', '小图', '缩略图', '参考', '参考图',
  '设定', '设定图', 'copy', 'final', 'draft', 'version', 'untitled', 'image', 'video', 'audio', 'photo', 'pic',
  '近景', '中景', '远景', '特写', '全景', '大特写', '俯视', '仰视', '平视', '正面', '侧面', '背面', '半身', '全身',
  '横版', '竖版', '高清', '模糊', '正片', '背景', '前景',
]);

const GENERIC_NAME_RE = /^(本地)?(图片|图像|视频|音频|素材|image|img|video|audio|photo|pic|clip)\s*(?:[A-Za-z]\s*)?\d*$/i;
const SPLIT_RE = /[-_·•|/\\\s,，、+()（）[\]【】]+/;
const MEDIA_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|avif|heic|mp4|webm|mov|m4v|mkv|mp3|wav|ogg|m4a|flac|aac)$/i;

const KIND_WORDS: Record<MediaMentionKind | 'any', string[]> = {
  image: ['参考图片', '图片节点', '图像节点', '素材图片', '图节点', '参考图', '素材图', '底图', '图片', '图像', '照片', '相片', '图', 'reference image', 'ref image', 'images', 'image', 'picture', 'photos', 'photo', 'pics', 'pic', 'img'],
  video: ['参考视频', '视频节点', '视频素材', '视频片段', '影片片段', '视频', '影片', '片段', '镜头素材', 'reference video', 'ref video', 'videos', 'video', 'clips', 'clip', 'movie', 'vid'],
  audio: ['参考音频', '音频节点', '音频素材', '音频', '声音', '音乐', '语音', '配音', '人声', 'reference audio', 'ref audio', 'audios', 'audio', 'sound', 'music', 'voice', 'bgm'],
  any: ['素材节点', '参考节点', '素材', '参考', 'assets', 'asset', 'reference', 'ref'],
};

const NOT_IMAGE_PREFIXES = ['示意', '效果', '流程', '结构', '思维导', '地', '拼', '构', '截', '贴', '插', '简', '草', '蓝', '版', '试', '企', '意', '力', '绘', '制'];
const NUM_SRC = '[0-9]{1,2}|[\\uff10-\\uff19]{1,2}|[一二两三四五六七八九十]{1,3}';
const QUANT_SRC = '[张个段幅条部号只位]';
const OPEN_SRC = '[【\\[［（(《「“"]';
const CLOSE_SRC = '[】\\]］）)》」”"]';
const CN_DIGITS: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

function toHalfWidth(text: string): string {
  return text.replace(/[\uff01-\uff5e]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0)).replace(/\u3000/g, ' ');
}

function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseOrdinal(raw: string): number | null {
  const half = toHalfWidth(raw);
  if (/^[0-9]+$/.test(half)) return Number(half);
  if (half === '十') return 10;
  const tenIndex = half.indexOf('十');
  if (tenIndex < 0) return half.length === 1 ? CN_DIGITS[half] ?? null : null;
  const tens = tenIndex === 0 ? 1 : CN_DIGITS[half.slice(0, tenIndex)];
  const onesRaw = half.slice(tenIndex + 1);
  const ones = onesRaw ? CN_DIGITS[onesRaw] : 0;
  if (!tens || ones === undefined || half.slice(0, tenIndex).length > 1 || onesRaw.length > 1) return null;
  return tens * 10 + ones;
}

const isWordChar = (ch: string | undefined) => !!ch && /[a-z0-9]/i.test(ch);

const DEFAULT_NODE_LABELS = new Set([...Object.values(NODE_LABEL_REPAIRS), ...PLACEHOLDER_NODE_LABELS, 'Image', 'Video', 'Audio'].map((label) => label.toLowerCase()));

function nameTerms(label: string | undefined): { name: string | null; variants: string[] } {
  const raw = toHalfWidth(String(label || '').trim()).replace(MEDIA_EXT_RE, '').trim();
  if (DEFAULT_NODE_LABELS.has(raw.toLowerCase())) return { name: null, variants: [] };
  if (raw.length < 2 || GENERIC_NAME_RE.test(raw)) return { name: null, variants: [] };
  const valid = (term: string) => term.length >= 2 && !/^\d+$/.test(term) && !STOP_WORDS.has(term.toLowerCase()) && !GENERIC_NAME_RE.test(term);
  const parts = raw.split(SPLIT_RE).filter(Boolean);
  const variants = new Set<string>();
  if (parts.length > 1) {
    parts.filter(valid).forEach((part) => variants.add(part));
    const joined = parts.join('');
    if (valid(joined) && joined !== raw) variants.add(joined);
  }
  return { name: valid(raw) ? raw : null, variants: Array.from(variants) };
}

function collectNameMatches(text: string, materials: Material[]): AutoLinkMatch[] {
  const byTerm = new Map<string, { level: number; keys: Set<string>; material: Material }>();
  const add = (term: string, level: number, material: Material) => {
    const key = term.toLowerCase();
    const prev = byTerm.get(key);
    if (!prev || level < prev.level) {
      byTerm.set(key, { level, keys: new Set([materialMentionKey(material)]), material });
    } else if (level === prev.level) {
      prev.keys.add(materialMentionKey(material));
    }
  };
  for (const material of materials) {
    for (const label of new Set([material.nodeLabel, material.label])) {
      const { name, variants } = nameTerms(label);
      if (name) add(name, 0, material);
      variants.forEach((variant) => add(variant, 1, material));
    }
  }
  const lower = toHalfWidth(text).toLowerCase();
  const matches: AutoLinkMatch[] = [];
  for (const [term, entry] of byTerm) {
    if (entry.keys.size !== 1) continue;
    let from = 0;
    while (from <= lower.length - term.length) {
      const start = lower.indexOf(term, from);
      if (start < 0) break;
      const end = start + term.length;
      from = start + 1;
      if (isWordChar(term[0]) && isWordChar(lower[start - 1])) continue;
      if (isWordChar(term[term.length - 1]) && isWordChar(lower[end])) continue;
      matches.push({ material: entry.material, start, end, replace: false });
    }
  }
  return matches;
}

function collectOrdinalMatches(text: string, materials: Material[]): AutoLinkMatch[] {
  const byKind: Record<MediaMentionKind, Material[]> = { image: [], video: [], audio: [] };
  for (const material of materials) byKind[material.kind as MediaMentionKind].push(material);
  const lower = text.toLowerCase();
  const matches: AutoLinkMatch[] = [];
  for (const kind of Object.keys(KIND_WORDS) as Array<MediaMentionKind | 'any'>) {
    const words = KIND_WORDS[kind].map(escapeRe).join('|');
    const forward = new RegExp(`(${words})\\s?[#＃:：\\-_第]?\\s?(?:${OPEN_SRC})?(${NUM_SRC})(?:${CLOSE_SRC})?(?:${QUANT_SRC})?`, 'g');
    const backward = new RegExp(`第(${NUM_SRC})(?:${QUANT_SRC})?(${words})`, 'g');
    const handle = (start: number, full: string, word: string, numRaw: string) => {
      const end = start + full.length;
      const ordinal = parseOrdinal(numRaw);
      if (!ordinal || ordinal > 99) return;
      if (/[0-9\uff10-\uff19]/.test(text[end] || '')) return;
      const wordStart = lower.indexOf(word, start);
      if (/^[a-z]/.test(word) && isWordChar(lower[start - 1])) return;
      if (word === '图') {
        const before = text.slice(Math.max(0, wordStart - 3), wordStart);
        if (NOT_IMAGE_PREFIXES.some((prefix) => before.endsWith(prefix))) return;
      }
      let material: Material | undefined;
      if (kind === 'any') {
        const hits = (Object.keys(byKind) as MediaMentionKind[]).map((k) => byKind[k][ordinal - 1]).filter(Boolean);
        if (hits.length === 1) material = hits[0];
      } else {
        material = byKind[kind][ordinal - 1];
      }
      if (material) {
        const referenceStart = text[start - 1] === '@' ? start - 1 : start;
        matches.push({ material, start: referenceStart, end, replace: true });
      }
    };
    for (const m of lower.matchAll(forward)) handle(m.index!, m[0], m[1], m[2]);
    for (const m of lower.matchAll(backward)) handle(m.index!, m[0], m[2], m[1]);
  }
  return matches;
}

export function findAutoLinkMatches(text: string, materials: Material[], mentions: MediaMention[] = []): AutoLinkMatch[] {
  const mentionable = materials.filter(isMentionableMaterial);
  if (!text || !mentionable.length) return [];
  const all = [...collectOrdinalMatches(text, mentionable), ...collectNameMatches(text, mentionable)]
    .filter((match) => !mentions.some((mention) => match.start < mention.end && match.end > mention.start))
    .filter((match) => {
      const gap = text.slice(match.end).match(/^\s*/)?.[0].length || 0;
      const next = mentions.find((mention) => mention.start === match.end + gap);
      return !next || next.materialKey !== materialMentionKey(match.material);
    })
    .sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start);
  const picked: AutoLinkMatch[] = [];
  for (const match of all) {
    if (picked.some((p) => match.start < p.end && match.end > p.start)) continue;
    picked.push(match);
  }
  return picked.sort((a, b) => a.start - b.start);
}
