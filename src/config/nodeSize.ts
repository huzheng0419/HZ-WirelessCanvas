// LibTV's regular canvas cards use a 436x350 world-space shell (the browser
// zooms this down when fitting the canvas). Keep the canvas and visual cards
// aligned across the core text/media nodes.
export const STANDARD_CANVAS_NODE_WIDTH = 436;
export const STANDARD_CANVAS_NODE_HEIGHT = 350;

export const STANDARD_CANVAS_NODE_SIZE = {
  w: STANDARD_CANVAS_NODE_WIDTH,
  h: STANDARD_CANVAS_NODE_HEIGHT,
} as const;

export const LIBTV_NODE_BASE_SIZE = 350;

const LIBTV_SIZED_MEDIA_NODE_TYPES = new Set([
  'image-v4',
  'seedance',
  'seedance-2-5',
  'cd-video',
  'video-gen',
  'simulate-generation',
  'upload',
  'output',
  'material-set',
]);

export function isLibtvSizedMediaNodeType(type: string | null | undefined): boolean {
  return LIBTV_SIZED_MEDIA_NODE_TYPES.has(String(type || '').trim());
}

export function computeNodeSizeFromRatio(ratio: string | null | undefined): { width: number; height: number } {
  const [w, h] = String(ratio || '').split(':').map((part) => Number.parseInt(part, 10));
  if (!(w > 0) || !(h > 0)) return { width: LIBTV_NODE_BASE_SIZE, height: LIBTV_NODE_BASE_SIZE };
  return w <= h
    ? { width: LIBTV_NODE_BASE_SIZE, height: Math.min(Math.round((h / w) * LIBTV_NODE_BASE_SIZE), 1050) }
    : { width: Math.min(Math.round((w / h) * LIBTV_NODE_BASE_SIZE), 1050), height: LIBTV_NODE_BASE_SIZE };
}

export function computeNodeSizeFromNatural(width: number, height: number): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { width: LIBTV_NODE_BASE_SIZE, height: LIBTV_NODE_BASE_SIZE };
  return width >= height
    ? { width: Math.min(Math.round((width / height) * LIBTV_NODE_BASE_SIZE), 5600), height: LIBTV_NODE_BASE_SIZE }
    : { width: LIBTV_NODE_BASE_SIZE, height: Math.min(Math.round((height / width) * LIBTV_NODE_BASE_SIZE), 5600) };
}

export function resolveLibtvNodeSize(data: any): { width: number; height: number } {
  const w = Number(data?.contentWidth);
  const h = Number(data?.contentHeight);
  if (w > 0 && h > 0) return { width: w, height: h };
  const ratio = String(data?.aspectRatio ?? data?.ratio ?? '');
  return computeNodeSizeFromRatio(/^\d+:\d+$/.test(ratio) ? ratio : '16:9');
}

const LIBTV_STANDARD_NODE_TYPES = new Set([
  'text',
  'text-v2',
  'image',
  'image-v4',
  'upload',
  'video',
  'seedance',
  'seedance-2-5',
  'cd-video',
  'video-gen',
  'audio',
  'llm',
  'llm-director',
  'llm-storyboard-review',
  'llm-character-extract',
  'llm-scene-extract',
  'llm-prop-extract',
  'runninghub',
  'runninghub-wallet',
  'output',
  'material-set',
]);

export function isStandardizedCanvasNodeType(type: string | null | undefined): boolean {
  const value = String(type || '').trim();
  return LIBTV_STANDARD_NODE_TYPES.has(value);
}
