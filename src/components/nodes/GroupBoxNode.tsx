import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { useReactFlow, useNodes, Handle, NodeToolbar, Position, type NodeProps, type Node } from '@xyflow/react';
import { Play, Ungroup, ChevronDown, LayoutGrid } from 'lucide-react';
import { useThemeStore } from '../../stores/theme';
import { resolveThemeTemplate } from '../../theme/defaultTemplates';
import { useGroupBusStore, GROUP_COLORS, DEFAULT_GROUP_NAME } from '../../stores/groupBus';

// 文件名后缀识别(与 OutputNode 一致): 剑中低代价修正「上游用 imageUrl 装视频/音频」兑底
const isVideoUrl = (u: string) => /\.(mp4|webm|mov|m4v|mkv)(\?|$)/i.test(u);
const isAudioUrl = (u: string) => /\.(mp3|wav|ogg|m4a|flac)(\?|$)/i.test(u);
export interface GroupBoxData {
  name: string;
  color: string;
  memberIds: string[];
  width: number;
  height: number;
  boundsMode?: 'tight-v2';
}

const HEADER_H = 40;
const LEGACY_DEFAULT_GROUP_NAME = 'My favourite girl is Go Younjung';
const INTERNAL_NODE_IDS = new Set(['__bulk_phantom__', '__sel_connector__']);

function isInternalCanvasNode(node: Node): boolean {
  const nodeId = String(node?.id || '');
  return !nodeId || INTERNAL_NODE_IDS.has(nodeId) || nodeId.startsWith('_alt-ph-') || node.type === 'bulkPhantom' || node.type === 'selectionConnector';
}

/**
 * GroupBoxNode —— 节点组(打组容器)
 * - 半透明圆角矩形,头部标题栏可拖动 + 双击改名; 选中时上方浮出工具栏(颜色/排版/整组执行/解组)
 * - 双主题适配: 科技风(深浅) / 像素糖果风
 * - zIndex 通过节点配置压在普通节点之下
 * - 拖动该节点时由 Canvas.onNodeDrag 联动 memberIds 节点位置
 */
