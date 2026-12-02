import type { Node } from '@xyflow/react';

/**
 * base64 媒体清理（保存画布前的预处理）。
 *
 * 问题：
 *   生成节点会把上游返回的 `remoteImageUrls` / `remoteVideoUrls`（常见为 base64 data-URI，
 *   单个视频可达几十 MB）直接写进节点 data，并随画布一起持久化。于是一个画布 JSON
 *   轻松膨胀到几十 MB（仓库里最大的画布达 56MB，其中单个 remoteVideoUrls 就有 46MB）。
 *
 *   而节点的展示走的是“本地转存后”的 `imageUrl` / `videoUrl` / `urls` 等本地文件地址
 *   （/files/output/*），`remote*Urls` 并不参与展示，是冗余的大块头。
 *
 * 策略（保守，只清理确认的 base64 大块头，不触碰其它数据）：
 *   1. `remote{Image,Video,Audio,Media,Url}Urls` 等字段：整项被判定为“远程媒体副本”，
 *      剔除其中 base64 data-URI 项，保留真实的远程 http(s) 地址。
 *   2. 主媒体字段（imageUrl/videoUrl/audioUrl/…/urls）：仅当节点还存在“非 base64 的本地
 *      媒体地址”时才删除其中的 base64 项，避免把唯一一份可展示素材也删掉。
 *   3. 其它字段原样保留。
 *
 * 这样画布文件只存“文件引用”，体积显著下降；加载后仍用本地路径正常显示图片/视频/音频。
 */
const DATA_URI_RE = /^data:\s*[\w+./-]+\s*[;,]\s*base64,/i;

export function isBase64DataUri(value: unknown): value is string {
  return typeof value === 'string' && DATA_URI_RE.test(value);
}

// 已知的“远程媒体副本”字段（不参与展示，携带 base64）
// 匹配 remoteImageUrls / remoteVideoUrls / remoteAudioUrls / remoteMediaUrls / remoteUrl(s) 等
const REMOTE_MEDIA_RE = /^remote(?:image|video|audio|media)?urls?$/i;

// 主媒体字段（展示来源）；仅在有本地地址时才清理其中的 base64
const PRIMARY_MEDIA_FIELDS = new Set([
  'imageUrl',
  'videoUrl',
  'audioUrl',
  'imageUrls',
  'videoUrls',
  'audioUrls',
  'urls',
  'fileUrl',
  'path',
  'localPath',
  'outputUrl',
]);

function collectLocalMediaUrls(data: Record<string, any>): string[] {
  const out: string[] = [];
  for (const key of PRIMARY_MEDIA_FIELDS) {
    const value = data[key];
    if (typeof value === 'string' && value && !isBase64DataUri(value)) {
      out.push(value);
    } else if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === 'string' && item && !isBase64DataUri(item)) out.push(item);
      }
    }
  }
  return out;
}

function withoutBase64<T>(items: T[]): T[] {
  return items.filter((item) => !isBase64DataUri(item));
}

export function stripEmbeddedBase64Media(node: Node): Node {
  const rawData = (node.data || {}) as Record<string, any>;
  let changed = false;
  const nextData: Record<string, any> = { ...rawData };
  const localMediaUrls = collectLocalMediaUrls(nextData);

  for (const key of Object.keys(nextData)) {
    const value = nextData[key];

    // 1) 远程媒体副本：存在本地地址时才剔除其中的 base64，避免删掉“唯一一份可展示素材”
    if (REMOTE_MEDIA_RE.test(key)) {
      if (Array.isArray(value)) {
        const cleaned = withoutBase64(value);
        if (cleaned.length !== value.length) {
          if (localMediaUrls.length > 0) {
            nextData[key] = cleaned;
            changed = true;
          }
        }
      } else if (isBase64DataUri(value)) {
        if (localMediaUrls.length > 0) {
          delete nextData[key];
          changed = true;
        }
      }
      continue;
    }

    // 2) 主媒体字段：仅在存在本地地址时才剔除其中的 base64
    if (PRIMARY_MEDIA_FIELDS.has(key)) {
      if (Array.isArray(value)) {
        if (localMediaUrls.length > 0 && value.some(isBase64DataUri)) {
          const cleaned = withoutBase64(value);
          if (cleaned.length !== value.length) {
            nextData[key] = cleaned;
            changed = true;
          }
        }
      } else if (isBase64DataUri(value) && localMediaUrls.length > 0) {
        delete nextData[key];
        changed = true;
      }
      continue;
    }

    // 3) 其它字段：保持不变
  }

  if (!changed) return node;
  return { ...node, data: nextData };
}

/** 对一组节点逐个做 base64 媒体清理。 */
export function stripEmbeddedBase64MediaFromNodes(nodes: Node[]): Node[] {
  let anyChanged = false;
  const next = nodes.map((node) => {
    const cleaned = stripEmbeddedBase64Media(node);
    if (cleaned !== node) anyChanged = true;
    return cleaned;
  });
  return anyChanged ? next : nodes;
}
