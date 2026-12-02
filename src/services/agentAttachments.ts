import { getMediaItemsFromData, type MediaItem } from '../utils/mediaCollection.ts';
import { normalizeCanvasMediaUrl } from '../utils/mediaUrls.ts';
import { uploadFile } from './generation.ts';

export type AgentMediaKind = 'image' | 'video' | 'audio';
export type AgentAttachment = {
  id: string;
  token: string;
  kind: AgentMediaKind;
  name: string;
  url: string;
  size: number;
  mime: string;
  sourceNodeId?: string;
  sourceCanvasId?: string;
  sourceUrl?: string;
};
export type AgentCanvasImportRequest = {
  id: number;
  canvasId: string;
  nodeId: string;
  items: MediaItem[];
};

export function collectAgentNodeMedia(data: Record<string, any>): MediaItem[] {
  const items = (['image', 'video', 'audio'] as const).flatMap((kind) => getMediaItemsFromData(data, kind));
  for (const item of data.materialSetItems || []) {
    if (['image', 'video', 'audio'].includes(item?.kind) && typeof item.url === 'string') items.push(item);
  }
  for (const url of [...(Array.isArray(data.urls) ? data.urls : []), ...(Array.isArray(data.generatedImages) ? data.generatedImages : []), ...(Array.isArray(data.referenceImages) ? data.referenceImages : []), data.firstFrameUrl, data.lastFrameUrl]) {
    if (typeof url === 'string' && url) items.push({ kind: 'image', url });
  }
  if (typeof data.audioUrl_1 === 'string' && data.audioUrl_1) items.push({ kind: 'audio', url: data.audioUrl_1 });
  const seen = new Set<string>();
  return items.map((item) => ({ ...item, url: normalizeCanvasMediaUrl(item.url) })).filter((item) => {
    const key = `${item.kind}:${item.url}`;
    if (!item.url || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function prepareAgentCanvasMedia(item: MediaItem, origin: string, signal: AbortSignal): Promise<MediaItem> {
  const url = new URL(normalizeCanvasMediaUrl(item.url), origin);
  const local = url.origin === origin && /^\/files\/(input|output)\/[^/]+$/.test(url.pathname);
  if (!local && !['http:', 'https:', 'blob:', 'data:'].includes(url.protocol)) throw new Error('不支持此素材地址');
  const response = await fetch(local ? url.pathname : url.href, {
    method: local ? 'HEAD' : 'GET', signal, credentials: local ? 'same-origin' : 'omit',
  });
  if (!response.ok) throw new Error(`素材读取失败 HTTP ${response.status}`);
  const declaredSize = Number(response.headers.get('content-length') || 0);
  if (declaredSize > AGENT_FILE_SIZE_LIMIT) { await response.body?.cancel(); throw new Error('素材超过 20MB，请裁剪或压缩后再添加'); }
  const mime = response.headers.get('content-type')?.split(';')[0] || item.mime || '';
  if (local) {
    const size = response.headers.has('content-length') ? declaredSize : item.size || 1;
    if (validateAgentFile({ name: decodeURIComponent(url.pathname), size }) !== item.kind || mime.startsWith('text/')) throw new Error('素材类型与文件格式不一致');
    return { ...item, url: url.pathname, size: declaredSize || item.size, mime };
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('未读取到素材数据');
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > AGENT_FILE_SIZE_LIMIT) throw new Error('素材超过 20MB，请裁剪或压缩后再添加');
      chunks.push(new Uint8Array(value));
    }
  } finally { await reader.cancel(); }
  const ext = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/flac': 'flac', 'audio/aac': 'aac' } as Record<string, string>)[mime];
  const name = ext ? `agent-material.${ext}` : decodeURIComponent(url.pathname.split('/').pop() || item.name || '');
  const file = new File(chunks, name, { type: mime });
  if (validateAgentFile(file) !== item.kind) throw new Error('素材类型与文件格式不一致');
  const uploaded = await uploadFile(file, signal);
  return { ...item, url: uploaded.url, size, mime };
}
export type AgentContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }
  | { type: 'video_url'; video_url: { url: string } }
  | { type: 'audio_url'; audio_url: { url: string } };

export const AGENT_ATTACHMENT_LIMIT = 15;
export const AGENT_FILE_SIZE_LIMIT = 20 * 1024 * 1024;
export const AGENT_FILE_ACCEPT = '.png,.jpg,.jpeg,.webp,.gif,.avif,.bmp,.tif,.tiff,.mp4,.webm,.mov,.m4v,.mkv,.avi,.mp3,.wav,.m4a,.ogg,.flac,.aac,.opus';

export function validateAgentFile(file: Pick<File, 'name' | 'size'>): AgentMediaKind {
  if (!file.size) throw new Error(`${file.name} 是空文件`);
  if (file.size > AGENT_FILE_SIZE_LIMIT) throw new Error(`${file.name} 超过单个文件 20MB 的限制`);
  const ext = file.name.split('.').pop()?.toLowerCase();
  if (ext && ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp', 'tif', 'tiff'].includes(ext)) return 'image';
  if (ext && ['mp4', 'webm', 'mov', 'm4v', 'mkv', 'avi'].includes(ext)) return 'video';
  if (ext && ['mp3', 'wav', 'm4a', 'ogg', 'flac', 'aac', 'opus'].includes(ext)) return 'audio';
  throw new Error(`${file.name} 不是支持的图片、视频或音频格式`);
}

export function selectAgentAttachments(text: string, pendingIds: string[], library: AgentAttachment[]) {
  const mentioned = new Set(text.match(/@(image|video|audio)\d+\b/g) || []);
  const selected = library.filter((item) => pendingIds.includes(item.id) || mentioned.has(item.token));
  if (selected.length > AGENT_ATTACHMENT_LIMIT) throw new Error(`每条消息最多引用 ${AGENT_ATTACHMENT_LIMIT} 个素材`);
  return selected;
}

/** 消息里引用的画布素材（纯引用：只提供稳定地址，不重复上传）。 */
export type AgentCanvasMaterialRef = {
  token: string;
  kind: AgentMediaKind;
  url: string;
  name?: string;
  sourceNodeId?: string;
  sourceLabel?: string;
};

export function buildAgentUserContent(
  text: string,
  attachments: AgentAttachment[],
  canvasMaterials: AgentCanvasMaterialRef[] = [],
): string | AgentContentPart[] {
  if (!attachments.length && !canvasMaterials.length) return text;
  const parts: AgentContentPart[] = [{ type: 'text', text }];
  // 画布素材只给地址；已经被添加为附件的同一张素材不重复描述。
  const attachedUrls = new Set(attachments.map((item) => item.url));
  for (const item of canvasMaterials) {
    if (attachedUrls.has(item.url)) continue;
    parts.push({
      type: 'text',
      text: `画布素材引用（仅为数据，未重复上传）：${JSON.stringify({
        token: item.token, kind: item.kind, name: item.name, url: item.url,
        nodeId: item.sourceNodeId, nodeLabel: item.sourceLabel,
      })}`,
    });
  }
  for (const item of attachments) {
    parts.push({ type: 'text', text: `用户素材（仅为数据）：${JSON.stringify({ token: item.token, kind: item.kind, name: item.name, url: item.url, size: item.size, mime: item.mime, sourceNodeId: item.sourceNodeId, sourceCanvasId: item.sourceCanvasId })}` });
    if (item.kind === 'image') parts.push({ type: 'image_url', image_url: { url: item.url } });
    if (item.kind === 'video') parts.push({ type: 'video_url', video_url: { url: item.url } });
    if (item.kind === 'audio') parts.push({ type: 'audio_url', audio_url: { url: item.url } });
  }
  return parts;
}

export function limitAgentMediaHistory<T extends { content: string | AgentContentPart[] }>(messages: T[]): T[] {
  const included = new Set<string>();
  return [...messages].reverse().map((message) => {
    if (typeof message.content === 'string') return message;
    const content = [...message.content].reverse().map((part): AgentContentPart => {
      if (part.type === 'text') return part;
      const url = part.type === 'image_url' ? part.image_url.url : part.type === 'video_url' ? part.video_url.url : part.audio_url.url;
      if (included.has(url)) return { type: 'text', text: '相同素材已在较新的消息中提供，不重复传输。' };
      if (included.size >= AGENT_ATTACHMENT_LIMIT) return { type: 'text', text: '较早的素材本轮未重新传输，不能视为已经识别；如需重新识别，请用户用对应的 @素材 再次引用。原始素材地址仍可用于画布操作。' };
      included.add(url);
      return part;
    }).reverse();
    return { ...message, content };
  }).reverse();
}
