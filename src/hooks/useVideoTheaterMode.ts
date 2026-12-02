import { useEffect } from 'react';

let theaterModeUsers = 0;

export function setVideoTheaterMode(active: boolean) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  theaterModeUsers = Math.max(0, theaterModeUsers + (active ? 1 : -1));
  if (theaterModeUsers > 0) {
    root.dataset.videoTheater = 'true';
  } else {
    delete root.dataset.videoTheater;
  }
}

export function pauseBackgroundVideos(except?: HTMLVideoElement | null) {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('video').forEach((video) => {
    if (except && video === except) return;
    if (video.closest('[data-canvas-floating-ui="fullscreen-video-viewer"]')) return;
    video.pause();
  });
}

export function useVideoTheaterMode(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return undefined;
    setVideoTheaterMode(true);
    pauseBackgroundVideos();
    return () => setVideoTheaterMode(false);
  }, [enabled]);
}