const GroupBoxNode = ({ id, data, selected }: NodeProps) => {
  const d = data as unknown as GroupBoxData;
  const rawName = d?.name ?? DEFAULT_GROUP_NAME;
  const name = rawName === LEGACY_DEFAULT_GROUP_NAME ? DEFAULT_GROUP_NAME : rawName;
  const color = d?.color ?? GROUP_COLORS[0];
  const width = d?.width ?? 320;
  const height = d?.height ?? 200;

  const { theme, style, templateId, customTemplates } = useThemeStore();
  const currentTemplate = useMemo(
    () => resolveThemeTemplate(templateId, customTemplates),
    [templateId, customTemplates],
  );
  const visualStyle = currentTemplate.visuals?.style || style;
  const isDark = theme === 'dark';

  const { setNodes, getNodes, getZoom } = useReactFlow();
  const requestExecute = useGroupBusStore((s) => s.requestExecute);
  const requestDelete = useGroupBusStore((s) => s.requestDelete);
  const requestAlign = useGroupBusStore((s) => s.requestAlign);

  const allNodes = useNodes();
  // 实时几何成员计算 + 组内输出聚合。
  // 原先分成两个 useMemo, allNodes 变化时会遍历两次;这里合并成一次遍历,降低大画布拖动成本。
  type Collected = { texts: string[]; images: string[]; videos: string[]; audios: string[] };
  const groupSnapshot = useMemo<{ liveMemberIds: string[]; collected: Collected }>(() => {
    const out: Collected = { texts: [], images: [], videos: [], audios: [] };
    const self = allNodes.find((n) => n.id === id);
    if (!self) return { liveMemberIds: [], collected: out };

    const gx = self.position.x;
    const gy = self.position.y;
    const gw =
      (self.data as any)?.width ||
      (self as any).width ||
      (self as any).measured?.width ||
      width;
    const gh =
      (self.data as any)?.height ||
      (self as any).height ||
      (self as any).measured?.height ||
      height;

    const ids: string[] = [];
    const pushUnique = (arr: string[], v: any) => {
      if (typeof v !== 'string') return;
      const s = v.trim();
      if (!s) return;
      if (arr.indexOf(s) === -1) arr.push(s);
    };

    for (const n of allNodes as Node[]) {
      if (n.id === id) continue;
      if ((n as any).hidden) continue;
      if (isInternalCanvasNode(n)) continue;
      if (n.type === 'groupBox') continue; // 不嵌套组
      const nw = (n as any).width || (n as any).measured?.width || 200;
      const nh = (n as any).height || (n as any).measured?.height || 100;
      const cx = n.position.x + nw / 2;
      const cy = n.position.y + nh / 2;
      if (cx < gx || cx > gx + gw || cy < gy || cy > gy + gh) continue;

      ids.push(n.id);
      const ud: any = n.data || {};
      // 文本
      pushUnique(out.texts, ud.outputText);
      pushUnique(out.texts, ud.reply);
      pushUnique(out.texts, ud.prompt);
      pushUnique(out.texts, ud.text);
      // 图像 - 单
      pushUnique(out.images, ud.imageUrl);
      // 图像 - 多
      for (const f of ['imageUrls', 'urls', 'generatedImages']) {
        const v = ud[f];
        if (Array.isArray(v)) v.forEach((u: any) => pushUnique(out.images, u));
      }
      // 视频 / 音频
      pushUnique(out.videos, ud.videoUrl);
      pushUnique(out.audios, ud.audioUrl);
      // 上游误用 imageUrl 承载视频/音频时补偿
      pushUnique(out.videos, ud.outputVideoUrl || ud.video);
      pushUnique(out.audios, ud.outputAudioUrl || ud.audio);
    }

    // 后缀净化: image 里装了视频/音频 → 调整到对应桶
    out.images = out.images.filter((u) => {
      if (isVideoUrl(u)) { if (out.videos.indexOf(u) === -1) out.videos.push(u); return false; }
      if (isAudioUrl(u)) { if (out.audios.indexOf(u) === -1) out.audios.push(u); return false; }
      return true;
    });
    return { liveMemberIds: ids, collected: out };
  }, [allNodes, id, width, height]);

  const liveMemberIds = groupSnapshot.liveMemberIds;
  const collected = groupSnapshot.collected;
  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState(name);
  const [showColorPicker, setShowColorPicker] = useState(false);
  const [showLayoutMenu, setShowLayoutMenu] = useState(false);
  const [hoverCorner, setHoverCorner] = useState<
    'tl' | 'tr' | 'bl' | 'br' | null
  >(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const aggregateText = collected.texts.join('\n\n──────\n\n');

  // 透传到自身 data 供下游节点读取 (与 OutputNode 同样手式 cur/next 比较防循环)
  useEffect(() => {
    const next: any = {
      prompt: aggregateText,
      text: aggregateText,
      reply: aggregateText,
      imageUrl: collected.images[0] || '',
      imageUrls: collected.images.slice(),
      urls: collected.images.slice(),
      videoUrl: collected.videos[0] || '',
      audioUrl: collected.audios[0] || '',
    };
    const cur: any = {
      prompt: (d as any).prompt || '',
      text: (d as any).text || '',
      reply: (d as any).reply || '',
      imageUrl: (d as any).imageUrl || '',
      imageUrls: Array.isArray((d as any).imageUrls) ? (d as any).imageUrls : [],
      urls: Array.isArray((d as any).urls) ? (d as any).urls : [],
      videoUrl: (d as any).videoUrl || '',
      audioUrl: (d as any).audioUrl || '',
    };
    const changed =
      cur.prompt !== next.prompt ||
      cur.text !== next.text ||
      cur.reply !== next.reply ||
      cur.imageUrl !== next.imageUrl ||
      cur.videoUrl !== next.videoUrl ||
      cur.audioUrl !== next.audioUrl ||
      JSON.stringify(cur.imageUrls) !== JSON.stringify(next.imageUrls) ||
      JSON.stringify(cur.urls) !== JSON.stringify(next.urls);
    if (changed) updateData(next as Partial<GroupBoxData>);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aggregateText, collected]);

  // 同步 liveMemberIds 回写 data.memberIds, 供 Canvas.onConnect 等外部逻辑读到「实时成员集」
  // (节点拖入/拖出组后会随之更新)
  useEffect(() => {
    const prev: string[] = Array.isArray((d as any).memberIds) ? (d as any).memberIds : [];
    if (
      prev.length !== liveMemberIds.length ||
      prev.some((pid, i) => pid !== liveMemberIds[i])
    ) {
      updateData({ memberIds: liveMemberIds });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveMemberIds]);

  useEffect(() => {
    if (selected) return;
    setShowColorPicker(false);
    setShowLayoutMenu(false);
  }, [selected]);

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  const updateData = useCallback(
    (patch: Partial<GroupBoxData>) => {
      setNodes((nds) =>
        nds.map((n) =>
          n.id === id ? { ...n, data: { ...(n.data as object), ...patch } } : n
        )
      );
    },
    [id, setNodes]
  );

  const saveName = useCallback(() => {
    const v = editValue.trim();
    if (v && v !== name) updateData({ name: v });
    else setEditValue(name);
    setIsEditing(false);
  }, [editValue, name, updateData]);

  // 4 角缩放: 鼠标按下后监听全局 mousemove/mouseup实时改 width/height
  // 左/上角拖动需同步调 position；dx/dy / zoom 进行画布坐标换算
  const startResize = useCallback(
    (corner: 'tl' | 'tr' | 'bl' | 'br') => (e: React.MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
      const startX = e.clientX;
      const startY = e.clientY;
      const startW = width;
      const startH = height;
      const cur = getNodes().find((n) => n.id === id);
      if (!cur) return;
      const startPosX = cur.position.x;
      const startPosY = cur.position.y;
      const zoom = getZoom() || 1;
      const MIN_W = 160;
      const MIN_H = 100;

      const onMove = (ev: MouseEvent) => {
        const dx = (ev.clientX - startX) / zoom;
        const dy = (ev.clientY - startY) / zoom;
        let newW = startW;
        let newH = startH;
        let newX = startPosX;
        let newY = startPosY;

        if (corner === 'br') {
          newW = startW + dx;
          newH = startH + dy;
        } else if (corner === 'bl') {
          newW = startW - dx;
          newH = startH + dy;
          newX = startPosX + dx;
        } else if (corner === 'tr') {
          newW = startW + dx;
          newH = startH - dy;
          newY = startPosY + dy;
        } else if (corner === 'tl') {
          newW = startW - dx;
          newH = startH - dy;
          newX = startPosX + dx;
          newY = startPosY + dy;
        }

        // 最小尺寸保护 (需同步修正 position，避免拖过小后反向跳动)
        if (newW < MIN_W) {
          if (corner === 'bl' || corner === 'tl') {
            newX = startPosX + (startW - MIN_W);
          }
          newW = MIN_W;
        }
        if (newH < MIN_H) {
          if (corner === 'tl' || corner === 'tr') {
            newY = startPosY + (startH - MIN_H);
          }
          newH = MIN_H;
        }

        setNodes((nds) =>
          nds.map((n) =>
            n.id === id
              ? {
                  ...n,
                  position: { x: newX, y: newY },
                  data: {
                    ...(n.data as object),
                    width: newW,
                    height: newH,
                  },
                }
              : n
          )
        );
      };

      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [id, width, height, getNodes, getZoom, setNodes]
  );

  // 主题派生颜色
  const headerBg = isDark
      ? 'rgba(26,26,30,0.78)'
      : 'rgba(246,246,248,0.82)';
  // 半透明底色: 15% alpha (科技风透明度正好)
  // (节点本身 zIndex 在 groupBox 之上，groupBox zIndex=-1000 + elevateNodesOnSelect=false 保证不被遮挡)
  const bodyBg = `${color}4D`; // 30% alpha
  const borderColor = selected ? '#3B82F6' : color;
  const textColor = isDark ? '#fafafa' : '#18181b';
  const subTextColor = isDark
      ? 'rgba(255,255,255,0.5)'
      : 'rgba(0,0,0,0.5)';
  const btnHoverBg = isDark
      ? 'rgba(255,255,255,0.16)'
      : 'rgba(0,0,0,0.1)';

  const toolBtnStyle: React.CSSProperties = {
    height: 28,
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '0 10px',
    background: 'transparent',
    border: 'none',
    borderRadius: 8,
    cursor: 'pointer',
    color: textColor,
    fontSize: 12,
    fontWeight: 600,
    flexShrink: 0,
    whiteSpace: 'nowrap',
  };
  const toolBtnHoverProps = {
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => {
      e.currentTarget.style.background = btnHoverBg;
    },
    onMouseLeave: (e: React.MouseEvent<HTMLElement>) => {
      e.currentTarget.style.background = 'transparent';
    },
  };
  const toolDividerStyle: React.CSSProperties = {
    width: 1,
    height: 18,
    flexShrink: 0,
    margin: '0 2px',
    background: isDark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.1)',
  };
  const outerStyle = {
        width,
        height,
        boxSizing: 'border-box',
        background: bodyBg,
        '--t8-group-bg': bodyBg,
        '--t8-group-border': borderColor,
        border: `2px solid ${borderColor}`,
        borderRadius: 16,
        boxShadow: selected
          ? `0 0 0 2px ${borderColor}33, 0 8px 32px rgba(0,0,0,0.18)`
          : `0 4px 18px rgba(0,0,0,0.14)`,
        position: 'relative',
        overflow: 'visible',
        backdropFilter: 'blur(12px) saturate(1.2)',
        WebkitBackdropFilter: 'blur(12px) saturate(1.2)',
        pointerEvents: 'none',
      } as React.CSSProperties;

  return (
    <div
      className="t8-group-box"
      data-theme-visual={visualStyle}
      data-selected={selected ? 'true' : 'false'}
      style={outerStyle}
    >
      {/* === 右侧 source Handle: 聚合组内所有节点输出一次性向组外传出 === */}
      {/*  - 主题适配: 科技风使用组颜色圆形, 像素风使用方形+黑边+硬阴影  */}
      {/*  - title 提示实时聚合数量, 让用户一眼看到能传出多少资源 */}
      <Handle
        type="source"
        position={Position.Right}
        id="group-out"
        isConnectableStart={true}
        isConnectableEnd={false}
        className="t8-group-box__handle"
        style={{
          background: color,
          width: 14,
          height: 14,
          minWidth: 14,
          minHeight: 14,
          top: '50%',
          right: -7,
          transform: 'translateY(-50%)',
          borderRadius: '50%',
          border: `2px solid #FFFFFF`,
          boxShadow: `0 0 0 2px ${color}55, 0 1px 4px rgba(0,0,0,0.3)`,
          zIndex: 12,
          pointerEvents: 'all',
        }}
        title={`组输出: ${collected.texts.length}文本 / ${collected.images.length}图 / ${collected.videos.length}视频 / ${collected.audios.length}音频`}
      />
      {/* 选中时浮出的组工具栏(仿 libtv): 颜色 / 排版 / 整组执行 / 解组 */}
      <NodeToolbar
        isVisible={selected && !isEditing}
        position={Position.Top}
        offset={HEADER_H + 10}
        style={{ zIndex: 1000 }}
      >
        <div
          className="nodrag nopan t8-group-box__toolbar"
          data-canvas-floating-ui="group-toolbar"
          onMouseDown={(e) => e.stopPropagation()}
          onDoubleClickCapture={(e) => e.stopPropagation()}
          onContextMenuCapture={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          style={{
            position: 'relative',
            height: 44,
            boxSizing: 'border-box',
            display: 'flex',
            alignItems: 'center',
            gap: 2,
            padding: '0 8px',
            background: isDark ? 'rgba(28,28,32,0.96)' : 'rgba(255,255,255,0.98)',
            border: `1px solid ${isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)'}`,
            borderRadius: 12,
            boxShadow: '0 8px 28px rgba(0,0,0,0.32)',
            color: textColor,
            pointerEvents: 'all',
          }}
        >
          <button
            className="nodrag t8-group-box__button"
            onClick={(e) => {
              e.stopPropagation();
              setShowLayoutMenu(false);
              setShowColorPicker((v) => !v);
            }}
            title="组颜色"
            style={{ ...toolBtnStyle, padding: '0 6px' }}
            {...toolBtnHoverProps}
          >
            <span
              style={{
                width: 18,
                height: 18,
                borderRadius: '50%',
                background: color,
                boxShadow: `0 0 0 2px ${color}40`,
              }}
            />
          </button>
          <button
            className="nodrag t8-group-box__button"
            onClick={(e) => {
              e.stopPropagation();
              setShowColorPicker(false);
              setShowLayoutMenu((v) => !v);
            }}
            title="排版"
            style={{ ...toolBtnStyle, gap: 2, padding: '0 6px', color: subTextColor }}
            {...toolBtnHoverProps}
          >
            <LayoutGrid size={15} />
            <ChevronDown size={12} />
          </button>
          <span style={toolDividerStyle} />
          <button
            className="nodrag t8-group-box__button t8-group-box__button--run"
            onClick={(e) => {
              e.stopPropagation();
              requestExecute(id, liveMemberIds);
            }}
            title="执行组内所有节点"
            style={toolBtnStyle}
            {...toolBtnHoverProps}
          >
            <Play size={14} />
            整组执行
          </button>
          <button
            className="nodrag t8-group-box__button"
            onClick={(e) => {
              e.stopPropagation();
              requestDelete(id);
            }}
            title="解散组(成员节点保留)"
            style={toolBtnStyle}
            {...toolBtnHoverProps}
          >
            <Ungroup size={14} />
            解组
          </button>

          {showColorPicker && (
            <div
              className="nodrag"
              onClick={(e) => e.stopPropagation()}
              style={{
                position: 'absolute',
                left: 0,
                top: 'calc(100% + 6px)',
                padding: 8,
                background: isDark ? 'rgba(28,28,32,0.98)' : 'rgba(255,255,255,0.98)',
                border: `1px solid ${isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.1)'}`,
                borderRadius: 10,
                boxShadow: '0 8px 24px rgba(0,0,0,0.3)',
                display: 'grid',
                gridTemplateColumns: 'repeat(6, 1fr)',
                gap: 6,
              }}
            >
              {GROUP_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className="nodrag t8-group-box__swatch"
                  title={`组背景颜色 ${c}`}
                  aria-label={`组背景颜色 ${c}`}
                  aria-pressed={c === color}
                  onClick={(e) => {
                    e.stopPropagation();
                    updateData({ color: c });
                    setShowColorPicker(false);
                  }}
                  style={{
                    width: 22,
                    height: 22,
                    background: c,
                    border: c === color ? '2.5px solid #fff' : '2px solid transparent',
                    borderRadius: '50%',
                    cursor: 'pointer',
                    padding: 0,
                    boxShadow: c === color ? `0 0 0 2px ${c}80` : 'none',
                  }}
                />
              ))}
            </div>
          )}

          {showLayoutMenu && (
            <div
              className="nodrag"
              onClick={(e) => e.stopPropagation()}
              style={{
                position: 'absolute',
                left: 36,
                top: 'calc(100% + 6px)',
                minWidth: 140,
                padding: 4,
                background: isDark ? 'rgba(28,28,32,0.98)' : 'rgba(255,255,255,0.98)',
                border: `1px solid ${isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.1)'}`,
                borderRadius: 10,
                boxShadow: '0 8px 24px rgba(0,0,0,0.3)',
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              {(
                [
                  ['arrange-grid', '网格排列'],
                  ['align-top', '横向排列'],
                  ['align-left', '纵向排列'],
                ] as const
              ).map(([action, label]) => (
                <button
                  key={action}
                  className="nodrag"
                  onClick={(e) => {
                    e.stopPropagation();
                    requestAlign(id, liveMemberIds, action);
                    setShowLayoutMenu(false);
                  }}
                  style={{ ...toolBtnStyle, width: '100%', justifyContent: 'flex-start' }}
                  {...toolBtnHoverProps}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      </NodeToolbar>

      {/* 顶部标题栏: 按住拖动组, 双击改名 */}
      <div
        className="t8-group-box__header"
        onContextMenuCapture={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: -HEADER_H,
          height: HEADER_H,
          boxSizing: 'border-box',
          display: 'flex',
          alignItems: 'center',
          padding: '0 6px',
          gap: 8,
          color: textColor,
          fontWeight: 700,
          pointerEvents: 'all',
          cursor: 'grab',
        }}
      >
        <span
          style={{
            width: 10,
            height: 10,
            borderRadius: '50%',
            background: color,
            flexShrink: 0,
          }}
        />
        {isEditing ? (
          <input
            ref={inputRef}
            data-group-box-editor="true"
            className="nodrag nopan"
            value={editValue}
            onChange={(e) => setEditValue(e.target.value)}
            onBlur={saveName}
            onKeyDown={(e) => {
              if (e.key === 'Enter') saveName();
              if (e.key === 'Escape') {
                setEditValue(name);
                setIsEditing(false);
              }
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onDoubleClickCapture={(e) => e.stopPropagation()}
            onContextMenuCapture={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            style={{
              flex: 1,
              minWidth: 0,
              height: 26,
              background: headerBg,
              border: `2px solid ${color}`,
              borderRadius: 6,
              padding: '0 8px',
              fontSize: 13,
              fontWeight: 700,
              color: textColor,
              outline: 'none',
            }}
          />
        ) : (
          <div
            data-group-box-editor="true"
            className="nodrag nopan t8-group-box__title"
            onDoubleClickCapture={(e) => e.stopPropagation()}
            onContextMenuCapture={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              setEditValue(name);
              setIsEditing(true);
            }}
            title="双击修改组名"
            style={{
              minWidth: 0,
              fontSize: 14,
              fontWeight: 700,
              color: textColor,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              userSelect: 'none',
              cursor: 'text',
            }}
          >
            {name}
          </div>
        )}
        <span
          className="t8-group-box__count"
          style={{ fontSize: 11, fontWeight: 500, color: subTextColor, flexShrink: 0 }}
        >
          {liveMemberIds.length} 节点
        </span>
      </div>

      {/* 主体区(空,仅作视觉容器) */}
      <div
        style={{
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
        }}
      />

      {/* 4 角缩放手柄: 默认弱可见，悬停/选中时高亮；nodrag 防止 ReactFlow 抓取为节点拖拽 */}
      {(
        [
          { c: 'tl' as const, style: { left: -7, top: -7, cursor: 'nwse-resize' } },
          { c: 'tr' as const, style: { right: -7, top: -7, cursor: 'nesw-resize' } },
          { c: 'bl' as const, style: { left: -7, bottom: -7, cursor: 'nesw-resize' } },
          { c: 'br' as const, style: { right: -7, bottom: -7, cursor: 'nwse-resize' } },
        ]
      ).map(({ c, style: posStyle }) => {
        const active = hoverCorner === c || selected;
        const dotBg = color;
        const dotBorder = '#FFFFFF';
        return (
          <div
            key={c}
            className="nodrag"
            onMouseDown={startResize(c)}
            onMouseEnter={() => setHoverCorner(c)}
            onMouseLeave={() => setHoverCorner(null)}
            title="拖动缩放组范围"
            style={{
              position: 'absolute',
              width: 16,
              height: 16,
              zIndex: 10,
              ...posStyle,
              // 热区透明，小色块在中间
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              pointerEvents: 'all',
            }}
          >
            <div
              style={{
                width: active ? 12 : 8,
                height: active ? 12 : 8,
                background: dotBg,
                border: `2px solid ${dotBorder}`,
                borderRadius: '50%',
                boxShadow: `0 1px 4px rgba(0,0,0,0.3)`,
                transition: 'width 0.12s, height 0.12s, opacity 0.12s',
                opacity: active ? 1 : 0.55,
                pointerEvents: 'none',
              }}
            />
          </div>
        );
      })}
    </div>
  );
};

export default GroupBoxNode;
