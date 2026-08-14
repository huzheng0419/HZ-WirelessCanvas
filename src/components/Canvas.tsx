import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type CSSProperties, type DragEvent as ReactDragEvent, type RefObject } from 'react';
import AgentPanel, { type AgentCanvasCommand, type AgentCanvasCommandResult, type AgentCanvasSnapshot } from './AgentPanel';
import {
  ReactFlow,
  Background,
  BackgroundVariant,
  ConnectionLineType,
  Controls,
  MiniMap,
  ReactFlowProvider,
  SelectionMode,
  ViewportPortal,
  Handle,
  Position,
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  useReactFlow,
  useStore,
  type Connection,
  type Edge,
  type Node,
  type NodeChange,
  type EdgeChange,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import * as LucideIcons from 'lucide-react';
import { Play, Copy, CopyPlus, Trash2, FolderPlus, PackagePlus, Library, Download, Workflow, Send as SendIcon } from 'lucide-react';
import {
  AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical,
  AlignHorizontalSpaceBetween, AlignStartHorizontal, AlignStartVertical,
  AlignVerticalSpaceBetween, Bot, Box, Brain, ChevronDown, ChevronRight,
  CircleHelp, Grid3x3, Image as ImageIcon, LayoutGrid, Magnet, Map as MapIcon, X,
} from 'lucide-react';
import { useCanvasStore } from '../stores/canvas';
import { useThemeStore } from '../stores/theme';
import { useShortcutStore } from '../stores/shortcuts';
import { getTemplateMode, resolveThemeTemplate } from '../theme/defaultTemplates';
import { useRunBusStore } from '../stores/runBus';
import { useGroupBusStore, GROUP_COLORS, DEFAULT_GROUP_NAME } from '../stores/groupBus';
import { topologicalSort } from '../utils/topologicalSort';
import { installGlobalWheelBlockObserver } from '../utils/wheelBlock';
import {
  placeSingleNode,
  placeBatchNodes,
  defaultSizeOf,
  rectOf,
  type Rect as PlacementRect,
} from '../utils/nodePlacement';
import {
  createOutputDataFromItems,
  createUploadDataFromItems,
  createUploadReplacementData,
  fileNameFromUrl,
  getMediaItemsFromData,
  type MediaItem,
  type MediaKind,
} from '../utils/mediaCollection';
import { markCanvasNodesDeleted } from '../utils/deletedNodeRegistry';
import {
  bucketSendableMaterials,
  collectSendableMaterialsFromNode,
  collectSendableMaterialsFromNodes,
  sendableMaterialKey,
  sendableMaterialSignature,
  sendableToMediaItem,
  summarizeSendableMaterials,
  type SendTargetMode,
  type SendableMaterial,
} from '../utils/sendMaterials';
import {
  buildSendNodeFragment,
  instantiateSendNodeFragment,
  summarizeSendNodeFragment,
  type InstantiatedSendNodeFragment,
  type SendNodeFragment,
} from '../utils/sendNodeFragment';
import { createWorkflowResourceManifest } from '../utils/workflowResource';
import {
  assignFreshNodeSerials,
  findNodeBySerialId,
  getNodeSerialId,
  normalizeCanvasNodeSerials,
  parseNodeSerialInput,
} from '../utils/nodeSerialIds';
import { formatShortcutList, matchesAnyShortcut } from '../utils/keyboardShortcuts';
import { applyNodeAlignment, type NodeAlignAction } from '../utils/nodeAlign';
import { markBoxSelectionEnd, markBoxSelectionStart } from '../utils/selectionIntent';
import { sanitizeCanvasGraph } from '../utils/canvasGraph';
import { repairPlaceholderNodeData } from '../utils/nodeLabels';
import {
  collectMaterialSetBucketsFromData,
  isMaterialSetKind,
  materialSetItemsToData,
  nonEmptyMaterialSetKinds,
  normalizeMaterialSetItems,
  type MaterialSetItem,
  type MaterialSetKind,
} from '../utils/materialSet';
import { chooseDefaultSendMode, resolveEffectiveSendMode } from '../utils/sendMode';
import * as api from '../services/api';
import { logBus } from '../stores/logs';
import CanvasToolbar from './CanvasToolbar';
import TerminalPanel from './TerminalPanel';
import NodeActionBar from './NodeActionBar';
import MaterialDragOverlay from './MaterialDragOverlay';
import ThemeMusicToggle from './ThemeMusicToggle';
import SendMaterialsModal from './SendMaterialsModal';
import { useCanvasHistory } from '../hooks/useCanvasHistory';
import type { CanvasTemplate } from '../config/canvasTemplates';
import PlaceholderNode from './nodes/PlaceholderNode';
import SelectionConnectorNode, { SEL_CONNECTOR_ID } from './nodes/SelectionConnectorNode';
import ErrorBoundary from './ErrorBoundary';
import DeletableEdge from './edges/DeletableEdge';
import { EdgeMotionBudgetProvider } from './edges/edgeMotionContext';
import { EdgePathModeProvider, type EdgePathMode } from './edges/edgePathModeContext';
import { NODE_REGISTRY } from '../config/nodeRegistry';
import type { NodeType, NodeMeta } from '../types/canvas';
import {
  isConnectionValid,
  getNodeOutputs,
  getNodeInputs,
  arePortsCompatible,
  PORT_COLOR,
  PORT_LABEL,
  NODE_PORTS,
  type PortType,
} from '../config/portTypes';

const CONNECTION_PICKER_NODE_TYPES: NodeType[] = [
  'image-v4',
  'video',
  'seedance',
  'seedance-2-5',
  'relay',
  'output',
  'material-set',
  'frame-extractor',
  'frame-pair',
  'video-remove-subtitles',
  'video-remove-watermark',
  'rh-angle-ctrl-v2',
  'drawing-board',
  'grid-crop',
  'grid-editor',
  'resize',
  'director-stage-v4',
];

const CONNECTION_PICKER_NODE_TYPE_SET = new Set<NodeType>(CONNECTION_PICKER_NODE_TYPES);
const CONNECTION_PICKER_NODE_TYPE_ORDER = new Map<NodeType, number>(
  CONNECTION_PICKER_NODE_TYPES.map((type, index) => [type, index]),
);

const COMPACT_NODE_COUNT_THRESHOLD = 64;
const COMPACT_NODE_ZOOM_THRESHOLD = 0.34822022531845165;

function compactNodeLabel(data: any, displayName: string): string {
  const value = data?.label || data?.title || data?.name || data?.modelLabel || displayName.replace(/Node$/, '');
  return String(value || displayName).slice(0, 42);
}

function CompactCanvasNode({ props, displayName }: { props: any; displayName: string }) {
  const type = String(props?.type || '');
  const data = props?.data || {};
  const inputs = NODE_PORTS[type]?.inputs || [];
  const outputs = NODE_PORTS[type]?.outputs || [];
  const status = typeof data.status === 'string' ? data.status : '';
  const label = compactNodeLabel(data, displayName);
  const accent = outputs[0] ? PORT_COLOR[outputs[0]] : 'var(--t8-accent, #38bdf8)';
  const icon = status === 'generating' || status === 'running' ? 'RUN' : outputs[0] ? PORT_LABEL[outputs[0]] : 'NODE';
  const compactStyle: CSSProperties = {
    width: 168,
    minHeight: 74,
    borderRadius: 10,
    border: '1px solid var(--t8-border, rgba(255,255,255,.16))',
    background: 'color-mix(in srgb, var(--t8-bg-node, #111827) 94%, transparent)',
    color: 'var(--t8-text-main, #f8fafc)',
    boxShadow: 'var(--t8-shadow-button, 0 10px 24px rgba(0,0,0,.24))',
    padding: 10,
    pointerEvents: 'auto',
  };
  return (
    <div className="t8-compact-node" style={compactStyle} title="低缩放轻量渲染，放大或选中后显示完整节点">
      {inputs.length > 0 && <Handle type="target" position={Position.Left} style={{ background: PORT_COLOR[inputs[0]] || accent }} />}
      {outputs.length > 0 && <Handle type="source" position={Position.Right} style={{ background: accent }} />}
      <div className="flex items-center gap-2">
        <div
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[9px] font-bold"
          style={{ background: `color-mix(in srgb, ${accent} 22%, transparent)`, color: accent, border: `1px solid color-mix(in srgb, ${accent} 44%, transparent)` }}
        >
          {icon}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-semibold">{label}</div>
          <div className="mt-0.5 truncate text-[10px]" style={{ color: 'var(--t8-text-muted, rgba(148,163,184,.76))' }}>轻量模式 · 放大编辑</div>
        </div>
      </div>
      {status && status !== 'idle' && (
        <div className="mt-2 truncate rounded px-1.5 py-0.5 text-[10px]" style={{ background: 'var(--t8-bg-panel-muted, rgba(255,255,255,.06))', color: 'var(--t8-text-muted, rgba(148,163,184,.76))' }}>{status}</div>
      )}
    </div>
  );
}

function lazyCanvasNode(load: () => Promise<any>, displayName: string): ComponentType<any> {

  const LazyNode = lazy(load);
  const WrappedNode = (props: any) => {
    const zoom = useStore(useCallback((state: any) => state.transform?.[2] ?? 1, []));
    const nodeCount = useStore(useCallback((state: any) => state.nodes?.length ?? 0, []));
    const edgeCount = useStore(useCallback((state: any) => state.edges?.length ?? 0, []));
    const compact =
      !props?.selected &&
      zoom <= COMPACT_NODE_ZOOM_THRESHOLD &&
      (nodeCount >= COMPACT_NODE_COUNT_THRESHOLD || edgeCount >= EDGE_MOTION_HEAVY_EDGE_COUNT);
    if (compact) return <CompactCanvasNode props={props} displayName={displayName} />;
    return (
      <ErrorBoundary
        compact
        fallbackTitle={`${displayName} 节点渲染失败`}
        resetKey={props?.id}
      >
        <Suspense fallback={<PlaceholderNode {...props} />}>
          <LazyNode {...props} />
        </Suspense>
      </ErrorBoundary>
    );
  };
  WrappedNode.displayName = `LazyCanvasNode(${displayName})`;
  return WrappedNode;
}

const TextNode = lazyCanvasNode(() => import('./nodes/TextNode'), 'TextNode');
const TextNodeV2 = lazyCanvasNode(() => import('./nodes/TextNodeV2'), 'TextNodeV2');
const ImageNode = lazyCanvasNode(() => import('./nodes/ImageNode'), 'ImageNode');
const ImageV3Node = lazyCanvasNode(() => import('./nodes/ImageV3Node'), 'ImageV3Node');
const ImageV4Node = lazyCanvasNode(() => import('./nodes/ImageV4Node'), 'ImageV4Node');
const RhAngleCtrlNode = lazyCanvasNode(() => import('./nodes/RhAngleCtrlNode'), 'RhAngleCtrlNode');
const RhAngleCtrlV2Node = lazyCanvasNode(() => import('./nodes/RhAngleCtrlV2Node'), 'RhAngleCtrlV2Node');
const EcommerceCreativeNode = lazyCanvasNode(() => import('./nodes/EcommerceCreativeNode'), 'EcommerceCreativeNode');
const VideoRemoveSubtitlesNode = lazyCanvasNode(() => import('./nodes/VideoRemoveSubtitlesNode'), 'VideoRemoveSubtitlesNode');
const VideoRemoveWatermarkNode = lazyCanvasNode(() => import('./nodes/VideoRemoveWatermarkNode'), 'VideoRemoveWatermarkNode');
const JimengImageNode = ImageV4Node;
const LLMNode = lazyCanvasNode(() => import('./nodes/LLMNode'), 'LLMNode');
const VideoNode = lazyCanvasNode(() => import('./nodes/VideoNode'), 'VideoNode');
const SeedanceNode = lazyCanvasNode(() => import('./nodes/SeedanceNode'), 'SeedanceNode');
const AudioNode = lazyCanvasNode(() => import('./nodes/AudioNode'), 'AudioNode');
const RunningHubNode = lazyCanvasNode(() => import('./nodes/RunningHubNode'), 'RunningHubNode');
const RhConfigNode = lazyCanvasNode(() => import('./nodes/RhConfigNode'), 'RhConfigNode');
const RHToolsNode = lazyCanvasNode(() => import('./nodes/RHToolsNode'), 'RHToolsNode');
const RHToolboxNode = lazyCanvasNode(() => import('./nodes/RHToolboxNode'), 'RHToolboxNode');
const ResizeNode = lazyCanvasNode(() => import('./nodes/ResizeNode'), 'ResizeNode');
const UpscaleNode = lazyCanvasNode(() => import('./nodes/UpscaleNode'), 'UpscaleNode');
const GridCropNode = lazyCanvasNode(() => import('./nodes/GridCropNode'), 'GridCropNode');
const GridEditorNode = lazyCanvasNode(() => import('./nodes/GridEditorNode'), 'GridEditorNode');
const SnakeGameNode = lazyCanvasNode(() => import('./nodes/SnakeGameNode'), 'SnakeGameNode');
const CombineNode = lazyCanvasNode(() => import('./nodes/CombineNode'), 'CombineNode');
const RemoveBgNode = lazyCanvasNode(() => import('./nodes/RemoveBgNode'), 'RemoveBgNode');
const ImageCompareNode = lazyCanvasNode(() => import('./nodes/ImageCompareNode'), 'ImageCompareNode');
const ToolboxParamNode = lazyCanvasNode(() => import('./nodes/ToolboxParamNode'), 'ToolboxParamNode');
const PoseMasterNode = lazyCanvasNode(() => import('./nodes/PoseMasterNode'), 'PoseMasterNode');
const Panorama3DNode = lazyCanvasNode(() => import('./nodes/Panorama3DNode'), 'Panorama3DNode');
const DirectorStageV2Node = lazyCanvasNode(() => import('./nodes/DirectorStageV2FlowCanvasNode'), 'DirectorStageV2Node');
const DirectorStageV4Node = lazyCanvasNode(() => import('./nodes/DirectorStageV4Node'), 'DirectorStageV4Node');
const AggregateParserNode = lazyCanvasNode(() => import('./nodes/AggregateParserNode'), 'AggregateParserNode');
const IdeaNode = lazyCanvasNode(() => import('./nodes/IdeaNode'), 'IdeaNode');
const BpNode = lazyCanvasNode(() => import('./nodes/BpNode'), 'BpNode');
const RelayNode = lazyCanvasNode(() => import('./nodes/RelayNode'), 'RelayNode');
const RemoveAiWatermarkNode = lazyCanvasNode(() => import('./nodes/RemoveAiWatermarkNode'), 'RemoveAiWatermarkNode');
const VideoOutputNode = lazyCanvasNode(() => import('./nodes/VideoOutputNode'), 'VideoOutputNode');
const PortraitMetadataNode = lazyCanvasNode(() => import('./nodes/PortraitMetadataNode'), 'PortraitMetadataNode');
const StoryboardGridNode = lazyCanvasNode(() => import('./nodes/StoryboardGridNode'), 'StoryboardGridNode');
const PresetImageNode = lazyCanvasNode(() => import('./nodes/PresetImageNode'), 'PresetImageNode');
const DrawingBoardNode = lazyCanvasNode(() => import('./nodes/DrawingBoardNode'), 'DrawingBoardNode');
const BrowserNode = lazyCanvasNode(() => import('./nodes/BrowserNode'), 'BrowserNode');
const FrameExtractorNode = lazyCanvasNode(() => import('./nodes/FrameExtractorNode'), 'FrameExtractorNode');
const FramePairNode = lazyCanvasNode(() => import('./nodes/FramePairNode'), 'FramePairNode');
const LoopNode = lazyCanvasNode(() => import('./nodes/LoopNode'), 'LoopNode');
const PickFromSetNode = lazyCanvasNode(() => import('./nodes/PickFromSetNode'), 'PickFromSetNode');
const TextSplitNode = lazyCanvasNode(() => import('./nodes/TextSplitNode'), 'TextSplitNode');
const ScriptDirectorAgentNode = lazyCanvasNode(() => import('./nodes/ScriptDirectorAgentNode'), 'ScriptDirectorAgentNode');
const MaterialSetNode = lazyCanvasNode(() => import('./nodes/MaterialSetNode'), 'MaterialSetNode');
const UploadNode = lazyCanvasNode(() => import('./nodes/UploadNode'), 'UploadNode');
const OutputNode = lazyCanvasNode(() => import('./nodes/OutputNode'), 'OutputNode');
const GroupBoxNode = lazyCanvasNode(() => import('./nodes/GroupBoxNode'), 'GroupBoxNode');
const RHToolboxMakerNode = import.meta.env?.DEV
  ? lazyCanvasNode(() => import('./nodes/RHToolboxMakerNode'), 'RHToolboxMakerNode')
  : PlaceholderNode;

const SPECIFIC_NODES: Record<string, any> = {
  // Core (8)
  text: TextNode,
  'text-v2': TextNodeV2,
  image: ImageNode,
  'image-v3': ImageV3Node,
  'image-v4': ImageV4Node,
  'rh-angle-ctrl': RhAngleCtrlNode,
  'rh-angle-ctrl-v2': RhAngleCtrlV2Node,
  'ecommerce-creative': EcommerceCreativeNode,
  'video-remove-subtitles': VideoRemoveSubtitlesNode,
  'video-remove-watermark': VideoRemoveWatermarkNode,
  'jimeng-image': JimengImageNode,
  video: VideoNode,
  seedance: SeedanceNode,
  'seedance-2-5': SeedanceNode,
  audio: AudioNode,
  llm: LLMNode,
  'llm-director': LLMNode,
  'llm-script-breakdown': ScriptDirectorAgentNode,
  'seedance-script-director-agent': ScriptDirectorAgentNode,
  'llm-storyboard-review': LLMNode,
  'llm-character-extract': LLMNode,
  'llm-scene-extract': LLMNode,
  'llm-prop-extract': LLMNode,
  runninghub: RunningHubNode,
  'runninghub-wallet': RunningHubNode,
  'rh-config': RhConfigNode,
  'rh-tools': RHToolsNode,
  'rh-toolbox': RHToolboxNode,
  ...(import.meta.env?.DEV ? { 'rh-toolbox-maker': RHToolboxMakerNode } : {}),
  // Special (5)
  'multi-angle-3d': PresetImageNode,
  'panorama-720': PresetImageNode,
  'penguin-portrait': PresetImageNode,
  'portrait-metadata': PortraitMetadataNode,
  'storyboard-grid': StoryboardGridNode,
  // Utility (9)
  'drawing-board': DrawingBoardNode,
  browser: BrowserNode,
  'image-compare': ImageCompareNode,
  'frame-extractor': FrameExtractorNode,
  'frame-pair': FramePairNode,
  loop: LoopNode,
  'pick-from-set': PickFromSetNode,
  'text-split': TextSplitNode,
  'material-set': MaterialSetNode,
  resize: ResizeNode,
  combine: CombineNode,
  'remove-bg': RemoveBgNode,
  upscale: UpscaleNode,
  'grid-crop': GridCropNode,
  'grid-editor': GridEditorNode,
  'snake-game': SnakeGameNode,
  // Auxiliary (5)
  idea: IdeaNode,
  bp: BpNode,
  relay: RelayNode,
  'remove-ai-watermark': RemoveAiWatermarkNode,
  'video-output': VideoOutputNode,
  // Toolbox (5)
  cinematic: ToolboxParamNode,
  'video-motion': ToolboxParamNode,
  'multi-angle-visual': ToolboxParamNode,
  'pose-master': PoseMasterNode,
  'aggregate-parser': AggregateParserNode,
  'panorama-3d': Panorama3DNode,
  'director-stage-v2': DirectorStageV2Node,
  'director-stage-v4': DirectorStageV4Node,
  'flowcanvas-director-stage-v2': DirectorStageV2Node,
  upload: UploadNode,
  output: OutputNode,
};

const LEGACY_PLACEHOLDER_NODE_TYPES = [
  'video-edit',
];

const NODE_SERIAL_ANCHOR_LEFT = '--t8-node-serial-anchor-left';
const NODE_SERIAL_ANCHOR_TOP = '--t8-node-serial-anchor-top';

function findNodeVisualBoundsTarget(nodeEl: HTMLElement): HTMLElement {
  for (const child of Array.from(nodeEl.children)) {
    if (!(child instanceof HTMLElement)) continue;
    if (child.classList.contains('react-flow__handle')) continue;
    if (child.classList.contains('t8-node-serial-badge')) continue;
    return child;
  }
  return nodeEl;
}

function getCanvasNodeElement(nodeId: string): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const css = (window as any).CSS;
  const safeId = typeof css?.escape === 'function'
    ? css.escape(nodeId)
    : nodeId.replace(/["\\]/g, '\\$&');
  return document.querySelector(
    `.react-flow__node[data-id="${safeId}"]`,
  ) as HTMLElement | null;
}

function isVisibleCanvasNode(node: Node | null | undefined): boolean {
  if (!node || isInternalCanvasNode(node) || (node as any).hidden) return false;
  const element = getCanvasNodeElement(node.id);
  if (!element) return true;
  const computed = window.getComputedStyle(element);
  if (computed.display === 'none' || computed.visibility === 'hidden') return false;
  const bounds = findNodeVisualBoundsTarget(element).getBoundingClientRect();
  return bounds.width > 0.5 && bounds.height > 0.5;
}

function findNodeSerialAnchorTarget(badgeEl: HTMLElement): HTMLElement | null {
  const parent = badgeEl.parentElement;
  if (!parent) return null;
  for (const child of Array.from(parent.children)) {
    if (!(child instanceof HTMLElement)) continue;
    if (child === badgeEl) continue;
    if (child.classList.contains('react-flow__handle')) continue;
    if (child.classList.contains('t8-node-serial-badge')) continue;
    return child;
  }
  return null;
}

function formatBadgeAnchorPx(value: number): string {
  if (!Number.isFinite(value)) return '0px';
  return `${Math.round(value * 100) / 100}px`;
}

function useNodeSerialBadgeAnchor(badgeRef: RefObject<HTMLElement | null>, enabled: boolean) {
  useLayoutEffect(() => {
    if (!enabled) return;
    const badgeEl = badgeRef.current;
    const parentEl = badgeEl?.parentElement;
    if (!badgeEl || !parentEl || typeof window === 'undefined') return;
    const badge = badgeEl;
    const parent = parentEl;

    let frame = 0;
    let observedTarget: HTMLElement | null = null;
    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(applyAnchor);
    };

    const resizeObserver = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => schedule());
    const mutationObserver = typeof MutationObserver === 'undefined'
      ? null
      : new MutationObserver(() => schedule());

    function applyAnchor() {
      frame = 0;
      const targetEl = findNodeSerialAnchorTarget(badge);
      if (!targetEl) return;

      if (resizeObserver && observedTarget !== targetEl) {
        if (observedTarget) resizeObserver.unobserve(observedTarget);
        observedTarget = targetEl;
        resizeObserver.observe(targetEl);
      }

      const parentRect = parent.getBoundingClientRect();
      const targetRect = targetEl.getBoundingClientRect();
      const scaleX = targetEl.offsetWidth > 0 ? targetRect.width / targetEl.offsetWidth : 1;
      const scaleY = targetEl.offsetHeight > 0 ? targetRect.height / targetEl.offsetHeight : scaleX;
      const anchorLeft = scaleX > 0
        ? (targetRect.right - parentRect.left) / scaleX
        : targetEl.offsetLeft + targetEl.offsetWidth;
      const anchorTop = scaleY > 0
        ? (targetRect.top - parentRect.top) / scaleY
        : targetEl.offsetTop;

      badge.style.setProperty(NODE_SERIAL_ANCHOR_LEFT, formatBadgeAnchorPx(anchorLeft));
      badge.style.setProperty(NODE_SERIAL_ANCHOR_TOP, formatBadgeAnchorPx(anchorTop));
    }

    resizeObserver?.observe(parent);
    mutationObserver?.observe(parent, { childList: true });
    window.addEventListener('resize', schedule);
    applyAnchor();
    schedule();

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      window.removeEventListener('resize', schedule);
      badge.style.removeProperty(NODE_SERIAL_ANCHOR_LEFT);
      badge.style.removeProperty(NODE_SERIAL_ANCHOR_TOP);
    };
  }, [badgeRef, enabled]);
}

function NodeSerialBadge({ data }: { data: unknown }) {
  const serialId = parseNodeSerialInput((data as any)?.nodeSerialId);
  const badgeRef = useRef<HTMLSpanElement | null>(null);
  useNodeSerialBadgeAnchor(badgeRef, Boolean(serialId));
  if (!serialId) return null;
  return (
    <span ref={badgeRef} className="t8-node-serial-badge" title={`NodeID #${serialId}`}>
      #{serialId}
    </span>
  );
}

function withNodeSerialBadge(Component: ComponentType<any>): ComponentType<any> {
  const WrappedNode = (props: any) => (
    <>
      <Component {...props} />
      <NodeSerialBadge data={props?.data} />
    </>
  );
  WrappedNode.displayName = `NodeSerialBadge(${Component.displayName || Component.name || 'Node'})`;
  return WrappedNode;
}

