import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

const EDGE_GAP = 8;
const DEFAULT_GAP = 24;
const MIN_WIDTH = 340;
const MIN_HEIGHT = 400;

type PanelRect = { left: number; top: number; width: number; height: number };
type Viewport = { width: number; height: number; top: number };
type ResizeSide = 'left' | 'right';

function readViewport(): Viewport {
  const toolbarBottom = document.querySelector('.t8-canvas-toolbar')?.getBoundingClientRect().bottom;
  return {
    width: window.innerWidth,
    height: window.innerHeight,
    top: Math.max(EDGE_GAP, Math.min(Math.ceil((toolbarBottom || 56) + EDGE_GAP), window.innerHeight - 200)),
  };
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function fitPanel(rect: PanelRect | null, viewport: Viewport): PanelRect {
  const maxWidth = Math.max(1, viewport.width - 2 * EDGE_GAP);
  const maxHeight = Math.max(1, viewport.height - viewport.top - EDGE_GAP);
  const width = clamp(rect?.width ?? Math.min(512, viewport.width - 2 * DEFAULT_GAP), Math.min(MIN_WIDTH, maxWidth), maxWidth);
  const height = clamp(rect?.height ?? Math.min(720, Math.round(maxHeight * 0.84)), Math.min(MIN_HEIGHT, maxHeight), maxHeight);
  return {
    left: clamp(rect?.left ?? viewport.width - width - DEFAULT_GAP, EDGE_GAP, EDGE_GAP + maxWidth - width),
    top: clamp(rect?.top ?? viewport.height - height - DEFAULT_GAP, viewport.top, viewport.top + maxHeight - height),
    width,
    height,
  };
}

export function useAgentPanelWindow(isOpen: boolean) {
  const [viewport, setViewport] = useState(readViewport);
  const [preferredRect, setPreferredRect] = useState<PanelRect | null>(null);
  const stopGestureRef = useRef<(() => void) | null>(null);
  const rect = fitPanel(preferredRect, viewport);

  useLayoutEffect(() => {
    if (!isOpen) return;
    const syncViewport = () => setViewport(readViewport());
    const toolbar = document.querySelector('.t8-canvas-toolbar');
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(syncViewport);
    if (toolbar) observer?.observe(toolbar);
    syncViewport();
    window.addEventListener('resize', syncViewport);
    return () => {
      stopGestureRef.current?.();
      observer?.disconnect();
      window.removeEventListener('resize', syncViewport);
    };
  }, [isOpen]);

  const resizePanel = (start: PanelRect, side: ResizeSide, dx: number, dy: number) => {
    const fromLeft = side === 'left';
    const right = start.left + start.width;
    const maxWidth = fromLeft ? right - EDGE_GAP : viewport.width - start.left - EDGE_GAP;
    const maxHeight = viewport.height - start.top - EDGE_GAP;
    const width = clamp(start.width + (fromLeft ? -dx : dx), Math.min(MIN_WIDTH, maxWidth), maxWidth);
    setPreferredRect({
      ...start,
      left: fromLeft ? right - width : start.left,
      width,
      height: clamp(start.height + dy, Math.min(MIN_HEIGHT, maxHeight), maxHeight),
    });
  };

  const startGesture = (event: PointerEvent<HTMLElement>, handleKind: 'move' | ResizeSide) => {
    if (event.button !== 0 || stopGestureRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    const { currentTarget: handle, pointerId, clientX, clientY } = event;
    let moved = false;

    const move = (pointer: globalThis.PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      pointer.stopPropagation();
      const dx = pointer.clientX - clientX;
      const dy = pointer.clientY - clientY;
      if (!moved && !dx && !dy) return;
      moved = true;
      if (handleKind === 'move') {
        setPreferredRect(fitPanel({ ...rect, left: rect.left + dx, top: rect.top + dy }, viewport));
      } else {
        resizePanel(rect, handleKind, dx, dy);
      }
    };

    const stop = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', end, true);
      window.removeEventListener('pointercancel', end, true);
      window.removeEventListener('blur', stop);
      stopGestureRef.current = null;
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
    };

    const end = (pointer: globalThis.PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      pointer.stopPropagation();
      if (pointer.type === 'pointerup') move(pointer);
      stop();
    };

    handle.setPointerCapture(pointerId);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', end, true);
    window.addEventListener('pointercancel', end, true);
    window.addEventListener('blur', stop);
    stopGestureRef.current = stop;
  };

  const resizeWithKeyboard = (event: KeyboardEvent<HTMLButtonElement>, side: ResizeSide) => {
    const directions: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const direction = directions[event.key];
    if (!Array.isArray(direction)) return;
    event.preventDefault();
    event.stopPropagation();
    resizePanel(rect, side, direction[0] * 24, direction[1] * 24);
  };

  return { rect, startGesture, resizeWithKeyboard };
}
