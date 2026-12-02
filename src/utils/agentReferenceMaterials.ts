import type { MediaMention } from '../components/nodes/mediaMentions';
import { findMentionTokenIndex } from './mentionTokens.ts';

/**
 * MCP / 智能体命令里的图像参考图统一由「上传素材节点」提供：
 * 命令解释器把写进图像节点的 referenceImages 转成上传素材节点 + 连线，节点自身保持为空。
 * 这里只放纯函数，便于单测；节点创建与连线留在 Canvas.tsx 的命令解释器里。
 */

/** 允许写参考图的图像节点类型。 */
export const AGENT_REFERENCE_IMAGE_NODE_TYPES = ['image-v4', 'image'] as const;

export function isAgentReferenceImageNodeType(type: unknown): boolean {
  return (AGENT_REFERENCE_IMAGE_NODE_TYPES as readonly string[]).includes(String(type || ''));
}

/** 提取 referenceImages 里的图片地址：兼容 "url" 字符串与 { url } 对象，去重并保持顺序。 */
export function collectAgentReferenceUrls(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const urls: string[] = [];
  for (const item of value) {
    const raw = typeof item === 'string'
      ? item
      : item && typeof item === 'object' && typeof (item as { url?: unknown }).url === 'string'
        ? String((item as { url: string }).url)
        : '';
    const url = raw.trim();
    if (url && !urls.includes(url)) urls.push(url);
  }
  return urls;
}

/** 上传素材节点的素材条目。 */
export function buildAgentReferenceItems(urls: string[]): Array<{ kind: 'image'; url: string; name: string }> {
  return urls.map((url, index) => ({ kind: 'image' as const, url, name: `参考图${index + 1}` }));
}

/**
 * 确保 MCP 创建的图像节点提示词包含每张参考图的稳定 @imageN 引用，
 * 再把引用绑定到刚创建的上传素材节点。
 */
export function buildAgentReferencePrompt(
  prompt: string,
  urls: string[],
  uploadNodeId?: string,
): { prompt: string; mentions: MediaMention[] } {
  let nextPrompt = String(prompt || '').trim();
  urls.forEach((_url, index) => {
    const token = `@image${index + 1}`;
    if (findMentionTokenIndex(nextPrompt, token) < 0) nextPrompt = `${nextPrompt}${nextPrompt ? ' ' : ''}${token}`;
  });
  return { prompt: nextPrompt, mentions: buildAgentReferenceMentions(nextPrompt, urls, uploadNodeId) };
}

/**
 * 参考图改由上传素材节点提供后，把提示词里的 @imageN 重新绑定到该上传节点，
 * 与 canvas_prepare_image 的绑定方式一致；提示词里没有出现的标记不自动追加。
 * 用边界匹配定位 token，避免 @image1 命中 @image10 的位置。
 */
export function buildAgentReferenceMentions(prompt: string, urls: string[], uploadNodeId?: string): MediaMention[] {
  const mentions: MediaMention[] = [];
  urls.forEach((url, index) => {
    const token = `@image${index + 1}`;
    const start = findMentionTokenIndex(prompt, token);
    if (start < 0) return;
    mentions.push({
      id: `mcp:${uploadNodeId || 'upload'}:${index + 1}`,
      kind: 'image',
      materialKey: `image:${url}`,
      url,
      label: `参考图${index + 1}`,
      sourceNodeId: uploadNodeId,
      sourceField: 'imageUrls',
      sourceIndex: index,
      token,
      start,
      end: start + token.length,
    });
  });
  // 与视频生成节点一致：引用按正文里的先后顺序排列（生成时的素材顺序也跟着走）。
  return mentions.sort((a, b) => a.start - b.start);
}
