import { memo, useMemo } from 'react';
import {
  Image as ImageIcon,
  Video as VideoIcon,
  Music,
  Type as TypeIcon,
  Plus,
  Layers,
} from 'lucide-react';
import MaterialThumbnail from './MaterialThumbnail';
import type { Material } from './useUpstreamMaterials';
import { imageMaterialName } from './mediaMentions';
import { useMaterialSort } from './useMaterialSort';

/**
 * MaterialPreviewSection - 上游素材聚合预览区
 *
 * 职责:
 *   1. 分组渲染 (text / image / video / audio) 上游聚合素材 + 本地上传素材
 *   2. pointer 跨类型自由排序, onReorder 回调输出新 order 数组 (写到 data.materialOrder)
 *   3. 始终展开显示 (取消折叠功能, 头条仅作为分组标识 + 数量徽章)
 *   4. 双主题适配 (科技风 dark / 像素风 pixel-light), 通过 isDark + isPixel props 切换
 *
 * 调用方:
 *   - ImageNode (主战场, 含本地上传 + 多张参考图)
 *   - 后续 VideoNode / SeedanceNode / AudioNode / LLMNode / RunningHubNode 复用
 *
 * 与 xyflow 的协同:
 *   - 顶层 onMouseDown stopPropagation 防止触发节点拖动
 *   - 内部缩略加 className="nodrag"，并在 pointer 捕获阶段拦截 ReactFlow 节点拖动
 */

interface UploadAction {
  onClick: () => void;
  title?: string;
  remaining?: number;
}

interface Props {
  texts?: Material[];
  images?: Material[];
  videos?: Material[];
  audios?: Material[];
  /** 当前显示顺序 (data.materialOrder) */
  order: string[];
  /** 用户拖动后, 输出新 order */
  onReorder: (newOrder: string[]) => void;
  /** 仅 origin='local' 的素材会显示删除按钮, 点击触发本回调 */
  onRemoveLocal?: (m: Material) => void;
  /** 排除上游素材；连线不再承载其他素材时同步断开。 */
  onExcludeUpstream?: (m: Material) => void;
  /** 当前节点已排除但仍存在的上游素材数量 */
  excludedCount?: number;
  /** 一键恢复当前节点排除的上游素材 */
  onRestoreExcluded?: () => void;
  /** 节点是否被 selected (兼容保留, 已不再用于折叠逻辑) */
  selected?: boolean;
  isDark: boolean;
  isPixel?: boolean;
  /** 显示的分组及顺序, 默认 ['text','image','video','audio'] */
  groups?: ReadonlyArray<'text' | 'image' | 'video' | 'audio'>;
  /** 在 image 分组末尾追加 [+] 上传按钮 (仅 ImageNode 等需要本地上传的节点用) */
  imageUploadAction?: UploadAction;
  actions?: React.ReactNode;
  /** 追加在参考图缩略图和上传按钮之后的内容。 */
  imageRowEnd?: React.ReactNode;
  /** 自定义头部标题, 默认「上游素材」 */
  title?: string;
  /** 仅显示素材内容时隐藏分组标题栏。 */
  showHeader?: boolean;
  className?: string;
  /** 九宫格式参考图预览：每行最多 9 个，序号位于缩略图右下角。 */
  compactReferenceGrid?: boolean;
  /** 在参考图缩略图下显示素材名。 */
  showImageNames?: boolean;
  /** 允许上游音频在缩略图中直接播放。 */
  audioPlayable?: boolean;
  localVideoPlayable?: boolean;
  onLocalMaterialMouseDown?: (event: React.MouseEvent<HTMLDivElement>, material: Material) => void;
}

const ICON_MAP = {
  text: TypeIcon,
  image: ImageIcon,
  video: VideoIcon,
  audio: Music,
};
const LABEL_MAP = {
  text: '文本',
  image: '图像',
  video: '视频',
  audio: '音频',
};

const COMPACT_PREVIEW_THRESHOLD = 12;
const COMPACT_PREVIEW_PER_GROUP = 6;

