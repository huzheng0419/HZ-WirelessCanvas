import { PlayCircle } from 'lucide-react';
import {
  forwardRef,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type MouseEventHandler,
  type MutableRefObject,
  type PointerEvent,
  type Ref,
  type VideoHTMLAttributes,
} from 'react';
import { mergeLoopingVideoProps } from '../utils/videoPlayback';
import { normalizeCanvasMediaUrl } from '../utils/mediaUrls';
import { pauseBackgroundVideos, setVideoTheaterMode } from '../hooks/useVideoTheaterMode';

type LoopingVideoProps = VideoHTMLAttributes<HTMLVideoElement> & {
  lazy?: boolean;
  loadMetadataOnVisible?: boolean;
  showPausedFrame?: boolean;
  placeholderLabel?: string;
};

const DEFAULT_PLACEHOLDER_LABEL = '\u70b9\u51fb\u64ad\u653e';
const VIDEO_VIEWPORT_MARGIN = '640px 640px';

function setForwardedRef(ref: Ref<HTMLVideoElement> | undefined, value: HTMLVideoElement | null) {
  if (!ref) return;
  if (typeof ref === 'function') {
    ref(value);
    return;
  }
  (ref as MutableRefObject<HTMLVideoElement | null>).current = value;
}

function pickWrapperAttributes(props: Record<string, unknown>) {
  const attrs: Record<string, unknown> = {};
  Object.entries(props).forEach(([key, value]) => {
    if (key.startsWith('data-') || key.startsWith('aria-') || key === 'draggable') {
      attrs[key] = value;
    }
  });
  return attrs;
}

function hasExplicitHeight(className?: string, style?: CSSProperties) {
  if (style?.height || style?.minHeight || style?.aspectRatio) return true;
  return Boolean(className && (/\b(min-h-|aspect-)/.test(className) || /\bh-(?!auto\b)/.test(className)));
}

function getFileLabel(src?: string) {
  if (!src) return DEFAULT_PLACEHOLDER_LABEL;
  try {
    const url = new URL(src, window.location.href);
    return decodeURIComponent(url.pathname.split('/').pop() || DEFAULT_PLACEHOLDER_LABEL);
  } catch {
    return src.split('?')[0].split('/').pop() || DEFAULT_PLACEHOLDER_LABEL;
  }
}