const INITIAL_DATA: Record<string, Record<string, any>> = {
  'text-v2': {
    label: '[text]',
    text: '',
    prompt: '',
    userPrompt: '',
    outputText: '',
    status: 'idle',
    modelCode: 'gemini-3.5-flash',
    modelLabel: '[text]',
  },
  image: { model: 'gpt-image-2', aspectRatio: '1:1', sizeLevel: '1K', referenceImages: [] },
  'image-v3': {
    label: '[text]',
    model: 'gpt-image-2',
    apiModel: 'gpt-image-2',
    aspectRatio: '1:1',
    sizeLevel: '2K',
    referenceImages: [],
    prompt: '',
    status: 'idle',
    imageV3CompactWidthV1: true,
  },
  'image-v4': {
    label: '[text]',
    imageV4Mode: 'text-image',
    model: 'gpt-image-2',
    apiModel: 'gpt-image-2',
    aspectRatio: '1:1',
    sizeLevel: '2K',
    quality: 'auto',
    imageCount: 1,
    referenceImages: [],
    prompt: '',
    status: 'idle',
    angleEngine: 'image-model',
    horizontalAngle: 0,
    verticalAngle: 0,
    zoom: 5,
  },
  'rh-angle-ctrl': {
    label: '[text]',
    referenceImages: [],
    horizontalAngle: 315,
    verticalAngle: 34,
    zoom: 5,
    status: 'idle',
  },
  'rh-angle-ctrl-v2': {
    label: '[text]',
    referenceImages: [],
    horizontalAngle: 0,
    verticalAngle: 0,
    zoom: 0.1,
    status: 'idle',
  },
  'ecommerce-creative': {
    label: '[text]',
    taskType: 'auto',
    platform: '',
    adGoal: '',
    audience: '',
    festival: '',
    brandInfo: '',
    copy: '',
    styleDirection: '',
    aspectRatio: '1:1',
    resolution: '2K',
    allowText: false,
    autoRun: true,
    referenceImages: [],
    model: 'gemini-3.1-pro-preview',
    imageModel: 'gpt-image-2',
    videoModel: 'veo3.1',
    status: 'idle',
  },
  'video-remove-subtitles': {
    label: '[text]',
    localVideos: [],
    region: null,
    status: 'idle',
  },
  'video-remove-watermark': {
    label: '[text]',
    localVideos: [],
    region: null,
    status: 'idle',
  },
  edit: { mode: 'edit', model: 'gpt-image-2', aspectRatio: '1:1', sizeLevel: '1K', referenceImages: [] },
  seedance: {
    model: 'doubao-seedance-2-0-260128',
    providerSource: 'volcengine',
    providerId: 'volcengine',
    providerModel: 'doubao-seedance-2-0-260128',
    duration: 5,
    ratio: '16:9',
    resolution: '480p',
    generateAudio: true,
    returnLastFrame: false,
    watermark: false,
    webSearch: true,
    seed: -1,
    maxPoll: 360,
    pollInt: 10,
    frameMode: 'multiframe',
  },
  'seedance-2-5': {
    seedanceVersion: '2.5',
    model: 'doubao-seedance-2-5-260628',
    providerSource: 'volcengine',
    providerId: 'volcengine',
    providerModel: 'doubao-seedance-2-5-260628',
    duration: 4,
    ratio: '16:9',
    resolution: '720p',
    outputFormat: 'mp4',
    generateAudio: true,
    returnLastFrame: false,
    watermark: false,
    webSearch: true,
    seed: -1,
    maxPoll: 360,
    pollInt: 10,
    frameMode: 'multiframe',
  },
  cinematic: { kind: 'cinematic', cinematicLanguage: 'en', cinematicStrength: 'balanced' },
  'video-motion': { kind: 'video-motion', motionLanguage: 'en' },
  'pose-master': {
    kind: 'pose-master',
    poseLanguage: 'en',
    posePresetId: 'standing',
    poseViewId: 'front',
    poseShotId: 'full-body',
    poseIntensityId: 'natural',
    poseBatchCount: 4,
    poseBatchMode: 'next',
    poseFavorites: [],
    poseCustomText: '',
    prompt: '',
  },
  'aggregate-parser': {
    aggregateParserInput: '',
    aggregateParserMode: 'download',
    aggregateParserModeUserSet: false,
    aggregateParserProxy: '',
    aggregateParserCookie: '',
    aggregateParserAcceptedCompliance: false,
    aggregateParserPreferUpstream: true,
    aggregateParserResult: null,
    aggregateParserMedia: [],
    prompt: '',
    outputText: '',
    textSegments: [],
    imageUrl: '',
    imageUrls: [],
    videoUrl: '',
    videoUrls: [],
    audioUrl: '',
    audioUrls: [],
    status: 'idle',
  },
  'text-split': {
    sourceText: '',
    splitMode: 'line',
    delimiter: '---',
    chunkSize: 600,
    regexPattern: '',
    regexFlags: 'gm',
    regexStrategy: 'split',
    removeEmpty: true,
    trim: true,
    normalizeSpaces: false,
    stripNumbering: false,
    preferUpstream: true,
    textSplitFavorites: [],
    textSegments: [],
    segments: [],
  },
  'multi-angle-visual': {
    kind: 'multi-angle-visual',
    multiAngleAzimuth: 0,
    multiAngleElevation: 0,
    multiAngleDistance: 5,
    multiAnglePromptMode: 'qwen',
    multiAngleLanguage: 'en',
    multiAngleBatchMode: 'single',
    multiAngleBatchCustomAngles: '',
    multiAnglePrefix: '',
    multiAngleSuffix: '',
    multiAngleCustom: '',
    multiAngleFavorites: [],
    prompt: '<sks> front view eye-level shot medium shot',
  },
  'multi-angle-3d': { preset: 'multi-angle-3d' },
  'panorama-720': { preset: 'panorama-720' },
  'penguin-portrait': { preset: 'penguin-portrait' },
  audio: { mode: 'generate', version: 'v5.5', title: '', tags: '', seed: 0, continueAt: 28 },
  llm: {
    model: 'gemini-3.1-flash-lite-preview',
    system: '',
    prompt: '',
    temperature: 0.7,
    maxTokens: 4096,
    stream: true,
    history: [],
  },
  'llm-director': {
    label: '[text]',
    model: 'gemini-3.1-pro-preview',
    prompt: '',
    temperature: 0.7,
    maxTokens: 8192,
    stream: true,
    history: [],
  },
  'llm-script-breakdown': {
    label: '[text]',
    model: 'gemini-3.1-pro-preview',
    prompt: '',
    temperature: 0.7,
    maxTokens: 16384,
    stream: true,
    history: [],
  },
  'seedance-script-director-agent': {
    label: '[text]',
    model: 'gemini-3.1-pro-preview',
    userPrompt: '',
    prompt: '',
    reply: '',
    temperature: 0.7,
    maxTokens: 16384,
    status: 'idle',
    lastOutputNodeCount: 0,
  },
  'llm-storyboard-review': {
    label: '[text]',
    model: 'gemini-3.1-pro-preview',
    prompt: '',
    temperature: 0.6,
    maxTokens: 8192,
    stream: true,
    history: [],
  },
  'llm-character-extract': {
    label: '[text]',
    model: 'gemini-3.1-pro-preview',
    prompt: '',
    temperature: 0.7,
    maxTokens: 8192,
    stream: true,
    history: [],
  },
  'llm-scene-extract': {
    label: '[text]',
    model: 'gemini-3.1-pro-preview',
    prompt: '',
    temperature: 0.7,
    maxTokens: 8192,
    stream: true,
    history: [],
  },
  'llm-prop-extract': {
    label: '[text]',
    model: 'gemini-3.1-pro-preview',
    prompt: '',
    temperature: 0.7,
    maxTokens: 8192,
    stream: true,
    history: [],
  },
  upload: { uploadType: null },
  'material-set': { materialSetKind: null, materialSetItems: [] },
  'rh-tools': {
    rhToolsActiveCategoryId: 'all',
    rhToolsActiveAppId: '',
    rhToolsSearchQuery: '',
    appInfo: null,
    paramValues: {},
    materialOrder: [],
    instanceType: '',
    status: 'idle',
    taskId: '',
    urls: [],
    error: '',
    rhCode: 0,
    imageUrl: '',
    videoUrl: '',
    audioUrl: '',
  },
  'rh-toolbox': {
    rhToolboxCategoryId: 'all',
    rhToolboxActiveToolId: '',
    rhToolboxSearchQuery: '',
    rhToolboxUserParams: {},
    materialOrder: [],
    excludedMaterialIds: [],
    instanceType: '',
    status: 'idle',
    taskId: '',
    urls: [],
    imageUrl: '',
    imageUrls: [],
    videoUrl: '',
    videoUrls: [],
    audioUrl: '',
    audioUrls: [],
    outputText: '',
    error: '',
  },
  ...(import.meta.env?.DEV ? {
    'rh-toolbox-maker': {
      rhToolboxMakerTitle: '[text]',
      rhToolboxMakerId: 'image-cutout-v1',
      rhToolboxMakerDescription: '[text]',
      rhToolboxMakerCategoryId: 'image-tools',
      rhToolboxMakerWebappId: '',
      rhToolboxMakerCapabilities: 'image.cutout\nimage.edit',
      rhToolboxMakerEnabled: true,
      rhToolboxMakerShowInNode: true,
      rhToolboxMakerAccent: '#22c55e',
      rhToolboxMakerPollIntervalMs: 5000,
      rhToolboxMakerMaxPolls: 480,
      rhToolboxMakerInputs: [
        {
          rowId: 'input-1',
          key: 'source-image',
          label: '[text]',
          kind: 'image',
          rhNodeId: '7',
          fieldName: 'image',
          required: true,
          uploadAsset: true,
        },
      ],
      rhToolboxMakerOutputs: [
        {
          rowId: 'output-1',
          key: 'output-image',
          label: '[text]',
          kind: 'image',
          role: 'append-output',
        },
      ],
      rhToolboxMakerUserParams: [],
      rhToolboxMakerFixedParams: [],
      text: '',
      outputText: '',
    },
  } : {}),
  loop: { mode: 'serial', kind: 'image', outputs: [], progress: { done: 0, total: 0, ok: 0, fail: 0 } },
  'pick-from-set': { pickKind: 'image', pickIndex: 1 },
  'image-compare': { mode: 'slider', align: 'contain', split: 50, opacity: 50, threshold: 24 },
  'panorama-3d': {
    panoramaRatio: 'ultrawide',
    panoramaCustomW: 21,
    panoramaCustomH: 9,
    panoramaYaw: 0,
    panoramaPitch: 0,
    panoramaFov: 75,
    panoramaAutoRotate: false,
    panoramaPanelMode: 'text',
    panoramaGenerationMode: 'text',
    panoramaSizeLevel: '1K',
    panoramaPrompt: '',
    panoramaPromptFinal: '',
    panoramaViewerPosition: '',
    panoramaViewCenter: '',
    panoramaSourceUrl: '',
    panoramaGeneratedUrl: '',
    panoramaReferenceUrl: '',
    panoramaGeneratedHistory: [],
    panoramaCameraViews: [],
    panoramaActiveCameraViewId: '',
    panoramaHotspots: [],
    panoramaAvatars: [],
    panoramaAvatarKeyframes: [],
    panoramaKeyframeSequenceCount: 8,
    panoramaOcclusionMasks: [],
    panoramaOcclusionMaskVisible: true,
    panoramaActiveAvatarId: '',
    panoramaSceneSnapshot: null,
    panoramaControlSnapshotUrl: '',
    panoramaActionPrompt: '',
    panoramaActionPlan: null,
    panoramaAvatarPanelOpen: true,
    panoramaAvatarPickMode: false,
    panoramaAvatarIkEditMode: false,
    panoramaActorOverlayVisible: true,
    panoramaCompositionGuide: 'off',
    panoramaSceneLegendVisible: true,
    panoramaScenePrompt: '',
    panoramaShotCamera: {
      mode: 'panorama-view',
      presetId: 'full-body',
      targetAvatarId: '',
      targetBone: 'body',
      framingRatio: '16:9',
      closeupStrength: 28,
      lowAngle: 10,
    },
    imageUrl: '',
    imageUrls: [],
    urls: [],
    status: 'idle',
  },
  'director-stage-v2': {
    kind: 'director-stage-v2',
    directorStageObjects: [],
    directorStageView: { yaw: 38, pitch: 24, distance: 9, fov: 42, target: { x: 0, y: 1, z: 0 } },
    directorStageSelectedId: '',
    directorStageSnapshot: null,
    directorStagePrompt: '',
    directorStageStatus: '',
    imageUrl: '',
    imageUrls: [],
    urls: [],
    prompt: '',
    outputText: '',
    text: '',
    status: 'idle',
  },
  'director-stage-v4': {
    kind: 'director-stage-v4',
    directorStageV4Project: null,
    directorStageV4Snapshot: null,
    directorStageV4Prompt: '',
    directorStageV4Status: '',
    imageUrl: '',
    imageUrls: [],
    urls: [],
    prompt: '',
    outputText: '',
    text: '',
    status: 'idle',
  },
  'drawing-board': { boardRatio: '16:9', boardWidth: 960, boardHeight: 540, boardElements: [], boardColor: '#111827', boardStrokeSize: 5 },
  'grid-crop': { rows: 3, cols: 3, gap: 0 },
  'grid-editor': {
    gridEditorRows: 3,
    gridEditorCols: 3,
    gridEditorWidth: 1200,
    gridEditorHeight: 1200,
    gridEditorGap: 0,
    gridEditorBackground: '#111827',
    gridEditorFit: 'adaptive',
    gridEditorShowIndexes: false,
    gridEditorOrder: [],
    gridEditorLocalItems: [],
    gridEditorHiddenIds: [],
  },
  'remove-ai-watermark': {
    aiWatermarkMode: 'smart',
    aiWatermarkProcessAll: false,
    aiWatermarkOptions: {
      mark: 'auto',
      detect: true,
      inpaint: true,
      inpaintMethod: 'ns',
      inpaintStrength: 0.85,
      stripMetadata: true,
      runInvisible: false,
      regions: [],
      backend: 'cv2',
      eraseMethod: 'telea',
      dilate: 3,
      pipeline: 'default',
      device: 'auto',
      steps: 50,
      humanize: 0,
      unsharp: 0,
      maxResolution: 0,
      minResolution: 1024,
      controlnetScale: 1,
      auto: false,
      adaptivePolish: false,
      restoreFaces: false,
      restoreFacesWeight: 0.5,
      keepStandardMetadata: true,
      noVisible: false,
    },
  },
};

function normalizeNewNodeData(type: NodeType, data: Record<string, any>): Record<string, any> {
  return repairPlaceholderNodeData(type, data);
}

const EXECUTABLE_NODE_TYPES_EXACT = new Set<string>([
  'text-v2', 'image', 'image-v3', 'image-v4', 'rh-angle-ctrl', 'rh-angle-ctrl-v2', 'ecommerce-creative', 'video-remove-subtitles', 'video-remove-watermark', 'edit',
  'multi-angle-3d', 'panorama-720', 'penguin-portrait',
  'video', 'seedance', 'seedance-2-5', 'audio', 'llm', 'runninghub', 'runninghub-wallet',
  'seedance-script-director-agent',
  'rh-tools', 'rh-toolbox',
  'resize', 'upscale', 'grid-crop', 'grid-editor', 'remove-bg', 'combine', 'image-compare', 'drawing-board',
  'panorama-3d', 'director-stage-v4',
  'frame-extractor', 'frame-pair',
  'upload',
  'loop', 'pick-from-set',
  'cinematic', 'video-motion', 'multi-angle-visual', 'pose-master', 'aggregate-parser',
  'remove-ai-watermark',
  'output',
]);

const EXECUTABLE_NODE_PREFIXES: string[] = [
  'llm-',
];

/**
 */
const isExecutableNodeType = (type: string): boolean => {
  if (!type) return false;
  if (EXECUTABLE_NODE_TYPES_EXACT.has(type)) return true;
  for (let i = 0; i < EXECUTABLE_NODE_PREFIXES.length; i++) {
    if (type.startsWith(EXECUTABLE_NODE_PREFIXES[i])) return true;
  }
  return false;
};

const buildExecutableBatches = (nodes: Node[], edges: Edge[]): string[][] => {
  const exeNodes = nodes.filter((n) => n.type && isExecutableNodeType(n.type));
  const exeIds = new Set(exeNodes.map((n) => n.id));
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();
  exeIds.forEach((id) => {
    inDegree.set(id, 0);
    adj.set(id, []);
  });

  for (const e of edges) {
    if (exeIds.has(e.source) && exeIds.has(e.target) && e.source !== e.target) {
      adj.get(e.source)!.push(e.target);
      inDegree.set(e.target, (inDegree.get(e.target) || 0) + 1);
    }
  }

  const remaining = new Set(exeIds);
  const batches: string[][] = [];
  while (remaining.size > 0) {
    const batch = exeNodes
      .map((n) => n.id)
      .filter((id) => remaining.has(id) && (inDegree.get(id) || 0) === 0);
    const effectiveBatch = batch.length > 0
      ? batch
      : exeNodes.map((n) => n.id).filter((id) => remaining.has(id));
    batches.push(effectiveBatch);
    for (const id of effectiveBatch) {
      remaining.delete(id);
      for (const next of adj.get(id) || []) {
        inDegree.set(next, (inDegree.get(next) || 0) - 1);
      }
    }
  }

  return batches;
};

const SNAP_GRID: [number, number] = [20, 20];
const EDGE_MOTION_HEAVY_EDGE_COUNT = 36;
const DECORATIVE_EDGE_MOTION_LIMIT = 36;

function countActiveThemeEdges(state: any) {
  const edges = Array.isArray(state?.edges) ? state.edges : [];
  const selectedNodeIds = new Set<string>();
  if (state?.nodeLookup?.forEach) {
    state.nodeLookup.forEach((node: any, nodeId: string) => {
      if (node?.selected) selectedNodeIds.add(nodeId || node.id);
    });
  }
  if (Array.isArray(state?.nodes)) {
    for (const node of state.nodes) {
      if (node?.selected) selectedNodeIds.add(node.id);
    }
  }
  return edges.reduce((count: number, edge: any) => {
    if (!edge) return count;
    return count + (edge.selected || selectedNodeIds.has(edge.source) || selectedNodeIds.has(edge.target) ? 1 : 0);
  }, 0);
}
const EDGE_MOTION_RELEASE_DELAY_MS = 160;
const ALIGN_THRESHOLD = 6;
const ALIGN_SEARCH_RADIUS = 400;
const SMART_ALIGN_THROTTLE_MS = 50;

type AlignGuideCandidate = {
  id: string;
  left: number;
  centerX: number;
  right: number;
  top: number;
  centerY: number;
  bottom: number;
};

function buildAlignGuideCandidates(sourceNodes: Node[], excludedIds: Set<string>): AlignGuideCandidate[] {
  const candidates: AlignGuideCandidate[] = [];
  for (const item of sourceNodes) {
    if (!item?.id || excludedIds.has(item.id)) continue;
    if (item.id === BULK_PHANTOM_ID || item.id === SEL_CONNECTOR_ID || String(item.id).startsWith('_alt-ph-')) continue;
    const width = (item as any).width || (item as any).measured?.width || 200;
    const height = (item as any).height || (item as any).measured?.height || 100;
    const left = item.position.x;
    const top = item.position.y;
    candidates.push({
      id: item.id,
      left,
      centerX: left + width / 2,
      right: left + width,
      top,
      centerY: top + height / 2,
      bottom: top + height,
    });
  }
  return candidates;
}

function alignGuidesSignature(vertical: number[], horizontal: number[]) {
  return `${vertical.join(',')}|${horizontal.join(',')}`;
}

interface SendNodeSpec {
  type: NodeType;
  data: Record<string, any>;
}

function mediaItemsFromSendables(items: SendableMaterial[], kind: MediaKind): MediaItem[] {
  return items
    .map(sendableToMediaItem)
    .filter((item): item is MediaItem => !!item && item.kind === kind);
}

function buildSendNodeSpecs(materials: SendableMaterial[], mode: SendTargetMode): SendNodeSpec[] {
  const buckets = bucketSendableMaterials(materials);
  const specs: SendNodeSpec[] = [];
  const textValues = buckets.text.map((item) => (item.text || '').trim()).filter(Boolean);
  const mediaKinds: MediaKind[] = ['image', 'video', 'audio'];

  if (mode === 'material-set') {
    for (const kind of ['image', 'video', 'audio', 'text'] as MaterialSetKind[]) {
      if (buckets[kind].length === 0) continue;
      specs.push({
        type: 'material-set',
        data: materialSetItemsToData(kind, buckets[kind]),
      });
    }
    return specs;
  }

  if (mode === 'output') {
    for (const kind of mediaKinds) {
      const items = mediaItemsFromSendables(buckets[kind], kind);
      if (items.length === 0) continue;
      specs.push({
        type: 'output',
        data: {
          ...createOutputDataFromItems(kind, items),
          sendSource: 'cross-canvas',
        },
      });
    }
    if (textValues.length > 0) {
      specs.push({
        type: 'output',
        data: {
          directOutputText: textValues.join('\n\n'),
          directTextSegments: textValues,
          textSegments: textValues,
          sendSource: 'cross-canvas',
        },
      });
    }
    return specs;
  }

  if (mode === 'split-upload') {
    for (const kind of mediaKinds) {
      const items = mediaItemsFromSendables(buckets[kind], kind);
      for (const item of items) {
        specs.push({
          type: 'upload',
          data: createUploadDataFromItems(kind, [item]),
        });
      }
    }
    textValues.forEach((text) => {
      specs.push({ type: 'text', data: { prompt: text, text } });
    });
    return specs;
  }

  for (const kind of mediaKinds) {
    const items = mediaItemsFromSendables(buckets[kind], kind);
    if (items.length === 0) continue;
    specs.push({
      type: 'upload',
      data: createUploadDataFromItems(kind, items),
    });
  }
  textValues.forEach((text) => {
    specs.push({ type: 'text', data: { prompt: text, text } });
  });
  return specs;
}

function basePositionForAppend(existingNodes: Node[]): { x: number; y: number } {
  const normalNodes = existingNodes.filter((node) => node.id !== BULK_PHANTOM_ID && node.id !== SEL_CONNECTOR_ID);
  if (normalNodes.length === 0) return { x: 80, y: 80 };
  const rects = normalNodes.map((node) => rectOf(node));
  const maxRight = Math.max(...rects.map((rect) => rect.x + rect.w));
  const minY = Math.min(...rects.map((rect) => rect.y));
  return { x: maxRight + 120, y: minY };
}

function materialNodesFromSpecs(
  specs: SendNodeSpec[],
  existingNodes: Node[],
  base: { x: number; y: number },
  bridge?: { signature: string; mode: SendTargetMode; sourceCanvasId?: string | null; sourceNodeIds?: string[] },
): Node[] {
  const stamp = Date.now();
  const desired = specs.map((spec, index) => {
    const size = defaultSizeOf(spec.type);
    return {
      x: base.x + (index % 2) * (size.w + 80),
      y: base.y + Math.floor(index / 2) * (size.h + 80),
      w: size.w,
      h: size.h,
    };
  });
  const offset = placeBatchNodes(desired, existingNodes, {
    source: 'placement:send-materials',
  });
  return specs.map((spec, index) => ({
    id: `${spec.type}-send-${stamp}-${index}-${Math.random().toString(36).slice(2, 7)}`,
    type: spec.type,
    position: {
      x: desired[index].x + offset.dx,
      y: desired[index].y + offset.dy,
    },
    selected: true,
    data: {
      ...(INITIAL_DATA[spec.type] || {}),
      ...spec.data,
      sentFromMaterialBridge: true,
      sendBridgeSignature: bridge?.signature || '',
      sendBridgeMode: bridge?.mode,
      sendBridgeSourceCanvasId: bridge?.sourceCanvasId || undefined,
      sendBridgeSourceNodeIds: bridge?.sourceNodeIds || [],
      sendBridgeCreatedAt: stamp,
    },
  })) as Node[];
}

function placeInstantiatedNodeFragment(
  instance: InstantiatedSendNodeFragment,
  existingNodes: Node[],
): InstantiatedSendNodeFragment {
  if (instance.nodes.length === 0) return instance;
  const desiredRects = instance.nodes.map((node) => rectOf(node));
  const offset = placeBatchNodes(desiredRects, existingNodes, {
    source: 'placement:send-node-fragment',
  });
  if (offset.dx === 0 && offset.dy === 0) return instance;
  return {
    ...instance,
    nodes: instance.nodes.map((node) => ({
      ...node,
      position: {
        x: (node.position?.x ?? 0) + offset.dx,
        y: (node.position?.y ?? 0) + offset.dy,
      },
    })),
  };
}

function sourceNodeIdsFromMaterials(materials: SendableMaterial[]): string[] {
  const ids = new Set<string>();
  materials.forEach((item) => {
    if (typeof item.sourceNodeId === 'string' && item.sourceNodeId.trim()) {
      ids.add(item.sourceNodeId.trim());
    }
  });
  return [...ids].sort();
}

function removeDuplicateSendBridgeNodes(
  nodes: Node[],
  edges: Edge[],
  materials: SendableMaterial[],
  signature: string,
  sourceCanvasId?: string | null,
): { nodes: Node[]; edges: Edge[]; removed: number } {
  const materialKeys = new Set(
    materials
      .map((item) => sendableMaterialKey(item))
      .filter(Boolean),
  );
  const currentSourceNodeIds = new Set(sourceNodeIdsFromMaterials(materials));
  const normalizedSourceCanvasId = typeof sourceCanvasId === 'string' ? sourceCanvasId : '';
  const removeIds = new Set<string>();
  for (const node of nodes) {
    const data = node.data as any;
    if (!data?.sentFromMaterialBridge) continue;
    if (signature && data.sendBridgeSignature === signature) {
      removeIds.add(node.id);
      continue;
    }
    const nodeSourceCanvasId = typeof data.sendBridgeSourceCanvasId === 'string' ? data.sendBridgeSourceCanvasId : '';
    const nodeSourceIds: string[] = Array.isArray(data.sendBridgeSourceNodeIds)
      ? data.sendBridgeSourceNodeIds.filter(
          (value: unknown): value is string => typeof value === 'string' && Boolean(value.trim()),
        )
      : [];
    const sharesSourceNode =
      currentSourceNodeIds.size > 0 &&
      nodeSourceIds.some((nodeId) => currentSourceNodeIds.has(nodeId));
    const bridgeFromSameSourceCanvas =
      Boolean(normalizedSourceCanvasId) &&
      nodeSourceCanvasId === normalizedSourceCanvasId;
    if (sharesSourceNode || bridgeFromSameSourceCanvas) {
      removeIds.add(node.id);
      continue;
    }
    if (data.sendBridgeSignature) continue;
    const nodeKeys = collectSendableMaterialsFromNode(node)
      .map((item) => sendableMaterialKey(item))
      .filter(Boolean);
    if (nodeKeys.length > 0 && nodeKeys.every((key) => materialKeys.has(key))) {
      removeIds.add(node.id);
    }
  }
  if (removeIds.size === 0) return { nodes, edges, removed: 0 };
  return {
    nodes: nodes.filter((node) => !removeIds.has(node.id)),
    edges: edges.filter((edge) => !removeIds.has(edge.source) && !removeIds.has(edge.target)),
    removed: removeIds.size,
  };
}

function centerOfMaterialNodes(nodes: Node[]): { x: number; y: number } | null {
  if (nodes.length === 0) return null;
  const rects = nodes.map((node) => rectOf(node));
  const minX = Math.min(...rects.map((rect) => rect.x));
  const minY = Math.min(...rects.map((rect) => rect.y));
  const maxX = Math.max(...rects.map((rect) => rect.x + rect.w));
  const maxY = Math.max(...rects.map((rect) => rect.y + rect.h));
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
}

const nodeTypes = NODE_REGISTRY.reduce<Record<string, any>>((acc, m) => {
  acc[m.type] = withNodeSerialBadge(SPECIFIC_NODES[m.type] || PlaceholderNode);
  return acc;
}, {});
for (const [type, Component] of Object.entries(SPECIFIC_NODES)) {
  if (!nodeTypes[type]) nodeTypes[type] = withNodeSerialBadge(Component || PlaceholderNode);
}
for (const type of LEGACY_PLACEHOLDER_NODE_TYPES) {
  nodeTypes[type] = withNodeSerialBadge(PlaceholderNode);
}
nodeTypes.groupBox = withNodeSerialBadge(GroupBoxNode);
nodeTypes.selectionConnector = SelectionConnectorNode;

function BulkPhantomNode() {
  return (
    <>
      <Handle type="target" position={Position.Left} style={{ opacity: 0, width: 1, height: 1, minWidth: 0, minHeight: 0, border: 'none', background: 'transparent' }} />
      <Handle type="source" position={Position.Right} style={{ opacity: 0, width: 1, height: 1, minWidth: 0, minHeight: 0, border: 'none', background: 'transparent' }} />
    </>
  );
}
nodeTypes.bulkPhantom = BulkPhantomNode;
const BULK_PHANTOM_ID = '__bulk_phantom__';

function isInternalCanvasNode(node: Node | null | undefined): boolean {
  const id = String(node?.id || '');
  return (
    !id ||
    id === BULK_PHANTOM_ID ||
    id === SEL_CONNECTOR_ID ||
    id.startsWith('_alt-ph-') ||
    node?.type === 'bulkPhantom' ||
    node?.type === 'selectionConnector'
  );
}

function findNearestNavigableNode(nodes: Node[], center: { x: number; y: number }): Node | null {
  const valid = (node: Node, includeGroups: boolean) => {
    if (isInternalCanvasNode(node)) return false;
    if ((node as any).hidden) return false;
    if (!includeGroups && node.type === 'groupBox') return false;
    return true;
  };
  const candidates = nodes.filter((node) => valid(node, false));
  const fallbackCandidates = candidates.length > 0 ? candidates : nodes.filter((node) => valid(node, true));
  let best: Node | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  fallbackCandidates.forEach((node) => {
    const rect = rectOf(node);
    const nodeCenter = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
    const dx = nodeCenter.x - center.x;
    const dy = nodeCenter.y - center.y;
    const distance = dx * dx + dy * dy;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = node;
    }
  });
  return best;
}

function pulseNearestNode(nodeId: string) {
  window.setTimeout(() => {
    const css = (window as any).CSS;
    const safeId = typeof css?.escape === 'function'
      ? css.escape(nodeId)
      : nodeId.replace(/["\\]/g, '\\$&');
    const el = document.querySelector(`.react-flow__node[data-id="${safeId}"]`) as HTMLElement | null;
    if (!el) return;
    el.classList.remove('t8-nearest-node-pulse');
    void el.offsetWidth;
    el.classList.add('t8-nearest-node-pulse');
    window.setTimeout(() => el.classList.remove('t8-nearest-node-pulse'), 1300);
  }, 460);
}

const edgeTypes = {
  default: DeletableEdge,
  deletable: DeletableEdge,
};

const IMAGE_V3_FIXED_WIDTH = 370;
const IMAGE_V3_FIXED_HEIGHT = 500;

function normalizeImageV3NodeSize(node: Node): Node {
  if (node.type !== 'image-v3') return node;
  const measured = (node as any).measured;
  const style = { ...(node.style || {}), width: IMAGE_V3_FIXED_WIDTH, height: IMAGE_V3_FIXED_HEIGHT };
  const alreadyFixed =
    node.width === IMAGE_V3_FIXED_WIDTH &&
    node.height === IMAGE_V3_FIXED_HEIGHT &&
    (node.style as any)?.width === IMAGE_V3_FIXED_WIDTH &&
    (node.style as any)?.height === IMAGE_V3_FIXED_HEIGHT &&
    (!measured || (measured.width === IMAGE_V3_FIXED_WIDTH && measured.height === IMAGE_V3_FIXED_HEIGHT));
  if (alreadyFixed) return node;
  return {
    ...node,
    width: IMAGE_V3_FIXED_WIDTH,
    height: IMAGE_V3_FIXED_HEIGHT,
    measured: measured ? { ...measured, width: IMAGE_V3_FIXED_WIDTH, height: IMAGE_V3_FIXED_HEIGHT } : measured,
    style,
    data: { ...node.data, imageV3CompactWidthV2: true },
  } as Node;
}

export interface AddNodeOptions {
  atScreen?: { x: number; y: number };
  data?: Record<string, any>;
}

export type AddNodeFn = (type: NodeType, options?: AddNodeOptions) => void;

export interface InsertWorkflowOptions {
  atScreen?: { x: number; y: number };
  title?: string;
}

export type InsertWorkflowFn = (fragment: SendNodeFragment, options?: InsertWorkflowOptions) => void;

const MEDIA_EXTENSIONS: Record<MediaKind, string[]> = {
  image: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'],
  video: ['mp4', 'webm', 'mov', 'm4v', 'mkv'],
  audio: ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac'],
};

const INTERNAL_NODE_PASTE_DELAY_MS = 120;
const EXTERNAL_MEDIA_PASTE_DEDUPE_MS = 900;

function inferCanvasMediaKind(file: File): MediaKind | null {
  const mime = file.type || '';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  const ext = (file.name || '').split('.').pop()?.toLowerCase();
  if (!ext) return null;
  if (MEDIA_EXTENSIONS.image.includes(ext)) return 'image';
  if (MEDIA_EXTENSIONS.video.includes(ext)) return 'video';
  if (MEDIA_EXTENSIONS.audio.includes(ext)) return 'audio';
  return null;
}

function fallbackMediaName(file: File, kind: MediaKind, index: number): string {
  if (file.name) return file.name;
  const ext = kind === 'image' ? 'png' : kind === 'video' ? 'mp4' : 'wav';
  return `canvas-${kind}-${Date.now()}-${index + 1}.${ext}`;
}

async function uploadCanvasMediaFile(file: File, kind: MediaKind, index: number): Promise<MediaItem> {
  const fileName = fallbackMediaName(file, kind, index);
  const fd = new FormData();
  fd.append('file', file, fileName);
  const res = await fetch('/api/files/upload', { method: 'POST', body: fd });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
  }
  if (!json.success || !json.data?.url) {
    throw new Error(json.error || '[text]');
  }
  return {
    kind,
    url: json.data.url,
    name: fileName,
    size: file.size,
    mime: file.type,
  };
}

function collectCanvasMediaFiles(dataTransfer: DataTransfer | null | undefined): File[] {
  if (!dataTransfer) return [];
  const files: File[] = [];
  const seen = new Set<string>();
  const push = (file: File | null) => {
    if (!file || !inferCanvasMediaKind(file)) return;
    const key = canvasMediaFileKey(file);
    if (seen.has(key)) return;
    seen.add(key);
    files.push(file);
  };
  Array.from(dataTransfer.files || []).forEach(push);
  Array.from(dataTransfer.items || []).forEach((item) => {
    if (item.kind === 'file') push(item.getAsFile());
  });
  return files;
}

function canvasMediaFileKey(file: File): string {
  return `${file.name || 'clipboard-file'}|${file.size}|${file.type || 'application/octet-stream'}`;
}

function hasFileTransfer(dataTransfer: DataTransfer | null | undefined): boolean {
  return Array.from(dataTransfer?.types || []).includes('Files');
}

function findUploadNodeIdFromTarget(target: EventTarget | Element | null | undefined): string {
  if (typeof Element === 'undefined') return '';
  if (!(target instanceof Element)) return '';
  const el = target.closest('[data-upload-node-id]') as HTMLElement | null;
  return String(el?.dataset?.uploadNodeId || '').trim();
}

function chooseUploadReplacementKind(existingKind: any, buckets: Record<MediaKind, File[]>, firstKind: MediaKind | null): MediaKind | null {
  const current = (['image', 'video', 'audio'] as MediaKind[]).includes(existingKind) ? existingKind as MediaKind : null;
  if (current && buckets[current].length > 0) return current;
  return firstKind;
}

function isTextEditingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  const tag = el?.tagName?.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || !!el?.isContentEditable;
}

function isCanvasOverviewShortcutBlocked(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const el = target as HTMLElement;
  if (el === document.body || el === document.documentElement) return false;
  if (isTextEditingTarget(el)) return true;
  return !!el.closest(
    [
      'button',
      'a',
      '[role="button"]',
      '[data-canvas-floating-ui]',
      '.react-flow__node',
      '.t8-canvas-toolbar',
      '.t8-context-menu',
      '.t8-sidebar',
    ].join(','),
  );
}










function getReactFlowHandleInfo(target: EventTarget | null): {
  nodeId: string;
  handleType: 'source' | 'target';
  handleId: string | null;
} | null {
  if (!(target instanceof Element)) return null;
  const handleEl = target.closest('.react-flow__handle') as HTMLElement | null;
  if (!handleEl) return null;
  const nodeId =
    handleEl.getAttribute('data-nodeid') ||
    handleEl.closest('.react-flow__node')?.getAttribute('data-id') ||
    '';
  const rawType =
    handleEl.getAttribute('data-handletype') ||
    (handleEl.classList.contains('source') ? 'source' : handleEl.classList.contains('target') ? 'target' : '');
  if (!nodeId || (rawType !== 'source' && rawType !== 'target')) return null;
  return {
    nodeId,
    handleType: rawType,
    handleId: handleEl.getAttribute('data-handleid') || null,
  };
}

