/**
 * NodeActionBar —— 选中可执行节点时的浮动操作栏
 *
 * 设计目标:
 *   选中任意「带生成/执行功能」的节点 (EXECUTABLE_NODE_TYPES) 时,
 *   在节点右上角外侧出现一条快捷操作栏: 执行 / 中止 / 取消选中
 *
 * 设计要点:
 *   - 0 节点侵入: 在 ReactFlow 内部统一渲染, 不需要改每个节点组件
 *   - 跟随 viewport 缩放/平移: 用 useViewport 拿到 (vx, vy, zoom) 计算屏幕坐标
 *   - 双主题适配: 科技风 (深色玻璃 + 圆角) / 像素风 (硬边 + 硬阴影)
 *   - 状态联动: 当前节点正在运行时, ▶ RUN 自动切换为 ■ STOP
 *   - 智能定位: 锚定节点右上角往上偏移, 让按钮组与节点保持 8px 间距
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNodes, useViewport, useReactFlow, type Node } from '@xyflow/react';
import { Play, Square, X } from 'lucide-react';
import { useThemeStore } from '../stores/theme';
import { useRunBusStore } from '../stores/runBus';
import { useHiddenFeatureStore, isRhDuckUploadEnabled } from '../stores/hiddenFeatures';
import { resolveThemeTemplate } from '../theme/defaultTemplates';
import { getMediaItemsFromData } from '../utils/mediaCollection';

// 与 Canvas.tsx 一致 (需要保持同步; 后续可考虑抽到 config/constants)
const EXECUTABLE_NODE_TYPES = new Set<string>([
  'image', 'image-v3', 'rh-angle-ctrl', 'rh-angle-ctrl-v2', 'edit',
  'multi-angle-3d', 'panorama-720', 'penguin-portrait',
  'video', 'seedance', 'seedance-2-5', 'audio', 'llm', 'runninghub', 'runninghub-wallet',
    // v1.2.10.1: RH 工具节点
    'rh-tools', 'rh-toolbox',
  'resize', 'upscale', 'grid-crop', 'grid-editor', 'remove-bg', 'combine', 'image-compare', 'drawing-board',
  'panorama-3d',
  'frame-extractor', 'frame-pair',
  'upload',
  // v1.2.8 循环器 / 从合集获取
  'loop', 'pick-from-set',
  // v1.4.6: 工具箱文本节点也可点击 RUN 直接外挂 OutputNode
  'cinematic', 'video-motion',
  'pose-master', 'aggregate-parser',
  'remove-ai-watermark',
]);

const BAR_GAP_PX = 8; // 与节点顶部的世界坐标系间距

const ACTION_COLORS: Record<string, { run: string; stop: string; close: string }> = {
  tech: { run: '#22c55e', stop: '#f97316', close: '#ef4444' },
  rh: { run: '#9cff4d', stop: '#ff9f43', close: '#ff345f' },
};

const NodeActionBar = () => {
  const nodes = useNodes();
  const { x: vx, y: vy, zoom } = useViewport();
  const { setNodes } = useReactFlow();
  const { theme, style, templateId, customTemplates } = useThemeStore();
  const isDark = theme === 'dark';
  const activeTemplate = useMemo(
    () => resolveThemeTemplate(templateId, customTemplates),
    [templateId, customTemplates],
  );
  const visualStyle = activeTemplate.visuals?.style || style;
  const actionColors = ACTION_COLORS[visualStyle] || ACTION_COLORS.tech;
  const isRhDomVisual =
    typeof document !== 'undefined' && document.documentElement.dataset.themeVisual === 'rh';
  const isRhVisual = visualStyle === 'rh' || isRhDomVisual;

  const currentRunId = useRunBusStore((s) => s.currentRunId);
  const triggerRun = useRunBusStore((s) => s.triggerRun);
  const cancelAll = useRunBusStore((s) => s.cancelAll);
  const rhDuckUploadIds = useHiddenFeatureStore((s) => s.rhDuckUploadIds);
  const toggleRhDuckUpload = useHiddenFeatureStore((s) => s.toggleRhDuckUpload);
  const holdTimerRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);
  const [holdArmed, setHoldArmed] = useState(false);

  // 找选中的可执行节点 (只取第一个; 多选时仅最后选中的那个显示)
  const selectedExe = useMemo<Node | null>(() => {
    // 倒序找让"最近一次选中"优先
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      if (n.selected && n.type && EXECUTABLE_NODE_TYPES.has(n.type)) {
        return n;
      }
    }
    return null;
  }, [nodes]);

  const selectedData = (selectedExe?.data || {}) as any;
  const rhDuckEligible = Boolean(
    isRhVisual &&
      selectedExe?.type === 'upload' &&
      selectedData.uploadType === 'image' &&
      getMediaItemsFromData(selectedData, 'image').length > 0,
  );
  const rhDuckMode = isRhDuckUploadEnabled(rhDuckUploadIds, selectedExe?.id);
  const hiddenHoldEligible = rhDuckEligible;
  const hiddenModeKind = rhDuckEligible && rhDuckMode ? 'rh-duck' : undefined;

  const clearHoldTimer = () => {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    setHoldArmed(false);
  };

  useEffect(
    () => () => {
      if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
    },
    [],
  );
  useEffect(() => {
    clearHoldTimer();
    suppressClickRef.current = false;
  }, [selectedExe?.id, isRhVisual]);

  if (!selectedExe) return null;

  // 节点宽高 (优先 measured.width, fallback 到 width / 320)
  const nodeW =
    (selectedExe as any).measured?.width ||
    (selectedExe as any).width ||
    320;

  // 节点屏幕坐标
  const nodeScreenX = selectedExe.position.x * zoom + vx;
  const nodeScreenY = selectedExe.position.y * zoom + vy;
  // ActionBar 锚定: 右对齐节点右边, 在节点上方 (BAR_GAP_PX * zoom)
  const rightX = nodeScreenX + nodeW * zoom;
  const topY = nodeScreenY - BAR_GAP_PX * zoom;

  const isRunning = currentRunId === selectedExe.id;

  // === 主题派生样式 ===
  const barBg = 'var(--t8-actionbar-bg, rgba(28,28,32,0.92))';
  const barBorder = 'var(--t8-actionbar-border, 1px solid rgba(255,255,255,0.1))';
  const barRadius = 10;
  const barShadow = 'var(--t8-actionbar-shadow, 0 6px 24px rgba(0,0,0,0.4))';

  const onRun = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    if (isRunning) return;
    triggerRun(selectedExe.id, 'single');
  };
  const onRunPointerDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    if (e.button !== 0 || isRunning || !hiddenHoldEligible || !selectedExe) return;
    try {
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    } catch {
      /* ignore */
    }
    clearHoldTimer();
    setHoldArmed(true);
    holdTimerRef.current = window.setTimeout(() => {
      if (rhDuckEligible) {
        const enabled = toggleRhDuckUpload(selectedExe.id);
      }
      suppressClickRef.current = true;
      holdTimerRef.current = null;
      setHoldArmed(false);
    }, 3000);
  };
  const onRunPointerEnd = (e: React.PointerEvent) => {
    e.stopPropagation();
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    } catch {
      /* ignore */
    }
    clearHoldTimer();
  };
  const onStop = (e: React.MouseEvent) => {
    e.stopPropagation();
    cancelAll();
  };
  const onClose = (e: React.MouseEvent) => {
    e.stopPropagation();
    setNodes((nds) => nds.map((n) => (n.id === selectedExe.id ? { ...n, selected: false } : n)));
  };

  const runColor = rhDuckEligible && rhDuckMode
    ? '#ff345f'
    : holdArmed
      ? '#fb7185'
      : actionColors.run;

  // 按钮通用样式生成器
  const mkBtn = (kind: 'run' | 'stop' | 'close'): React.CSSProperties => {
    const color =
      kind === 'run'
        ? runColor
        : kind === 'stop'
          ? actionColors.stop
          : actionColors.close;
    return {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 6,
      padding: kind === 'run' ? '4px 10px' : '4px 6px',
      height: 26,
      background: kind === 'run'
        ? `${color}22`
        : isDark
          ? 'rgba(255,255,255,0.05)'
          : 'rgba(0,0,0,0.04)',
      color,
      border: `1px solid ${color}66`,
      borderRadius: 6,
      cursor: 'pointer',
      fontSize: 12,
      fontWeight: 600,
      transition: 'background 0.12s, border-color 0.12s',
      userSelect: 'none' as const,
    };
  };

  // hover 增强
  const onEnter = (e: React.MouseEvent, kind: 'run' | 'stop' | 'close') => {
    const color =
      kind === 'run' ? runColor : kind === 'stop' ? actionColors.stop : actionColors.close;
    (e.currentTarget as HTMLElement).style.background = `${color}33`;
    (e.currentTarget as HTMLElement).style.borderColor = color;
  };
  const onLeave = (e: React.MouseEvent, kind: 'run' | 'stop' | 'close') => {
    const color =
      kind === 'run' ? runColor : kind === 'stop' ? actionColors.stop : actionColors.close;
    (e.currentTarget as HTMLElement).style.background =
      kind === 'run'
        ? `${color}22`
        : isDark
          ? 'rgba(255,255,255,0.05)'
          : 'rgba(0,0,0,0.04)';
    (e.currentTarget as HTMLElement).style.borderColor = `${color}66`;
  };

  return (
    <div
      // pointer-events: none 让外层不阻挡画布交互; 子按钮独立 enable
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        pointerEvents: 'none',
        zIndex: 50,
      }}
    >
      <div
        // 真正的浮动条
        data-node-action-bar
        data-theme-visual={visualStyle}
        data-hidden-mode={hiddenModeKind}
        className={`nodrag nopan t8-node-action-bar t8-node-action-bar--${visualStyle}`}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        style={{
          position: 'absolute',
          left: rightX,
          top: topY,
          // 整体右对齐 + 向上脱离 (translate 不受 transform-origin 影响)
          transform: 'translate(-100%, -100%)',
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          padding: '4px 6px',
          background: barBg,
          border: barBorder,
          borderRadius: barRadius,
          boxShadow: barShadow,
          backdropFilter: 'blur(6px)',
          pointerEvents: 'all',
          whiteSpace: 'nowrap',
        }}
      >
        {/* 执行 / 中止 (互斥) */}
        {isRunning ? (
          <button
            type="button"
            onClick={onStop}
            onMouseEnter={(e) => onEnter(e, 'stop')}
            onMouseLeave={(e) => onLeave(e, 'stop')}
            title="中止当前运行"
            style={mkBtn('stop')}
          >
            <Square size={12} fill="currentColor" />
            <span>STOP</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onRun}
            onPointerDown={onRunPointerDown}
            onPointerUp={onRunPointerEnd}
            onPointerLeave={onRunPointerEnd}
            onPointerCancel={onRunPointerEnd}
            onMouseEnter={(e) => onEnter(e, 'run')}
            onMouseLeave={(e) => onLeave(e, 'run')}
            title="执行此节点"
            style={mkBtn('run')}
          >
            <Play size={12} fill="currentColor" />
            <span>RUN</span>
          </button>
        )}

        {/* 取消选中 (关闭操作栏) */}
        <button
          type="button"
          onClick={onClose}
          onMouseEnter={(e) => onEnter(e, 'close')}
          onMouseLeave={(e) => onLeave(e, 'close')}
          title="取消选中 (隐藏操作栏)"
          style={mkBtn('close')}
        >
          <X size={12} strokeWidth={2.5} />
        </button>
      </div>
    </div>
  );
};

export default NodeActionBar;