const LoopingVideo = forwardRef<HTMLVideoElement, LoopingVideoProps>(function LoopingVideo(props, ref) {
  const {
    lazy = true,
    loadMetadataOnVisible = false,
    showPausedFrame = false,
    placeholderLabel = DEFAULT_PLACEHOLDER_LABEL,
    className,
    style,
    title,
    onClick,
    onMouseDown,
    ...videoProps
  } = props;
  const merged = mergeLoopingVideoProps(videoProps as Record<string, unknown>) as VideoHTMLAttributes<HTMLVideoElement>;
  const videoSrc = normalizeCanvasMediaUrl(merged.src);
  const playableProps: VideoHTMLAttributes<HTMLVideoElement> = videoSrc ? { ...merged, src: videoSrc } : merged;
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const nativeTheaterActiveRef = useRef(false);
  const [isNearViewport, setIsNearViewport] = useState(!lazy);
  const [activated, setActivated] = useState(false);
  const [playRequested, setPlayRequested] = useState(false);
  const isPlaybackActive = !lazy || (isNearViewport && (activated || Boolean(merged.autoPlay)));
  const shouldMountVideo = isPlaybackActive || (isNearViewport && loadMetadataOnVisible);
  const wrapperAttrs = useMemo(() => pickWrapperAttributes(videoProps as Record<string, unknown>), [videoProps]);
  const fileLabel = useMemo(() => getFileLabel(videoSrc || merged.src), [merged.src, videoSrc]);
  const objectFit = className?.includes('object-cover')
    ? 'cover'
    : typeof style?.objectFit === 'string'
      ? style.objectFit
      : 'contain';
  const wrapperStyle: CSSProperties = hasExplicitHeight(className, style)
    ? { ...style }
    : { ...style, aspectRatio: '16 / 9' };

  useEffect(() => {
    if (!lazy) return undefined;
    const target = wrapperRef.current;
    if (!target) return undefined;
    if (!('IntersectionObserver' in window)) {
      setIsNearViewport(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        setIsNearViewport(entries.some((entry) => entry.isIntersecting));
      },
      { rootMargin: VIDEO_VIEWPORT_MARGIN },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [lazy]);

  useEffect(() => {
    setForwardedRef(ref, isPlaybackActive ? videoRef.current : null);
    return () => setForwardedRef(ref, null);
  }, [ref, isPlaybackActive]);

  useEffect(() => {
    if (!shouldMountVideo) return;
    const video = videoRef.current;
    // Restore the source if Strict Mode replayed the teardown without remounting the element.
    if (video && videoSrc && video.getAttribute('src') !== videoSrc) {
      video.src = videoSrc;
    }
  }, [videoSrc, shouldMountVideo]);

  useEffect(() => {
    if (!shouldMountVideo) return undefined;
    const video = videoRef.current;
    return () => {
      if (!video) return;
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [shouldMountVideo]);

  useEffect(() => {
    if (!isPlaybackActive) return undefined;
    const video = videoRef.current;
    if (!video || typeof document === 'undefined') return undefined;
    const syncNativeFullscreen = () => {
      const fullscreenElement =
        document.fullscreenElement ||
        ((document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement ?? null);
      const active = fullscreenElement === video || Boolean(fullscreenElement?.contains(video));
      if (active && !nativeTheaterActiveRef.current) {
        nativeTheaterActiveRef.current = true;
        video.dataset.videoTheaterPlayer = 'true';
        setVideoTheaterMode(true);
        pauseBackgroundVideos(video);
        return;
      }
      if (!active && nativeTheaterActiveRef.current) {
        nativeTheaterActiveRef.current = false;
        delete video.dataset.videoTheaterPlayer;
        setVideoTheaterMode(false);
      }
    };
    document.addEventListener('fullscreenchange', syncNativeFullscreen);
    document.addEventListener('webkitfullscreenchange', syncNativeFullscreen);
    return () => {
      document.removeEventListener('fullscreenchange', syncNativeFullscreen);
      document.removeEventListener('webkitfullscreenchange', syncNativeFullscreen);
      if (nativeTheaterActiveRef.current) {
        nativeTheaterActiveRef.current = false;
        delete video.dataset.videoTheaterPlayer;
        setVideoTheaterMode(false);
      }
    };
  }, [isPlaybackActive]);

  useEffect(() => {
    if (!isPlaybackActive || !playRequested) return;
    const video = videoRef.current;
    if (!video) return;
    setPlayRequested(false);
    video.play().catch(() => {});
  }, [videoSrc, playRequested, isPlaybackActive]);

  const activate = (event: MouseEvent<HTMLButtonElement>) => {
    onClick?.(event as unknown as MouseEvent<HTMLVideoElement>);
    if (event.defaultPrevented || event.ctrlKey || event.metaKey) return;
    setActivated(true);
    setPlayRequested(true);
  };
  const keepPlaceholderClickLocal = (event: MouseEvent<HTMLButtonElement> | PointerEvent<HTMLButtonElement>) => {
    if (event.ctrlKey || event.metaKey) return;
    event.stopPropagation();
  };

  return (
    <div
      {...wrapperAttrs}
      ref={wrapperRef}
      className={`t8-looping-video nodrag nopan relative overflow-hidden ${className || ''}`}
      style={wrapperStyle}
      title={title}
      onMouseDown={onMouseDown as unknown as MouseEventHandler<HTMLDivElement>}
    >
      {shouldMountVideo && (
        <video
          {...playableProps}
          ref={videoRef}
          controls={isPlaybackActive && playableProps.controls}
          preload={isPlaybackActive ? playableProps.preload : 'metadata'}
          className="t8-looping-video-media nodrag nopan nowheel block h-full w-full"
          style={{
            backgroundColor: 'var(--t8-bg-node, #000)',
            objectFit,
            visibility: isPlaybackActive || showPausedFrame ? undefined : 'hidden',
          }}
        />
      )}
      {!isPlaybackActive && (
        <button
          type="button"
          className="t8-looping-video-placeholder nodrag nopan absolute inset-0 flex h-full w-full flex-col items-center justify-center gap-1.5 p-3"
          style={{
            backgroundColor: 'var(--t8-bg-node, #000)',
            color: 'var(--t8-text-main, #fff)',
            ...(merged.poster ? {
              backgroundImage: `linear-gradient(rgba(0,0,0,.30), rgba(0,0,0,.52)), url("${merged.poster}")`,
              backgroundPosition: 'center',
              backgroundSize: 'cover',
            } : undefined),
          }}
          aria-label={placeholderLabel}
          onPointerDown={keepPlaceholderClickLocal}
          onMouseDown={keepPlaceholderClickLocal}
          onClick={activate}
        >
          <PlayCircle size={34} className="drop-shadow" />
          <span
            className="t8-looping-video-label max-w-full truncate px-2 py-0.5 text-[10px] font-semibold"
            style={{ backgroundColor: 'color-mix(in srgb, var(--t8-bg-node, #000) 55%, transparent)', color: 'var(--t8-text-main, #fff)' }}
          >
            {fileLabel}
          </span>
        </button>
      )}
    </div>
  );
});

export default LoopingVideo;