const MODEL_USAGE_HELP_TEXT = `特别注意事项：

如果不小心网页崩溃等，但是实际任务没失败，需要去网站异步任务看下。任务详情中可以查看 Task ID、状态和下载地址。

图像模型注意事项：
gpt-image-2模型（default分组）可以出1K，2K，4K图，2K，4K不一定稳定；遇到系统错误时可以降低分辨率重试。
nano-banana系列建议使用对应的 Gemini 分组，高分辨率任务请关注模型支持范围。

视频模型注意事项：
veo-omni模型，需要使用default分组（veo-omnii模型是2026.06.06刚上架的）。
sora-2模型，支持sora-vip分组以及default默认分组的FAL模型。
Seedance等异步任务即使页面中断，仍可通过任务记录继续查询。

音频模型注意事项：
suno v5.5模型（Default分组）支持生成，翻唱，延长，一次生成两首歌。

LLM模型有时候因为官方问题会出现速度慢，失败等现象，请稍后重试或切换可用模型。`;

interface CanvasInnerProps {
  onAddNodeRef?: React.MutableRefObject<AddNodeFn | null>;
  onInsertWorkflowRef?: React.MutableRefObject<InsertWorkflowFn | null>;
}

function CanvasInner({ onAddNodeRef, onInsertWorkflowRef }: CanvasInnerProps) {
  const activeId = useCanvasStore(s => s.activeId);
  const canvases = useCanvasStore(s => s.canvases);
  const loadCanvases = useCanvasStore(s => s.loadCanvases);
  const setActive = useCanvasStore(s => s.setActive);
  const theme = useThemeStore(s => s.theme);
  const style = useThemeStore(s => s.style);
  const templateId = useThemeStore(s => s.templateId);
  const customTemplates = useThemeStore(s => s.customTemplates);
  const shortcuts = useShortcutStore((s) => s.shortcuts);
  const shortcutText = useCallback((actionId: string) => formatShortcutList(shortcuts[actionId]), [shortcuts]);
  const currentTemplate = useMemo(
    () => resolveThemeTemplate(templateId, customTemplates),
    [templateId, customTemplates],
  );
  const themeTokens = getTemplateMode(currentTemplate, theme).tokens;
  const { screenToFlowPosition, setCenter, getViewport, setViewport, fitView } = useReactFlow();
  const [nodes, setNodes] = useState<Node[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadedCanvasId, setLoadedCanvasId] = useState<string | null>(null);
  const saveTimersByCanvasRef = useRef<Map<string, number>>(new Map());
  const pendingSaveByCanvasRef = useRef<Map<string, { nodes: Node[]; edges: Edge[]; snapshot: string; nextNodeSerialId: number }>>(new Map());
  const lastSavedByCanvasRef = useRef<Map<string, string>>(new Map());
  const lastSavedNodeCountByCanvasRef = useRef<Map<string, number>>(new Map());
  const nextNodeSerialIdRef = useRef(1);
  const allowEmptySaveCanvasIdsRef = useRef<Set<string>>(new Set());
  const edgeMotionReleaseTimerRef = useRef<number | null>(null);
  const [viewportMoving, setViewportMoving] = useState(false);
  const [nodeDragging, setNodeDragging] = useState(false);
  const [dragSaveTick, setDragSaveTick] = useState(0);
  const lastDone = useRunBusStore((s) => s.lastDone);

  const [selectedCount, setSelectedCount] = useState(0);
  const clipboardRef = useRef<{ nodes: Node[]; edges: Edge[]; incomingEdges?: Edge[]; outgoingEdges?: Edge[] } | null>(null);
  const [clipboardCount, setClipboardCount] = useState(0);
  const pasteSerialRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastCanvasPointerRef = useRef<{ x: number; y: number } | null>(null);
  const internalPasteTimerRef = useRef<number | null>(null);
  const lastExternalMediaPasteRef = useRef<{ signature: string; at: number } | null>(null);

  const [picker, setPicker] = useState<{
    fromNodeId: string;
    fromHandleType: 'source' | 'target';
    flowPos: { x: number; y: number };
    screenPos: { x: number; y: number };
  } | null>(null);
  const connectingFromRef = useRef<{
    nodeId: string;
    handleType: 'source' | 'target';
  } | null>(null);
  const isConnectionDraggingRef = useRef(false);
  const connectionPanModeRef = useRef(false);
  const connectionPanPointerRef = useRef<{ x: number; y: number } | null>(null);
  const [connectionPanModeActive, setConnectionPanModeActive] = useState(false);
  const [modelHelpOpen, setModelHelpOpen] = useState(false);
  const [agentPanelOpen, setAgentPanelOpen] = useState(false);
  const [miniMapCollapsed, setMiniMapCollapsed] = useState(false);
  const [edgePathMode, setEdgePathMode] = useState<EdgePathMode>(() => (
    window.localStorage.getItem('t8-edge-path-mode') === 'curve' ? 'curve' : 'step'
  ));
  
  const selConnectorEnsureRef = useRef(false);
  useEffect(() => {
    const curNodes = nodes;
    const selIds: string[] = [];
    for (let i = 0; i < curNodes.length; i++) {
      const n = curNodes[i];
      if (n.selected && n.type !== 'groupBox' && isVisibleCanvasNode(n)) {
        selIds.push(n.id);
      }
    }
    const hasConnector = curNodes.some((n) => n.id === SEL_CONNECTOR_ID);

    if (selIds.length >= 2) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const n of curNodes) {
        if (!selIds.includes(n.id)) continue;
        const nx = n.position.x;
        const ny = n.position.y;
        const nw = (n as any).measured?.width || (n as any).width || 320;
        const nh = (n as any).measured?.height || (n as any).height || 100;
        if (nx < minX) minX = nx;
        if (ny < minY) minY = ny;
        if (nx + nw > maxX) maxX = nx + nw;
        if (ny + nh > maxY) maxY = ny + nh;
      }
      const centerY = (minY + maxY) / 2;
      const posX = maxX + 18;
      const posY = centerY - 6;

      setNodes((ns) => {
        const existing = ns.find((n) => n.id === SEL_CONNECTOR_ID);
        if (existing) {
          if (existing.position.x !== posX || existing.position.y !== posY) {
            return ns.map((n) =>
              n.id === SEL_CONNECTOR_ID ? { ...n, position: { x: posX, y: posY } } : n
            );
          }
          return ns;
        }
        return [
          ...ns,
          {
            id: SEL_CONNECTOR_ID,
            type: 'selectionConnector',
            position: { x: posX, y: posY },
            data: {},
            draggable: false,
            selectable: false,
            deletable: false,
            zIndex: 9998,
            style: { pointerEvents: 'none' },
          } as Node,
        ];
      });
      selConnectorEnsureRef.current = true;
    } else if (hasConnector) {
      setNodes((ns) => ns.filter((n) => n.id !== SEL_CONNECTOR_ID));
      selConnectorEnsureRef.current = false;
    }
  }, [nodes]);
