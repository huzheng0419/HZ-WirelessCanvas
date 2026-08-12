import type { CanvasListItem } from '../types/canvas';

export const ACTIVE_CANVAS_STORAGE_KEY = 't8.canvas.active-id.v1';

type CanvasIdStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function browserStorage(): CanvasIdStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readActiveCanvasId(storage: CanvasIdStorage | null = browserStorage()): string | null {
  try {
    return storage?.getItem(ACTIVE_CANVAS_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

export function writeActiveCanvasId(
  id: string | null,
  storage: CanvasIdStorage | null = browserStorage(),
): void {
  try {
    if (!storage) return;
    if (id) storage.setItem(ACTIVE_CANVAS_STORAGE_KEY, id);
    else storage.removeItem(ACTIVE_CANVAS_STORAGE_KEY);
  } catch {
    // Private browsing or storage policies may make localStorage unavailable.
  }
}

export function resolveActiveCanvasId(
  canvases: CanvasListItem[],
  currentId: string | null,
  storedId: string | null,
): string | null {
  const ids = new Set(canvases.map((canvas) => canvas.id));
  if (currentId && ids.has(currentId)) return currentId;
  if (storedId && ids.has(storedId)) return storedId;
  return canvases[0]?.id || null;
}
