import { useState, type MouseEvent } from 'react';
import { Camera } from 'lucide-react';

export type CaptureMode = 'current' | 'first' | 'last';

export interface CapturedVideoFrame {
  dataUrl: string;
  filename: string;
  mode: CaptureMode;
}

interface VideoFrameCaptureButtonProps {
  videoUrl: string;
  getCurrentVideo?: () => HTMLVideoElement | null;
  fallbackToFirstFrame?: boolean;
  isDark: boolean;
  className?: string;
  buttonClassName?: string;
  menuAlign?: 'left' | 'right';
  onError?: (message: string) => void;
  onCaptured?: (frame: CapturedVideoFrame) => void | Promise<void>;
  showLabel?: boolean;
}

const LABEL_CAPTURE = '\u622a\u56fe';
const LABEL_CURRENT_FRAME = '\u622a\u53d6\u5f53\u524d\u5e27';
const LABEL_FIRST_FRAME = '\u622a\u53d6\u9996\u5e27';
const LABEL_LAST_FRAME = '\u622a\u53d6\u5c3e\u5e27';

function safeName(value: string) {
  const base = (() => {
    try { return decodeURIComponent(value.split('?')[0].split('/').pop() || 'video-frame'); }
    catch { return value.split('?')[0].split('/').pop() || 'video-frame'; }
  })();
  return base.replace(/\.[^.]+$/, '').replace(/[^\w\-.\u4e00-\u9fff]+/g, '-').slice(0, 64) || 'video-frame';
}

function waitForEvent(target: EventTarget, eventName: string, timeoutMs = 12000) {
  return new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error('Video loading timed out'));
    }, timeoutMs);
    const onLoad = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('Video loading failed'));
    };
    const cleanup = () => {
      window.clearTimeout(timer);
      target.removeEventListener(eventName, onLoad);
      target.removeEventListener('error', onError);
    };
    target.addEventListener(eventName, onLoad, { once: true });
    target.addEventListener('error', onError, { once: true });
  });
}

function drawVideoFrame(video: HTMLVideoElement) {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) throw new Error('Video frame is not ready');
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Cannot create screenshot canvas');
  ctx.drawImage(video, 0, 0, width, height);
  return canvas.toDataURL('image/png');
}

function downloadFrame({ dataUrl, filename }: Pick<CapturedVideoFrame, 'dataUrl' | 'filename'>) {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

async function captureSeekedFrame(videoUrl: string, mode: Exclude<CaptureMode, 'current'>) {
  const video = document.createElement('video');
  video.crossOrigin = 'anonymous';
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  video.src = videoUrl;
  try {
    await waitForEvent(video, 'loadedmetadata');
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const targetTime = mode === 'first' ? 0 : Math.max(0, duration - 0.08);
    if (Math.abs(video.currentTime - targetTime) > 0.001) {
      video.currentTime = targetTime;
      await waitForEvent(video, 'seeked');
    } else if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      await waitForEvent(video, 'loadeddata');
    }
    const filename = `${safeName(videoUrl)}-${mode === 'first' ? 'first-frame' : 'last-frame'}.png`;
    return { dataUrl: drawVideoFrame(video), filename };
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}

export async function captureFrameAtTime(videoUrl: string, targetTime: number, label = 'frame') {
  const video = document.createElement('video');
  video.crossOrigin = 'anonymous';
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  video.src = videoUrl;
  await waitForEvent(video, 'loadedmetadata');
  const duration = Number.isFinite(video.duration) ? video.duration : 0;
  const safeTime = Math.max(0, Math.min(targetTime, Math.max(0, duration - 0.01)));
  if (Math.abs(video.currentTime - safeTime) > 0.001) {
    video.currentTime = safeTime;
    await waitForEvent(video, 'seeked');
  } else if (!video.videoWidth) {
    await waitForEvent(video, 'loadeddata');
  }
  const filename = `${safeName(videoUrl)}-${label}.png`;
  const dataUrl = drawVideoFrame(video);
  video.removeAttribute('src');
  video.load();
  downloadFrame({ dataUrl, filename });
  return { dataUrl, filename };
}

export default function VideoFrameCaptureButton({
  videoUrl,
  getCurrentVideo,
  fallbackToFirstFrame = false,
  isDark,
  className = '',
  buttonClassName,
  menuAlign = 'right',
  onError,
  onCaptured,
  showLabel = true,
}: VideoFrameCaptureButtonProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const stop = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };

  const capture = async (mode: CaptureMode, destination: 'download' | 'canvas') => {
    setOpen(false);
    setBusy(true);
    try {
      const video = mode === 'current' ? getCurrentVideo?.() : null;
      if (mode === 'current' && fallbackToFirstFrame && (!video?.videoWidth || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA)) {
        mode = 'first';
      }
      let frame: CapturedVideoFrame;
      if (mode === 'current') {
        if (!video) throw new Error('Current video was not found');
        const filename = `${safeName(videoUrl)}-current-frame.png`;
        frame = { dataUrl: drawVideoFrame(video), filename, mode };
      } else {
        frame = { ...await captureSeekedFrame(videoUrl, mode), mode };
      }
      if (destination === 'canvas') await onCaptured?.(frame);
      else downloadFrame(frame);
    } catch (error: any) {
      onError?.(error?.message || 'Screenshot failed');
    } finally {
      setBusy(false);
    }
  };

  const baseButtonClass = buttonClassName || `nodrag nopan inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 ${
    isDark ? 'hover:bg-white/10 text-white/60' : 'hover:bg-black/10 text-zinc-600'
  }`;

  return (
    <div className={`relative inline-flex ${className}`}>
      <button
        type="button"
        className={baseButtonClass}
        title={LABEL_CAPTURE}
        aria-label={LABEL_CAPTURE}
        disabled={busy}
        onMouseDown={stop}
        onClick={(event) => {
          stop(event);
          setOpen((value) => !value);
        }}
      >
        <Camera size={10} /> {showLabel ? LABEL_CAPTURE : null}
      </button>
      {open && (
        <div
          className="nodrag nopan absolute bottom-full z-50 mb-1 min-w-[92px] overflow-hidden rounded-md border py-1 text-[11px] shadow-xl"
          style={{
            [menuAlign]: 0,
            borderColor: isDark ? 'rgba(255,255,255,.14)' : 'rgba(15,23,42,.12)',
            background: isDark ? 'rgba(24,24,27,.98)' : 'rgba(255,255,255,.98)',
            color: isDark ? '#f8fafc' : '#111827',
          }}
          onMouseDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          {([
            ['current', LABEL_CURRENT_FRAME],
            ['first', LABEL_FIRST_FRAME],
            ['last', LABEL_LAST_FRAME],
          ] as Array<[CaptureMode, string]>).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              className="block w-full px-2 py-1 text-left hover:bg-cyan-400/12"
              title={mode === 'current' && fallbackToFirstFrame ? '未播放时截取首帧' : undefined}
              onClick={(event) => {
                stop(event);
                void capture(mode, 'download');
              }}
            >
              {label}
            </button>
          ))}
          {onCaptured && (
            <button
              type="button"
              className="block w-full border-t border-white/10 px-2 py-1 text-left font-semibold text-cyan-300 hover:bg-cyan-400/12"
              onClick={(event) => {
                stop(event);
                void capture('current', 'canvas');
              }}
            >
              截帧到画布
            </button>
          )}
        </div>
      )}
    </div>
  );
}