const altDragCloneRef = useRef<{
    placeholderIds: Map<string, string>; // origId -> placeholderId
  } | null>(null);
  const dragAlignCandidatesRef = useRef<AlignGuideCandidate[] | null>(null);
  const lastAlignGuideSignatureRef = useRef('');
  const lastSmartAlignAtRef = useRef(0);

  const setConnectionPanMode = useCallback((enabled: boolean) => {
    connectionPanModeRef.current = enabled;
    connectionPanPointerRef.current = null;
    setConnectionPanModeActive((current) => (current === enabled ? current : enabled));
    if (typeof document !== 'undefined') {
      document.body.classList.toggle('connection-pan-mode', enabled);
    }
  }, []);

  const resetConnectionPanMode = useCallback(() => {
    isConnectionDraggingRef.current = false;
    setConnectionPanMode(false);
  }, [setConnectionPanMode]);

  const clearEdgeMotionReleaseTimer = useCallback(() => {
    if (edgeMotionReleaseTimerRef.current) {
      window.clearTimeout(edgeMotionReleaseTimerRef.current);
      edgeMotionReleaseTimerRef.current = null;
    }
  }, []);

  const releaseEdgeMotionSoon = useCallback((setter: (value: boolean) => void) => {
    clearEdgeMotionReleaseTimer();
    edgeMotionReleaseTimerRef.current = window.setTimeout(() => {
      setter(false);
      edgeMotionReleaseTimerRef.current = null;
    }, EDGE_MOTION_RELEASE_DELAY_MS);
  }, [clearEdgeMotionReleaseTimer]);

  const handleViewportMoveStart = useCallback(() => {
    clearEdgeMotionReleaseTimer();
    setViewportMoving(true);
  }, [clearEdgeMotionReleaseTimer]);

  const handleViewportMoveEnd = useCallback(() => {
    releaseEdgeMotionSoon(setViewportMoving);
  }, [releaseEdgeMotionSoon]);

  const bulkReconnectRef = useRef<{
    fromNodeId: string;
    handleType: 'source' | 'target';
    edges: Edge[];
  } | null>(null);

  const nodesRef = useRef<Node[]>([]);
  const edgesRef = useRef<Edge[]>([]);
  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);
  useEffect(() => {
    edgesRef.current = edges;
  }, [edges]);
  useEffect(() => {
    window.localStorage.setItem('t8-edge-path-mode', edgePathMode);
  }, [edgePathMode]);

  const assignActiveNodeSerials = useCallback((incomingNodes: Node[], existingNodes?: Node[]) => {
    const result = assignFreshNodeSerials(incomingNodes, existingNodes || nodesRef.current, nextNodeSerialIdRef.current);
    nextNodeSerialIdRef.current = result.nextNodeSerialId;
    return result.nodes;
  }, []);

  const markManualNodeDeletion = useCallback(
    (nodeIds: Iterable<string>, beforeNodes?: Node[]) => {
      if (!activeId) return;
      const idList = [...nodeIds].filter((id) => typeof id === 'string' && id.trim());
      if (idList.length === 0) return;
      markCanvasNodesDeleted(activeId, idList);
      const removeIds = new Set(idList);
      const baseNodes = beforeNodes || nodesRef.current;
      const remaining = baseNodes.filter((node) => node.id !== BULK_PHANTOM_ID && node.id !== SEL_CONNECTOR_ID && !removeIds.has(node.id));
      if (remaining.length === 0) {
        allowEmptySaveCanvasIdsRef.current.add(activeId);
      }
    },
    [activeId],
  );

  useEffect(() => {
    const onOpenSendMaterials = (event: Event) => {
      const detail = (event as CustomEvent<{
        materials?: SendableMaterial[];
        nodeFragment?: SendNodeFragment;
        sourceLabel?: string;
        defaultMode?: SendTargetMode;
        atScreen?: { x: number; y: number };
      }>).detail || {};
      const materials = Array.isArray(detail.materials) ? detail.materials : [];
      const nodeFragment = detail.nodeFragment?.nodes?.length ? detail.nodeFragment : undefined;
      if (materials.length === 0 && !nodeFragment) return;
      setSendModal({
        materials,
        nodeFragment,
        sourceLabel: detail.sourceLabel || '[text]',
        defaultMode: detail.defaultMode || 'auto',
        atScreen: detail.atScreen,
      });
    };
    window.addEventListener('penguin:open-send-materials', onOpenSendMaterials);
    return () => window.removeEventListener('penguin:open-send-materials', onOpenSendMaterials);
  }, []);

  const [snapEnabled, setSnapEnabled] = useState(true);
  const [guides, setGuides] = useState<{ vertical: number[]; horizontal: number[] }>({
    vertical: [],
    horizontal: [],
  });

  const [isRunning, setIsRunning] = useState(false);
  const cancelRunRef = useRef(false);
  const batchTotal = useRunBusStore((s) => s.batchTotal);
  const batchDone = useRunBusStore((s) => s.batchDoneCount);

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    ids: string[];
  } | null>(null);
  const [selectionContextSubmenu, setSelectionContextSubmenu] = useState<'align' | null>(null);
  const selectionContextSubmenuCloseTimerRef = useRef<number | null>(null);
  const [sendModal, setSendModal] = useState<{
    materials: SendableMaterial[];
    nodeFragment?: SendNodeFragment;
    sourceLabel: string;
    defaultMode: SendTargetMode;
    atScreen?: { x: number; y: number };
  } | null>(null);
  const pendingSendFocusRef = useRef<{
    canvasId: string;
    center: { x: number; y: number };
    zoom: number;
  } | null>(null);
  const pendingSendFocusTimerRef = useRef<number | null>(null);

  const [paneMenu, setPaneMenu] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [nodeIdSearchOpen, setNodeIdSearchOpen] = useState(false);
  const [nodeIdSearchValue, setNodeIdSearchValue] = useState('');

  const applySnapshot = useCallback((snap: { nodes: Node[]; edges: Edge[] }) => {
    setNodes(snap.nodes);
    setEdges(snap.edges);
  }, []);
  const { capture: histCapture, undo: histUndo, redo: histRedo, reset: histReset, canUndo, canRedo } =
    useCanvasHistory(applySnapshot);
  const captureTimer = useRef<number | null>(null);
  const isDraggingRef = useRef(false);
  const pendingSnapRef = useRef<{ nodeId: string; x: number; y: number } | null>(null);

  const scheduleCapture = useCallback(
    (snap: { nodes: Node[]; edges: Edge[] }) => {
      if (isDraggingRef.current) return;
      if (captureTimer.current) window.clearTimeout(captureTimer.current);
      captureTimer.current = window.setTimeout(() => {
        histCapture(snap);
      }, 250);
    },
    [histCapture]
  );

  useEffect(() => {
    if (!activeId) {
      nextNodeSerialIdRef.current = 1;
      setNodes([]);
      setEdges([]);
      setLoaded(false);
      setLoadedCanvasId(null);
      histReset();
      return;
    }
    const requestedCanvasId = activeId;
    setLoaded(false);
    setLoadedCanvasId(null);
    let cancelled = false;
    api
      .getCanvasData(requestedCanvasId)
      .then((data) => {
        if (cancelled || useCanvasStore.getState().activeId !== requestedCanvasId) return;
        const pendingSave = pendingSaveByCanvasRef.current.get(requestedCanvasId);
        const graph = sanitizeCanvasGraph(
          pendingSave ? pendingSave.nodes : data.nodes,
          pendingSave ? pendingSave.edges : data.edges,
        );
        const ns = graph.nodes;
        const es = graph.edges;
        if (graph.changed) {
          logBus.warn(`画布数据已自动修复：${graph.issues.slice(0, 3).join('；')}`, '画布');
        }
        const savedNextNodeSerialId = pendingSave?.nextNodeSerialId ?? data.nextNodeSerialId;
        const fixedNsBeforeSerials = ns.map((n: any) =>
          n.type === 'groupBox' && n.connectable === false
            ? { ...n, connectable: true }
            : n,
        );
        const normalized = normalizeCanvasNodeSerials(fixedNsBeforeSerials, savedNextNodeSerialId);
        nextNodeSerialIdRef.current = normalized.nextNodeSerialId;
        const fixedNs = normalized.nodes.map(normalizeImageV3NodeSize);
        const imageV3SizeMigrated = fixedNs.some((node, index) => node !== normalized.nodes[index]);
        setNodes(fixedNs);
        setEdges(es);
        const baselineNodes = normalized.changed
          ? fixedNsBeforeSerials
          : imageV3SizeMigrated ? normalized.nodes : fixedNs;
        const baselineNextNodeSerialId = normalized.changed
          ? savedNextNodeSerialId || 1
          : normalized.nextNodeSerialId;
        lastSavedByCanvasRef.current.set(requestedCanvasId, JSON.stringify({
          nodes: baselineNodes,
          edges: es,
          nextNodeSerialId: baselineNextNodeSerialId,
        }));
        lastSavedNodeCountByCanvasRef.current.set(requestedCanvasId, baselineNodes.length);
        allowEmptySaveCanvasIdsRef.current.delete(requestedCanvasId);
        histReset({ nodes: fixedNs, edges: es });
        setLoadedCanvasId(requestedCanvasId);
        setLoaded(true);
      })
      .catch((e) => {
        if (cancelled || useCanvasStore.getState().activeId !== requestedCanvasId) return;
        console.error('[text]', e);
        nextNodeSerialIdRef.current = 1;
        setNodes([]);
        setEdges([]);
        histReset();
        setLoadedCanvasId(requestedCanvasId);
        setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [activeId, histReset]);

  useEffect(() => {
    return () => {
      for (const timer of saveTimersByCanvasRef.current.values()) {
        window.clearTimeout(timer);
      }
      saveTimersByCanvasRef.current.clear();
      pendingSaveByCanvasRef.current.clear();
      if (edgeMotionReleaseTimerRef.current) {
        window.clearTimeout(edgeMotionReleaseTimerRef.current);
        edgeMotionReleaseTimerRef.current = null;
      }
    };
  }, [assignActiveNodeSerials, releaseEdgeMotionSoon]);

  useEffect(() => {
    if (!activeId || !loaded || loadedCanvasId !== activeId) return;
    const pending = pendingSendFocusRef.current;
    if (!pending || pending.canvasId !== activeId) return;
    pendingSendFocusRef.current = null;
    if (pendingSendFocusTimerRef.current) window.clearTimeout(pendingSendFocusTimerRef.current);
    pendingSendFocusTimerRef.current = window.setTimeout(() => {
      setCenter(pending.center.x, pending.center.y, {
        zoom: pending.zoom,
        duration: 520,
      });
      pendingSendFocusTimerRef.current = null;
    }, 90);
  }, [activeId, loaded, loadedCanvasId, nodes.length, setCenter]);

  useEffect(() => {
    return () => {
      if (pendingSendFocusTimerRef.current) window.clearTimeout(pendingSendFocusTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!activeId || !loaded || loadedCanvasId !== activeId) return;
    if (altDragCloneRef.current) return;
    if (nodes.some((node) => node.id === BULK_PHANTOM_ID || String(node.id || '').startsWith('_alt-ph-'))) return;
    const normalized = normalizeCanvasNodeSerials(nodes, nextNodeSerialIdRef.current);
    nextNodeSerialIdRef.current = Math.max(nextNodeSerialIdRef.current, normalized.nextNodeSerialId);
    const sizedNodes = normalized.nodes.map(normalizeImageV3NodeSize);
    const sizeChanged = sizedNodes.some((node, index) => node !== normalized.nodes[index]);
    if (normalized.changed || sizeChanged) {
      setNodes(sizedNodes);
    }
  }, [activeId, loaded, loadedCanvasId, nodes]);

  useEffect(() => {
    if (!loaded || loadedCanvasId !== activeId) return;
    scheduleCapture({ nodes, edges });
  }, [nodes, edges, activeId, loaded, loadedCanvasId, scheduleCapture]);

  useEffect(() => {
    if (!activeId || !loaded || loadedCanvasId !== activeId) return;
    if (isDraggingRef.current) return;
    const persistNodes = nodes.filter((n) => n.id !== BULK_PHANTOM_ID && n.id !== SEL_CONNECTOR_ID);
    const persistEdges = edges.filter(
      (ed) => ed.source !== BULK_PHANTOM_ID && ed.source !== SEL_CONNECTOR_ID && ed.target !== BULK_PHANTOM_ID && ed.target !== SEL_CONNECTOR_ID
    );
    const nextNodeSerialId = nextNodeSerialIdRef.current;
    const snapshot = JSON.stringify({ nodes: persistNodes, edges: persistEdges, nextNodeSerialId });
    const canvasIdForSave = activeId;
    const previousSnapshot = lastSavedByCanvasRef.current.get(canvasIdForSave) || '';
    if (snapshot === previousSnapshot) return;
    const previousNodeCount = lastSavedNodeCountByCanvasRef.current.get(canvasIdForSave) || 0;
    const allowEmptySave = allowEmptySaveCanvasIdsRef.current.has(canvasIdForSave);
    if (persistNodes.length === 0 && previousNodeCount > 0 && !allowEmptySave) {
      return;
    }
    const previousTimer = saveTimersByCanvasRef.current.get(canvasIdForSave);
    if (previousTimer) window.clearTimeout(previousTimer);
    pendingSaveByCanvasRef.current.set(canvasIdForSave, {
      nodes: persistNodes,
      edges: persistEdges,
      nextNodeSerialId,
      snapshot,
    });
    const timer = window.setTimeout(async () => {
      const payload = { nodes: persistNodes, edges: persistEdges, viewport: getViewport(), nextNodeSerialId };
      try {
        await api.saveCanvasData(canvasIdForSave, payload, { allowEmpty: allowEmptySave });
        api.autoSaveCanvasData(canvasIdForSave, payload).catch((e) => {
          console.warn('画布自动保存到本地路径失败', e);
        });
        if (allowEmptySave) allowEmptySaveCanvasIdsRef.current.delete(canvasIdForSave);
        lastSavedByCanvasRef.current.set(canvasIdForSave, snapshot);
        lastSavedNodeCountByCanvasRef.current.set(canvasIdForSave, persistNodes.length);
        if (pendingSaveByCanvasRef.current.get(canvasIdForSave)?.snapshot === snapshot) {
          pendingSaveByCanvasRef.current.delete(canvasIdForSave);
        }
        useCanvasStore.setState((state) => ({
          canvases: state.canvases.map((canvas) =>
            canvas.id === canvasIdForSave
              ? { ...canvas, nodeCount: persistNodes.length, updatedAt: Date.now() }
              : canvas,
          ),
        }));
      } catch (e) {
        console.error('[text]', e);
      } finally {
        if (saveTimersByCanvasRef.current.get(canvasIdForSave) === timer) {
          saveTimersByCanvasRef.current.delete(canvasIdForSave);
        }
      }
    }, 800);
    saveTimersByCanvasRef.current.set(canvasIdForSave, timer);
  }, [nodes, edges, activeId, loaded, loadedCanvasId, getViewport, dragSaveTick]);

  const addNode = useCallback(
    (type: NodeType, options?: AddNodeOptions) => {
      const atScreen = options?.atScreen;
      const id = `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      let cx: number;
      let cy: number;
      if (atScreen) {
        cx = atScreen.x;
        cy = atScreen.y;
      } else {
        const flowEl =
          document.querySelector('.react-flow') as HTMLElement | null;
        const rect = flowEl?.getBoundingClientRect();
        cx = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
        cy = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;
      }
      const center = screenToFlowPosition({ x: cx, y: cy });
      const sz = defaultSizeOf(type);
      const desiredX = atScreen ? center.x : center.x - sz.w / 2;
      const desiredY = atScreen ? center.y : center.y - sz.h / 2;
      const finalPos = placeSingleNode(desiredX, desiredY, type, nodes, {
        source: 'placement:add',
        onFallback: (p) => {
          const { zoom } = getViewport();
          setCenter(p.x, p.y, { zoom, duration: 400 });
        },
      });
      const newNode: Node = {
        id,
        type,
        position: { x: finalPos.x, y: finalPos.y },
        data: normalizeNewNodeData(type, { ...(INITIAL_DATA[type] || {}), ...(options?.data || {}) }),
        ...(type === 'image-v3' ? { style: { width: sz.w, height: sz.h } } : {}),
      };
      setNodes((prev) => [...prev, ...assignActiveNodeSerials([newNode], prev)]);
    },
    [screenToFlowPosition, nodes, getViewport, setCenter, assignActiveNodeSerials]
  );

  const agentCanvasSnapshot = useMemo<AgentCanvasSnapshot>(() => {
    const activeCanvas = canvases.find((canvas) => canvas.id === activeId);
    const summarizeNode = (node: Node) => {
      const data = (node.data || {}) as Record<string, any>;
      const raw =
        data.label ||
        data.prompt ||
        data.text ||
        data.outputText ||
        data.fileName ||
        data.model ||
        '';
      return String(raw).replace(/\s+/g, ' ').slice(0, 160);
    };
    return {
      canvasId: activeId,
      canvasName: activeCanvas?.name || '',
      viewport: getViewport(),
      nodeCount: nodes.length,
      edgeCount: edges.length,
      selectedNodeIds: nodes.filter((node) => node.selected).map((node) => node.id),
      nodes: nodes.slice(0, 80).map((node) => {
        const meta = NODE_REGISTRY.find((item) => item.type === node.type);
        return {
          id: node.id,
          type: node.type || '',
          label: meta?.label || String((node.data as any)?.label || node.type || ''),
          position: { x: Math.round(node.position.x), y: Math.round(node.position.y) },
          summary: summarizeNode(node),
        };
      }),
      edges: edges.slice(0, 120).map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        sourceHandle: edge.sourceHandle,
        targetHandle: edge.targetHandle,
      })),
    };
  }, [activeId, canvases, nodes, edges, getViewport]);

  const executeAgentCanvasCommands = useCallback(
    async (commands: AgentCanvasCommand[]): Promise<AgentCanvasCommandResult[]> => {
      const validTypes = new Set(NODE_REGISTRY.map((item) => item.type));
      const results: AgentCanvasCommandResult[] = [];
      const toScreenPoint = (value: unknown): { x: number; y: number } | undefined => {
        if (!value || typeof value !== 'object') return undefined;
        const point = value as { x?: unknown; y?: unknown };
        const x = Number(point.x);
        const y = Number(point.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
        const viewport = getViewport();
        return {
          x: x * viewport.zoom + viewport.x,
          y: y * viewport.zoom + viewport.y,
        };
      };

      for (const command of commands) {
        try {
          switch (command.action) {
            case 'add_node': {
              if (!validTypes.has(command.type)) {
                break;
              }
              const atScreen = command.at === 'center' ? undefined : toScreenPoint(command.at);
              addNode(command.type, {
                atScreen,
                data: command.data && typeof command.data === 'object' ? command.data : undefined,
              });
              break;
            }
            case 'select_node': {
              const ids = new Set([...(command.nodeIds || []), command.nodeId || ''].filter(Boolean));
              if (ids.size === 0) {
                results.push({ ok: false, action: command.action, message: '[text]' });
                break;
              }
              setNodes((prev) => prev.map((node) => ({ ...node, selected: ids.has(node.id) })));
              break;
            }
            case 'delete_selected': {
              const selectedIds = nodesRef.current.filter((node) => node.selected).map((node) => node.id);
              if (selectedIds.length === 0) {
                results.push({ ok: false, action: command.action, message: '[text]' });
                break;
              }
              const idSet = new Set(selectedIds);
              markManualNodeDeletion(idSet, nodesRef.current);
              setNodes((prev) => prev.filter((node) => !idSet.has(node.id)));
              setEdges((prev) => prev.filter((edge) => !idSet.has(edge.source) && !idSet.has(edge.target)));
              break;
            }
            case 'focus_node': {
              const node = nodesRef.current.find((item) => item.id === command.nodeId);
              if (!node) {
                break;
              }
              const size = defaultSizeOf((node.type || 'text') as NodeType);
              setNodes((prev) => prev.map((item) => ({ ...item, selected: item.id === node.id })));
              setCenter(node.position.x + size.w / 2, node.position.y + size.h / 2, {
                zoom: Number(command.zoom) || getViewport().zoom,
                duration: 420,
              });
              break;
            }
            case 'fit_view': {
              fitView({ padding: 0.18, duration: 420, minZoom: 0.05, maxZoom: 1.15 });
              results.push({ ok: true, action: command.action, message: '[text]' });
              break;
            }
            case 'set_viewport': {
              const zoom = Number(command.zoom);
              await setViewport(
                {
                  x: Number(command.x) || 0,
                  y: Number(command.y) || 0,
                  zoom: Number.isFinite(zoom) && zoom > 0 ? zoom : getViewport().zoom,
                },
                { duration: 420 },
              );
              results.push({ ok: true, action: command.action, message: '[text]' });
              break;
            }
            case 'update_node_data': {
              const data = command.data && typeof command.data === 'object' ? command.data : null;
              if (!data) {
                results.push({ ok: false, action: command.action, message: '[text]' });
                break;
              }
              let found = false;
              setNodes((prev) =>
                prev.map((node) => {
                  if (node.id !== command.nodeId) return node;
                  found = true;
                  return { ...node, data: { ...(node.data || {}), ...data } };
                }),
              );
              results.push({
                ok: found,
                action: command.action,
                message: found ? '节点数据已更新' : `未找到节点：${command.nodeId}`,
              });
              break;
            }
            default:
              results.push({ ok: false, action: (command as any).action || 'unknown', message: '[text]' });
          }
        } catch (error: any) {
          results.push({
            ok: false,
            action: (command as any).action || 'unknown',
            message: error?.message || String(error),
          });
        }
      }
      return results;
    },
    [addNode, fitView, getViewport, markManualNodeDeletion, setCenter, setViewport],
  );

  const createUploadNodesFromFiles = useCallback(
    async (rawFiles: File[], atScreen?: { x: number; y: number }) => {
      const seenFiles = new Set<string>();
      const dedupedFiles = rawFiles.filter((file) => {
        const kind = inferCanvasMediaKind(file);
        if (!kind) return true;
        const key = canvasMediaFileKey(file);
        if (seenFiles.has(key)) return false;
        seenFiles.add(key);
        return true;
      });
      const buckets: Record<MediaKind, File[]> = { image: [], video: [], audio: [] };
      let skipped = 0;
      dedupedFiles.forEach((file) => {
        const kind = inferCanvasMediaKind(file);
        if (!kind) {
          skipped += 1;
          return;
        }
        buckets[kind].push(file);
      });

      const kinds = (['image', 'video', 'audio'] as MediaKind[]).filter((kind) => buckets[kind].length > 0);
      if (kinds.length === 0) return false;

      const payloads: Array<{ kind: MediaKind; items: MediaItem[] }> = [];
      const failures: string[] = [];
      for (const kind of kinds) {
        const items: MediaItem[] = [];
        for (let i = 0; i < buckets[kind].length; i += 1) {
          const file = buckets[kind][i];
          try {
            items.push(await uploadCanvasMediaFile(file, kind, i));
          } catch (err: any) {
            failures.push(`${file.name || kind}: ${err?.message || '[text]'}`);
          }
        }
        if (items.length > 0) payloads.push({ kind, items });
      }

      if (payloads.length === 0) {
        return true;
      }

      const flowEl = document.querySelector('.react-flow') as HTMLElement | null;
      const rect = flowEl?.getBoundingClientRect();
      const screenPoint =
        atScreen ||
        lastCanvasPointerRef.current ||
        (rect
          ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
          : { x: window.innerWidth / 2, y: window.innerHeight / 2 });
      const base = screenToFlowPosition(screenPoint);
      const size = defaultSizeOf('upload');
      const desired = payloads.map((_, index) => ({
        x: base.x - size.w / 2 + (index % 3) * 300,
        y: base.y - size.h / 2 + Math.floor(index / 3) * 300,
        w: size.w,
        h: size.h,
      }));
      const offset = placeBatchNodes(desired, nodesRef.current, {
        source: 'placement:canvas-media-upload',
      });
      const stamp = Date.now();
      const newNodes = payloads.map((payload, index) => ({
        id: `upload-canvas-${payload.kind}-${stamp}-${index}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'upload',
        position: {
          x: desired[index].x + offset.dx,
          y: desired[index].y + offset.dy,
        },
        selected: true,
        data: createUploadDataFromItems(payload.kind, payload.items),
      })) as Node[];

      setNodes((prev) => [
        ...prev.map((n) => ({ ...n, selected: false })),
        ...assignActiveNodeSerials(newNodes, prev),
      ]);
      if (skipped > 0) {
      }
      if (failures.length > 0) {
      }
      return true;
    },
    [screenToFlowPosition, assignActiveNodeSerials]
  );

  const replaceUploadNodeFromFiles = useCallback(
    async (nodeId: string, rawFiles: File[]) => {
      const target = nodesRef.current.find((node) => node.id === nodeId && node.type === 'upload');
      if (!target) return false;

      const seenFiles = new Set<string>();
      const buckets: Record<MediaKind, File[]> = { image: [], video: [], audio: [] };
      let firstKind: MediaKind | null = null;
      let skipped = 0;
      rawFiles.forEach((file) => {
        const kind = inferCanvasMediaKind(file);
        if (!kind) {
          skipped += 1;
          return;
        }
        const key = canvasMediaFileKey(file);
        if (seenFiles.has(key)) return;
        seenFiles.add(key);
        if (!firstKind) firstKind = kind;
        buckets[kind].push(file);
      });

      const kind = chooseUploadReplacementKind((target.data as any)?.uploadType, buckets, firstKind);
      if (!kind) return false;
      const accepted = buckets[kind];
      if (accepted.length === 0) return false;
      const supportedCount = buckets.image.length + buckets.video.length + buckets.audio.length;
      const skippedDifferentKind = Math.max(0, supportedCount - accepted.length);

      const items: MediaItem[] = [];
      const failures: string[] = [];
      for (let i = 0; i < accepted.length; i += 1) {
        const file = accepted[i];
        try {
          items.push(await uploadCanvasMediaFile(file, kind, i));
        } catch (err: any) {
          failures.push(`${file.name || kind}: ${err?.message || '[text]'}`);
        }
      }

      if (items.length === 0) {
        return true;
      }

      const replacement = createUploadReplacementData(kind, items);
      setNodes((prev) =>
        prev.map((node) => {
          if (node.id !== nodeId) return { ...node, selected: false };
          return {
            ...node,
            selected: true,
            data: {
              ...(node.data || {}),
              ...replacement,
            },
          };
        })
      );
      const notices: string[] = [];
      if (failures.length > 0) notices.push(...failures.slice(0, 4));
      return true;
    },
    []
  );

  const getMaterialSetMergeCandidate = useCallback((ids: string[]): { kind: MaterialSetKind; items: MaterialSetItem[] } | null => {
    const selectedNodes = nodesRef.current
      .filter((node) => ids.includes(node.id) && node.type !== 'groupBox')
      .sort((a, b) => {
        const dy = (a.position?.y ?? 0) - (b.position?.y ?? 0);
        if (Math.abs(dy) > 24) return dy;
        return (a.position?.x ?? 0) - (b.position?.x ?? 0);
      });
    if (selectedNodes.length === 0) return null;

    const buckets: Record<MaterialSetKind, MaterialSetItem[]> = {
      text: [],
      image: [],
      video: [],
      audio: [],
    };
    for (const node of selectedNodes) {
      const nodeBuckets = collectMaterialSetBucketsFromData(node.data);
      for (const kind of ['text', 'image', 'video', 'audio'] as MaterialSetKind[]) {
        buckets[kind].push(...nodeBuckets[kind]);
      }
    }
    const kinds = nonEmptyMaterialSetKinds(buckets);
    if (kinds.length !== 1) return null;
    const kind = kinds[0];
    if (buckets[kind].length < 2) return null;
    return { kind, items: buckets[kind] };
  }, []);

  const handleMergeToMaterialSet = useCallback(
    (ids: string[], atScreen?: { x: number; y: number }) => {
      const candidate = getMaterialSetMergeCandidate(ids);
      if (!candidate) return;
      const flowEl = document.querySelector('.react-flow') as HTMLElement | null;
      const rect = flowEl?.getBoundingClientRect();
      const screenPoint =
        atScreen ||
        (rect
          ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
          : { x: window.innerWidth / 2, y: window.innerHeight / 2 });
      const base = screenToFlowPosition(screenPoint);
      const size = defaultSizeOf('material-set');
      const desiredX = base.x - size.w / 2;
      const desiredY = base.y - size.h / 2;
      const finalPos = placeSingleNode(desiredX, desiredY, 'material-set', nodesRef.current, {
        source: 'placement:merge-material-set',
      });
      const newNode: Node = {
        id: `material-set-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'material-set',
        position: finalPos,
        selected: true,
        data: materialSetItemsToData(candidate.kind, candidate.items),
      } as Node;
      setNodes((prev) => [
        ...prev.map((node) => ({ ...node, selected: false })),
        ...assignActiveNodeSerials([newNode], prev),
      ]);
    },
    [getMaterialSetMergeCandidate, screenToFlowPosition, assignActiveNodeSerials],
  );

  const getDownloadableItemsFromNodes = useCallback((ids: string[]): MediaItem[] => {
    const out: MediaItem[] = [];
    const seen = new Set<string>();
    const push = (item: MediaItem) => {
      const url = typeof item.url === 'string' ? item.url.trim() : '';
      if (!url || seen.has(url)) return;
      seen.add(url);
      out.push({
        ...item,
        url,
        name: item.name || fileNameFromUrl(url),
      });
    };

    for (const node of nodesRef.current) {
      if (!ids.includes(node.id) || node.type === 'groupBox') continue;
      for (const kind of ['image', 'video', 'audio'] as MediaKind[]) {
        getMediaItemsFromData(node.data, kind).forEach(push);
      }
      const buckets = collectMaterialSetBucketsFromData(node.data);
      for (const kind of ['image', 'video', 'audio'] as MediaKind[]) {
        buckets[kind].forEach((item) => {
          if (!item.url) return;
          push({
            kind,
            url: item.url,
            name: item.name,
            size: item.size,
            mime: item.mime,
          });
        });
      }
    }

    return out;
  }, []);

  const downloadMaterialItem = useCallback(async (item: MediaItem, index: number) => {
    const fallbackName = `${item.kind}-${index + 1}`;
    const fileName = item.name || fileNameFromUrl(item.url) || fallbackName;
    try {
      const res = await fetch(item.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
    } catch {
      const a = document.createElement('a');
      a.href = item.url;
      a.download = fileName;
      a.target = '_blank';
      a.rel = 'noreferrer';
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
  }, []);

  const handleBatchDownloadSelected = useCallback(
    async (ids: string[]) => {
      const items = getDownloadableItemsFromNodes(ids);
      if (items.length === 0) {
        logBus.warn('[text]', '[text]');
        return;
      }
      for (let i = 0; i < items.length; i += 1) {
        await downloadMaterialItem(items[i], i);
        await new Promise((resolve) => window.setTimeout(resolve, 80));
      }
    },
    [downloadMaterialItem, getDownloadableItemsFromNodes],
  );

  const openSendMaterials = useCallback(
    (ids: string[], atScreen?: { x: number; y: number }) => {
      const selectedNodes = nodesRef.current.filter((node) => ids.includes(node.id) && node.id !== BULK_PHANTOM_ID && node.id !== SEL_CONNECTOR_ID);
      const materials = collectSendableMaterialsFromNodes(selectedNodes, activeId);
      const nodeFragment = buildSendNodeFragment(selectedNodes, edgesRef.current, activeId);
      if (materials.length === 0 && nodeFragment.nodes.length === 0) {
        return;
      }
      const defaultMode = chooseDefaultSendMode({
        selectedNodeTypes: selectedNodes.map((node) => String(node.type || '')),
        nodeCount: nodeFragment.nodes.length,
        edgeCount: nodeFragment.edges.length,
        materialCount: materials.length,
      });
      setSendModal({
        materials,
        nodeFragment,
        sourceLabel: `已选 ${nodeFragment.nodes.length} 个节点 / ${materials.length} 个素材`,
        defaultMode,
        atScreen,
      });
    },
    [activeId],
  );

  const resolveSendMode = useCallback((mode: SendTargetMode): SendTargetMode => {
    return resolveEffectiveSendMode({
      requestedMode: mode,
      defaultMode: sendModal?.defaultMode || 'auto',
      nodeCount: sendModal?.nodeFragment?.nodes.length || 0,
      edgeCount: sendModal?.nodeFragment?.edges.length || 0,
      materialCount: sendModal?.materials.length || 0,
    });
  }, [sendModal?.defaultMode, sendModal?.materials.length, sendModal?.nodeFragment?.edges.length, sendModal?.nodeFragment?.nodes.length]);

  const basePositionForActiveSend = useCallback(() => {
    const atScreen = sendModal?.atScreen;
    if (atScreen) return screenToFlowPosition(atScreen);
    const flowEl = document.querySelector('.react-flow') as HTMLElement | null;
    const rect = flowEl?.getBoundingClientRect();
    return screenToFlowPosition(
      rect
        ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      : { x: window.innerWidth / 2, y: window.innerHeight / 2 },
    );
  }, [screenToFlowPosition, sendModal?.atScreen]);

  const insertWorkflowFragment = useCallback(
    (fragment: SendNodeFragment, options: InsertWorkflowOptions = {}) => {
      if (!fragment?.nodes?.length) {
        logBus.warn('[text]', '[text]');
        return;
      }
      const base = options.atScreen ? screenToFlowPosition(options.atScreen) : basePositionForActiveSend();
      const placedInstance = placeInstantiatedNodeFragment(
        instantiateSendNodeFragment(fragment, nodesRef.current, base),
        nodesRef.current,
      );
      const instance = {
        ...placedInstance,
        nodes: assignActiveNodeSerials(placedInstance.nodes, nodesRef.current),
      };
      const focusCenter = centerOfMaterialNodes(instance.nodes);
      if (activeId && focusCenter) {
        const { zoom } = getViewport();
        pendingSendFocusRef.current = {
          canvasId: activeId,
          center: focusCenter,
          zoom: Math.min(Math.max(zoom || 0.9, 0.72), 1.05),
        };
      }
      setEdges([...edgesRef.current.map((edge) => ({ ...edge, selected: false })), ...instance.edges]);
      setNodes([...nodesRef.current.map((node) => ({ ...node, selected: false })), ...instance.nodes]);
    },
    [activeId, assignActiveNodeSerials, basePositionForActiveSend, getViewport, screenToFlowPosition],
  );

  const handleSendMaterialsToCanvas = useCallback(
    async (targetCanvasId: string, mode: SendTargetMode, switchAfter: boolean) => {
      if (!sendModal) return;
      const currentSend = {
        ...sendModal,
        materials: sendModal.materials.map((item) => ({ ...item })),
      };
      const effectiveMode = resolveSendMode(mode);
      if (effectiveMode === 'node-fragment') {
        const fragment = currentSend.nodeFragment;
        if (!fragment || fragment.nodes.length === 0) {
          return;
        }

        if (targetCanvasId === activeId) {
          const base = basePositionForActiveSend();
          const placedInstance = placeInstantiatedNodeFragment(
            instantiateSendNodeFragment(fragment, nodesRef.current, base),
            nodesRef.current,
          );
          const instance = {
            ...placedInstance,
            nodes: assignActiveNodeSerials(placedInstance.nodes, nodesRef.current),
          };
          const focusCenter = centerOfMaterialNodes(instance.nodes);
          if (activeId && focusCenter) {
            const { zoom } = getViewport();
            pendingSendFocusRef.current = {
              canvasId: activeId,
              center: focusCenter,
              zoom: Math.min(Math.max(zoom || 0.9, 0.72), 1.05),
            };
          }
          setEdges([...edgesRef.current.map((edge) => ({ ...edge, selected: false })), ...instance.edges]);
          setNodes([...nodesRef.current.map((node) => ({ ...node, selected: false })), ...instance.nodes]);
          setSendModal(null);
          return;
        }

        const data = await api.getCanvasData(targetCanvasId);
        const targetGraph = sanitizeCanvasGraph(data.nodes, data.edges);
        const targetNodesRaw = targetGraph.nodes;
        const normalizedTarget = normalizeCanvasNodeSerials(targetNodesRaw, data.nextNodeSerialId);
        const targetNodes = normalizedTarget.nodes;
        const targetEdges = targetGraph.edges;
        const placedInstance = placeInstantiatedNodeFragment(
          instantiateSendNodeFragment(fragment, targetNodes, basePositionForAppend(targetNodes)),
          targetNodes,
        );
        const freshSerials = assignFreshNodeSerials(placedInstance.nodes, targetNodes, normalizedTarget.nextNodeSerialId);
        const instance = { ...placedInstance, nodes: freshSerials.nodes };
        const focusCenter = centerOfMaterialNodes(instance.nodes);
        if (switchAfter && focusCenter) {
          pendingSendFocusRef.current = {
            canvasId: targetCanvasId,
            center: focusCenter,
            zoom: 0.88,
          };
        }
        const payload = {
          nodes: [...targetNodes, ...instance.nodes],
          edges: [...targetEdges, ...instance.edges],
          viewport: data.viewport || { x: 0, y: 0, zoom: 1 },
          nextNodeSerialId: freshSerials.nextNodeSerialId,
        };
        await api.saveCanvasData(targetCanvasId, payload);
        api.autoSaveCanvasData(targetCanvasId, payload).catch(() => {});
        await loadCanvases();
        if (switchAfter) setActive(targetCanvasId);
        setSendModal(null);
        return;
      }

      if (currentSend.materials.length === 0) {
        return;
      }
      const specs = buildSendNodeSpecs(currentSend.materials, effectiveMode);
      if (specs.length === 0) {
        return;
      }
      const bridgeSignature = sendableMaterialSignature(currentSend.materials);
      const bridgeSourceNodeIds = sourceNodeIdsFromMaterials(currentSend.materials);

      if (targetCanvasId === activeId) {
        const base = basePositionForActiveSend();
        const cleaned = removeDuplicateSendBridgeNodes(
          nodesRef.current,
          edgesRef.current,
          currentSend.materials,
          bridgeSignature,
          activeId,
        );
        const newNodes = materialNodesFromSpecs(specs, cleaned.nodes, base, {
          signature: bridgeSignature,
          mode: effectiveMode,
          sourceCanvasId: activeId,
          sourceNodeIds: bridgeSourceNodeIds,
        });
        const assignedNewNodes = assignActiveNodeSerials(newNodes, cleaned.nodes);
        const focusCenter = centerOfMaterialNodes(assignedNewNodes);
        if (activeId && focusCenter) {
          const { zoom } = getViewport();
          pendingSendFocusRef.current = {
            canvasId: activeId,
            center: focusCenter,
            zoom: Math.min(Math.max(zoom || 0.9, 0.72), 1.05),
          };
        }
        setEdges(cleaned.edges);
        setNodes([...cleaned.nodes.map((node) => ({ ...node, selected: false })), ...assignedNewNodes]);
        setSendModal(null);
        logBus.success(`已发送 ${assignedNewNodes.length} 个节点到当前画布`, '画布');
        return;
      }

      const data = await api.getCanvasData(targetCanvasId);
      const targetGraph = sanitizeCanvasGraph(data.nodes, data.edges);
      const targetNodesRaw = targetGraph.nodes;
      const normalizedTarget = normalizeCanvasNodeSerials(targetNodesRaw as Node[], data.nextNodeSerialId);
      const targetNodes = normalizedTarget.nodes;
      const targetEdges = targetGraph.edges;
      const cleaned = removeDuplicateSendBridgeNodes(
        targetNodes as Node[],
        targetEdges as Edge[],
        currentSend.materials,
        bridgeSignature,
        activeId,
      );
      const newNodes = materialNodesFromSpecs(specs, cleaned.nodes as Node[], basePositionForAppend(cleaned.nodes as Node[]), {
        signature: bridgeSignature,
        mode: effectiveMode,
        sourceCanvasId: activeId,
        sourceNodeIds: bridgeSourceNodeIds,
      });
      const freshSerials = assignFreshNodeSerials(newNodes, cleaned.nodes as Node[], normalizedTarget.nextNodeSerialId);
      const focusCenter = centerOfMaterialNodes(freshSerials.nodes);
      if (switchAfter && focusCenter) {
        pendingSendFocusRef.current = {
          canvasId: targetCanvasId,
          center: focusCenter,
          zoom: 0.88,
        };
      }
      const payload = {
        nodes: [...cleaned.nodes, ...freshSerials.nodes],
        edges: cleaned.edges,
        viewport: data.viewport || { x: 0, y: 0, zoom: 1 },
        nextNodeSerialId: freshSerials.nextNodeSerialId,
      };
      await api.saveCanvasData(targetCanvasId, payload);
      api.autoSaveCanvasData(targetCanvasId, payload).catch(() => {});
      await loadCanvases();
      if (switchAfter) setActive(targetCanvasId);
      setSendModal(null);
      logBus.success(`已发送 ${freshSerials.nodes.length} 个节点到目标画布`, '画布');
    },
    [activeId, assignActiveNodeSerials, basePositionForActiveSend, getViewport, loadCanvases, resolveSendMode, sendModal, setActive],
  );

  const saveWorkflowFragmentToResource = useCallback(
    async (fragment: SendNodeFragment | undefined, defaultTitle = '[text]') => {
      if (!fragment?.nodes?.length) {
        logBus.warn('[text]', '[text]');
        return false;
      }
      const title = window.prompt('[text]', defaultTitle);
      if (!title?.trim()) return false;
      try {
        const manifest = createWorkflowResourceManifest(fragment, { title: title.trim() });
        const result = await api.addResourceWorkflow({
          workflowFragment: manifest,
          title: manifest.title,
          tags: ['[text]'],
          sourceCanvasId: activeId || fragment.sourceCanvasId,
        });
        if (!result.success) throw new Error(result.error || '[text]');
        window.dispatchEvent(new CustomEvent('penguin:resources-changed'));
        const duplicate = Boolean((result as any).duplicate || (result.data as any)?.duplicate);
        return true;
      } catch (e: any) {
        return false;
      }
    },
    [activeId],
  );

  const handleSaveSendMaterialsToResource = useCallback(async (mode?: SendTargetMode) => {
    if (!sendModal) return;
    const effectiveMode = resolveSendMode(mode || sendModal.defaultMode || 'auto');
    if (effectiveMode === 'node-fragment') {
      const fallbackTitle = sendModal.nodeFragment?.nodes.length ? '[text]' : '[text]';
      await saveWorkflowFragmentToResource(sendModal.nodeFragment, fallbackTitle);
      return;
    }
    if (sendModal.materials.length === 0) return;
    const buckets = bucketSendableMaterials(sendModal.materials);
    let saved = 0;
    const failures: string[] = [];
    for (const kind of ['image', 'video', 'audio', 'text'] as MaterialSetKind[]) {
      const items = buckets[kind];
      if (items.length === 0) continue;
      if (kind !== 'text' && items.length === 1 && items[0].url) {
        const result = await api.addResourceItem({
          kind: kind as api.ResourceMediaKind,
          url: items[0].url,
          tags: ['[text]'],
          sourceNodeId: items[0].sourceNodeId,
          sourceCanvasId: items[0].sourceCanvasId || activeId || undefined,
        });
        if (result.success) {
          saved += 1;
          const duplicate = Boolean((result as any).duplicate || (result.data as any)?.duplicate);
        }
        continue;
      }
      const result = await api.addResourceSet({
        materialSetKind: kind,
        materialSetItems: items,
        tags: ['[text]'],
        sourceNodeId: items[0]?.sourceNodeId,
        sourceCanvasId: items[0]?.sourceCanvasId || activeId || undefined,
      });
      if (result.success) {
        saved += 1;
        const duplicate = Boolean((result as any).duplicate || (result.data as any)?.duplicate);
      }
    }
    window.dispatchEvent(new CustomEvent('penguin:resources-changed'));
  }, [activeId, resolveSendMode, saveWorkflowFragmentToResource, sendModal]);

  const handleSendMaterialsToEagle = useCallback(async () => {
    if (!sendModal || sendModal.materials.length === 0) return;
    const result = await api.sendToEagle({
      materials: sendModal.materials.map((item) => ({
        id: item.id,
        kind: item.kind,
        url: item.url,
        text: item.text,
        name: item.name,
      })),
      tags: ['T8', '[text]'],
    });
    if (!result.success) {
      logBus.warn(result.error || '[text]', 'Eagle');
      return;
    }
    const imported = result.data.imported.length;
    const failed = result.data.failures.length;
  }, [sendModal]);

  const handleSendMaterialsToFigma = useCallback(async () => {
    if (!sendModal || sendModal.materials.length === 0) throw new Error('[text]');
    const result = await api.sendToFigma({
      materials: sendModal.materials.map((item) => ({
        id: item.id,
        kind: item.kind,
        url: item.url,
        text: item.text,
        name: item.name,
        tags: ['T8', '[text]'],
      })),
      tags: ['T8', '[text]'],
    });
    if (!result.success) {
      const message = result.error || '[text]';
      logBus.warn(message, 'Figma');
      throw new Error(message);
    }
    const bridgeResult = (result.data as any)?.result;
    const bridgeData = bridgeResult?.data || bridgeResult || {};
    const bridgeJobId = bridgeData.jobId || bridgeResult?.jobId || '';
    const bridgeQueued = !!(bridgeData.queued || bridgeResult?.queued);
    const message = bridgeQueued
      ? `已加入 Figma 导入队列${bridgeJobId ? `（任务 ${bridgeJobId}）` : ''}`
      : `已发送到 Figma${bridgeJobId ? `（任务 ${bridgeJobId}）` : ''}`;
    logBus.success(message, 'Figma');
    return message;
  }, [sendModal]);

  const handleCanvasPointerMove = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    lastCanvasPointerRef.current = { x: e.clientX, y: e.clientY };
  }, []);

  const onCanvasFileDragOver = useCallback((e: ReactDragEvent) => {
    if (!hasFileTransfer(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }, []);

  const onCanvasFileDrop = useCallback(
    (e: ReactDragEvent) => {
      if (!hasFileTransfer(e.dataTransfer)) return;
      e.preventDefault();
      e.stopPropagation();
      const files = collectCanvasMediaFiles(e.dataTransfer);
      if (files.length === 0) return;
      void createUploadNodesFromFiles(files, { x: e.clientX, y: e.clientY });
    },
    [createUploadNodesFromFiles]
  );

  const sanitizeCopiedNodeData = useCallback((data: any) => {
    const next: any = { ...(data || {}) };
    for (const k of ['status', 'taskId', 'progress', 'error', 'isRunning', 'isPolling', 'pollingTimer']) {
      delete next[k];
    }
    next.status = 'idle';
    return next;
  }, []);

  const cloneCanvasNodeForPaste = useCallback((node: Node, overrides: Partial<Node> = {}) => {
    const cloned: any = {
      ...node,
      ...overrides,
      data: sanitizeCopiedNodeData((overrides as any).data ?? node.data),
    };
    delete cloned.measured;
    delete cloned.dragging;
    delete cloned.resizing;
    delete cloned.positionAbsolute;
    delete cloned.handleBounds;
    delete cloned.internals;
    return cloned as Node;
  }, [sanitizeCopiedNodeData]);

  const copyNodesByIds = useCallback((copyIds: string[]) => {
    const ns = nodesRef.current;
    const es = edgesRef.current;
    const requestedIds = new Set(copyIds);
    const sel = ns.filter((n) => requestedIds.has(n.id));
    if (sel.length === 0) return;
    const ids = new Set(sel.map((n) => n.id));
    const selEdges = es.filter((e) => ids.has(e.source) && ids.has(e.target));
    const incomingEdges = es.filter((e) => !ids.has(e.source) && ids.has(e.target));
    const outgoingEdges = es.filter((e) => ids.has(e.source) && !ids.has(e.target));
    clipboardRef.current = {
      nodes: JSON.parse(JSON.stringify(sel)),
      edges: JSON.parse(JSON.stringify(selEdges)),
      incomingEdges: JSON.parse(JSON.stringify(incomingEdges)),
      outgoingEdges: JSON.parse(JSON.stringify(outgoingEdges)),
    };
    pasteSerialRef.current = 0;
    setClipboardCount(sel.length);
  }, []);

  const handleCopy = useCallback(() => {
    copyNodesByIds(nodesRef.current.filter((n) => n.selected && isVisibleCanvasNode(n)).map((n) => n.id));
  }, [copyNodesByIds]);

  const handlePaste = useCallback((withLinks = false, includeOutgoingLinks = true) => {
    const cb = clipboardRef.current as (typeof clipboardRef.current & {
      incomingEdges?: Edge[];
      outgoingEdges?: Edge[];
    }) | null;
    if (!cb || cb.nodes.length === 0) return;
    const idMap = new Map<string, string>();
    const stamp = Date.now();
    const nodeBox = (n: Node) => {
      const x = n.position?.x ?? 0;
      const y = n.position?.y ?? 0;
      const w = Number((n as any).width ?? (n as any).measured?.width ?? 220);
      const h = Number((n as any).height ?? (n as any).measured?.height ?? 160);
      return { x, y, w: Number.isFinite(w) ? w : 220, h: Number.isFinite(h) ? h : 160 };
    };
    const boxes = cb.nodes.map(nodeBox);
    const minX = Math.min(...boxes.map((b) => b.x));
    const minY = Math.min(...boxes.map((b) => b.y));
    const maxX = Math.max(...boxes.map((b) => b.x + b.w));
    const maxY = Math.max(...boxes.map((b) => b.y + b.h));
    const sourceCenter = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
    const flowEl = document.querySelector('.react-flow') as HTMLElement | null;
    const rect = flowEl?.getBoundingClientRect();
    const screenPoint =
      lastCanvasPointerRef.current ||
      (rect
        ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
        : { x: window.innerWidth / 2, y: window.innerHeight / 2 });
    const pasteSerial = pasteSerialRef.current;
    pasteSerialRef.current += 1;
    const cascade = Math.min(6, pasteSerial) * 28;
    const targetCenter = screenToFlowPosition(screenPoint);
    const delta = {
      x: targetCenter.x - sourceCenter.x + cascade,
      y: targetCenter.y - sourceCenter.y + cascade,
    };
    const newNodes = cb.nodes.map((n, idx) => {
      const newId = `${n.type}-${stamp}-${idx}-${Math.random().toString(36).slice(2, 5)}`;
      idMap.set(n.id, newId);
      return cloneCanvasNodeForPaste(n, {
        id: newId,
        selected: true,
        position: {
          x: (n.position?.x ?? 0) + delta.x,
          y: (n.position?.y ?? 0) + delta.y,
        },
      });
    });
    const assignedNewNodes = assignActiveNodeSerials(newNodes, nodesRef.current);
    const newInternalEdges = cb.edges
      .map((e, idx) => {
        const s = idMap.get(e.source);
        const t = idMap.get(e.target);
        if (!s || !t) return null;
        return {
          ...e,
          id: `e-${stamp}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
          source: s,
          target: t,
        } as Edge;
      })
      .filter(Boolean) as Edge[];
    let extraEdges: Edge[] = [];
    if (withLinks) {
      const incoming = (cb.incomingEdges || [])
        .map((e, idx) => {
          const sourceStillExists = nodesRef.current.some((n) => n.id === e.source);
          const t = idMap.get(e.target);
          if (!sourceStillExists || !t) return null;
          return {
            ...e,
            id: `e-in-${stamp}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
            source: e.source,
            target: t,
          } as Edge;
        })
        .filter(Boolean) as Edge[];
      const outgoing = includeOutgoingLinks
        ? (cb.outgoingEdges || [])
            .map((e, idx) => {
              const targetStillExists = nodesRef.current.some((n) => n.id === e.target);
              const s = idMap.get(e.source);
              if (!targetStillExists || !s) return null;
              return {
                ...e,
                id: `e-out-${stamp}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
                source: s,
                target: e.target,
              } as Edge;
            })
            .filter(Boolean) as Edge[]
        : [];
      extraEdges = [...incoming, ...outgoing];
    }
    setNodes((prev) => [...prev.map((n) => ({ ...n, selected: false })), ...assignedNewNodes]);
    setEdges((prev) => [...prev, ...newInternalEdges, ...extraEdges]);
  }, [assignActiveNodeSerials, cloneCanvasNodeForPaste, screenToFlowPosition]);

  const handleDuplicate = useCallback(() => {
    handleCopy();
    setTimeout(() => handlePaste(false), 0);
  }, [handleCopy, handlePaste]);

  const getDuplicateSourceIds = useCallback((rawIds: string[]) => {
    const requestedIds = new Set(rawIds);
    const sourceIds = nodesRef.current
      .filter((n) => requestedIds.has(n.id) && isVisibleCanvasNode(n))
      .map((n) => n.id);
    if (sourceIds.length <= 1) return sourceIds;
    const sourceIdSet = new Set(sourceIds);
    const outgoingBySource = new Map<string, string[]>();
    for (const edge of edgesRef.current) {
      const targets = outgoingBySource.get(edge.source) || [];
      targets.push(edge.target);
      outgoingBySource.set(edge.source, targets);
    }
    const downstreamSelectedIds = new Set<string>();
    for (const sourceId of sourceIds) {
      const visited = new Set<string>([sourceId]);
      const stack = [...(outgoingBySource.get(sourceId) || [])];
      while (stack.length > 0) {
        const nextId = stack.pop();
        if (!nextId || visited.has(nextId)) continue;
        visited.add(nextId);
        if (sourceIdSet.has(nextId)) downstreamSelectedIds.add(nextId);
        stack.push(...(outgoingBySource.get(nextId) || []));
      }
    }
    const prunedIds = sourceIds.filter((id) => !downstreamSelectedIds.has(id));
    return prunedIds.length > 0 ? prunedIds : sourceIds;
  }, []);

  const handleDuplicateWithLinks = useCallback((ids?: string[]) => {
    if (ids?.length) {
      copyNodesByIds(getDuplicateSourceIds(ids));
    } else {
      const selectedIds = nodesRef.current
        .filter((n) => n.selected && isVisibleCanvasNode(n))
        .map((n) => n.id);
      copyNodesByIds(getDuplicateSourceIds(selectedIds));
    }
    setTimeout(() => handlePaste(true, false), 0);
  }, [copyNodesByIds, getDuplicateSourceIds, handlePaste]);

  const handleDeleteSelected = useCallback(() => {
    const selectedNodeIds = new Set(
      nodesRef.current.filter((n) => n.selected && isVisibleCanvasNode(n)).map((n) => n.id),
    );
    const hasSelectedEdges = edgesRef.current.some((e) => e.selected);
    if (selectedNodeIds.size === 0 && !hasSelectedEdges) return;
    if (selectedNodeIds.size > 0) {
      markManualNodeDeletion(selectedNodeIds, nodesRef.current);
      setNodes((prev) => prev.filter((n) => !selectedNodeIds.has(n.id)));
    }
    setEdges((prev) =>
      prev.filter((e) => !selectedNodeIds.has(e.source) && !selectedNodeIds.has(e.target) && !e.selected)
    );
    setSelectedCount(0);
  }, [markManualNodeDeletion]);

  const hasCanvasSelection = useCallback(
    () => nodesRef.current.some((n) => n.selected) || edgesRef.current.some((e) => e.selected),
    [],
  );

  const handleExport = useCallback(() => {
    const data = {
      schema: 't8-penguin-canvas-export',
      version: 2,
      exportedAt: new Date().toISOString(),
      canvas: { id: activeId || 'export' },
      nodes: nodesRef.current,
      edges: edgesRef.current,
      viewport: getViewport(),
      nextNodeSerialId: nextNodeSerialIdRef.current,
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `canvas-${activeId || 'export'}-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, []);

  const handleImportClick = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleImportFile = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const txt = String(reader.result || '');
          const json = JSON.parse(txt);
          const source = json?.canvasData && typeof json.canvasData === 'object' ? json.canvasData : json;
          const imported = sanitizeCanvasGraph(source.nodes, source.edges);
          const importedNodes = imported.nodes;
          const importedEdges = imported.edges;
          if (!importedNodes.length) {
            return;
          }
          const normalized = normalizeCanvasNodeSerials(importedNodes, source.nextNodeSerialId);
          nextNodeSerialIdRef.current = normalized.nextNodeSerialId;
          setNodes(normalized.nodes);
          const normalizedEdges = importedEdges.map((e: Edge) => ({ ...e, type: 'default' }));
          setEdges(normalizedEdges);
          if (imported.changed) {
            logBus.warn(`导入数据已自动修复：${imported.issues.slice(0, 3).join('；')}`, '画布');
          }
        } catch (err) {
          alert('[text]');
          console.error(err);
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    },
    []
  );

  const handleApplyTemplate = useCallback((tpl: CanvasTemplate) => {
    const built = tpl.build();
    setNodes((prev) => [
      ...prev.map((n) => ({ ...n, selected: false })),
      ...assignActiveNodeSerials(built.nodes.map((n) => ({ ...n, selected: true })), prev),
    ]);
    const normalizedEdges = built.edges.map((e: Edge) => ({ ...e, type: 'default' }));
    setEdges((prev) => [...prev, ...normalizedEdges]);
  }, [assignActiveNodeSerials]);

  const runNodesByOrder = useCallback(
    async (subNodes: Node[], subEdges: Edge[]) => {
      const order = topologicalSort(subNodes, subEdges, isExecutableNodeType);
      if (order.length === 0) return 0;
      cancelRunRef.current = false;
      setIsRunning(true);
      const { triggerRun, setBatchProgress, cancelAll } = useRunBusStore.getState();
      setBatchProgress(order.length, 0);
      try {
        for (let i = 0; i < order.length; i++) {
          if (cancelRunRef.current) break;
          const id = order[i];
          await new Promise<void>((resolve) => {
            let done = false;
            const finish = () => {
              if (done) return;
              done = true;
              unsub();
              window.clearTimeout(timer);
              resolve();
            };
            const unsub = useRunBusStore.subscribe((state) => {
              if (state.lastDone && state.lastDone.id === id) finish();
              if (cancelRunRef.current) finish();
            });
            const timer = window.setTimeout(finish, 60 * 60 * 1000);
            triggerRun(id, 'batch');
          });
          setBatchProgress(order.length, i + 1);
        }
      } finally {
        cancelAll();
        setIsRunning(false);
        cancelRunRef.current = false;
      }
      return order.length;
    },
    []
  );

  const runNodesByDependencyBatches = useCallback(
    async (subNodes: Node[], subEdges: Edge[]) => {
      const batches = buildExecutableBatches(subNodes, subEdges);
      const total = batches.reduce((sum, batch) => sum + batch.length, 0);
      if (total === 0) return 0;
      cancelRunRef.current = false;
      setIsRunning(true);
      const { triggerRunMany, setBatchProgress, cancelAll } = useRunBusStore.getState();
      let doneCount = 0;
      setBatchProgress(total, 0);
      try {
        for (const batch of batches) {
          if (cancelRunRef.current) break;
          await new Promise<void>((resolve) => {
            const pending = new Set(batch);
            const startedAt = Date.now();
            let done = false;
            const finish = () => {
              if (done) return;
              done = true;
              unsub();
              window.clearTimeout(timer);
              resolve();
            };
            const unsub = useRunBusStore.subscribe((state) => {
              const last = state.lastDone;
              if (last && last.ts >= startedAt && pending.delete(last.id)) {
                doneCount += 1;
                setBatchProgress(total, doneCount);
              }
              if (pending.size === 0 || cancelRunRef.current) finish();
            });
            const timer = window.setTimeout(finish, 60 * 60 * 1000);
            triggerRunMany(batch, 'batch');
          });
        }
      } finally {
        cancelAll();
        setIsRunning(false);
        cancelRunRef.current = false;
      }
      return doneCount;
    },
    []
  );

  const handleRunAll = useCallback(async () => {
    if (isRunning) return;
    const ns = nodesRef.current;
    const es = edgesRef.current;
    const order = topologicalSort(ns, es, isExecutableNodeType);
    if (order.length === 0) {
      alert('[text]');
      return;
    }
    await runNodesByOrder(ns, es);
  }, [isRunning, runNodesByOrder]);

  const handleRunGroup = useCallback(
    async (ids: string[]) => {
      if (isRunning) return;
      const ns = nodesRef.current;
      const es = edgesRef.current;
      const idSet = new Set(ids);
      const subNodes = ns.filter((n) => idSet.has(n.id));
      const subEdges = es.filter((e) => idSet.has(e.source) && idSet.has(e.target));
      const executable = subNodes.filter((n) => n.type && isExecutableNodeType(n.type));
      if (executable.length === 0) {
        alert('[text]');
        return;
      }
      await runNodesByDependencyBatches(subNodes, subEdges);
    },
    [isRunning, runNodesByDependencyBatches]
  );

  const getGroupMemberIds = useCallback((groupNode: Node, allNodes: Node[]) => {
    const gx = groupNode.position.x;
    const gy = groupNode.position.y;
    const gw =
      (groupNode.data as any)?.width ||
      (groupNode as any).width ||
      (groupNode as any).measured?.width ||
      0;
    const gh =
      (groupNode.data as any)?.height ||
      (groupNode as any).height ||
      (groupNode as any).measured?.height ||
      0;
    const liveMembers: string[] = [];
    for (const n of allNodes) {
      if (n.id === groupNode.id || n.type === 'groupBox' || isInternalCanvasNode(n)) continue;
      const nw = (n as any).width || (n as any).measured?.width || 200;
      const nh = (n as any).height || (n as any).measured?.height || 100;
      const cx = n.position.x + nw / 2;
      const cy = n.position.y + nh / 2;
      if (cx >= gx && cx <= gx + gw && cy >= gy && cy <= gy + gh) {
        liveMembers.push(n.id);
      }
    }
    return liveMembers;
  }, []);

  const onNodeDragStart = useCallback(
    (e: React.MouseEvent | MouseEvent | TouchEvent, node: Node) => {
      clearEdgeMotionReleaseTimer();
      isDraggingRef.current = true;
      setNodeDragging(true);
      altDragCloneRef.current = null;
      lastAlignGuideSignatureRef.current = '';
      lastSmartAlignAtRef.current = 0;
      const currentNodes = nodesRef.current;
      const selected = currentNodes.filter((n) => n.selected && isVisibleCanvasNode(n));
      const dragTargets = selected.length > 0 && selected.some((n) => n.id === node.id)
        ? selected
        : [node];
      if (node.type === 'groupBox') {
        groupDragRef.current = {
          groupId: node.id,
          lastX: node.position.x,
          lastY: node.position.y,
          memberIds: getGroupMemberIds(node, currentNodes),
        };
      } else {
        groupDragRef.current = null;
      }
      dragAlignCandidatesRef.current = buildAlignGuideCandidates(
        currentNodes,
        new Set(dragTargets.map((item) => item.id)),
      );
      const altKey = 'altKey' in e && e.altKey;
      if (!altKey) return;
      const targets = selected.length > 0 && selected.some((n) => n.id === node.id)
        ? selected
        : [node];
      const stamp = Date.now();
      const placeholderIds = new Map<string, string>();
      const placeholders: Node[] = [];
      targets.forEach((n, idx) => {
        const phId = `_alt-ph-${stamp}-${idx}-${Math.random().toString(36).slice(2, 5)}`;
        placeholderIds.set(n.id, phId);
        placeholders.push({
          ...n,
          id: phId,
          selected: false,
          position: { ...n.position },
          data: JSON.parse(JSON.stringify(n.data || {})),
        } as Node);
      });
      setNodes((prev) => [...prev, ...placeholders]);
      setEdges((prev) => prev.map((e2) => {
        let s = e2.source;
        let t = e2.target;
        const phS = placeholderIds.get(s);
        const phT = placeholderIds.get(t);
        if (!phS && !phT) return e2;
        return { ...e2, source: phS || s, target: phT || t };
      }));
      altDragCloneRef.current = { placeholderIds };
    },
    [clearEdgeMotionReleaseTimer, getGroupMemberIds]
  );

  const groupDragRef = useRef<{
    groupId: string;
    lastX: number;
    lastY: number;
    memberIds: string[];
  } | null>(null);

  const handleCreateGroup = useCallback(
    (ids: string[]) => {
      const targets = nodesRef.current.filter(
        (n) => ids.includes(n.id) && n.type !== 'groupBox' && isVisibleCanvasNode(n),
      );
      if (targets.length < 1) {
        alert('[text]');
        return;
      }
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const n of targets) {
        const element = getCanvasNodeElement(n.id);

        if (element) {
          const bounds = findNodeVisualBoundsTarget(element).getBoundingClientRect();
          const topLeft = screenToFlowPosition(
            { x: bounds.left, y: bounds.top },
            { snapToGrid: false },
          );
          const bottomRight = screenToFlowPosition(
            { x: bounds.right, y: bounds.bottom },
            { snapToGrid: false },
          );
          minX = Math.min(minX, topLeft.x);
          minY = Math.min(minY, topLeft.y);
          maxX = Math.max(maxX, bottomRight.x);
          maxY = Math.max(maxY, bottomRight.y);
          continue;
        }

        const fallback = defaultSizeOf(String(n.type || ''));
        const w = (n as any).measured?.width || (n as any).width || fallback.w;
        const h = (n as any).measured?.height || (n as any).height || fallback.h;
        minX = Math.min(minX, n.position.x);
        minY = Math.min(minY, n.position.y);
        maxX = Math.max(maxX, n.position.x + w);
        maxY = Math.max(maxY, n.position.y + h);
      }
      const groupX = minX;
      const groupY = minY;
      const groupW = maxX - minX;
      const groupH = maxY - minY;
      const newId = `group-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const color = GROUP_COLORS[Math.floor(Math.random() * GROUP_COLORS.length)];
      const groupNode: Node = {
        id: newId,
        type: 'groupBox',
        position: { x: groupX, y: groupY },
        data: {
          name: DEFAULT_GROUP_NAME,
          color,
          memberIds: targets.map((n) => n.id),
          width: groupW,
          height: groupH,
          boundsMode: 'tight-v2',
        },
        zIndex: -1000,
        draggable: true,
        selectable: true,
        deletable: true,
        connectable: true,
      } as Node;
      setNodes((prev) => [
        ...assignActiveNodeSerials([groupNode], prev),
        ...prev
          .filter((n) => n.id !== SEL_CONNECTOR_ID)
          .map((n) => ({ ...n, selected: false })),
      ]);
      setSelectedCount(0);
      setEdges((prev) => prev.map((e) => ({ ...e, selected: false, selectable: true })));
    },
    [assignActiveNodeSerials, screenToFlowPosition]
  );

  // Older saved groups included the header in their geometry. Tighten each one
  // once so existing canvases get the same exact four-edge alignment as new groups.
  useEffect(() => {
    if (!nodes.some((node) => (
      node.type === 'groupBox' && (node.data as any)?.boundsMode !== 'tight-v2'
    ))) return;

    const frameId = window.requestAnimationFrame(() => {
      setNodes((currentNodes) => currentNodes.map((group) => {
        if (group.type !== 'groupBox' || (group.data as any)?.boundsMode === 'tight-v2') {
          return group;
        }

        const memberIds = Array.isArray((group.data as any)?.memberIds)
          ? (group.data as any).memberIds as string[]
          : [];
        const members = currentNodes.filter((node) => (
          memberIds.includes(node.id) && node.type !== 'groupBox' && isVisibleCanvasNode(node)
        ));
        if (members.length === 0) {
          return {
            ...group,
            data: { ...(group.data as object), boundsMode: 'tight-v2' },
          };
        }

        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const member of members) {
          const element = getCanvasNodeElement(member.id);
          if (element) {
            const bounds = findNodeVisualBoundsTarget(element).getBoundingClientRect();
            const topLeft = screenToFlowPosition(
              { x: bounds.left, y: bounds.top },
              { snapToGrid: false },
            );
            const bottomRight = screenToFlowPosition(
              { x: bounds.right, y: bounds.bottom },
              { snapToGrid: false },
            );
            minX = Math.min(minX, topLeft.x);
            minY = Math.min(minY, topLeft.y);
            maxX = Math.max(maxX, bottomRight.x);
            maxY = Math.max(maxY, bottomRight.y);
            continue;
          }

          const fallback = defaultSizeOf(String(member.type || ''));
          const width = (member as any).measured?.width || (member as any).width || fallback.w;
          const height = (member as any).measured?.height || (member as any).height || fallback.h;
          minX = Math.min(minX, member.position.x);
          minY = Math.min(minY, member.position.y);
          maxX = Math.max(maxX, member.position.x + width);
          maxY = Math.max(maxY, member.position.y + height);
        }

        return {
          ...group,
          position: { x: minX, y: minY },
          data: {
            ...(group.data as object),
            width: maxX - minX,
            height: maxY - minY,
            boundsMode: 'tight-v2',
          },
        };
      }));
    });

    return () => window.cancelAnimationFrame(frameId);
  }, [nodes, screenToFlowPosition]);

  const executeReq = useGroupBusStore((s) => s.executeReq);
  const deleteReq = useGroupBusStore((s) => s.deleteReq);
  const clearExecuteReq = useGroupBusStore((s) => s.clearExecute);
  const clearDeleteReq = useGroupBusStore((s) => s.clearDelete);

  useEffect(() => {
    if (!executeReq) return;
    handleRunGroup(executeReq.memberIds);
    clearExecuteReq();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [executeReq?.ts]);

  useEffect(() => {
    if (!deleteReq) return;
    setNodes((prev) => {
      if (prev.some((n) => n.id === deleteReq.groupId)) {
        markManualNodeDeletion([deleteReq.groupId], prev);
      }
      return prev.filter((n) => n.id !== deleteReq.groupId);
    });
    clearDeleteReq();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deleteReq?.ts]);

  const handleCancelRun = useCallback(() => {
    cancelRunRef.current = true;
    useRunBusStore.getState().cancelAll();
  }, []);

  const handleAlignSelection = useCallback((action: NodeAlignAction, ids?: string[]) => {
    const targetIds = (ids && ids.length > 0)
      ? ids
      : nodesRef.current.filter((node) => node.selected).map((node) => node.id);
    if (targetIds.length === 0) {
      logBus.warn('[text]', '[text]');
      return;
    }
    const result = applyNodeAlignment(nodesRef.current, targetIds, action, {
      grid: SNAP_GRID,
      gridGap: 48,
      alignGap: 32,
    });
    if (!result.changed) {
      logBus.info('[text]', '[text]');
      return;
    }
    setGuides({ vertical: [], horizontal: [] });
    setNodes(result.nodes);
  }, []);

  const onNodeDrag = useCallback(
    (_e: any, node: Node) => {
      if (node.type === 'groupBox') {
        const ref = groupDragRef.current;
        if (!ref || ref.groupId !== node.id) {
          const gx = node.position.x;
          const gy = node.position.y;
          const gw =
            (node.data as any)?.width ||
            (node as any).width ||
            (node as any).measured?.width ||
            0;
          const gh =
            (node.data as any)?.height ||
            (node as any).height ||
            (node as any).measured?.height ||
            0;
          const liveMembers: string[] = [];
          for (const n of nodesRef.current) {
            if (n.id === node.id) continue;
            const nw =
              (n as any).width || (n as any).measured?.width || 200;
            const nh =
              (n as any).height || (n as any).measured?.height || 100;
            const cx = n.position.x + nw / 2;
            const cy = n.position.y + nh / 2;
            if (cx >= gx && cx <= gx + gw && cy >= gy && cy <= gy + gh) {
              liveMembers.push(n.id);
            }
          }
          groupDragRef.current = {
            groupId: node.id,
            lastX: node.position.x,
            lastY: node.position.y,
            memberIds: liveMembers,
          };
          return;
        }
        const dx = node.position.x - ref.lastX;
        const dy = node.position.y - ref.lastY;
        if (dx === 0 && dy === 0) return;
        ref.lastX = node.position.x;
        ref.lastY = node.position.y;
        if (ref.memberIds.length === 0) return;
        const idSet = new Set(ref.memberIds);
        setNodes((prev) =>
          prev.map((n) =>
            idSet.has(n.id)
              ? { ...n, position: { x: n.position.x + dx, y: n.position.y + dy } }
              : n
          )
        );
        return;
      }
      if (!snapEnabled) return;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now - lastSmartAlignAtRef.current < SMART_ALIGN_THROTTLE_MS) return;
      lastSmartAlignAtRef.current = now;
      const w = (node as any).width || (node as any).measured?.width || 200;
      const h = (node as any).height || (node as any).measured?.height || 100;
      const tx = node.position.x;
      const ty = node.position.y;
      const targets = { L: tx, C: tx + w / 2, R: tx + w, T: ty, M: ty + h / 2, B: ty + h };
      const vGuides = new Set<number>();
      const hGuides = new Set<number>();
      let snapDX: number | null = null;
      let snapDY: number | null = null;
      let bestVDiff = ALIGN_THRESHOLD;
      let bestHDiff = ALIGN_THRESHOLD;
      const allCandidates = dragAlignCandidatesRef.current || buildAlignGuideCandidates(nodesRef.current, new Set([node.id]));
      const candidates = allCandidates.filter(function(c) {
        const dx = Math.abs(c.centerX - targets.C);
        const dy = Math.abs(c.centerY - targets.M);
        return dx < ALIGN_SEARCH_RADIUS && dy < ALIGN_SEARCH_RADIUS;
      });
      for (const other of candidates) {
        const oVals = {
          L: other.left,
          C: other.centerX,
          R: other.right,
          T: other.top,
          M: other.centerY,
          B: other.bottom,
        };
        for (const tk of ['L', 'C', 'R'] as const) {
          for (const ok of ['L', 'C', 'R'] as const) {
            const diff = Math.abs(targets[tk] - oVals[ok]);
            if (diff < ALIGN_THRESHOLD) {
              vGuides.add(oVals[ok]);
              if (diff < bestVDiff) {
                bestVDiff = diff;
                snapDX = oVals[ok] - targets[tk];
              }
            }
          }
        }
        for (const tk of ['T', 'M', 'B'] as const) {
          for (const ok of ['T', 'M', 'B'] as const) {
            const diff = Math.abs(targets[tk] - oVals[ok]);
            if (diff < ALIGN_THRESHOLD) {
              hGuides.add(oVals[ok]);
              if (diff < bestHDiff) {
                bestHDiff = diff;
                snapDY = oVals[ok] - targets[tk];
              }
            }
          }
        }
      }
      const nextVertical = Array.from(vGuides);
      const nextHorizontal = Array.from(hGuides);
      const guideSignature = alignGuidesSignature(nextVertical, nextHorizontal);
      if (guideSignature !== lastAlignGuideSignatureRef.current) {
        lastAlignGuideSignatureRef.current = guideSignature;
        setGuides({ vertical: nextVertical, horizontal: nextHorizontal });
      }
      if (snapDX !== null || snapDY !== null) {
        const nextX = tx + (snapDX ?? 0);
        const nextY = ty + (snapDY ?? 0);
        if (nextX === tx && nextY === ty) return;
        pendingSnapRef.current = { nodeId: node.id, x: nextX, y: nextY };
      }
    },
    [snapEnabled]
  );

  const onNodeDragStop = useCallback((_e: any, node: Node) => {
    isDraggingRef.current = false;
    dragAlignCandidatesRef.current = null;
    lastAlignGuideSignatureRef.current = '';
    lastSmartAlignAtRef.current = 0;
    setDragSaveTick((tick) => tick + 1);
    releaseEdgeMotionSoon(setNodeDragging);
    setGuides({ vertical: [], horizontal: [] });

    if (altDragCloneRef.current) {
      const { placeholderIds } = altDragCloneRef.current;
      altDragCloneRef.current = null;
      const origIds = new Set(placeholderIds.keys());
      const phToOrig = new Map<string, string>();
      placeholderIds.forEach((phId, origId) => phToOrig.set(phId, origId));
      const stamp = Date.now();
      const newIdMap = new Map<string, string>(); // origId -> newCopyId

      setNodes((prev) => {
        const copyDrafts: Node[] = [];
        const copyIds = new Set<string>();
        const mapped = prev.map((n) => {
          const restoreId = phToOrig.get(n.id);
          if (restoreId) {
            return { ...n, id: restoreId };
          }
          if (origIds.has(n.id)) {
            const newId = `${n.type}-${stamp}-${newIdMap.size}-${Math.random().toString(36).slice(2, 5)}`;
            newIdMap.set(n.id, newId);
            const copyNode = cloneCanvasNodeForPaste(n, { id: newId, selected: true });
            copyDrafts.push(copyNode);
            copyIds.add(newId);
            return copyNode;
          }
          return n;
        });
        if (copyDrafts.length === 0) return mapped;
        const baseNodes = mapped.filter((n) => !copyIds.has(n.id));
        const assignedCopies = assignActiveNodeSerials(copyDrafts, baseNodes);
        const assignedById = new Map(assignedCopies.map((copy) => [copy.id, copy]));
        return mapped.map((n) => assignedById.get(n.id) || n);
      });

      setEdges((prev) => {
        const restored = prev.map((e2) => {
          const origS = phToOrig.get(e2.source);
          const origT = phToOrig.get(e2.target);
          if (!origS && !origT) return e2;
          return { ...e2, source: origS || e2.source, target: origT || e2.target };
        });
        const cloneEdges = restored
          .filter((e2) => origIds.has(e2.source) && origIds.has(e2.target))
          .map((e2, idx) => {
            const s = newIdMap.get(e2.source);
            const t = newIdMap.get(e2.target);
            if (!s || !t) return null;
            return { ...e2, id: `e-alt-${stamp}-${idx}-${Math.random().toString(36).slice(2, 5)}`, source: s, target: t } as Edge;
          })
          .filter(Boolean) as Edge[];
        return cloneEdges.length > 0 ? [...restored, ...cloneEdges] : restored;
      });
      groupDragRef.current = null;
      return;
    }

    if (node?.type === 'groupBox' && groupDragRef.current?.groupId === node.id) {
      const latestIds = groupDragRef.current.memberIds;
      setNodes((prev) =>
        prev.map((n) =>
          n.id === node.id
            ? { ...n, data: { ...((n.data as any) || {}), memberIds: latestIds } }
            : n
        )
      );
    }
  
    setNodes((prev) => {
      const selectedAutoOutputIds = new Set<string>();
      for (const n of prev) {
        if (n.selected && typeof n.id === 'string' && n.id.startsWith('output-auto-')) {
          selectedAutoOutputIds.add(n.id);
        }
      }
      if (typeof node?.id === 'string' && node.id.startsWith('output-auto-')) {
        selectedAutoOutputIds.add(node.id);
      }
      if (selectedAutoOutputIds.size === 0) return prev;
      return prev.map((n) =>
        selectedAutoOutputIds.has(n.id)
          ? { ...n, data: { ...((n.data as any) || {}), userMoved: true } }
          : n
      );
    });
  
    groupDragRef.current = null;
  }, [assignActiveNodeSerials, cloneCanvasNodeForPaste, releaseEdgeMotionSoon, setNodeDragging]);

  const clearSelectionContextSubmenuCloseTimer = useCallback(() => {
    if (selectionContextSubmenuCloseTimerRef.current) {
      window.clearTimeout(selectionContextSubmenuCloseTimerRef.current);
      selectionContextSubmenuCloseTimerRef.current = null;
    }
  }, []);

  const openSelectionContextSubmenu = useCallback((submenu: 'align') => {
    clearSelectionContextSubmenuCloseTimer();
    setSelectionContextSubmenu(submenu);
  }, [clearSelectionContextSubmenuCloseTimer]);

  const scheduleSelectionContextSubmenuClose = useCallback(() => {
    clearSelectionContextSubmenuCloseTimer();
    selectionContextSubmenuCloseTimerRef.current = window.setTimeout(() => {
      selectionContextSubmenuCloseTimerRef.current = null;
      setSelectionContextSubmenu(null);
    }, 120);
  }, [clearSelectionContextSubmenuCloseTimer]);

  useEffect(() => () => clearSelectionContextSubmenuCloseTimer(), [clearSelectionContextSubmenuCloseTimer]);

  const closeContextMenu = useCallback(() => {
    clearSelectionContextSubmenuCloseTimer();
    setSelectionContextSubmenu(null);
    setContextMenu(null);
  }, [clearSelectionContextSubmenuCloseTimer]);
  const closePaneMenu = useCallback(() => setPaneMenu(null), []);

  const openNodeContextMenuAt = useCallback(
    (clientX: number, clientY: number, nodeId: string) => {
      const currentNodes = nodesRef.current;
      let ids: string[];
      const currentSelected = currentNodes
        .filter((n) => n.selected && isVisibleCanvasNode(n))
        .map((n) => n.id);
      if (currentSelected.includes(nodeId) && currentSelected.length > 1) {
        ids = currentSelected;
      } else {
        setNodes((prev) => prev.map((n) => ({ ...n, selected: n.id === nodeId })));
        ids = [nodeId];
      }
      setPaneMenu(null);
      setSelectionContextSubmenu(null);
      setContextMenu({ x: clientX, y: clientY, ids });
    },
    []
  );

  const onSelectionContextMenu = useCallback(
    (e: React.MouseEvent, sels: Node[]) => {
      e.preventDefault();
      const ids = sels.filter((n) => isVisibleCanvasNode(n)).map((n) => n.id);
      if (ids.length === 0) return;
      setSelectionContextSubmenu(null);
      setContextMenu({ x: e.clientX, y: e.clientY, ids });
    },
    []
  );

  const onNodeContextMenu = useCallback(
    (e: React.MouseEvent, node: Node) => {
      e.preventDefault();
      openNodeContextMenuAt(e.clientX, e.clientY, node.id);
    },
    [openNodeContextMenuAt]
  );

  const onCanvasContextMenuCapture = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (!target) return;
      if (target.closest('[data-group-box-editor]')) return;
      if (target.closest('[data-resource-context-menu]')) return;
      if (target.closest('[data-drag-source]')) return;
      const nodeEl = target.closest('.react-flow__node') as HTMLElement | null;
      const nodeId = nodeEl?.getAttribute('data-id') || '';
      if (!nodeId || nodeId === BULK_PHANTOM_ID || nodeId === SEL_CONNECTOR_ID) return;
      if (!nodesRef.current.some((n) => n.id === nodeId)) return;
      e.preventDefault();
      e.stopPropagation();
      openNodeContextMenuAt(e.clientX, e.clientY, nodeId);
    },
    [openNodeContextMenuAt]
  );

  const onPaneContextMenu = useCallback(
    (e: React.MouseEvent | MouseEvent) => {
      e.preventDefault();
      setSelectionContextSubmenu(null);
      setContextMenu(null);
      const x = (e as MouseEvent).clientX;
      const y = (e as MouseEvent).clientY;
      setPaneMenu({ x, y });
    },
    []
  );

  const onPaneDoubleClick = useCallback(
    (e: React.MouseEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;
      const path = typeof e.nativeEvent.composedPath === 'function'
        ? e.nativeEvent.composedPath()
        : [];
      const pathHasElement = (predicate: (el: Element) => boolean) =>
        path.some((item) => item instanceof Element && predicate(item));
      const fromInteractiveText =
        target.closest('input, textarea, select, [contenteditable="true"]') ||
        pathHasElement((el) => el.matches('input, textarea, select, [contenteditable="true"]'));
      if (fromInteractiveText) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const fromFloatingUi =
        target.closest('[data-canvas-floating-ui], .t8-context-menu') ||
        pathHasElement((el) => el.matches('[data-canvas-floating-ui], .t8-context-menu'));
      if (fromFloatingUi) return;
      const fromAnyNode =
        target.closest('.react-flow__node') ||
        pathHasElement((el) => el.classList.contains('react-flow__node'));
      if (fromAnyNode) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (target.closest('[data-group-box-editor]')) return;
      
      const nodeEl = target.closest('.react-flow__node') as HTMLElement | null;
      if (nodeEl) {
        const hitId = nodeEl.getAttribute('data-id');
        const hitNode = hitId ? nodes.find((n) => n.id === hitId) : null;
        if (hitNode) {
          return;
        }
      }
      
      const onHandle = !!target.closest('.react-flow__handle');
      const onEdge = !!target.closest('.react-flow__edge');
      
      if (onHandle || onEdge) return;
      
      e.preventDefault();
      setPaneMenu({ x: e.clientX, y: e.clientY });
    },
    [nodes]
  );

  useEffect(() => {
    if (onAddNodeRef) {
      onAddNodeRef.current = addNode;
    }
    return () => {
      if (onAddNodeRef) onAddNodeRef.current = null;
    };
  }, [onAddNodeRef, addNode]);

  useEffect(() => {
    if (onInsertWorkflowRef) {
      onInsertWorkflowRef.current = insertWorkflowFragment;
    }
    return () => {
      if (onInsertWorkflowRef) onInsertWorkflowRef.current = null;
    };
  }, [onInsertWorkflowRef, insertWorkflowFragment]);

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      const safeChanges = changes.map((change) => {
        if (change.type !== 'select' || !(change as any).selected) return change;
        const node = nodesRef.current.find((item) => item.id === (change as any).id);
        return node && !isVisibleCanvasNode(node)
          ? { ...change, selected: false } as NodeChange
          : change;
      });
      const removedIds = changes
        .filter((c) => c.type === 'remove' && typeof (c as any).id === 'string')
        .map((c) => (c as any).id as string);
      if (removedIds.length > 0) {
        markManualNodeDeletion(removedIds, nodesRef.current);
      }
      for (const c of changes) {
        if (c.type === 'position') {
          if ((c as any).dragging === true) {
            isDraggingRef.current = true;
          } else if ((c as any).dragging === false) {
            isDraggingRef.current = false;
          }
        }
      }
      setNodes((nds) => {
        const next = applyNodeChanges(safeChanges, nds);
        const snap = pendingSnapRef.current;
        if (snap) {
          pendingSnapRef.current = null;
          for (let si = 0; si < next.length; si++) {
            if (next[si].id === snap.nodeId) {
              next[si] = { ...next[si], position: { x: snap.x, y: snap.y } };
              break;
            }
          }
        }
        let affectsSelection = false;
        for (let i = 0; i < changes.length; i++) {
          const t = (changes[i] as any)?.type;
          if (t === 'select' || t === 'remove') { affectsSelection = true; break; }
        }
        if (affectsSelection) {
          let selCount = 0;
          for (let i = 0; i < next.length; i++) {
            if (next[i].selected && isVisibleCanvasNode(next[i])) selCount++;
          }
          setSelectedCount(selCount);
        }
        return next;
      });
    },
    [markManualNodeDeletion]
  );
  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => setEdges((eds) => applyEdgeChanges(changes, eds)),
    []
  );
  const handleSelectionStart = useCallback(() => {
    markBoxSelectionStart();
    setNodes((currentNodes) => currentNodes
      .filter((node) => node.id !== SEL_CONNECTOR_ID)
      .map((node) => node.selected ? { ...node, selected: false } : node));
    setEdges((currentEdges) => currentEdges.map((edge) => (
      edge.selected ? { ...edge, selected: false } : edge
    )));
    setSelectedCount(0);
  }, []);
  const handleSelectionEnd = useCallback(() => {
    markBoxSelectionEnd();
    setNodes((currentNodes) => {
      let changed = false;
      let visibleSelectedCount = 0;
      const next = currentNodes.map((node) => {
        if (!node.selected) return node;
        if (isVisibleCanvasNode(node)) {
          visibleSelectedCount++;
          return node;
        }
        changed = true;
        return { ...node, selected: false };
      });
      setSelectedCount(visibleSelectedCount);
      return changed ? next : currentNodes;
    });
  }, []);

  const onConnect = useCallback(
    (params: Connection) => {
      resetConnectionPanMode();
      const curNodes = nodesRef.current;
      const curEdges = edgesRef.current;
      let tgt = curNodes.find((n) => n.id === params.target);
      if (params.source === SEL_CONNECTOR_ID) {
        const selSourceNodes = curNodes.filter(
          (n) => n.selected && n.type !== 'groupBox' && isVisibleCanvasNode(n)
        );
        if (selSourceNodes.length > 0 && tgt) {
          const stamp = Date.now();
          const rnd = Math.random().toString(36).slice(2, 6);
          const newEdges: Edge[] = [];
          for (const srcNode of selSourceNodes) {
            if (!isConnectionValid(srcNode, tgt)) continue;
            const dup = curEdges.some(
              (e) => e.source === srcNode.id && e.target === tgt!.id
            );
            if (dup) continue;
            const outs = getNodeOutputs(srcNode);
            const ins = getNodeInputs(tgt);
            const matched = outs.find((o) => ins.includes(o) || o === 'any' || ins.includes('any'));
            const edgeColor = matched && matched !== 'any' ? PORT_COLOR[matched] : undefined;
            newEdges.push({
              id: `edge-${srcNode.id}-${tgt.id}-${stamp}-${rnd}-${newEdges.length}`,
              source: srcNode.id,
              target: tgt.id,
              sourceHandle: null,
              targetHandle: params.targetHandle ?? null,
              type: 'default',
              ...(edgeColor ? { style: { stroke: edgeColor, strokeWidth: 2 } } : {}),
              data: { portType: matched ?? 'any' },
            } as Edge);
          }
          if (newEdges.length > 0) {
            setEdges((eds) => {
              const existingIds = new Set(eds.map((e) => e.id));
              const unique = newEdges.filter((e) => !existingIds.has(e.id));
              return [...eds, ...unique];
            });
          }
        }
        return;
      }

      if (bulkReconnectRef.current) return;
      const src = curNodes.find((n) => n.id === params.source);
      if (!isConnectionValid(src, tgt)) return;

      if (src && src.type === 'groupBox' && tgt && params.target) {
        const memberIds: string[] = Array.isArray((src.data as any)?.memberIds)
          ? ((src.data as any).memberIds as string[])
          : [];
        if (memberIds.length > 0) {
          const memberSet = new Set(memberIds);
          const dupEdges = curEdges.filter(
            (e) => memberSet.has(e.source) && e.target === params.target,
          );
          if (dupEdges.length > 0) {
            const dupIds = new Set(dupEdges.map((e) => e.id));
            setEdges((eds) => eds.filter((e) => !dupIds.has(e.id)));
          }
        }
      }

      if (tgt && tgt.type === 'output') {
        const targetHasConn = curEdges.some((e) => e.target === tgt!.id);
        if (targetHasConn) {
          const newId = `output-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          const _tgtW = (tgt as any).measured?.width || 320;
          const _desX = (tgt.position?.x ?? 0) + _tgtW + 40;
          const _desY = tgt.position?.y ?? 0;
          const _finalPos = placeSingleNode(_desX, _desY, 'output', curNodes, { source: 'placement:onConnect-dup-output' });
          const newNode: Node = {
            id: newId,
            type: 'output',
            position: { x: _finalPos.x, y: _finalPos.y },
            data: { ...(INITIAL_DATA['output'] || {}) },
          };
          setNodes((prev) => [...prev, ...assignActiveNodeSerials([newNode], prev)]);
          tgt = newNode;
          params = { ...params, target: newId };
        }
      }

      const outs = src ? getNodeOutputs(src) : [];
      const ins = tgt ? getNodeInputs(tgt) : [];
      const matched = outs.find((o) => ins.includes(o) || o === 'any' || ins.includes('any'));
      const color = matched && matched !== 'any' ? PORT_COLOR[matched] : undefined;
      setEdges((eds) =>
        addEdge(
          {
            ...params,
            type: 'default',
            ...(color ? { style: { stroke: color, strokeWidth: 2 } } : {}),
            data: { portType: matched ?? 'any' },
          },
          eds
        )
      );
    },
    [resetConnectionPanMode, assignActiveNodeSerials]
  );

  const onIsValidConnection = useCallback(
    (params: Connection | Edge) => {
      const curNodes = nodesRef.current;
      const src = curNodes.find((n) => n.id === (params as Connection).source);
      const tgt = curNodes.find((n) => n.id === (params as Connection).target);
      if ((params as Connection).source === SEL_CONNECTOR_ID) {
        if (!tgt) return false;
        return curNodes.some((node) =>
          node.selected && node.type !== 'groupBox' && isVisibleCanvasNode(node) && isConnectionValid(node, tgt),
        );
      }
      return isConnectionValid(src, tgt);
    },
    []
  );

  const onConnectStart = useCallback(
    (_e: any, params: { nodeId: string | null; handleType: 'source' | 'target' | null }) => {
      if (!params.nodeId || !params.handleType) return;
      connectingFromRef.current = { nodeId: params.nodeId, handleType: params.handleType };
      isConnectionDraggingRef.current = true;
      setConnectionPanMode(false);

      const evt = _e as MouseEvent;
      if (evt.shiftKey) {
        if (params.handleType === 'target') {
          const incoming = edges.filter((e) => e.target === params.nodeId);
          if (incoming.length > 0) {
            bulkReconnectRef.current = {
              fromNodeId: params.nodeId,
              handleType: 'target',
              edges: JSON.parse(JSON.stringify(incoming)),
            };
          }
        } else if (params.handleType === 'source') {
          const outgoing = edges.filter((e) => e.source === params.nodeId);
          if (outgoing.length > 0) {
            bulkReconnectRef.current = {
              fromNodeId: params.nodeId,
              handleType: 'source',
              edges: JSON.parse(JSON.stringify(outgoing)),
            };
          }
        }
      }
    },
    [edges, setConnectionPanMode]
  );

  const onConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent) => {
      const from = connectingFromRef.current;
      const target = event.target as HTMLElement | null;
      const droppedOnHandle = getReactFlowHandleInfo(target);
      if (connectionPanModeRef.current && from && !droppedOnHandle && !bulkReconnectRef.current) {
        connectionPanPointerRef.current = null;
        return;
      }
      connectingFromRef.current = null;
      resetConnectionPanMode();

      if (bulkReconnectRef.current) {
        const bulk = bulkReconnectRef.current;
        bulkReconnectRef.current = null;

        const targetEl = event.target as HTMLElement | null;
        if (!targetEl) return;
        const handleEl = targetEl.closest('.react-flow__handle') as HTMLElement | null;
        if (handleEl) {
          const newNodeId =
            handleEl.getAttribute('data-nodeid') ||
            handleEl.closest('.react-flow__node')?.getAttribute('data-id') ||
            '';
          const dropHandleType = handleEl.getAttribute('data-handletype'); // 'source' | 'target'

          if (newNodeId && newNodeId !== bulk.fromNodeId) {
            if (bulk.handleType === 'target' && dropHandleType === 'target') {
              const bulkIds = new Set(bulk.edges.map((e) => e.id));
              setEdges((eds) => {
                const filtered = eds.filter((e) => !bulkIds.has(e.id));
                const newTarget = nodes.find((n) => n.id === newNodeId);
                const newEdges = bulk.edges.map((old) => {
                  const srcNode = nodes.find((n) => n.id === old.source);
                  const outs = srcNode ? getNodeOutputs(srcNode) : [];
                  const ins = newTarget ? getNodeInputs(newTarget) : [];
                  const matched = outs.find((o) => ins.includes(o) || o === 'any' || ins.includes('any'));
                  const color = matched && matched !== 'any' ? PORT_COLOR[matched] : undefined;
                  return {
                    ...old,
                    id: `e-${old.source}-${newNodeId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    target: newNodeId,
                    targetHandle: null,
                    ...(color ? { style: { stroke: color, strokeWidth: 2 } } : {}),
                    data: { ...((old.data as any) || {}), portType: matched ?? 'any' },
                  };
                });
                return [...filtered, ...newEdges];
              });
              return;
            }
            if (bulk.handleType === 'source' && dropHandleType === 'source') {
              const bulkIds = new Set(bulk.edges.map((e) => e.id));
              setEdges((eds) => {
                const filtered = eds.filter((e) => !bulkIds.has(e.id));
                const newSource = nodes.find((n) => n.id === newNodeId);
                const newEdges = bulk.edges.map((old) => {
                  const tgtNode = nodes.find((n) => n.id === old.target);
                  const outs = newSource ? getNodeOutputs(newSource) : [];
                  const ins = tgtNode ? getNodeInputs(tgtNode) : [];
                  const matched = outs.find((o) => ins.includes(o) || o === 'any' || ins.includes('any'));
                  const color = matched && matched !== 'any' ? PORT_COLOR[matched] : undefined;
                  return {
                    ...old,
                    id: `e-${newNodeId}-${old.target}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    source: newNodeId,
                    sourceHandle: null,
                    ...(color ? { style: { stroke: color, strokeWidth: 2 } } : {}),
                    data: { ...((old.data as any) || {}), portType: matched ?? 'any' },
                  };
                });
                return [...filtered, ...newEdges];
              });
              return;
            }
          }
        }
        return;
      }

      if (!from) return;
      if (!target) return;
      const onHandle = !!target.closest('.react-flow__handle');
      const nodeEl = target.closest('.react-flow__node') as HTMLElement | null;
      const onEdge = !!target.closest('.react-flow__edge');
      let onNode = false;
      if (nodeEl) {
        const hitId = nodeEl.getAttribute('data-id');
        const hitNode = hitId ? nodes.find((n) => n.id === hitId) : null;
        if (hitNode && hitNode.type !== 'groupBox') onNode = true;
      }
      if (onHandle || onNode || onEdge) return;
      const clientX =
        (event as MouseEvent).clientX ?? (event as TouchEvent).changedTouches?.[0]?.clientX ?? 0;
      const clientY =
        (event as MouseEvent).clientY ?? (event as TouchEvent).changedTouches?.[0]?.clientY ?? 0;
      const flowPos = screenToFlowPosition({ x: clientX, y: clientY });
      setPicker({
        fromNodeId: from.nodeId,
        fromHandleType: from.handleType,
        flowPos,
        screenPos: { x: clientX, y: clientY },
      });
    },
    [resetConnectionPanMode, screenToFlowPosition, nodes]
  );

  useEffect(() => {
    const stopNativePointer = (event: PointerEvent) => {
      event.preventDefault();
      event.stopPropagation();
      (event as any).stopImmediatePropagation?.();
    };

    const connectPendingToHandle = (handle: ReturnType<typeof getReactFlowHandleInfo>) => {
      const from = connectingFromRef.current;
      if (!from || !handle || from.nodeId === handle.nodeId || from.handleType === handle.handleType) return false;
      const params: Connection =
        from.handleType === 'source'
          ? {
              source: from.nodeId,
              sourceHandle: null,
              target: handle.nodeId,
              targetHandle: handle.handleId,
            }
          : {
              source: handle.nodeId,
              sourceHandle: handle.handleId,
              target: from.nodeId,
              targetHandle: null,
            };
      connectingFromRef.current = null;
      onConnect(params);
      return true;
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (!isConnectionDraggingRef.current) return;
      if (!matchesAnyShortcut(shortcuts['connection.pan-mode'], event)) return;
      if (isTextEditingTarget(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (connectionPanModeRef.current) {
        connectingFromRef.current = null;
        resetConnectionPanMode();
        return;
      }
      setConnectionPanMode(true);
    };

    const onPointerDown = (event: PointerEvent) => {
      if (!isConnectionDraggingRef.current || !connectionPanModeRef.current) return;
      const target = event.target as Element | null;
      if (target?.closest('[data-canvas-floating-ui], .t8-context-menu, input, textarea, select, [contenteditable="true"]')) return;

      const handle = getReactFlowHandleInfo(event.target);
      if (handle) {
        stopNativePointer(event);
        connectPendingToHandle(handle);
        return;
      }

      if (event.button !== 0) return;
      connectionPanPointerRef.current = { x: event.clientX, y: event.clientY };
      stopNativePointer(event);
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!isConnectionDraggingRef.current || !connectionPanModeRef.current) return;
      if (event.buttons === 0) {
        connectionPanPointerRef.current = null;
        return;
      }
      const current = { x: event.clientX, y: event.clientY };
      const last = connectionPanPointerRef.current;
      connectionPanPointerRef.current = current;
      if (!last) return;
      const dx = current.x - last.x;
      const dy = current.y - last.y;
      if (dx === 0 && dy === 0) return;
      const viewport = getViewport();
      void setViewport({ x: viewport.x + dx, y: viewport.y + dy, zoom: viewport.zoom }, { duration: 0 });
      stopNativePointer(event);
    };

    const onPointerUp = () => {
      connectionPanPointerRef.current = null;
    };
    const onBlur = () => resetConnectionPanMode();

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('blur', onBlur);
      document.body.classList.remove('connection-pan-mode');
    };
  }, [getViewport, onConnect, resetConnectionPanMode, setConnectionPanMode, setViewport, shortcuts]);

  useEffect(() => {
    if (!modelHelpOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target?.closest('.t8-canvas-shell')) return;
      if (target.closest('[data-canvas-floating-ui="model-help-panel"], [data-canvas-floating-ui="model-help-toggle"]')) {
        return;
      }
      setModelHelpOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, [modelHelpOpen]);

  useEffect(() => {
    const onShiftDown = (kev: KeyboardEvent) => {
      if (kev.key === 'Shift' && !document.body.classList.contains('shift-mode')) {
        document.body.classList.add('shift-mode');
      }
    };
    const onShiftUp = (kev: KeyboardEvent) => {
      if (kev.key === 'Shift') {
        document.body.classList.remove('shift-mode');
      }
    };
    window.addEventListener('keydown', onShiftDown);
    window.addEventListener('keyup', onShiftUp);
    const onBlur = () => document.body.classList.remove('shift-mode');
    window.addEventListener('blur', onBlur);

    let cutSvg: SVGSVGElement | null = null;
    let cutPath: SVGPolylineElement | null = null;
    let cutPoints: number[][] = [];
    let cutSet: Set<string> = new Set();
    let cutting = false;

    const finishCut = () => {
      if (!cutting) return;
      cutting = false;
      if (cutSet.size > 0) {
        const idsToCut = new Set(cutSet);
        setEdges((prev) => prev.filter((ed) => !idsToCut.has(ed.id)));
      }
      document.body.classList.remove('cut-mode');
      if (cutSvg && cutSvg.parentNode) cutSvg.parentNode.removeChild(cutSvg);
      cutSvg = null;
      cutPath = null;
      cutPoints = [];
      document
        .querySelectorAll('.react-flow__edge.cut-marked')
        .forEach((el) => el.classList.remove('cut-marked'));
      cutSet = new Set();
      window.removeEventListener('mousemove', onCutMove, true);
      window.removeEventListener('mouseup', onCutUp, true);
    };

    const onCutMove = (mv: MouseEvent) => {
      if (!cutting) return;
      const lastPt = cutPoints.length > 0 ? cutPoints[cutPoints.length - 1] : [mv.clientX, mv.clientY];
      cutPoints.push([mv.clientX, mv.clientY]);
      if (cutPoints.length > 200) cutPoints = cutPoints.slice(-200);
      if (cutPath) {
        cutPath.setAttribute('points', cutPoints.map((p) => p.join(',')).join(' '));
      }
      const dx = mv.clientX - lastPt[0];
      const dy = mv.clientY - lastPt[1];
      const dist = Math.hypot(dx, dy);
      const steps = Math.min(60, Math.max(1, Math.ceil(dist / 4)));
      for (let s = 0; s <= steps; s++) {
        const t = steps === 0 ? 1 : s / steps;
        const px = lastPt[0] + dx * t;
        const py = lastPt[1] + dy * t;
        const els = document.elementsFromPoint(px, py);
        for (const el of els) {
          const edgeEl = (el as Element).closest?.('.react-flow__edge') as Element | null;
          if (!edgeEl) continue;
          const id = edgeEl.getAttribute('data-id') || '';
          if (!id) continue;
          if (!cutSet.has(id)) {
            cutSet.add(id);
            edgeEl.classList.add('cut-marked');
          }
        }
      }
    };

    const onCutUp = () => finishCut();

    const onCutMouseDownCapture = (e: MouseEvent) => {
      if (!e.shiftKey) return;
      if (e.button !== 0) return;
      const targetEl = e.target as HTMLElement | null;
      if (!targetEl) return;
      if (
        targetEl.closest('.react-flow__handle') ||
        targetEl.closest('button') ||
        targetEl.closest('input') ||
        targetEl.closest('textarea') ||
        targetEl.closest('[contenteditable="true"]') ||
        targetEl.closest('.react-flow__edge')
      ) {
        return;
      }
      const onPane = !!targetEl.closest('.react-flow__pane');
      const groupNode = targetEl.closest('.react-flow__node-groupBox') as HTMLElement | null;
      const inOtherNode =
        !!targetEl.closest('.react-flow__node') && !groupNode;
      if (!onPane && !groupNode) return;
      if (inOtherNode) return;

      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      cutting = true;
      cutSet = new Set();
      cutPoints = [[e.clientX, e.clientY]];
      document.body.classList.add('cut-mode');

      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('width', '100%');
      svg.setAttribute('height', '100%');
      svg.style.position = 'fixed';
      svg.style.left = '0';
      svg.style.top = '0';
      svg.style.right = '0';
      svg.style.bottom = '0';
      svg.style.width = '100vw';
      svg.style.height = '100vh';
      svg.style.pointerEvents = 'none';
      svg.style.zIndex = '99999';
      svg.setAttribute('class', 'cut-overlay-svg');
      const polyline = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
      polyline.setAttribute('fill', 'none');
      polyline.setAttribute('points', `${e.clientX},${e.clientY}`);
      polyline.setAttribute('class', 'cut-overlay-path');
      svg.appendChild(polyline);
      document.body.appendChild(svg);
      cutSvg = svg;
      cutPath = polyline;

      window.addEventListener('mousemove', onCutMove, true);
      window.addEventListener('mouseup', onCutUp, true);
    };

    const onCutKeyUp = (kev: KeyboardEvent) => {
      if (kev.key === 'Shift' && cutting) finishCut();
    };
    window.addEventListener('keyup', onCutKeyUp);
    window.addEventListener('mousedown', onCutMouseDownCapture, true);

    const onMouseDownCapture = (e: MouseEvent) => {
      if (!e.shiftKey) return;
      const targetEl = e.target as HTMLElement | null;
      if (!targetEl) return;
      const handleEl = targetEl.closest('.react-flow__handle') as HTMLElement | null;
      if (!handleEl) return;

      const nodeEl = handleEl.closest('.react-flow__node') as HTMLElement | null;
      const nodeId =
        handleEl.getAttribute('data-nodeid') || nodeEl?.getAttribute('data-id') || '';
      if (!nodeId) return;

      const detectHandleType = (el: HTMLElement): 'source' | 'target' | null => {
        const dt = el.getAttribute('data-handletype');
        if (dt === 'target' || dt === 'source') return dt;
        if (el.classList.contains('react-flow__handle-left')) return 'target';
        if (el.classList.contains('react-flow__handle-right')) return 'source';
        const pos = el.getAttribute('data-handlepos');
        if (pos === 'left' || pos === 'top') return 'target';
        if (pos === 'right' || pos === 'bottom') return 'source';
        return null;
      };
      const handleType = detectHandleType(handleEl);
      if (!handleType) return;

      const relatedEdges =
        handleType === 'target'
          ? edgesRef.current.filter((ed) => ed.target === nodeId)
          : edgesRef.current.filter((ed) => ed.source === nodeId);
      if (relatedEdges.length === 0) return;

      e.stopPropagation();
      e.stopImmediatePropagation();
      e.preventDefault();

      const startNodeId = nodeId;
      const startHandleType = handleType;
      const stashed: Edge[] = JSON.parse(JSON.stringify(relatedEdges));
      const stashedIds = new Set(stashed.map((ed) => ed.id));

      const initFlowPos = screenToFlowPosition({ x: e.clientX, y: e.clientY });

      setNodes((ns) => {
        if (ns.some((n) => n.id === BULK_PHANTOM_ID)) return ns;
        return [
          ...ns,
          {
            id: BULK_PHANTOM_ID,
            type: 'bulkPhantom',
            position: initFlowPos,
            data: {},
            draggable: false,
            selectable: false,
            deletable: false,
            zIndex: 9999,
            style: { pointerEvents: 'none' },
          } as Node,
        ];
      });

      setEdges((eds) =>
        eds.map((ed) => {
          if (!stashedIds.has(ed.id)) return ed;
          if (startHandleType === 'target') {
            return { ...ed, target: BULK_PHANTOM_ID, targetHandle: null };
          } else {
            return { ...ed, source: BULK_PHANTOM_ID, sourceHandle: null };
          }
        })
      );

      document.body.classList.add('bulk-reconnecting');

      let lastHoverEl: HTMLElement | null = null;
      const setHoverHL = (el: HTMLElement | null) => {
        if (lastHoverEl && lastHoverEl !== el) {
          lastHoverEl.style.boxShadow = '';
          lastHoverEl.style.transform = '';
        }
        if (el && el !== lastHoverEl) {
          el.style.boxShadow = '0 0 0 4px rgba(34, 197, 94, 0.6)';
          el.style.transform = 'scale(1.4)';
        }
        lastHoverEl = el;
      };

      const cleanup = () => {
        window.removeEventListener('mouseup', onMouseUp, true);
        window.removeEventListener('mousemove', onMouseMove, true);
        window.removeEventListener('keydown', onKeyDown, true);
        document.body.classList.remove('bulk-reconnecting');
        setHoverHL(null);
        setNodes((ns) => ns.filter((n) => n.id !== BULK_PHANTOM_ID));
      };

      const restoreOriginal = () => {
        const origMap = new Map(stashed.map((s) => [s.id, s]));
        setEdges((eds) =>
          eds.map((ed) => {
            const orig = origMap.get(ed.id);
            if (!orig) return ed;
            return {
              ...ed,
              source: orig.source,
              target: orig.target,
              sourceHandle: orig.sourceHandle,
              targetHandle: orig.targetHandle,
            };
          })
        );
      };

      const onKeyDown = (kev: KeyboardEvent) => {
        if (kev.key === 'Escape') {
          cleanup();
          restoreOriginal();
        }
      };

      const findHandleAt = (cx: number, cy: number): HTMLElement | null => {
        const els = document.elementsFromPoint(cx, cy);
        for (const el of els) {
          const h = (el as Element).closest?.('.react-flow__handle') as HTMLElement | null;
          if (!h) continue;
          const wrap = h.closest('.react-flow__node') as HTMLElement | null;
          const nid = h.getAttribute('data-nodeid') || wrap?.getAttribute('data-id') || '';
          if (nid === BULK_PHANTOM_ID) continue;
          return h;
        }
        return null;
      };

      const onMouseMove = (mv: MouseEvent) => {
        const fp = screenToFlowPosition({ x: mv.clientX, y: mv.clientY });
        setNodes((ns) =>
          ns.map((n) =>
            n.id === BULK_PHANTOM_ID ? { ...n, position: fp } : n
          )
        );
        const hoverHandle = findHandleAt(mv.clientX, mv.clientY);
        if (hoverHandle) {
          const hoverNodeEl = hoverHandle.closest('.react-flow__node') as HTMLElement | null;
          const hoverNodeId =
            hoverHandle.getAttribute('data-nodeid') ||
            hoverNodeEl?.getAttribute('data-id') ||
            '';
          const hoverType = detectHandleType(hoverHandle);
          if (
            hoverNodeId &&
            hoverNodeId !== startNodeId &&
            hoverNodeId !== BULK_PHANTOM_ID &&
            hoverType === startHandleType
          ) {
            setHoverHL(hoverHandle);
            return;
          }
        }
        setHoverHL(null);
      };

      const onMouseUp = (upEv: MouseEvent) => {
        const upTargetEl = upEv.target as HTMLElement | null;
        let upHandleEl = upTargetEl?.closest('.react-flow__handle') as HTMLElement | null;
        if (upHandleEl) {
          const wrap = upHandleEl.closest('.react-flow__node') as HTMLElement | null;
          const nid =
            upHandleEl.getAttribute('data-nodeid') ||
            wrap?.getAttribute('data-id') ||
            '';
          if (nid === BULK_PHANTOM_ID) upHandleEl = null;
        }
        if (!upHandleEl) upHandleEl = findHandleAt(upEv.clientX, upEv.clientY);
        cleanup();

        if (!upHandleEl) {
          restoreOriginal();
          return;
        }
        const upNodeEl = upHandleEl.closest('.react-flow__node') as HTMLElement | null;
        const upNodeId =
          upHandleEl.getAttribute('data-nodeid') ||
          upNodeEl?.getAttribute('data-id') ||
          '';
        if (!upNodeId || upNodeId === startNodeId || upNodeId === BULK_PHANTOM_ID) {
          restoreOriginal();
          return;
        }
        const upHandleType = detectHandleType(upHandleEl);
        if (upHandleType !== startHandleType) {
          restoreOriginal();
          return;
        }

        setEdges((eds) => {
          const filtered = eds.filter((ed) => !stashedIds.has(ed.id));
          const ts = Date.now();
          const newEdges: Edge[] = stashed.map((old) => {
            const sourceId =
              startHandleType === 'target' ? old.source : upNodeId;
            const targetId =
              startHandleType === 'target' ? upNodeId : old.target;
            const srcN = nodesRef.current.find((n) => n.id === sourceId);
            const tgtN = nodesRef.current.find((n) => n.id === targetId);
            const outs = srcN ? getNodeOutputs(srcN) : [];
            const ins = tgtN ? getNodeInputs(tgtN) : [];
            const matched = outs.find(
              (o) => ins.includes(o) || o === 'any' || ins.includes('any')
            );
            const color =
              matched && matched !== 'any' ? PORT_COLOR[matched] : undefined;
            return {
              ...old,
              id: `e-${sourceId}-${targetId}-${ts}-${Math.random()
                .toString(36)
                .slice(2, 6)}`,
              source: sourceId,
              target: targetId,
              sourceHandle: startHandleType === 'target' ? old.sourceHandle : null,
              targetHandle: startHandleType === 'source' ? old.targetHandle : null,
              ...(color ? { style: { stroke: color, strokeWidth: 2 } } : {}),
              data: {
                ...((old.data as any) || {}),
                portType: matched ?? 'any',
              },
            };
          });
          return [...filtered, ...newEdges];
        });
      };

      window.addEventListener('mouseup', onMouseUp, true);
      window.addEventListener('mousemove', onMouseMove, true);
      window.addEventListener('keydown', onKeyDown, true);
    };

    window.addEventListener('mousedown', onMouseDownCapture, true);
    return () => {
      window.removeEventListener('mousedown', onMouseDownCapture, true);
      window.removeEventListener('mousedown', onCutMouseDownCapture, true);
      window.removeEventListener('keyup', onCutKeyUp);
      window.removeEventListener('mousemove', onCutMove, true);
      window.removeEventListener('mouseup', onCutUp, true);
      window.removeEventListener('keydown', onShiftDown);
      window.removeEventListener('keyup', onShiftUp);
      window.removeEventListener('blur', onBlur);
      document.body.classList.remove('shift-mode');
      document.body.classList.remove('bulk-reconnecting');
      document.body.classList.remove('cut-mode');
      if (cutSvg && cutSvg.parentNode) cutSvg.parentNode.removeChild(cutSvg);
      document
        .querySelectorAll('.react-flow__edge.cut-marked')
        .forEach((el) => el.classList.remove('cut-marked'));
    };
  }, [screenToFlowPosition]);

  const pickerCandidates = useMemo<Array<NodeMeta & { matchedTypes: PortType[] }>>(() => {
    if (!picker) return [];
    const fromNode = nodes.find((n) => n.id === picker.fromNodeId);
    if (!fromNode) return [];
    const isFromSource = picker.fromHandleType === 'source';
    const fromOuts = isFromSource ? getNodeOutputs(fromNode) : [];
    const fromIns = !isFromSource ? getNodeInputs(fromNode) : [];

    const strictCandidates = NODE_REGISTRY.flatMap((meta) => {
      if (meta.hidden) return [];
      if (!CONNECTION_PICKER_NODE_TYPE_SET.has(meta.type)) return [];
      const ports = NODE_PORTS[meta.type];
      if (!ports) return [];
      let matched: PortType[] = [];
      if (isFromSource) {
        if (!arePortsCompatible(fromOuts, ports.inputs)) return [];
        matched = fromOuts.filter((t) => ports.inputs.includes(t) || ports.inputs.includes('any') || t === 'any');
      } else {
        const candidateOuts = meta.type === 'upload' ? (['image', 'video', 'audio'] as PortType[]) : ports.outputs;
        if (!arePortsCompatible(candidateOuts, fromIns)) return [];
        matched = candidateOuts.filter((t) => fromIns.includes(t) || fromIns.includes('any') || t === 'any');
      }
      return [{ ...meta, matchedTypes: matched }];
    }).sort((a, b) => (
      (CONNECTION_PICKER_NODE_TYPE_ORDER.get(a.type) ?? 999) -
      (CONNECTION_PICKER_NODE_TYPE_ORDER.get(b.type) ?? 999)
    ));
    if (strictCandidates.length > 0) return strictCandidates;
    return NODE_REGISTRY.flatMap((meta) => {
      if (meta.hidden) return [];
      if (!CONNECTION_PICKER_NODE_TYPE_SET.has(meta.type)) return [];
      const ports = NODE_PORTS[meta.type];
      if (!ports) return [];
      const fallbackTypes: PortType[] = isFromSource ? (fromOuts.length ? fromOuts : ['any']) : (fromIns.length ? fromIns : ['any']);
      return [{ ...meta, matchedTypes: fallbackTypes }];
    }).sort((a, b) => (
      (CONNECTION_PICKER_NODE_TYPE_ORDER.get(a.type) ?? 999) -
      (CONNECTION_PICKER_NODE_TYPE_ORDER.get(b.type) ?? 999)
    ));
  }, [picker, nodes]);

  const handlePickCandidate = useCallback(
    (meta: NodeMeta) => {
      if (!picker) return;
      const id = `${meta.type}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const newNode: Node = {
        id,
        type: meta.type,
        position: picker.flowPos,
        data: { ...(INITIAL_DATA[meta.type] || {}) },
      };
      const [nodeWithSerial] = assignActiveNodeSerials([newNode], nodes);
      setNodes((prev) => [...prev, nodeWithSerial]);

      const isFromSource = picker.fromHandleType === 'source';
      const params: Connection = isFromSource
        ? { source: picker.fromNodeId, target: id, sourceHandle: null, targetHandle: null }
        : { source: id, target: picker.fromNodeId, sourceHandle: null, targetHandle: null };

      const fromNode = nodes.find((n) => n.id === picker.fromNodeId);
      const tempNewNode = nodeWithSerial || newNode;
      const src = isFromSource ? fromNode : tempNewNode;
      const tgt = isFromSource ? tempNewNode : fromNode;
      const outs = src ? getNodeOutputs(src) : [];
      const ins = tgt ? getNodeInputs(tgt) : [];
      const matched = outs.find((o) => ins.includes(o) || o === 'any' || ins.includes('any'));
      const color = matched && matched !== 'any' ? PORT_COLOR[matched] : undefined;

      setEdges((eds) =>
        addEdge(
          {
            ...params,
            type: 'default',
            ...(color ? { style: { stroke: color, strokeWidth: 2 } } : {}),
            data: { portType: matched ?? 'any' },
          },
          eds
        )
      );
      setPicker(null);
    },
    [picker, nodes, assignActiveNodeSerials]
  );

  const autoOutputProcessedRef = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    if (!loaded) return;
    const SKIP_TYPES = new Set(['output', 'groupBox', 'bulkPhantom', 'upload', 'material-set', 'pick-from-set', 'loop', 'pose-master']);

    const toAddNodes: Node[] = [];
    const toAddEdges: Edge[] = [];
    const toRemoveNodeIds = new Set<string>();
    const toRemoveEdgeIds = new Set<string>();
    const newSigPatches: Array<[string, string]> = [];
    const pendingPlacedNodes: Node[] = [];

    for (const n of nodes) {
      const t = n.type as string;
      if (!t || SKIP_TYPES.has(t)) continue;
      const d = (n.data as any) || {};
      if (d.__loopAccumulate) continue;
      if (!(n as any).measured?.width) continue;
      if (t === 'loop' && d?.status !== 'success') continue;

      if (t === 'frame-pair') {
        const first = typeof d.firstFrameUrl === 'string' ? d.firstFrameUrl : '';
        const last = typeof d.lastFrameUrl === 'string' ? d.lastFrameUrl : '';
        if (!first || !last) continue;
        const sig = `frame-pair:${first}|${last}`;
        if (autoOutputProcessedRef.current.get(n.id) === sig) continue;
        const usedHandles = new Set<string | null>();
        for (const e of edges) {
          if (e.source !== n.id) continue;
          usedHandles.add((e as any).sourceHandle ?? null);
        }
        const _srcRectFP = rectOf(n);
        const baseX = (n.position?.x ?? 0) + _srcRectFP.w + 80;
        const need: Array<'first' | 'last'> = [];
        if (!usedHandles.has('first') && !usedHandles.has(null)) need.push('first');
        if (!usedHandles.has('last')) need.push('last');
        newSigPatches.push([n.id, sig]);
        const _szFP = defaultSizeOf('output');
        const _groupHFP = (need.length - 1) * 360 + _szFP.h;
        const baseY = (n.position?.y ?? 0) + _srcRectFP.h / 2 - _groupHFP / 2;
        const _desiredFP: PlacementRect[] = need.map((_, i) => ({
          x: baseX, y: baseY + i * 360, w: _szFP.w, h: _szFP.h,
        }));
        const _offFP = placeBatchNodes(_desiredFP, [...nodes, ...pendingPlacedNodes], { source: 'placement:auto-frame-pair', gap: 0 });
        for (let i = 0; i < need.length; i++) {
          const h = need[i];
          const newId = `output-auto-${n.id}-${Date.now()}-${h}-${Math.random().toString(36).slice(2, 6)}`;
          const _newNode: Node = {
            id: newId,
            type: 'output',
            position: { x: baseX + _offFP.dx, y: baseY + i * 360 + _offFP.dy },
            selected: false,
          } as Node;
          toAddNodes.push(_newNode);
          pendingPlacedNodes.push(_newNode);
          toAddEdges.push({
            id: `e-auto-${newId}`,
            source: n.id,
            target: newId,
            sourceHandle: h,
            type: 'deletable',
          } as Edge);
        }
        continue;
      }

      if (t === 'audio') {
        const a0 = typeof d.audioUrl === 'string' ? d.audioUrl : '';
        const a1 = typeof d.audioUrl_1 === 'string' ? d.audioUrl_1 : '';
        if (!a0 && !a1) continue;
        const sig = `suno:${a0}|${a1}`;
        if (autoOutputProcessedRef.current.get(n.id) === sig) continue;
        const usedHandles = new Set<string | null>();
        for (const e of edges) {
          if (e.source !== n.id) continue;
          usedHandles.add((e as any).sourceHandle ?? null);
        }
        const _srcRectSU = rectOf(n);
        const baseX = (n.position?.x ?? 0) + _srcRectSU.w + 80;
        const need: Array<'audio-0' | 'audio-1'> = [];
        if (a0 && !usedHandles.has('audio-0') && !usedHandles.has(null)) need.push('audio-0');
        if (a1 && !usedHandles.has('audio-1')) need.push('audio-1');
        if (need.length === 0) { newSigPatches.push([n.id, sig]); continue; }
        newSigPatches.push([n.id, sig]);
        const _szSU = defaultSizeOf('output');
        const _groupHSU = (need.length - 1) * 360 + _szSU.h;
        const baseY = (n.position?.y ?? 0) + _srcRectSU.h / 2 - _groupHSU / 2;
        const _desiredSU: PlacementRect[] = need.map((_, i) => ({
          x: baseX, y: baseY + i * 360, w: _szSU.w, h: _szSU.h,
        }));
        const _offSU = placeBatchNodes(_desiredSU, [...nodes, ...pendingPlacedNodes], { source: 'placement:auto-suno', gap: 0 });
        for (let i = 0; i < need.length; i++) {
          const h = need[i];
          const newId = `output-auto-${n.id}-${Date.now()}-${h}-${Math.random().toString(36).slice(2, 6)}`;
          const _newNode: Node = {
            id: newId,
            type: 'output',
            position: { x: baseX + _offSU.dx, y: baseY + i * 360 + _offSU.dy },
            selected: false,
          } as Node;
          toAddNodes.push(_newNode);
          pendingPlacedNodes.push(_newNode);
          toAddEdges.push({
            id: `e-auto-${newId}`,
            source: n.id,
            target: newId,
            sourceHandle: h,
            type: 'deletable',
          } as Edge);
        }
        continue;
      }

      const seen = new Set<string>();
      const imgs: string[] = [];
      const vids: string[] = [];
      const auds: string[] = [];
      const pushImg = (u: any) => {
        if (typeof u !== 'string' || !u || seen.has(u)) return;
        seen.add(u);
        imgs.push(u);
      };
      const pushVid = (u: any) => {
        if (typeof u !== 'string' || !u || seen.has(u)) return;
        seen.add(u);
        vids.push(u);
      };
      const pushAud = (u: any) => {
        if (typeof u !== 'string' || !u || seen.has(u)) return;
        seen.add(u);
        auds.push(u);
      };
      pushImg(d.imageUrl);
      if (Array.isArray(d.imageUrls)) d.imageUrls.forEach(pushImg);
      if (Array.isArray(d.urls)) {
        const isVidExt = (u: string) => /\.(mp4|webm|mov|m4v|mkv)(\?.*)?$/i.test(u);
        const isAudExt = (u: string) => /\.(mp3|wav|ogg|m4a|flac|aac)(\?.*)?$/i.test(u);
        d.urls.forEach((u: any) => {
          if (typeof u !== 'string' || !u) return;
          if (isVidExt(u)) pushVid(u);
          else if (isAudExt(u)) pushAud(u);
          else pushImg(u);
        });
      }
      if (Array.isArray(d.generatedImages)) d.generatedImages.forEach(pushImg);
      pushVid(d.videoUrl);
      if (Array.isArray(d.videoUrls)) d.videoUrls.forEach(pushVid);
      pushAud(d.audioUrl);
      pushAud(d.audioUrl_1);
      if (Array.isArray(d.audioUrls)) d.audioUrls.forEach(pushAud);
      const items: Array<{ kind: 'image' | 'video' | 'audio'; url: string; kindIndex: number }> = [
        ...imgs.map((url, i) => ({ kind: 'image' as const, url, kindIndex: i })),
        ...vids.map((url, i) => ({ kind: 'video' as const, url, kindIndex: i })),
        ...auds.map((url, i) => ({ kind: 'audio' as const, url, kindIndex: i })),
      ];
      if (items.length === 0) continue;

      const sig = items.map((x) => `${x.kind}:${x.url}`).join('|');
      const lastSig = autoOutputProcessedRef.current.get(n.id);
      if (lastSig === sig) continue;

      if (t === 'image-v4') {
        const existingOutput = edges
          .map((edge) => nodes.find((node) => node.id === edge.target && edge.source === n.id))
          .find((node): node is Node => !!node && node.type === 'output');
        const allV4Outputs = edges
          .filter((edge) => edge.source === n.id)
          .map((edge) => ({ edge, node: nodes.find((node) => node.id === edge.target) }))
          .filter((item): item is { edge: Edge; node: Node } => !!item.node && item.node.type === 'output');
        for (const item of allV4Outputs.slice(1)) {
          const td: any = item.node.data || {};
          const totalIncoming = edges.filter((edge) => edge.target === item.node.id).length;
          const hasOutgoing = edges.some((edge) => edge.source === item.node.id);
          const removable = item.node.id.startsWith('output-auto-') && item.edge.id.startsWith('e-auto-') && totalIncoming === 1 && !hasOutgoing && td.userMoved !== true;
          if (!removable) continue;
          toRemoveNodeIds.add(item.node.id);
          for (const edge of edges) {
            if (edge.source === item.node.id || edge.target === item.node.id) toRemoveEdgeIds.add(edge.id);
          }
        }
        newSigPatches.push([n.id, sig]);
        if (existingOutput) {
          const existingData: any = existingOutput.data || {};
          if (existingData.pickKind || typeof existingData.pickIndex === 'number') {
            setNodes((prev) => prev.map((node) => node.id === existingOutput.id ? { ...node, data: { ...((node.data as any) || {}), pickKind: undefined, pickIndex: undefined } } : node));
          }
          continue;
        }
        const _srcRectV4 = rectOf(n);
        const _szV4 = defaultSizeOf('output');
        const baseX = (n.position?.x ?? 0) + _srcRectV4.w + 80;
        const baseY = (n.position?.y ?? 0) + _srcRectV4.h / 2 - _szV4.h / 2;
        const finalPosV4 = placeSingleNode(baseX, baseY, 'output', [...nodes, ...pendingPlacedNodes], { source: 'placement:auto-output-v4', gap: 0 });
        const newId = `output-auto-${n.id}-${Date.now()}-all-${Math.random().toString(36).slice(2, 6)}`;
        const _newNodeV4: Node = {
          id: newId,
          type: 'output',
          position: finalPosV4,
          selected: false,
        } as Node;
        toAddNodes.push(_newNodeV4);
        pendingPlacedNodes.push(_newNodeV4);
        toAddEdges.push({
          id: `e-auto-${newId}`,
          source: n.id,
          target: newId,
          type: 'deletable',
        } as Edge);
        continue;
      }

      const downstreamOutputs: Array<{
        id: string;
        pickKind?: string;
        pickIndex?: number;
        incomingFromMe: number;
        auto: boolean;
        removable: boolean;
      }> = [];
      for (const e of edges) {
        if (e.source !== n.id) continue;
        const t = nodes.find((x) => x.id === e.target);
        if (!t || t.type !== 'output') continue;
        const td: any = t.data || {};
        const incomingFromMe = edges.filter((x) => x.target === t.id && x.source === n.id).length;
        const totalIncoming = edges.filter((x) => x.target === t.id).length;
        const hasOutgoing = edges.some((x) => x.source === t.id);
        const auto = t.id.startsWith('output-auto-') && e.id.startsWith('e-auto-');
        const removable = auto && totalIncoming === 1 && !hasOutgoing && td.userMoved !== true;
        if (totalIncoming > 1) {
          downstreamOutputs.push({ id: t.id, pickKind: td.pickKind, pickIndex: td.pickIndex, incomingFromMe, auto, removable: false });
          continue;
        }
        downstreamOutputs.push({ id: t.id, pickKind: td.pickKind, pickIndex: td.pickIndex, incomingFromMe, auto, removable });
      }

      const itemKey = (it: { kind: string; kindIndex: number }) => `${it.kind}:${it.kindIndex}`;
      const validItemKeys = new Set(items.map(itemKey));
      const activeDownstreamOutputs = downstreamOutputs.filter((o) => {
        if (
          o.removable &&
          o.pickKind &&
          typeof o.pickIndex === 'number' &&
          !validItemKeys.has(`${o.pickKind}:${o.pickIndex}`)
        ) {
          toRemoveNodeIds.add(o.id);
          for (const edge of edges) {
            if (edge.source === o.id || edge.target === o.id) toRemoveEdgeIds.add(edge.id);
          }
          return false;
        }
        return true;
      });

      if (activeDownstreamOutputs.length !== downstreamOutputs.length) {
        console.warn('[text]', downstreamOutputs.length - activeDownstreamOutputs.length);
      }

      const occupied = new Set<string>(); // key=`${kind}:${kindIndex}`
      for (const o of activeDownstreamOutputs) {
        if (o.pickKind && typeof o.pickIndex === 'number') {
          occupied.add(`${o.pickKind}:${o.pickIndex}`);
        }
      }
      const upgradePatches: Array<[string, { pickKind: string; pickIndex: number }]> = [];
      for (const o of activeDownstreamOutputs) {
        if (o.pickKind) continue;
        const next = items.find((it) => !occupied.has(itemKey(it)));
        if (!next) break;
        occupied.add(itemKey(next));
        upgradePatches.push([o.id, { pickKind: next.kind, pickIndex: next.kindIndex }]);
      }

      const remainingItems = items.filter((it) => !occupied.has(itemKey(it)));
      const needCount = remainingItems.length;
      newSigPatches.push([n.id, sig]);

      if (upgradePatches.length > 0) {
        const patchMap = new Map(upgradePatches);
        setNodes((prev) =>
          prev.map((nd) => {
            const p = patchMap.get(nd.id);
            if (!p) return nd;
            return { ...nd, data: { ...(nd.data as any), pickKind: p.pickKind, pickIndex: p.pickIndex } };
          })
        );
      }
      if (needCount <= 0) continue;

      const _srcRectGen = rectOf(n);
      const baseX = (n.position?.x ?? 0) + _srcRectGen.w + 80;

      const _szGen = defaultSizeOf('output');
      const _gridRows = Math.ceil(needCount / 3);
      const _groupHGen = (_gridRows - 1) * 360 + _szGen.h;
      const baseY = (n.position?.y ?? 0) + _srcRectGen.h / 2 - _groupHGen / 2;
      const _desiredGen: PlacementRect[] = remainingItems.slice(0, needCount).map((item) => {
        const idx = items.findIndex((it) => it.kind === item.kind && it.kindIndex === item.kindIndex);
        return {
          x: baseX + (idx % 3) * 350,
          y: baseY + Math.floor(idx / 3) * 360,
          w: _szGen.w, h: _szGen.h,
        };
      });
      const _offGen = placeBatchNodes(_desiredGen, [...nodes, ...pendingPlacedNodes], { source: 'placement:auto-output', gap: 0 });

      for (let i = 0; i < needCount; i++) {
        const item = remainingItems[i];
        if (!item) break;
        const offsetIndex = items.findIndex((it) => it.kind === item.kind && it.kindIndex === item.kindIndex);
        const newId = `output-auto-${n.id}-${Date.now()}-${offsetIndex}-${Math.random()
          .toString(36)
          .slice(2, 6)}`;
        const _newNodeGen: Node = {
          id: newId,
          type: 'output',
          position: {
            x: baseX + (offsetIndex % 3) * 350 + _offGen.dx,
            y: baseY + Math.floor(offsetIndex / 3) * 360 + _offGen.dy,
          },
          data: { pickKind: item.kind, pickIndex: item.kindIndex },
          selected: false,
        } as Node;
        toAddNodes.push(_newNodeGen);
        pendingPlacedNodes.push(_newNodeGen);
        toAddEdges.push({
          id: `e-auto-${newId}`,
          source: n.id,
          target: newId,
          type: 'deletable',
        } as Edge);
      }
    }

    for (const [id, sig] of newSigPatches) autoOutputProcessedRef.current.set(id, sig);
    if (toRemoveNodeIds.size > 0 || toAddNodes.length > 0) {
      if (toAddNodes.length > 0) {
        console.warn('[text]', toAddNodes.length, '[text]', pendingPlacedNodes.length,
        '\n  positions:', toAddNodes.map(n => `${n.id.slice(0,20)}.. (${Math.round(n.position.x)},${Math.round(n.position.y)})`));
      }
      setNodes((prev) => [
        ...prev.filter((node) => !toRemoveNodeIds.has(node.id)),
        ...assignActiveNodeSerials(toAddNodes, prev.filter((node) => !toRemoveNodeIds.has(node.id))),
      ]);
    }
    if (toRemoveEdgeIds.size > 0 || toAddEdges.length > 0) {
      setEdges((prev) => [
        ...prev.filter((edge) => !toRemoveEdgeIds.has(edge.id)),
        ...toAddEdges,
      ]);
    }
  }, [nodes, edges, loaded, assignActiveNodeSerials]);

  const REORDER_GAP = 30;
  const REORDER_COLS = 3;
  useEffect(() => {
    if (!loaded) return;
    const groups = new Map<string, Node[]>();
    for (const e of edges) {
      if (!e.id.startsWith('e-auto-')) continue;
      const target = nodes.find((n) => n.id === e.target);
      if (!target || target.type !== 'output') continue;
      if (!target.id.startsWith('output-auto-')) continue;
      let g = groups.get(e.source);
      if (!g) {
        g = [];
        groups.set(e.source, g);
      }
      g.push(target);
    }
    if (groups.size === 0) return;

    const updates = new Map<string, { x: number; y: number }>();
    for (const [srcId, list] of groups) {
      const src = nodes.find((n) => n.id === srcId);
      if (!src) continue;
      list.sort((a, b) => {
        const ai = (a.data as any)?.pickIndex ?? 0;
        const bi = (b.data as any)?.pickIndex ?? 0;
        return ai - bi;
      });
      const dims = list.map((n) => ({
        w: (n as any).measured?.width || (n as any).width || 320,
        h: (n as any).measured?.height || (n as any).height || 360,
      }));
      const rowsCount = Math.ceil(list.length / REORDER_COLS);
      const colMaxW = new Array(REORDER_COLS).fill(0);
      const rowMaxH = new Array(rowsCount).fill(0);
      list.forEach((_, i) => {
        const c = i % REORDER_COLS;
        const r = Math.floor(i / REORDER_COLS);
        if (dims[i].w > colMaxW[c]) colMaxW[c] = dims[i].w;
        if (dims[i].h > rowMaxH[r]) rowMaxH[r] = dims[i].h;
      });
      const colX = new Array(REORDER_COLS).fill(0);
      for (let c = 1; c < REORDER_COLS; c++) {
        colX[c] = colX[c - 1] + colMaxW[c - 1] + REORDER_GAP;
      }
      const rowY = new Array(rowsCount).fill(0);
      for (let r = 1; r < rowsCount; r++) {
        rowY[r] = rowY[r - 1] + rowMaxH[r - 1] + REORDER_GAP;
      }
      const srcW = (src as any).measured?.width || (src as any).width || 320;
      const srcH = (src as any).measured?.height || (src as any).height || 360;
      const naturalBaseX = (src.position?.x ?? 0) + srcW + 80;
      const _totalGridH = rowY[rowsCount - 1] + rowMaxH[rowsCount - 1];
      const naturalBaseY = (src.position?.y ?? 0) + srcH / 2 - _totalGridH / 2;
      const firstNode = list[0];
      const baseX = firstNode.position?.x ?? naturalBaseX;
      const baseY = firstNode.position?.y ?? naturalBaseY;
      list.forEach((n, i) => {
        const c = i % REORDER_COLS;
        const r = Math.floor(i / REORDER_COLS);
        const newX = baseX + colX[c];
        const newY = baseY + rowY[r];
        const cx = n.position?.x ?? 0;
        const cy = n.position?.y ?? 0;
        if ((n.data as any)?.userMoved === true) return;
        if (Math.abs(cx - newX) > 1 || Math.abs(cy - newY) > 1) {
          updates.set(n.id, { x: newX, y: newY });
        }
      });
    }
    if (updates.size > 0) {
      setNodes((prev) =>
        prev.map((n) => {
          const p = updates.get(n.id);
          return p ? { ...n, position: p } : n;
        })
      );
    }
  }, [nodes, edges, loaded]);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (!activeId || isTextEditingTarget(e.target)) return;
      if (document.querySelector('.img-edit-overlay')) return;
      const files = collectCanvasMediaFiles(e.clipboardData);
      if (files.length === 0) return;
      const pointerTarget = lastCanvasPointerRef.current
        ? document.elementFromPoint(lastCanvasPointerRef.current.x, lastCanvasPointerRef.current.y)
        : null;
      const uploadTargetNodeId =
        findUploadNodeIdFromTarget(e.target) ||
        findUploadNodeIdFromTarget(pointerTarget);
      if (internalPasteTimerRef.current) {
        window.clearTimeout(internalPasteTimerRef.current);
        internalPasteTimerRef.current = null;
      }
      const signature = files
        .map(canvasMediaFileKey)
        .join('||');
      const actionSignature = `${uploadTargetNodeId || 'new-upload-node'}::${signature}`;
      const now = Date.now();
      const last = lastExternalMediaPasteRef.current;
      e.preventDefault();
      e.stopPropagation();
      if (last?.signature === actionSignature && now - last.at < EXTERNAL_MEDIA_PASTE_DEDUPE_MS) return;
      lastExternalMediaPasteRef.current = { signature: actionSignature, at: now };
      if (uploadTargetNodeId) {
        void replaceUploadNodeFromFiles(uploadTargetNodeId, files);
        return;
      }
      void createUploadNodesFromFiles(files);
    };
    window.addEventListener('paste', onPaste, true);
    return () => window.removeEventListener('paste', onPaste, true);
  }, [activeId, createUploadNodesFromFiles, replaceUploadNodeFromFiles]);

  const focusNearestNodeToViewport = useCallback(() => {
    if (!loaded || loadedCanvasId !== activeId) return;
    const flowEl = document.querySelector('.react-flow') as HTMLElement | null;
    if (!flowEl) return;
    const bounds = flowEl.getBoundingClientRect();
    const viewportCenter = screenToFlowPosition({
      x: bounds.left + bounds.width / 2,
      y: bounds.top + bounds.height / 2,
    });
    const nearest = findNearestNavigableNode(nodes, viewportCenter);
    if (!nearest) {
      return;
    }
    const rect = rectOf(nearest);
    const currentZoom = getViewport().zoom || 1;
    const zoom = Math.min(Math.max(currentZoom, 0.55), 1.15);
    setCenter(rect.x + rect.w / 2, rect.y + rect.h / 2, { zoom, duration: 450 });
    pulseNearestNode(nearest.id);
  }, [activeId, getViewport, loaded, loadedCanvasId, nodes, screenToFlowPosition, setCenter]);

  const focusNodeBySerialIdValue = useCallback((raw: string) => {
    if (!loaded || loadedCanvasId !== activeId) {
      return;
    }
    const serialId = parseNodeSerialInput(raw);
    if (!serialId) {
      logBus.warn('[text]', '[text]');
      return;
    }
    const target = findNodeBySerialId(nodesRef.current, serialId);
    if (!target) {
      return;
    }
    const rect = rectOf(target);
    const currentZoom = getViewport().zoom || 1;
    const zoom = Math.min(Math.max(currentZoom, 0.55), 1.15);
    setCenter(rect.x + rect.w / 2, rect.y + rect.h / 2, { zoom, duration: 450 });
    pulseNearestNode(target.id);
    setNodes((prev) => prev.map((node) => ({ ...node, selected: node.id === target.id })));
    setNodeIdSearchOpen(false);
  }, [activeId, getViewport, loaded, loadedCanvasId, setCenter]);

  const focusNodeBySerialId = useCallback(() => {
    if (!loaded || loadedCanvasId !== activeId) return;
    setNodeIdSearchOpen(true);
  }, [activeId, loaded, loadedCanvasId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      const isEditing =
        tag === 'input' ||
        tag === 'textarea' ||
        (e.target as HTMLElement | null)?.isContentEditable;
      if (matchesAnyShortcut(shortcuts['canvas.undo'], e)) {
        if (isEditing) return;
        e.preventDefault();
        histUndo();
        return;
      }
      if (matchesAnyShortcut(shortcuts['canvas.redo'], e)) {
        if (isEditing) return;
        e.preventDefault();
        histRedo();
        return;
      }
      if (isEditing) return;
      if (matchesAnyShortcut(shortcuts['canvas.copy'], e)) {
        e.preventDefault();
        handleCopy();
      } else if (matchesAnyShortcut(shortcuts['canvas.paste-links'], e)) {
        e.preventDefault();
        handlePaste(true);
      } else if (matchesAnyShortcut(shortcuts['canvas.paste'], e)) {
        if (!clipboardRef.current?.nodes?.length) return;
        e.preventDefault();
        if (internalPasteTimerRef.current) window.clearTimeout(internalPasteTimerRef.current);
        internalPasteTimerRef.current = window.setTimeout(() => {
          internalPasteTimerRef.current = null;
          const lastExternalPaste = lastExternalMediaPasteRef.current;
          if (lastExternalPaste && Date.now() - lastExternalPaste.at < EXTERNAL_MEDIA_PASTE_DEDUPE_MS) return;
          handlePaste(false);
        }, INTERNAL_NODE_PASTE_DELAY_MS);
      } else if (matchesAnyShortcut(shortcuts['canvas.duplicate'], e)) {
        e.preventDefault();
        handleDuplicate();
      } else if (matchesAnyShortcut(shortcuts['canvas.group'], e)) {
        e.preventDefault();
        const selIds = nodesRef.current
          .filter((n) => n.selected && n.type !== 'groupBox' && isVisibleCanvasNode(n))
          .map((n) => n.id);
        if (selIds.length >= 1) handleCreateGroup(selIds);
      } else if (matchesAnyShortcut(shortcuts['canvas.overview'], e) || matchesAnyShortcut(shortcuts['canvas.nearest-node'], e)) {
        const isNearestShortcut = matchesAnyShortcut(shortcuts['canvas.nearest-node'], e);
        if (isNearestShortcut && nodesRef.current.filter(n => n.selected).length > 0) return;
        const activeEl = document.activeElement as HTMLElement | null;
        if (
          isCanvasOverviewShortcutBlocked(e.target) ||
          isCanvasOverviewShortcutBlocked(activeEl) ||
          document.querySelector(
            [
              '[data-canvas-floating-ui="image-compare-modal"]',
              '[data-canvas-floating-ui="send-materials-modal"]',
              '[data-canvas-floating-ui="picker-menu"]',
              '[data-canvas-floating-ui="node-menu"]',
              '[data-canvas-floating-ui="pane-menu"]',
            ].join(','),
          )
        ) {
          return;
        }
        e.preventDefault();
        if (!isNearestShortcut) {
          fitView({ padding: 0.18, duration: 420, minZoom: 0.05, maxZoom: 1.15 });
        } else {
          focusNearestNodeToViewport();
        }
      } else if (matchesAnyShortcut(shortcuts['canvas.delete'], e)) {
        if (hasCanvasSelection()) {
          e.preventDefault();
          handleDeleteSelected();
        }
      } else if (matchesAnyShortcut(shortcuts['canvas.select-all'], e)) {
        e.preventDefault();
        setNodes((prev) => prev.map((n) => ({ ...n, selected: true })));
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (internalPasteTimerRef.current) {
        window.clearTimeout(internalPasteTimerRef.current);
        internalPasteTimerRef.current = null;
      }
    };
  }, [histUndo, histRedo, handleCopy, handlePaste, handleDuplicate, handleDeleteSelected, hasCanvasSelection, handleCreateGroup, fitView, focusNearestNodeToViewport, shortcuts]);

  useEffect(() => {
    const root = (document.querySelector('.react-flow') as HTMLElement | null) || document.body;
    const dispose = installGlobalWheelBlockObserver(root);
    return dispose;
  }, []);

  useEffect(() => {
    const isNodeButtonDown = (event: PointerEvent | MouseEvent) => {
      if (event.button !== 0) return false;
      if ('isPrimary' in event && event.isPrimary === false) return false;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (!target) return false;
      const button = target.closest('button, [role="button"]') as HTMLElement | null;
      if (!button) return false;
      if (button.closest('[data-node-action-bar]')) return false;
      return !!button.closest('.react-flow__node, [data-node-action-bar]');
    };

    const stopNodeButtonDown = (event: PointerEvent | MouseEvent) => {
      if (!isNodeButtonDown(event)) return;
      event.stopPropagation();
      event.stopImmediatePropagation();
    };

    document.addEventListener('pointerdown', stopNodeButtonDown, true);
    document.addEventListener('mousedown', stopNodeButtonDown, true);
    return () => {
      document.removeEventListener('pointerdown', stopNodeButtonDown, true);
      document.removeEventListener('mousedown', stopNodeButtonDown, true);
    };
  }, []);

  const isDark = theme === 'dark';
  const emptyCanvasActionVisualStyle = currentTemplate.visuals?.style;
  const emptyCanvasActionIconColor = emptyCanvasActionVisualStyle === 'neumorphism' || emptyCanvasActionVisualStyle === 'romantic-comic' ? '#000000' : '#ffffff';
  const heavyCanvasSurface = nodes.length >= 96 || edges.length >= EDGE_MOTION_HEAVY_EDGE_COUNT;
  const pauseMiniMap = heavyCanvasSurface && (viewportMoving || nodeDragging);
  const showMiniMap = !miniMapCollapsed && !pauseMiniMap;
  const edgeMotionWithinBudget = useStore(useCallback((state: any) => {
    const activeCount = countActiveThemeEdges(state);
    return activeCount > 0 && activeCount <= DECORATIVE_EDGE_MOTION_LIMIT;
  }, []));
  const guideColor = themeTokens.edgeSelected;
  const edgeStroke = themeTokens.edge;
  const dotColor = themeTokens.gridDot;
  const bgColor = themeTokens.canvasBg;

  const memoNodeTypes = useMemo(() => nodeTypes, []);
  const memoEdgeTypes = useMemo(() => edgeTypes, []);

  const memoSelectionKeyCode = useMemo(() => ['Control', 'Meta'] as string[], []);
  const memoMultiSelectionKeyCode = useMemo(
    () => ['Control', 'Meta', 'Shift'] as string[],
    []
  );
  const memoProOptions = useMemo(() => ({ hideAttribution: true }), []);
  const memoDefaultEdgeOptions = useMemo(
    () => ({
      style: { stroke: edgeStroke, strokeWidth: 2 },
      animated: false,
      selectable: true,
    }),
    [edgeStroke]
  );

  if (!activeId) {
    return (
      <div
        className="t8-canvas-shell flex-1 flex items-center justify-center"
        style={{ background: bgColor, color: themeTokens.textMuted }}
      >
        <div className="text-center">
        </div>
      </div>
    );
  }

  return (
    <EdgePathModeProvider value={edgePathMode}>
    <EdgeMotionBudgetProvider value={edgeMotionWithinBudget}>
    <div
      className={`t8-canvas-shell flex-1 relative${connectionPanModeActive ? ' connection-pan-mode-active' : ''}${viewportMoving ? ' t8-viewport-moving' : ''}${nodeDragging ? ' t8-node-dragging' : ''}${(viewportMoving || nodeDragging) ? ' t8-edge-motion-reduced' : ''}`}
      style={{ background: bgColor }}
      onContextMenuCapture={onCanvasContextMenuCapture}
      onMouseMove={handleCanvasPointerMove}
      onDoubleClickCapture={onPaneDoubleClick}
    >
      <CanvasToolbar
        canUndo={canUndo}
        canRedo={canRedo}
        selectedCount={selectedCount}
        clipboardCount={clipboardCount}
        onUndo={histUndo}
        onRedo={histRedo}
        onCopy={handleCopy}
        onPaste={handlePaste}
        onDelete={handleDeleteSelected}
        onExport={handleExport}
        onImport={handleImportClick}
        onApplyTemplate={handleApplyTemplate}
        onFindNodeById={focusNodeBySerialId}
        onRunAll={handleRunAll}
        onCancelRun={handleCancelRun}
        isRunning={isRunning}
        batchTotal={batchTotal}
        batchDone={batchDone}
        snapEnabled={snapEnabled}
        onToggleSnap={() => setSnapEnabled((v) => !v)}
        onAlignSelection={handleAlignSelection}
        edgePathMode={edgePathMode}
        onToggleEdgePathMode={() => setEdgePathMode((mode) => mode === 'step' ? 'curve' : 'step')}
      />

      <TerminalPanel />
      {nodeIdSearchOpen && (
        <>
          <div
            data-canvas-floating-ui="node-id-search-backdrop"
            className="fixed inset-0 z-30"
            onClick={() => setNodeIdSearchOpen(false)}
          />
          <form
            data-canvas-floating-ui="node-id-search"
            className="fixed right-3 top-16 z-40 w-72 rounded-xl border border-white/10 bg-zinc-950/95 p-3 text-zinc-100 shadow-2xl backdrop-blur"
            onSubmit={(event) => {
              event.preventDefault();
              focusNodeBySerialIdValue(nodeIdSearchValue);
            }}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setNodeIdSearchOpen(false);
            }}
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <button
                type="button"
                className="rounded px-2 py-1 text-xs text-zinc-300 hover:bg-white/10"
                onClick={() => setNodeIdSearchOpen(false)}
              >
              </button>
            </div>
            <div className="flex gap-2">
              <input
                autoFocus
                value={nodeIdSearchValue}
                onChange={(event) => setNodeIdSearchValue(event.target.value)}
                inputMode="numeric"
                className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none placeholder:text-white/35 focus:border-sky-300/70"
              />
              <button
                type="submit"
                className="rounded-lg bg-sky-500 px-3 py-2 text-sm font-semibold text-black hover:bg-sky-400"
              >
              </button>
            </div>
          </form>
        </>
      )}
      {connectionPanModeActive && (
        <div className="t8-connection-pan-hud" data-canvas-floating-ui="connection-pan-hud">
          <span className="t8-connection-pan-hud__signal" aria-hidden="true" />
        </div>
      )}
      <input
        ref={fileInputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={handleImportFile}
      />
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={memoNodeTypes}
        edgeTypes={memoEdgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onConnectStart={onConnectStart}
        onConnectEnd={onConnectEnd}
        isValidConnection={onIsValidConnection}
        onNodeDragStart={onNodeDragStart}
        onNodeDrag={onNodeDrag}
        onNodeDragStop={onNodeDragStop}
        onMoveStart={handleViewportMoveStart}
        onMoveEnd={handleViewportMoveEnd}
        onSelectionStart={handleSelectionStart}
        onSelectionEnd={handleSelectionEnd}
        onSelectionContextMenu={onSelectionContextMenu}
        onNodeContextMenu={onNodeContextMenu}
        onPaneContextMenu={onPaneContextMenu}
        onDragOver={onCanvasFileDragOver}
        onDrop={onCanvasFileDrop}
        selectionKeyCode={memoSelectionKeyCode}
        multiSelectionKeyCode={memoMultiSelectionKeyCode}
        deleteKeyCode={null}
        selectionMode={SelectionMode.Full}
        snapToGrid={snapEnabled}
        snapGrid={SNAP_GRID}
        elevateNodesOnSelect={false}
        fitView
        onlyRenderVisibleElements={heavyCanvasSurface}
        proOptions={memoProOptions}
        defaultEdgeOptions={memoDefaultEdgeOptions}
        elementsSelectable={true}
        nodesDraggable={true}
        nodesConnectable={true}
        noDragClassName="nodrag"
        noWheelClassName="nowheel"
        panOnDrag={[1]}
        selectionOnDrag={true}
        minZoom={0.05}
        maxZoom={2}
        connectionLineType={edgePathMode === 'curve' ? ConnectionLineType.Bezier : ConnectionLineType.SmoothStep}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={32}
          size={2}
          color={dotColor}
        />
        {(guides.vertical.length > 0 || guides.horizontal.length > 0) && (
          <ViewportPortal>
            <svg
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                width: 0,
                height: 0,
                overflow: 'visible',
                pointerEvents: 'none',
                zIndex: 5,
              }}
            >
              {guides.vertical.map((x, i) => (
                <line
                  key={`v-${i}-${x}`}
                  x1={x}
                  y1={-100000}
                  x2={x}
                  y2={100000}
                  stroke={guideColor}
                  strokeWidth={1}
                  strokeDasharray="6 4"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {guides.horizontal.map((y, i) => (
                <line
                  key={`h-${i}-${y}`}
                  x1={-100000}
                  y1={y}
                  x2={100000}
                  y2={y}
                  stroke={guideColor}
                  strokeWidth={1}
                  strokeDasharray="6 4"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </svg>
          </ViewportPortal>
        )}
        <div className="t8-control-rail nodrag nopan" data-canvas-floating-ui="control-rail">
          <button
            type="button"
            className={`t8-control-rail-help t8-mini-icon-button${modelHelpOpen ? ' is-active' : ''}`}
            data-canvas-floating-ui="model-help-toggle"
            aria-expanded={modelHelpOpen}
            onClick={(event) => {
              event.stopPropagation();
              setModelHelpOpen((value) => !value);
            }}
          >
            <CircleHelp size={16} />
          </button>
          <ThemeMusicToggle template={currentTemplate} />
          <Controls
            style={{
              background: isDark ? 'rgba(20,20,22,.9)' : 'rgba(255,255,255,.9)',
              border: `1px solid ${isDark ? 'rgba(255,255,255,.1)' : 'rgba(0,0,0,.08)'}`,
              borderRadius: 8,
            }}
          />
        </div>
        {nodes.length === 0 && loaded && (
          <div
            className="t8-empty-canvas-overlay nodrag nopan"
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              pointerEvents: 'none',
              zIndex: 5,
            }}
          >
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '24px',
                pointerEvents: 'auto',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px',
                  marginBottom: '8px',
                }}
              >
                <div
                  style={{
                    width: '8px',
                    height: '8px',
                    background: '#7dd3fc',
                    borderRadius: '50%',
                    animation: 'pulse 1.5s ease-in-out infinite',
                  }}
                />
                <span
                  style={{
                    color: isDark ? '#a1a1aa' : '#6b7280',
                    fontSize: '14px',
                    fontWeight: 500,
                  }}
                >
                </span>
              </div>
              <div
                style={{
                  display: 'flex',
                  gap: '16px',
                }}
              >
                <button
                  type="button"
                  onClick={() => addNode('image')}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '12px 20px',
                    background: 'rgba(0, 0, 0, 0.4)',
                    border: '1px solid rgba(255, 255, 255, 0.1)',
                    borderRadius: '10px',
                    color: '#ffffff',
                    fontSize: '14px',
                    fontWeight: 500,
                    cursor: 'pointer',
                    transition: 'all 0.2s ease',
                    backdropFilter: 'blur(10px)',
                  }}
                  onMouseEnter={(e) => {
                    (e.currentTarget as HTMLElement).style.background = 'rgba(0, 0, 0, 0.6)';
                    (e.currentTarget as HTMLElement).style.transform = 'scale(1.02)';
                  }}
                  onMouseLeave={(e) => {
                    (e.currentTarget as HTMLElement).style.background = 'rgba(0, 0, 0, 0.4)';
                    (e.currentTarget as HTMLElement).style.transform = 'scale(1)';
                  }}
                >
                  <ImageIcon size={18} style={{ color: emptyCanvasActionIconColor }} />
                </button>
                <button
                  type="button"
                  onClick={() => addNode('seedance-script-director-agent')}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '12px 20px',
                    background: 'rgba(0, 0, 0, 0.4)',
                    border: '1px solid rgba(255, 255, 255, 0.1)',
                    borderRadius: '10px',
                    color: '#ffffff',
                    fontSize: '14px',
                    fontWeight: 500,
                    cursor: 'pointer',
                    transition: 'all 0.2s ease',
                    backdropFilter: 'blur(10px)',
                  }}
                  onMouseEnter={(e) => {
                    (e.currentTarget as HTMLElement).style.background = 'rgba(0, 0, 0, 0.6)';
                    (e.currentTarget as HTMLElement).style.transform = 'scale(1.02)';
                  }}
                  onMouseLeave={(e) => {
                    (e.currentTarget as HTMLElement).style.background = 'rgba(0, 0, 0, 0.4)';
                    (e.currentTarget as HTMLElement).style.transform = 'scale(1)';
                  }}
                >
                  <Bot size={18} style={{ color: emptyCanvasActionIconColor }} />
                </button>
                <button
                  type="button"
                  onClick={() => addNode('llm')}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '12px 20px',
                    background: 'rgba(0, 0, 0, 0.4)',
                    border: '1px solid rgba(255, 255, 255, 0.1)',
                    borderRadius: '10px',
                    color: '#ffffff',
                    fontSize: '14px',
                    fontWeight: 500,
                    cursor: 'pointer',
                    transition: 'all 0.2s ease',
                    backdropFilter: 'blur(10px)',
                  }}
                  onMouseEnter={(e) => {
                    (e.currentTarget as HTMLElement).style.background = 'rgba(0, 0, 0, 0.6)';
                    (e.currentTarget as HTMLElement).style.transform = 'scale(1.02)';
                  }}
                  onMouseLeave={(e) => {
                    (e.currentTarget as HTMLElement).style.background = 'rgba(0, 0, 0, 0.4)';
                    (e.currentTarget as HTMLElement).style.transform = 'scale(1)';
                  }}
                >
                  <Brain size={18} style={{ color: emptyCanvasActionIconColor }} />
                </button>
              </div>
            </div>
            <style>{`
              @keyframes pulse {
                0%, 100% { opacity: 1; transform: scale(1); }
                50% { opacity: 0.5; transform: scale(0.8); }
              }
            `}</style>
          </div>
        )}
        {modelHelpOpen && (
          <div
            className="t8-model-help-panel nodrag nopan"
            data-canvas-floating-ui="model-help-panel"
            role="dialog"
            aria-modal="false"
          >
            <div className="t8-model-help-panel__header">
              <div>
                <div className="t8-model-help-panel__eyebrow">MODEL NOTES</div>
              </div>
              <button
                type="button"
                className="t8-model-help-panel__close t8-mini-icon-button"
                onClick={(event) => {
                  event.stopPropagation();
                  setModelHelpOpen(false);
                }}
              >
                <X size={16} />
              </button>
            </div>
            <div className="t8-model-help-panel__body">
              <div className="t8-model-help-panel__text">{MODEL_USAGE_HELP_TEXT}</div>
            </div>
          </div>
        )}
        {showMiniMap && (
          <MiniMap
            pannable
            zoomable
            onClick={(_e, position) => {
              const { zoom } = getViewport();
              setCenter(position.x, position.y, { zoom, duration: 400 });
            }}
            style={{
              width: 144,
              height: 144,
              background: isDark ? 'rgba(20,20,22,.9)' : 'rgba(255,255,255,.9)',
              border: `1px solid ${isDark ? 'rgba(255,255,255,.1)' : 'rgba(0,0,0,.08)'}`,
              borderRadius: 8,
              left: 88,
              bottom: 24,
              cursor: 'pointer',
            }}
            maskColor={isDark ? 'rgba(0,0,0,.6)' : 'rgba(255,255,255,.6)'}
            nodeColor={() => (isDark ? '#a1a1aa' : '#52525b')}
          />
        )}
        <button
          type="button"
          className="t8-minimap-toggle nodrag nopan"
          style={{
            position: 'absolute',
            left: 88,
            bottom: showMiniMap ? 176 : 24,
            width: 32,
            height: 32,
            background: isDark ? 'rgba(20,20,22,.9)' : 'rgba(255,255,255,.9)',
            border: `1px solid ${isDark ? 'rgba(255,255,255,.1)' : 'rgba(0,0,0,.08)'}`,
            borderRadius: 8,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 10,
          }}
          onClick={() => setMiniMapCollapsed(!miniMapCollapsed)}
        >
          {miniMapCollapsed ? (
            <MapIcon size={16} style={{ color: isDark ? '#a1a1aa' : '#52525b' }} />
          ) : (
            <ChevronDown size={16} style={{ color: isDark ? '#a1a1aa' : '#52525b' }} />
          )}
        </button>
        <NodeActionBar />
      </ReactFlow>

      <button
        type="button"
        className={`t8-agent-assistant-button fixed bottom-6 right-6 z-40 flex h-20 w-20 items-center justify-center border-0 bg-transparent p-0 transition-all duration-300 hover:scale-110 focus:outline-none ${
          agentPanelOpen ? 'opacity-0 pointer-events-none translate-x-4' : 'opacity-100'
        }`}
        onClick={() => setAgentPanelOpen(true)}
      >
        <img
          src="/agent-assistant-button.png"
          alt=""
          className="t8-agent-assistant-button__img h-full w-full select-none object-contain"
          draggable={false}
        />
        <span className="t8-agent-assistant-button__shine" aria-hidden="true" />
      </button>

      <AgentPanel
        isOpen={agentPanelOpen}
        onClose={() => setAgentPanelOpen(false)}
        snapshot={agentCanvasSnapshot}
        onExecuteCommands={executeAgentCanvasCommands}
      />

      <MaterialDragOverlay />

      {picker && (
        <>
          <div
            data-canvas-floating-ui="picker-backdrop"
            className="fixed inset-0 z-30"
            onClick={() => setPicker(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setPicker(null);
            }}
          />
          <div
            data-canvas-floating-ui="picker-menu"
            className="fixed z-40 overflow-hidden t8-context-menu t8-context-menu--picker"
            style={{
              left: Math.min(picker.screenPos.x, window.innerWidth - 280),
              top: Math.min(picker.screenPos.y, window.innerHeight - 360),
              width: 260,
              maxHeight: 360,
            }}
          >
            <div
              className="t8-context-menu__header"
            >
              <span>
                选择下游节点
              </span>
              <span className="text-[10px] font-normal opacity-60">
                {pickerCandidates.length} 项
              </span>
            </div>
            <div className="overflow-y-auto" style={{ maxHeight: 320 }}>
              {pickerCandidates.length === 0 && (
                <div className="t8-context-menu__empty">
                  没有匹配的节点，请换一个输出类型或直接从侧边栏添加节点。
                </div>
              )}
              {pickerCandidates.map((cand) => {
                const primary = cand.matchedTypes[0] ?? 'any';
                const dotColor = PORT_COLOR[primary];
                return (
                  <button
                    key={cand.type}
                    onClick={() => handlePickCandidate(cand)}
                    className="t8-context-menu__item t8-context-menu__item--candidate"
                  >
                    <span
                      className="w-2 h-2 rounded-full flex-shrink-0"
                      style={{
                        background: dotColor,
                        boxShadow: `0 0 0 2px ${dotColor}33`,
                      }}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-[12px] font-medium truncate">{cand.label}</div>
                      <div
                        className="text-[10px] truncate"
                        style={{
                          color: isDark ? 'rgba(255,255,255,.45)' : 'rgba(0,0,0,.45)',
                        }}
                      >
                        {cand.description}
                      </div>
                    </div>
                    <div
                      className="flex gap-1 flex-shrink-0"
                      title={cand.matchedTypes.map((t) => PORT_LABEL[t]).join(' / ')}
                    >
                      {cand.matchedTypes.slice(0, 3).map((t) => (
                        <span
                          key={t}
                          className="text-[9px] px-1.5 py-0.5 rounded"
                          style={{
                            background: PORT_COLOR[t] + '33',
                            color: PORT_COLOR[t],
                            border: `1px solid ${PORT_COLOR[t]}66`,
                          }}
                        >
                          {PORT_LABEL[t]}
                        </span>
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}

      <SendMaterialsModal
        open={!!sendModal}
        materials={sendModal?.materials || []}
        nodeFragment={sendModal?.nodeFragment}
        sourceLabel={sendModal?.sourceLabel || '[text]'}
        defaultMode={sendModal?.defaultMode || 'auto'}
        canvases={canvases}
        activeCanvasId={activeId}
        onClose={() => setSendModal(null)}
        onSendToCanvas={handleSendMaterialsToCanvas}
        onSaveToResource={handleSaveSendMaterialsToResource}
        onSendToEagle={handleSendMaterialsToEagle}
        onSendToFigma={handleSendMaterialsToFigma}
      />

      {contextMenu && (() => {
        const ids = contextMenu.ids;
        const selNodes = nodes.filter((n) => ids.includes(n.id));
        const exeCount = selNodes.filter((n) => n.type && isExecutableNodeType(n.type)).length;
        const mergeCandidate = getMaterialSetMergeCandidate(ids);
        const materialSetNode = ids.length === 1 ? nodes.find((n) => n.id === ids[0] && n.type === 'material-set') : null;
        const materialSetKind = isMaterialSetKind((materialSetNode?.data as any)?.materialSetKind)
          ? ((materialSetNode?.data as any).materialSetKind as MaterialSetKind)
          : null;
        const materialSetItems = materialSetKind
          ? normalizeMaterialSetItems((materialSetNode?.data as any)?.materialSetItems, materialSetKind)
          : [];
        const downloadableCount = getDownloadableItemsFromNodes(ids).length;
        const sendableCount = collectSendableMaterialsFromNodes(selNodes, activeId).length;
        const nodeFragmentPreview = buildSendNodeFragment(selNodes, edges, activeId);
        const sendNodeCount = nodeFragmentPreview.nodes.length;
        const sendEdgeCount = nodeFragmentPreview.edges.length;
        const canSendSelection = sendNodeCount > 0 || sendableCount > 0;
        const sendMenuSummary =
          sendEdgeCount > 0 ? `${sendNodeCount} 节点 / ${sendEdgeCount} 连线` : sendableCount > 0 ? `${sendableCount} 个素材` : '无可发送内容';
        const menuItemCls = 't8-context-menu__item';
        const alignMiniBtnCls = 't8-context-menu__item justify-center text-[11px] !px-2 !py-1.5';
        const menuWidth = 200;
        const alignSubmenuWidth = 238;
        const menuLeft = Math.max(8, Math.min(contextMenu.x, window.innerWidth - menuWidth - 20));
        const menuTop = Math.max(8, Math.min(contextMenu.y, window.innerHeight - 220));
        const alignSubmenuOpensLeft = menuLeft + menuWidth + alignSubmenuWidth > window.innerWidth - 8;
        const alignSubmenuLeft = alignSubmenuOpensLeft
          ? Math.max(8, menuLeft - alignSubmenuWidth + 2)
          : Math.max(8, Math.min(window.innerWidth - alignSubmenuWidth - 8, menuLeft + menuWidth - 2));
        const alignSubmenuTop = Math.max(8, Math.min(menuTop + 36, window.innerHeight - 230));
        const alignButton = (
          action: NodeAlignAction,
          label: string,
          Icon: ComponentType<{ size?: number }>,
          minCount = 2,
        ) => {
          const disabled = ids.length < minCount;
          return (
            <button
              key={action}
              className={alignMiniBtnCls}
              disabled={disabled}
              onClick={() => {
                closeContextMenu();
                handleAlignSelection(action, ids);
              }}
            >
              <Icon size={12} />
              <span>{label}</span>
            </button>
          );
        };
        return (
          <>
            <div
              data-canvas-floating-ui="node-menu-backdrop"
              className="fixed inset-0 z-30"
              onClick={closeContextMenu}
              onContextMenu={(e) => {
                e.preventDefault();
                closeContextMenu();
              }}
            />
            <div
              data-canvas-floating-ui="node-menu"
              className="fixed z-40 overflow-hidden t8-context-menu t8-context-menu--selection"
              style={{
                left: menuLeft,
                top: menuTop,
                width: menuWidth,
              }}
            >
              <div
                className="t8-context-menu__header"
              >
                <span>节点操作</span>
                <span className="text-[10px] font-normal opacity-60">
                  {ids.length} 个节点
                </span>
              </div>
              <div
                onMouseEnter={() => openSelectionContextSubmenu('align')}
                onMouseLeave={scheduleSelectionContextSubmenuClose}
              >
                <button
                  type="button"
                  className={menuItemCls}
                  aria-haspopup="menu"
                  aria-expanded={selectionContextSubmenu === 'align'}
                  onFocus={() => openSelectionContextSubmenu('align')}
                  onClick={() => openSelectionContextSubmenu('align')}
                >
                  <LayoutGrid size={13} />
                  <span className="flex-1">对齐 / 整理</span>
                  <ChevronRight size={13} className={alignSubmenuOpensLeft ? 'rotate-180' : ''} />
                </button>
              </div>
              <button
                className={menuItemCls}
                disabled={isRunning || exeCount === 0}
                onClick={() => {
                  closeContextMenu();
                  handleRunGroup(ids);
                }}
              >
                <Play size={13} fill="currentColor" />
                <span className="flex-1">运行选中节点</span>
              </button>
              <button
                className={menuItemCls}
                disabled={ids.filter((i) => {
                  const n = nodes.find((x) => x.id === i);
                  return n && n.type !== 'groupBox';
                }).length === 0}
                onClick={() => {
                  closeContextMenu();
                  handleCreateGroup(ids);
                }}
              >
                <FolderPlus size={13} />
                <span className="flex-1">创建分组</span>
              </button>
              <button
                className={menuItemCls}
                disabled={!mergeCandidate}
                onClick={() => {
                  closeContextMenu();
                  handleMergeToMaterialSet(ids, { x: contextMenu.x, y: contextMenu.y });
                }}
              >
                <PackagePlus size={13} />
                <span className="flex-1">
                  合并为素材集{mergeCandidate ? ` (${mergeCandidate.items.length})` : ''}
                </span>
              </button>
              {materialSetNode && (
                <button
                  className={menuItemCls}
                  disabled={!materialSetKind || materialSetItems.length === 0}
                  title={materialSetKind && materialSetItems.length > 0 ? '保存当前素材集到资源库' : '素材集为空，无法保存'}
                  onClick={() => {
                    closeContextMenu();
                    if (!materialSetKind || materialSetItems.length === 0) return;
                    window.dispatchEvent(new CustomEvent('penguin:open-material-set-resource-menu', {
                      detail: {
                        x: contextMenu.x,
                        y: contextMenu.y,
                        sourceNodeId: materialSetNode.id,
                        materialSetKind,
                        materialSetItems,
                      },
                    }));
                  }}
                >
                  <Library size={13} />
                  <span className="flex-1">保存素材集</span>
                </button>
              )}
              <button
                className={menuItemCls}
                disabled={sendNodeCount === 0}
                title={sendNodeCount > 0 ? `保存 ${sendMenuSummary} 到资源库` : '没有可保存的工作流片段'}
                onClick={() => {
                  closeContextMenu();
                  void saveWorkflowFragmentToResource(
                    nodeFragmentPreview,
                  );
                }}
              >
                <Workflow size={13} />
                <span className="flex-1">保存工作流片段</span>
              </button>
              <button
                className={menuItemCls}
                disabled={!canSendSelection}
                title={
                  canSendSelection ? `发送 ${sendMenuSummary}` : '没有可发送的节点或素材'
                }
                onClick={() => {
                  closeContextMenu();
                  openSendMaterials(ids, { x: contextMenu.x, y: contextMenu.y });
                }}
              >
                <SendIcon size={13} />
                <span className="flex-1">发送到其他画布</span>
              </button>
              <button
                className={menuItemCls}
                disabled={downloadableCount === 0}
                onClick={() => {
                  closeContextMenu();
                  void handleBatchDownloadSelected(ids);
                }}
              >
                <Download size={13} />
                <span className="flex-1">下载素材</span>
              </button>
              <button
                className={menuItemCls}
                onClick={() => {
                  closeContextMenu();
                  copyNodesByIds(ids);
                }}
              >
                <Copy size={13} />
                <span className="flex-1">复制</span>
              </button>
              <button
                className={menuItemCls}
                title="创建副本：复制当前节点数据，并保留连接到它的上游节点"
                onClick={() => {
                  closeContextMenu();
                  handleDuplicateWithLinks(ids);
                }}
              >
                <CopyPlus size={13} />
                <span className="flex-1">创建副本</span>
              </button>
              <button
                className={`${menuItemCls} t8-context-menu__item--danger`}
                onClick={() => {
                  closeContextMenu();
                  handleDeleteSelected();
                }}
              >
                <Trash2 size={13} />
                <span className="flex-1">删除</span>
              </button>
            </div>
            {selectionContextSubmenu === 'align' && (
              <div
                data-canvas-floating-ui="selection-align-submenu"
                className="fixed z-50 transition-opacity duration-100"
                style={{
                  left: alignSubmenuLeft,
                  top: alignSubmenuTop,
                  width: alignSubmenuWidth,
                }}
                role="menu"
                onMouseEnter={() => openSelectionContextSubmenu('align')}
                onMouseLeave={scheduleSelectionContextSubmenuClose}
              >
                <div className="t8-context-menu p-2">
                  <div className="mb-1 flex items-center gap-1 px-1 text-[10px] font-bold opacity-65">
                    <LayoutGrid size={11} />
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {alignButton('align-left', '左对齐', AlignStartVertical)}
                    {alignButton('align-center-x', '水平居中', AlignCenterVertical)}
                    {alignButton('align-right', '右对齐', AlignEndVertical)}
                    {alignButton('align-top', '上对齐', AlignStartHorizontal)}
                    {alignButton('align-center-y', '垂直居中', AlignCenterHorizontal)}
                    {alignButton('align-bottom', '下对齐', AlignEndHorizontal)}
                  </div>
                  <div className="my-2 h-px border-t" style={{ borderColor: 'var(--t8-border, rgba(148, 163, 184, 0.28))' }} />
                  <div className="mb-1 flex items-center gap-1 px-1 text-[10px] font-bold opacity-65">
                    <Grid3x3 size={11} />
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    {alignButton('distribute-x', '横向分布', AlignHorizontalSpaceBetween, 3)}
                    {alignButton('distribute-y', '纵向分布', AlignVerticalSpaceBetween, 3)}
                    {alignButton('snap-grid', '吸附网格', Magnet, 1)}
                    {alignButton('arrange-grid', '网格整理', Grid3x3, 2)}
                  </div>
                </div>
              </div>
            )}
          </>
        );
      })()}

      {paneMenu && (() => {
        const QUICK_NODES = NODE_REGISTRY.filter(
          (n) => n.category === 'input' || n.category === 'core'
        );
        const COLOR_HEX: Record<string, string> = {
          sky: '#7dd3fc', amber: '#fcd34d', rose: '#fda4af', fuchsia: '#f0abfc',
          violet: '#c4b5fd', emerald: '#6ee7b7', cyan: '#67e8f9', indigo: '#a5b4fc',
          orange: '#fdba74', pink: '#f9a8d4', slate: '#cbd5e1', teal: '#5eead4',
        };
        const itemCls = 't8-context-menu__item';
        return (
          <>
            <div
              data-canvas-floating-ui="pane-menu-backdrop"
              className="fixed inset-0 z-30"
              onClick={closePaneMenu}
              onContextMenu={(e) => {
                e.preventDefault();
                closePaneMenu();
              }}
            />
            <div
              data-canvas-floating-ui="pane-menu"
              className="fixed z-40 overflow-hidden t8-context-menu t8-context-menu--quick-add"
              style={{
                left: Math.min(paneMenu.x, window.innerWidth - 220),
                top: Math.min(paneMenu.y, window.innerHeight - 360),
                width: 200,
              }}
            >
              <div className="t8-context-menu__header">
                <span>添加节点</span>
              </div>
              {QUICK_NODES.map((meta) => {
                const Icon = (LucideIcons as any)[meta.icon] || Box;
                const color = COLOR_HEX[meta.color] || COLOR_HEX.slate;
                return (
                  <button
                    key={meta.type}
                    className={itemCls}
                    onClick={() => {
                      const at = { x: paneMenu.x, y: paneMenu.y };
                      closePaneMenu();
                      addNode(meta.type as NodeType, { atScreen: at });
                    }}
                  >
                    <span
                      className="t8-context-menu__node-icon"
                      style={{ '--t8-menu-icon-color': color } as CSSProperties}
                    >
                      <Icon size={13} />
                    </span>
                    <span className="flex-1 truncate">{meta.label}</span>
                  </button>
                );
              })}
            </div>
          </>
        );
      })()}
    </div>
    </EdgeMotionBudgetProvider>
    </EdgePathModeProvider>
  );
}

interface CanvasProps {
  onAddNodeRef?: React.MutableRefObject<AddNodeFn | null>;
  onInsertWorkflowRef?: React.MutableRefObject<InsertWorkflowFn | null>;
}

export default function Canvas(props: CanvasProps) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}

