import { useEffect, useId, useRef, useState, type PointerEvent } from 'react';

interface SortDrag {
  activeId: string;
  overId: string;
  moved: boolean;
}

export function useMaterialSort(
  items: ReadonlyArray<{ id: string }>,
  onReorder: (order: string[]) => void,
  enabled = true,
) {
  const sortScope = useId();
  const [sortDrag, setSortDrag] = useState<SortDrag | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!enabled) setSortDrag(null);
    return () => cleanupRef.current?.();
  }, [enabled]);

  const beginSortDrag = (event: PointerEvent<HTMLDivElement>, itemId: string) => {
    if (!enabled || items.length <= 1 || event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest('button')) return;
    event.preventDefault();
    event.stopPropagation();
    cleanupRef.current?.();

    const { clientX, clientY, pointerId } = event;
    const selector = `[data-material-preview-section="${sortScope}"][data-material-preview-thumb-id]`;
    let current: SortDrag = { activeId: itemId, overId: itemId, moved: false };
    setSortDrag(current);

    const onMove = (nativeEvent: globalThis.PointerEvent) => {
      if (nativeEvent.pointerId !== pointerId) return;
      nativeEvent.preventDefault();
      nativeEvent.stopPropagation();
      const moved = current.moved || Math.hypot(nativeEvent.clientX - clientX, nativeEvent.clientY - clientY) >= 3;
      const target = document.elementsFromPoint(nativeEvent.clientX, nativeEvent.clientY)
        .find((element) => element.matches(selector));
      const overId = target?.getAttribute('data-material-preview-thumb-id') || current.overId;
      if (moved !== current.moved || overId !== current.overId) {
        current = { ...current, overId, moved };
        setSortDrag(current);
      }
    };

    const onEnd = (nativeEvent: globalThis.PointerEvent) => {
      if (nativeEvent.pointerId !== pointerId) return;
      nativeEvent.preventDefault();
      nativeEvent.stopPropagation();
      cleanupRef.current?.();
      setSortDrag(null);
      if (nativeEvent.type === 'pointercancel' || !current.moved || current.overId === itemId) return;
      const ids = items.map((item) => item.id);
      const from = ids.indexOf(itemId);
      const to = ids.indexOf(current.overId);
      if (from < 0 || to < 0) return;
      ids.splice(from, 1);
      ids.splice(to, 0, itemId);
      onReorder(ids);
    };

    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onEnd, true);
    window.addEventListener('pointercancel', onEnd, true);
    cleanupRef.current = () => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onEnd, true);
      window.removeEventListener('pointercancel', onEnd, true);
      cleanupRef.current = null;
    };
  };

  return { sortScope, sortDrag, beginSortDrag };
}