const MaterialPreviewSection = ({
  texts = [],
  images = [],
  videos = [],
  audios = [],
  order,
  onReorder,
  onRemoveLocal,
  onExcludeUpstream,
  excludedCount = 0,
  onRestoreExcluded,
  selected = false,
  isDark,
  groups = ['text', 'image', 'video', 'audio'],
  imageUploadAction,
  actions,
  imageRowEnd,
  title = '上游素材',
  showHeader = true,
  className = '',
  compactReferenceGrid = false,
  showImageNames = compactReferenceGrid,
  audioPlayable = false,
  localVideoPlayable = false,
  onLocalMaterialMouseDown,
}: Props) => {
  const total = texts.length + images.length + videos.length + audios.length;
  const compactPreview = !selected && total > COMPACT_PREVIEW_THRESHOLD;
  const allItems = useMemo(() => {
    const m: Record<string, Material[]> = {
      text: texts,
      image: images,
      video: videos,
      audio: audios,
    };
    return groups.flatMap((g) => m[g] || []);
  }, [groups, texts, images, videos, audios]);

  const { sortScope, sortDrag, beginSortDrag } = useMaterialSort(allItems, onReorder);

  const mediaNumberById = useMemo(() => {
    const numbers = new Map<string, number>();
    let number = 0;
    for (const material of allItems) {
      if (material.kind === 'image' || material.kind === 'video' || material.kind === 'audio') {
        number += 1;
        numbers.set(material.id, number);
      }
    }
    return numbers;
  }, [allItems]);

  // 有添加入口时，空节点也要显示素材区。
  if (total === 0 && !imageUploadAction && !actions && !imageRowEnd && excludedCount <= 0) return null;

  // ============== 主题样式 ==============
  const headerStyle: React.CSSProperties = {
        background: isDark ? 'rgba(20,184,166,.20)' : 'rgba(20,184,166,.15)',
        color: isDark ? '#5eead4' : '#0d9488',
        border: `1px solid ${isDark ? 'rgba(94,234,212,.35)' : 'rgba(13,148,136,.35)'}`,
        borderRadius: 6,
        padding: '4px 8px',
        fontWeight: 600,
        fontSize: 11,
      };
  const headerCountStyle: React.CSSProperties = {
        background: isDark ? 'rgba(0,0,0,.3)' : 'rgba(255,255,255,.6)',
        borderRadius: 4,
        padding: '0 5px',
        fontSize: 10,
        lineHeight: '14px',
      };
  const restoreStyle: React.CSSProperties = {
        background: isDark ? 'rgba(255,255,255,.08)' : 'rgba(255,255,255,.7)',
        border: `1px solid ${isDark ? 'rgba(255,255,255,.18)' : 'rgba(0,0,0,.12)'}`,
        borderRadius: 4,
        color: isDark ? 'rgba(255,255,255,.78)' : 'rgba(0,0,0,.7)',
        padding: '1px 6px',
        fontSize: 10,
        cursor: 'pointer',
      };

  const groupLabelStyle: React.CSSProperties = { color: isDark ? 'rgba(255,255,255,.55)' : 'rgba(0,0,0,.55)', fontSize: 10 };

  const uploadBtnStyle: React.CSSProperties = {
        width: 56,
        height: 56,
        background: isDark ? 'rgba(255,255,255,.04)' : 'rgba(0,0,0,.04)',
        border: `2px dashed ${isDark ? 'rgba(255,255,255,.20)' : 'rgba(0,0,0,.20)'}`,
        borderRadius: 6,
        color: isDark ? 'rgba(255,255,255,.45)' : 'rgba(0,0,0,.45)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        flexShrink: 0,
      };

  const hiddenCountStyle: React.CSSProperties = {
        width: 56,
        height: 56,
        borderRadius: 6,
        border: `1px dashed ${isDark ? 'rgba(255,255,255,.18)' : 'rgba(0,0,0,.14)'}`,
        background: isDark ? 'rgba(255,255,255,.035)' : 'rgba(0,0,0,.035)',
        color: isDark ? 'rgba(255,255,255,.52)' : 'rgba(0,0,0,.52)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: 12,
        fontWeight: 700,
        flexShrink: 0,
      };

  return (
    <div
      className={`space-y-1.5 ${className}`}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {/* ============== 标题头 (仅作为分组标识 + 数量徽章, 不再可折叠) ============== */}
      {showHeader && (
        <div
          className="t8-material-preview-header w-full flex items-center gap-1.5 select-none"
          style={headerStyle}
        >
          <Layers size={12} />
          <span style={{ flex: 1, textAlign: 'left' }}>{title}</span>
          {excludedCount > 0 && onRestoreExcluded && (
            <button
              type="button"
              className="nodrag nopan"
              style={restoreStyle}
              title="恢复当前节点排除的上游素材"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onRestoreExcluded();
              }}
            >
              恢复{excludedCount}
            </button>
          )}
          <span className="t8-material-preview-count" style={headerCountStyle}>{total}</span>
        </div>
      )}
      {actions ? <div className="flex flex-wrap items-center gap-1.5">{actions}</div> : null}

      {/* ============== 内容区 - 分组 + pointer 排序 (始终展开) ============== */}
      {total > 0 || imageUploadAction || imageRowEnd ? (
        <>
          {groups.map((g) => {
            const list =
              g === 'text' ? texts : g === 'image' ? images : g === 'video' ? videos : audios;
            const showUpload = g === 'image' && imageUploadAction;
            const rowEnd = g === 'image' ? imageRowEnd : null;
            if (!list.length && !showUpload && !rowEnd) return null;
            const visibleList = compactPreview ? list.slice(0, COMPACT_PREVIEW_PER_GROUP) : list;
            const hiddenCount = list.length - visibleList.length;
            const thumbnailSize = rowEnd ? 48 : 56;
            const Ic = ICON_MAP[g];
            return (
              <div key={g} className="space-y-1">
                <div className="t8-material-preview-group-label flex items-center gap-1" style={groupLabelStyle}>
                  <Ic size={10} />
                  <span>
                    {LABEL_MAP[g]} ({list.length}
                    {showUpload && imageUploadAction?.remaining != null
                      ? `/${list.length + imageUploadAction.remaining}`
                      : ''}
                    )
                  </span>
                </div>
                <div className={rowEnd ? 'flex flex-wrap items-start gap-3' : compactReferenceGrid ? 'grid grid-cols-9 gap-1' : 'flex flex-wrap gap-1.5'}>
                  {visibleList.map((m, i) => {
                    const name = showImageNames && m.kind === 'image' ? imageMaterialName(m) : undefined;
                    const thumbnail = (
                      <MaterialThumbnail
                        key={m.id}
                        material={m}
                        displayName={name}
                        // 图像、视频、音频共用连续序号，文本不占号，与提示词里的稳定引用一致。
                        index={(mediaNumberById.get(m.id) ?? i + 1) - 1}
                        isDark={isDark}
                        draggable
                        sortScope={sortScope}
                        isSorting={sortDrag?.activeId === m.id && !!sortDrag.moved}
                        isSortOver={!!sortDrag?.moved && sortDrag.overId === m.id && sortDrag.activeId !== m.id}
                        onSortPointerDown={(event) => beginSortDrag(event, m.id)}
                        removable={m.origin === 'local'}
                        onRemove={onRemoveLocal ? () => onRemoveLocal(m) : undefined}
                        excludeable={m.origin === 'upstream' && !!onExcludeUpstream}
                        onExclude={onExcludeUpstream ? () => onExcludeUpstream(m) : undefined}
                        size={thumbnailSize}
                        compactReference={compactReferenceGrid}
                        audioPlayable={audioPlayable && m.kind === 'audio'}
                        videoPlayable={localVideoPlayable && m.origin === 'local' && m.kind === 'video'}
                        onMaterialMouseDown={m.origin === 'local' && onLocalMaterialMouseDown
                          ? (event) => onLocalMaterialMouseDown(event, m) : undefined}
                      />
                    );
                    if (!name) return thumbnail;
                    return (
                      <div key={m.id} className="min-w-0" style={{ width: thumbnailSize }}>
                        {thumbnail}
                        <div
                          className="nodrag nopan mt-0.5 cursor-grab touch-none select-none truncate text-center text-[10px] leading-[14px] text-[var(--t8-text-main)]"
                          data-material-preview-section={sortScope}
                          data-material-preview-thumb-id={m.id}
                          onPointerDownCapture={(event) => beginSortDrag(event, m.id)}
                          title={name}
                        >
                          {name}
                        </div>
                      </div>
                    );
                  })}
                  {hiddenCount > 0 && (
                    <div
                      className="t8-material-preview-hidden-count"
                      style={hiddenCountStyle}
                      title="选中节点后显示全部素材"
                    >
                      +{hiddenCount}
                    </div>
                  )}
                  {showUpload && imageUploadAction && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        imageUploadAction.onClick();
                      }}
                      onPointerDown={(e) => e.stopPropagation()}
                      className="t8-material-preview-upload nodrag"
                      style={uploadBtnStyle}
                      title={imageUploadAction.title || '上传本地素材'}
                    >
                      <Plus size={16} />
                    </button>
                  )}
                  {rowEnd}
                </div>
              </div>
            );
          })}
        </>
      ) : null}
    </div>
  );
};

export default memo(MaterialPreviewSection);
