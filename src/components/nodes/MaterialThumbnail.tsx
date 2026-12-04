import { memo, useEffect, useRef, useState, type DragEvent, type MouseEvent, type PointerEvent } from 'react';
import {
  Video as VideoIcon,
  Music,
  Pause,
  Play,
  X,
  Link2,
  Pin,
  FileText,
} from 'lucide-react';
import SmartImage from '../SmartImage';
import ImageHoverPreview from '../ImageHoverPreview';
import LoopingVideo from '../LoopingVideo';
import type { Material } from './useUpstreamMaterials';

/**
 * MaterialThumbnail - 单项素材缩略 (供 MaterialPreviewSection 内部使用)
 *
 * 视觉:
 *   - image  : 直接渲染 <img>, object-cover 填满
 *   - video  : 黑底 + VideoIcon (后续可升级为视频首帧)
 *   - audio  : 黄/teal 底 + Music 图标
 *   - text   : 浅色卡片 + 文本前缀字
 *   - 左上角: 序号 (1/2/3…)
 *   - 右上角: 来源标识 📌 local / 🔗 upstream
 *   - 右下角: 删除 / 排除按钮 (local 真删除, upstream 仅从当前节点排除)
 *
 * 主题:
 *   - isPixel=true  → 黑色像素描边 + 1px 偏移投影 + 高对比黄/青块
 *   - isPixel=false → 圆角 + 半透明描边 + 白/teal 高亮
 *
 * 交互:
 *   - 整个缩略项可作为 MaterialPreviewSection 的 pointer 排序拖把手
 *   - 加 className="nodrag" 让 xyflow 节点拖动不抢事件
 *   - 删除按钮 onPointerDown stopPropagation 避免触发拖动
 */

interface Props {
  material: Material;
  displayName?: string;
  index: number;
  isDark: boolean;
  draggable?: boolean;
  removable?: boolean;
  excludeable?: boolean;
  onRemove?: () => void;
  onExclude?: () => void;
  size?: number;
  cursor?: React.CSSProperties['cursor'];
  sortScope?: string;
  isSorting?: boolean;
  isSortOver?: boolean;
  onSortPointerDown?: (event: PointerEvent<HTMLDivElement>) => void;
  /** 视频节点紧凑参考图：仅展示素材与右下角序号 */
  compactReference?: boolean;
  /** 在素材缩略图上显示音频播放按钮 */
  audioPlayable?: boolean;
  videoPlayable?: boolean;
  onMaterialMouseDown?: (event: MouseEvent<HTMLDivElement>) => void;
}

