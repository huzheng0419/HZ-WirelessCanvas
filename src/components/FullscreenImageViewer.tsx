import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';

type FullscreenImageViewerProps = {
  src: string;
  title?: string;
  onClose: () => void;
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export default function FullscreenImageViewer({ src, title, onClose }: FullscreenImageViewerProps) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; panX: number; panY: number } | null>(null);

  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const changeZoom = useCallback((delta: number) => {
    setZoom((current) => clamp(Number((current + delta).toFixed(2)), 0.25, 8));
  }, []);

  useEffect(() => {
    resetView();
  }, [resetView, src]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === '0') resetView();
      if (event.key === '+' || event.key === '=') changeZoom(0.25);
      if (event.key === '-' || event.key === '_') changeZoom(-0.25);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [changeZoom, onClose, resetView]);

  const onWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const nextZoom = clamp(zoom * (event.deltaY > 0 ? 0.9 : 1.1), 0.25, 8);
    setZoom(Number(nextZoom.toFixed(2)));
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, panX: pan.x, panY: pan.y };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    setPan({ x: drag.panX + event.clientX - drag.startX, y: drag.panY + event.clientY - drag.startY });
  };

  const stopDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
      setDragging(false);
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="nodrag nopan fixed inset-0 z-[20000] flex flex-col bg-black/90 text-white"
      data-canvas-floating-ui="fullscreen-image-viewer"
      role="dialog"
      aria-modal="true"
      aria-label="全屏查看图像"
      onMouseDown={(event) => event.stopPropagation()}
      onClick={onClose}
    >
      <div className="flex h-12 flex-none items-center gap-2 border-b border-white/10 bg-black/55 px-3 backdrop-blur-sm" onClick={(event) => event.stopPropagation()}>
        <div className="min-w-0 flex-1 truncate text-sm font-semibold" title={title || src}>{title || src.split('/').pop() || '图像'}</div>
        <div className="rounded bg-white/10 px-2 py-1 text-xs tabular-nums text-white/75">{Math.round(zoom * 100)}%</div>
        <button type="button" className="t8-btn t8-mini-icon-button h-9 w-9 p-0" title="缩小" aria-label="缩小" onClick={() => changeZoom(-0.25)}><ZoomOut size={16} /></button>
        <button type="button" className="t8-btn t8-mini-icon-button h-9 w-9 p-0" title="重置" aria-label="重置" onClick={resetView}><RotateCcw size={15} /></button>
        <button type="button" className="t8-btn t8-mini-icon-button h-9 w-9 p-0" title="放大" aria-label="放大" onClick={() => changeZoom(0.25)}><ZoomIn size={16} /></button>
        <a href={src} target="_blank" rel="noopener noreferrer" download className="t8-btn t8-mini-icon-button h-9 w-9 p-0" title="下载" aria-label="下载"><Download size={15} /></a>
        <button type="button" className="t8-btn t8-mini-icon-button h-9 w-9 p-0" title="关闭" aria-label="关闭" onClick={onClose}><X size={17} /></button>
      </div>
      <div
        className="relative min-h-0 flex-1 overflow-hidden bg-[radial-gradient(circle_at_center,rgba(255,255,255,.08),transparent_42%)]"
        style={{ cursor: dragging ? 'grabbing' : 'grab', touchAction: 'none' }}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={stopDrag}
        onPointerCancel={stopDrag}
      >
        <img
          src={src}
          alt={title || '全屏图像'}
          draggable={false}
          className="absolute left-1/2 top-1/2 max-h-[88vh] max-w-[96vw] select-none object-contain shadow-2xl"
          onClick={(event) => event.stopPropagation()}
          style={{ transform: `translate(calc(-50% + ${pan.x}px), calc(-50% + ${pan.y}px)) scale(${zoom})`, transformOrigin: 'center center' }}
        />
      </div>
    </div>,
    document.body,
  );
}
