/**
 * 智能体 @菜单 的候选搜索与排序。
 *
 * 与视频生成节点 prompt 的 @素材 弹层一致：候选按相关度排序而不是硬性过滤，
 * 匹配不到的素材排在后面而不是消失（否则用户输入"图片"这类词时会以为素材"漏了"）。
 */

/** 素材类型的中英文搜索词，保证输入"图片 / 图 / 视频 / 音频"都能命中。 */
export function mediaKindSearchWords(kind: unknown): string[] {
  if (kind === 'image') return ['图片', '图像', '图', 'image', 'img', 'photo', '照片'];
  if (kind === 'video') return ['视频', '短片', '片段', 'video', 'clip'];
  if (kind === 'audio') return ['音频', '声音', '音乐', '歌曲', '歌', 'audio', 'music', 'sound'];
  return [];
}

/** 一个素材的全部可搜索文本。 */
export function mediaSearchText(item: {
  token?: string;
  kind?: string;
  url?: string;
  name?: string;
  label?: string;
}): string {
  return [
    item.token,
    item.name,
    item.label,
    item.url,
    item.kind,
    ...mediaKindSearchWords(item.kind),
  ].filter((value) => typeof value === 'string' && value).join(' ').toLowerCase();
}

/** 相关度：0 精确匹配（token 或文件名）、1 前缀、2 包含、3 不匹配（仍然保留在列表末尾）。 */
export function mentionCandidateRank(searchText: string, query: string): number {
  const haystack = String(searchText || '').toLowerCase();
  const needle = String(query || '').trim().toLowerCase();
  if (!needle) return 0;
  const haystackParts = haystack.split(/\s+/).filter(Boolean);
  if (haystackParts.some((part) => part === needle)) return 0;
  if (haystackParts.some((part) => part.startsWith(needle))) return 1;
  if (haystack.includes(needle)) return 2;
  return 3;
}

export type MentionCandidateOrder = 'head' | 'tail';

/**
 * 按相关度排序后截断：匹配的排在前面，不匹配的保留在后面（数量少时不会"凭空消失"）。
 * 查询为空时按原顺序取 head，或按 tail 取最近添加的若干条。
 */
export function rankMentionCandidates<T>(
  items: T[],
  query: string,
  toSearchText: (item: T) => string,
  limit: number,
  order: MentionCandidateOrder = 'head',
): T[] {
  if (!items.length || limit <= 0) return [];
  if (!String(query || '').trim()) {
    return (order === 'tail' ? items.slice(-limit) : items.slice(0, limit));
  }
  return items
    .map((item, index) => ({ item, index, rank: mentionCandidateRank(toSearchText(item), query) }))
    .sort((a, b) => (a.rank - b.rank) || (a.index - b.index))
    .slice(0, limit)
    .map((entry) => entry.item);
}