const MaterialThumbnail = ({
  material,
  displayName = material.label || material.url,
  index,
  isDark,
  draggable = true,
  removable = false,
  excludeable = false,
  onRemove,
  onExclude,
  size = 56,
  cursor,
  sortScope,
  isSorting = false,
  isSortOver = false,
  onSortPointerDown,
  compactReference = false,
  audioPlayable = false,
  videoPlayable = false,
  onMaterialMouseDown,
}: Props) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [audioPlaying, setAudioPlaying] = useState(false);
  const stopFlowPointer = (event: PointerEvent<HTMLDivElement>) => {
    if (onSortPointerDown) {
      onSortPointerDown(event);
      return;
    }
    event.stopPropagation();
  };
  const stopFlowMouse = (event: MouseEvent<HTMLDivElement>) => {
    onMaterialMouseDown?.(event);
    event.stopPropagation();
  };
  const preventNativeImageDrag = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
  };
  const noNativeDragStyle = {
    userSelect: 'none',
    WebkitUserSelect: 'none',
    WebkitUserDrag: 'none',
  } as unknown as React.CSSProperties;
  const title = material.rhNodeId
    ? `${displayName}\nRH#${material.rhNodeId}`
    : `${displayName}${material.xixiReferenceUrl ? '\nxixiapi 已绑定公网 URL' : ''}`;

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
    };
  }, []);

  const toggleAudioPlayback = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      try {
        await audio.play();
        setAudioPlaying(true);
      } catch {
        setAudioPlaying(false);
      }
      return;
    }
    audio.pause();
    setAudioPlaying(false);
  };

  const wrapStyle: React.CSSProperties = {
    opacity: isSorting ? 0.58 : 1,
    width: size,
    height: size,
    cursor: cursor || (isSorting ? 'grabbing' : draggable ? 'grab' : 'default'),
    touchAction: 'none',
    ...noNativeDragStyle,
    position: 'relative',
    overflow: 'hidden',
    flex: '0 0 auto',
    outline: isSortOver ? '2px solid var(--t8-accent, #22c55e)' : 'none',
    outlineOffset: 2,
    transition: 'opacity 120ms ease, outline-color 120ms ease',
    borderRadius: 6, border: `1px solid ${isDark ? 'rgba(255,255,255,.18)' : 'rgba(0,0,0,.12)'}`,
  };

  const cornerCommon: React.CSSProperties = {
    position: 'absolute',
    fontSize: 9,
    fontWeight: 700,
    lineHeight: 1,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 14,
    height: 14,
    pointerEvents: 'none',
  };

  return (
    <div
      style={wrapStyle}
      className="nodrag nopan group/material-thumb"
      data-material-preview-section={sortScope || undefined}
      data-material-preview-thumb-id={sortScope ? material.id : undefined}
      onPointerDownCapture={stopFlowPointer}
      onMouseDown={stopFlowMouse}
      onDragStart={preventNativeImageDrag}
      title={title}
    >
      {/* 内容主体 */}
      {material.kind === 'image' ? (
        <>
        <SmartImage
          src={material.url}
          alt={material.label || ''}
          draggable={false}
          thumbSize={Math.max(160, size * 3)}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            display: 'block',
            pointerEvents: 'none',
            ...noNativeDragStyle,
          }}
        />
        <ImageHoverPreview
          src={material.url}
          alt={material.label || ''}
          iconSize={10}
          buttonClassName="absolute left-0.5 bottom-0.5 z-20 h-4 w-4 min-w-4 rounded-sm p-0 opacity-0 transition group-hover/material-thumb:opacity-100 focus:opacity-100"
        />
        </>
      ) : material.kind === 'video' ? (
        videoPlayable ? <LoopingVideo src={material.url} className="h-full w-full object-cover" /> : (
          <div style={{ width: '100%', height: '100%', background: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <VideoIcon size={20} color="#cbd5e1" />
          </div>
        )
      ) : material.kind === 'audio' ? (
        <>
          {audioPlayable && (
            <audio
              ref={audioRef}
              src={material.url}
              preload="metadata"
              onPlay={() => setAudioPlaying(true)}
              onPause={() => setAudioPlaying(false)}
              onEnded={() => setAudioPlaying(false)}
            />
          )}
          <div style={{
            width: '100%', height: '100%',
            background: isDark ? 'rgba(20,184,166,.18)' : 'rgba(20,184,166,.12)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <Music size={20} color={isDark ? '#5eead4' : '#0d9488'} />
          </div>
          {audioPlayable && (
            <button
              type="button"
              className="nodrag nopan"
              onPointerDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                void toggleAudioPlayback();
              }}
              title={audioPlaying ? '暂停音频' : '播放音频'}
              aria-label={audioPlaying ? '暂停音频' : '播放音频'}
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                border: 'none',
                background: audioPlaying ? 'rgba(13,148,136,.32)' : 'rgba(15,23,42,.08)',
                color: isDark ? '#f0fdfa' : '#0f766e',
                cursor: 'pointer',
              }}
            >
              {audioPlaying ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
            </button>
          )}
        </>
      ) : (
        <div style={{
          width: '100%', height: '100%',
          padding: '4px 4px',
          fontSize: 9, lineHeight: 1.25,
          display: 'flex', alignItems: 'flex-start',
          background: isDark ? 'rgba(99,102,241,.14)' : 'rgba(99,102,241,.10)',
          color: isDark ? 'rgba(255,255,255,.85)' : 'rgba(0,0,0,.78)',
          overflow: 'hidden',
        }}>
          <FileText size={9} style={{ marginRight: 2, flexShrink: 0, marginTop: 1 }} />
          <span style={{
            display: '-webkit-box',
            WebkitLineClamp: 4,
            WebkitBoxOrient: 'vertical',
            overflow: 'hidden',
            wordBreak: 'break-all',
          }}>
            {material.label || material.url}
          </span>
        </div>
      )}

      {/* 序号角标 */}
      <div
        style={{
          ...cornerCommon,
          ...(compactReference ? { bottom: 2, right: 2 } : { top: 0, left: 0 }),
          padding: '0 3px',
          borderRadius: compactReference ? 999 : 0,
          background: compactReference ? 'rgba(15,23,42,.88)' : 'rgba(0,0,0,.6)',
          color: '#fff',
        }}
      >
        {index + 1}
      </div>

      {/* 来源角标 - 右上 */}
      {!compactReference && <div
        style={{
          ...cornerCommon,
          top: 0,
          right: 0,
          width: 14,
          background: material.origin === 'local'
            ? 'rgba(0,0,0,.6)'
            : 'rgba(20,184,166,.85)',
          color: '#fff',
        }}
      >
        {material.origin === 'local' ? <Pin size={8} /> : <Link2 size={8} />}
      </div>}

      {!compactReference && material.kind === 'text' && material.rhNodeId && (
        <div
          style={{
            ...cornerCommon,
            bottom: 0,
            left: 0,
            height: 13,
            padding: '0 3px',
            minWidth: 26,
            fontSize: 8,
            background: 'rgba(14,165,233,.88)',
            color: '#fff',
          }}
        >
          RH#{material.rhNodeId}
        </div>
      )}

      {!compactReference && material.kind !== 'text' && material.xixiReferenceUrl && (
        <div
          style={{
            ...cornerCommon,
            bottom: 0,
            left: 0,
            height: 13,
            padding: '0 3px',
            minWidth: 22,
            fontSize: 8,
            background: 'rgba(16,185,129,.9)',
            color: '#fff',
          }}
          title="xixiapi 已绑定公网 URL"
        >
          URL
        </div>
      )}

      {/* 删除 / 排除按钮 - 右下 */}
      {((removable && onRemove) || (excludeable && onExclude)) && (
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            if (removable && onRemove) onRemove();
            else if (excludeable && onExclude) onExclude();
          }}
          style={{
            position: 'absolute',
            ...(compactReference ? { top: 1, right: 1 } : { bottom: 0, right: 0 }),
            width: 14,
            height: 14,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(239,68,68,.92)',
            color: '#fff',
            border: 'none',
            cursor: 'pointer',
            borderRadius: compactReference ? 999 : 0,
            opacity: 1,
            transition: 'opacity 120ms ease',
          }}
          title={removable ? '移除本地素材' : '从本节点排除此上游素材'}
        >
          <X size={9} />
        </button>
      )}
    </div>
  );
};

export default memo(MaterialThumbnail);
