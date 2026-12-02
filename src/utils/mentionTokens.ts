/**
 * @素材 token 的边界匹配。
 *
 * 正文里的 token 是 @image1 / @video1 / @audio1 这种带编号的标记，直接用 String.includes()
 * 或 indexOf() 会踩到子串误判：正文只有 @image10 时，'@image10'.includes('@image1') 为 true，
 * 于是 @image1 被误判为"已经引用"（该补的引用没补上，= 遗漏），
 * indexOf('@image1') 也会落在 @image10 的同一位置（= 引用范围错位、chip 显示不全）。
 */

/** 生成一个只匹配完整 token（编号后不再跟数字）的全局正则。 */
export function mentionTokenPattern(token: string): RegExp {
  const escaped = String(token || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`${escaped}(?!\\d)`, 'g');
}

/** token 在正文中的精确位置；不存在返回 -1。 */
export function findMentionTokenIndex(text: string, token: string): number {
  if (!text || !token) return -1;
  const match = mentionTokenPattern(token).exec(text);
  return match ? match.index : -1;
}

/** 正文里是否已存在这个完整 token。 */
export function hasMentionToken(text: string, token: string): boolean {
  return findMentionTokenIndex(text, token) >= 0;
}
