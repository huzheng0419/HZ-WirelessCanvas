// 自定义边组件:鼠标悬停时在中点显示剪刀按钮,点击可断开连线
import { useMemo, useRef, useState } from 'react';
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  getSmoothStepPath,
  useStore,
  useReactFlow,
  type EdgeProps,
} from '@xyflow/react';
import { useThemeStore } from '../../stores/theme';
import { resolveThemeTemplate } from '../../theme/defaultTemplates';
import { useEdgeMotionBudget } from './edgeMotionContext';
import { useEdgePathMode } from './edgePathModeContext';

function isNodeSelectedFromStore(state: any, nodeId: string) {
  const fromLookup = state?.nodeLookup?.get?.(nodeId);
  if (fromLookup) return Boolean(fromLookup.selected);
  const fromArray = Array.isArray(state?.nodes) ? state.nodes.find((node: any) => node?.id === nodeId) : null;
  return Boolean(fromArray?.selected);
}

export default function DeletableEdge(props: EdgeProps) {
  const {
    id,
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    style,
    markerEnd,
    selected,
    source,
    target,
    data,
  } = props;
  const { setEdges, getNode } = useReactFlow();
  const edgePathMode = useEdgePathMode();
  const sourceSelected = useStore((state: any) => isNodeSelectedFromStore(state, source));
  const targetSelected = useStore((state: any) => isNodeSelectedFromStore(state, target));
  const edgeMotionWithinBudget = useEdgeMotionBudget();
  const isDragging = useStore((state: any) => !!(state?.dragging));
  const { style: themeStyle, templateId, customTemplates } = useThemeStore();
  const visualStyle = useMemo(
    () => resolveThemeTemplate(templateId, customTemplates).visuals?.style || themeStyle,
    [customTemplates, templateId, themeStyle],
  );
  const sourceNode = getNode(source);
  const targetNode = getNode(target);
  const isRhDuckEdge = Boolean((data as any)?.rhDuckEdge || (targetNode?.data as any)?.rhDuckDecoded);
  const [hover, setHover] = useState(false);
  const edgeDirectlyFocused = Boolean(selected || hover);
  const nodeRelatedEdgeFocused = Boolean(sourceSelected || targetSelected);
  const selectedNodeMotionWithinBudget = edgeMotionWithinBudget;
  const isThemeMotionActive =
    edgeDirectlyFocused || (nodeRelatedEdgeFocused && selectedNodeMotionWithinBudget);
  const themeActiveClass = isThemeMotionActive ? 't8-edge-theme-active' : '';
  const edgeClassName = [
    isRhDuckEdge ? 'rh-duck-edge' : '',
    themeActiveClass,
  ].filter(Boolean).join(' ') || undefined;

  const pathBuilder = edgePathMode === 'curve' ? getBezierPath : getSmoothStepPath;
  const [edgePath, labelX, labelY] = pathBuilder({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });


  // 用延迟关闭避免鼠标从 path 切到按钮的瞬间闪烁
  const hideTimer = useRef<number | null>(null);
  const show = () => {
    if (hideTimer.current) {
      window.clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
    setHover(true);
  };
  const scheduleHide = () => {
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setHover(false), 80);
  };

  const visible = hover || !!selected;

  const handleCut = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    setEdges((eds) => eds.filter((ed) => ed.id !== id));
  };

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        style={{ ...style, strokeDasharray: 'none' }}
        className={edgeClassName}
        markerEnd={markerEnd}
        interactionWidth={24}
      />
      {isThemeMotionActive && !isDragging && (<>
      {/* 流光效果 - 外层发光 */}
      <path
        d={edgePath}
        fill="none"
        stroke="rgba(125, 211, 252, 0.4)"
        strokeWidth={6}
        strokeLinecap="round"
        className="t8-edge-flow-light"
        style={{
          filter: 'drop-shadow(0 0 10px rgba(125, 211, 252, 1))',
        }}
      />
      {/* 流光效果 - 内层高亮 */}
      <path
        d={edgePath}
        fill="none"
        stroke="rgba(255, 255, 255, 0.95)"
        strokeWidth={3}
        strokeLinecap="round"
        className="t8-edge-flow-light"
        style={{
          filter: 'drop-shadow(0 0 8px rgba(125, 211, 252, 1))',
        }}
      />
      </>)}
      {/* 透明的加宽 hit area,捕捉鼠标 hover (BaseEdge 的 interactionWidth 已自带,这里再补一层,确保事件有响应) */}
      <path
        d={edgePath}
        fill="none"
        stroke="transparent"
        strokeWidth={24}
        style={{ cursor: 'pointer', zIndex: 10 }}
        pointerEvents="stroke"
        onMouseEnter={show}
        onMouseLeave={scheduleHide}
      />
      {!isDragging && <EdgeLabelRenderer>
        <div
          className="t8-edge-theme-marker nodrag nopan"
          style={{
            position: 'absolute',
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            pointerEvents: 'none',
            zIndex: 998,
          }}
          aria-hidden="true"
        />
        <div
          className="nodrag nopan"
          style={{
            position: 'absolute',
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            pointerEvents: visible ? 'all' : 'none',
            opacity: visible ? 1 : 0,
            transition: 'opacity 0.15s, transform 0.15s',
            zIndex: 1000,
          }}
          onMouseEnter={show}
          onMouseLeave={scheduleHide}
        >
          <button
            type="button"
            className="t8-edge-cut-button"
            onClick={handleCut}
            onMouseDown={(e) => e.stopPropagation()}
            title="点击断开连线"
            aria-label="断开连线"
          >
            <span className="t8-edge-cut-glyph" aria-hidden="true" />
          </button>
        </div>
      </EdgeLabelRenderer>}
    </>
  );
}
