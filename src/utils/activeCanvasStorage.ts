import type { CanvasListItem } from '../types/canvas';

export const ACTIVE_CANVAS_STORAGE_KEY = 't8.canvas.active-id.v1';
const CANVAS_URL_PARAM = 'canvas';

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

export function readCanvasIdFromUrl(
  search = typeof window === 'undefined' ? '' : window.location.search,
): string | null {
  return new URLSearchParams(search).get(CANVAS_URL_PARAM)?.trim() || null;
}

export function canvasUrlWithId(href: string, id: string | null): URL {
  const url = new URL(href);
  if (id) url.searchParams.set(CANVAS_URL_PARAM, id);
  else url.searchParams.delete(CANVAS_URL_PARAM);
  return url;
}

export function syncCanvasIdInUrl(id: string | null) {
  if (typeof window === 'undefined' || readCanvasIdFromUrl() === id) return;
  try {
    window.history.replaceState(window.history.state, '', canvasUrlWithId(window.location.href, id));
  } catch {
    // Canvas selection still works in renderers that restrict history updates.
  }
}

export function resolveActiveCanvasId(
  canvases: CanvasListItem[],
  currentId: string | null,
  storedId: string | null,
  linkedId: string | null = null,
): string | null {
  const ids = new Set(canvases.map((canvas) => canvas.id));
  if (currentId && ids.has(currentId)) return currentId;
  if (linkedId && ids.has(linkedId)) return linkedId;
  if (storedId && ids.has(storedId)) return storedId;
  return canvases[0]?.id || null;
}
