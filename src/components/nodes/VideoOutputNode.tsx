import { memo, useMemo, useState, type SyntheticEvent } from 'react';
import { Handle, Position, useNodeConnections, useNodesData, type NodeProps } from '@xyflow/react';
import { MonitorPlay, Download } from 'lucide-react';
import LoopingVideo from '../LoopingVideo';
import SmartImage from '../SmartImage';
import { normalizeCanvasMediaUrl } from '../../utils/mediaUrls';

/**
 * VideoOutputNode - 视频结果展示
 * 接收上游 imageUrl(视频 URL)/ urls,大尺寸播放
 * 仅作为终端展示,不再向下游传递
 */
const COLOR = '#94a3b8';

const isVideoUrl = (u: string) => /\.(mp4|webm|mov|m4v|mkv)([?#]|$)/i.test(u);

function VideoOutputPreview({ url }: { url: string }) {
  const [aspectRatio, setAspectRatio] = useState('16 / 9');
  const rememberAspectRatio = ({ currentTarget: video }: SyntheticEvent<HTMLVideoElement>) => {
    if (video.videoWidth > 0 && video.videoHeight > 0) {
      setAspectRatio(`${video.videoWidth} / ${video.videoHeight}`);
    }
  };

  return (
    <LoopingVideo
      src={url}
      controls
      loadMetadataOnVisible
      onLoadedMetadata={rememberAspectRatio}
      onResize={rememberAspectRatio}
      className="w-full rounded bg-black"
      style={{ aspectRatio }}
    />
  );
}

const VideoOutputNode = (p: NodeProps) => {
  const connections = useNodeConnections({ id: p.id, handleType: 'target' });
  const upstreamIds = useMemo(() => [...new Set(connections.map((connection) => connection.source))], [connections]);
  const upstreamNodes = useNodesData(upstreamIds);

  const upstreamMedia = useMemo(() => {
    const media = new Map<string, boolean>();
    const add = (value: unknown, isVideo = false) => {
      const url = normalizeCanvasMediaUrl(value);
      if (url) media.set(url, isVideo || isVideoUrl(url) || media.get(url) === true);
    };
    for (const { data } of upstreamNodes) {
      add(data.videoUrl, true);
      if (Array.isArray(data.videoUrls)) data.videoUrls.forEach((url) => add(url, true));
      add(data.imageUrl);
      if (Array.isArray(data.urls)) data.urls.forEach((url) => add(url));
    }
    return [...media];
  }, [upstreamNodes]);

  return (
    <div
      className={`relative rounded-xl border-2 transition-all ${
        p.selected ? 'shadow-2xl' : 'border-white/15 hover:border-white/30'
      }`}
      style={{
        background: 'rgba(20,20,22,.92)',
        backdropFilter: 'blur(8px)',
        width: 360,
        borderColor: p.selected ? COLOR : undefined,
        boxShadow: p.selected ? `0 0 0 1px ${COLOR}, 0 16px 32px rgba(148,163,184,.2)` : undefined,
      }}
    >
      <Handle type="target" position={Position.Left} style={{ background: COLOR, border: 0 }} />

      <div className="flex items-center gap-2 px-3 py-2 border-b border-white/10">
        <div
          className="w-6 h-6 rounded flex items-center justify-center"
          style={{ background: 'rgba(148,163,184,.2)', color: '#cbd5e1', boxShadow: `inset 0 0 0 1px ${COLOR}` }}
        >
          <MonitorPlay size={13} />
        </div>
        <div className="flex-1">
          <div className="text-sm font-semibold text-white">视频输出</div>
          <div className="text-[10px] text-white/40">{upstreamMedia.length} 项</div>
        </div>
      </div>

      <div className="p-2 space-y-2">
        {upstreamMedia.length === 0 ? (
          <div className="aspect-video rounded bg-white/5 border border-dashed border-white/15 flex items-center justify-center text-[11px] text-white/30">
            连接 视频/视频结果 节点
          </div>
        ) : (
          upstreamMedia.map(([u, isVideo], i) => (
            <div key={u} className="space-y-1">
              {isVideo ? (
                <VideoOutputPreview url={u} />
              ) : (
                <SmartImage src={u} alt={`媒体 ${i + 1}`} className="w-full rounded object-contain" thumbSize={720} />
              )}
              <div className="flex justify-between items-center text-[10px] text-white/40">
                <span className="truncate flex-1">{u.split('/').pop()}</span>
                <a
                  href={u}
                  download
                  className="flex items-center gap-0.5 text-white/60 hover:text-white px-1.5 py-0.5 rounded hover:bg-white/10"
                >
                  <Download size={10} /> 下载
                </a>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};

export default memo(VideoOutputNode);
