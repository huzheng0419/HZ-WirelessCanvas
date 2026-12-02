export interface CanvasViewport { x: number; y: number; zoom: number }

type ViewportStorage = Pick<Storage, 'getItem' | 'setItem'>;
const KEY_PREFIX = 't8.canvas.viewport.v1:';

function browserStorage(): ViewportStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function normalizeCanvasViewport(value: unknown): CanvasViewport | null {
  const viewport = value as CanvasViewport | null;
  if (!viewport || !Number.isFinite(viewport.x) || !Number.isFinite(viewport.y)
    || !Number.isFinite(viewport.zoom) || viewport.zoom <= 0) return null;
  return { x: viewport.x, y: viewport.y, zoom: viewport.zoom };
}

export function readCanvasViewport(id: string, storage = browserStorage()): CanvasViewport | null {
  try {
    return normalizeCanvasViewport(JSON.parse(storage?.getItem(KEY_PREFIX + id) || 'null'));
  } catch {
    return null;
  }
}

export function writeCanvasViewport(id: string, viewport: CanvasViewport, storage = browserStorage()): void {
  const normalized = normalizeCanvasViewport(viewport);
  if (!normalized) return;
  try {
    storage?.setItem(KEY_PREFIX + id, JSON.stringify(normalized));
  } catch {
    // The in-memory per-canvas cache still works when browser storage is unavailable.
  }
}
