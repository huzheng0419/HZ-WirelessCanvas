import { forwardRef, type VideoHTMLAttributes } from 'react';
import { mergeLoopingVideoProps } from '../utils/videoPlayback';

type LoopingVideoProps = VideoHTMLAttributes<HTMLVideoElement>;

const LoopingVideo = forwardRef<HTMLVideoElement, LoopingVideoProps>(function LoopingVideo(props, ref) {
  const merged = mergeLoopingVideoProps(props as Record<string, unknown>) as LoopingVideoProps;
  return <video {...merged} ref={ref} />;
});

export default LoopingVideo;
