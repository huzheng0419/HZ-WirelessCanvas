import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Handle, Position, useReactFlow, useStore, type NodeProps } from '@xyflow/react';
import { AlertCircle, Check, Copy, Loader2, Film, NotepadText, RotateCcw, Sparkles, Square, X } from 'lucide-react';
import {
  generateExternalVideo,
  queryExternalVideo,
  submitSeedance,
  submitExternalVideo,
  querySeedance,
  uploadXixiReference,
  type SeedanceSubmitRequest,
} from '../../services/generation';
import { useUpdateNodeData } from './useUpdateNodeData';
import { useRunTrigger } from '../../hooks/useRunTrigger';
import { logBus } from '../../stores/logs';
import { useThemeStore } from '../../stores/theme';
import { getTemplateMode, resolveThemeTemplate } from '../../theme/defaultTemplates';
import {
  clearBoxSelectionEditorSuppression,
  clearPromptContextMenuSelection,
  shouldSuppressEditorForBoxSelection,
  shouldSuppressPromptForContextMenu,
} from '../../utils/selectionIntent';
import { useDismissPromptOutside } from '../../hooks/useDismissPromptOutside';
import { computeNodeSizeFromRatio } from '../../config/nodeSize';
import { useUpstreamMaterials, type Material } from './useUpstreamMaterials';
import { useExcludeUpstreamMaterial } from './useExcludeUpstreamMaterial';
import { materialOrderKey, orderMaterials, useOrderedMaterials } from './useOrderedMaterials';
import { selectedCanvasNodeIds } from '../../utils/canvasSelection';
import MaterialPreviewSection from './MaterialPreviewSection';
import { VideoImageResourcePicker } from './ImageResourcePickerModal';
import VideoReferenceUploadButton from './VideoReferenceUploadButton';
import MentionPromptInput from './MentionPromptInput';
import LoopingVideo from '../LoopingVideo';
import SmartImage from '../SmartImage';
import ImageHoverPreview from '../ImageHoverPreview';
import { materialMentionKey, orderSelectionByMaterials, selectMentionedMaterials, type MediaMention } from './mediaMentions';
import { syncSeedanceMaterialBindings, type AssetReference } from '../../services/canvasMaterialBinding';
import { useDragMaterialStore, type MaterialPayload } from '../../stores/dragMaterial';
import { useMaterialDropTarget } from '../../hooks/useMaterialDropTarget';
import { taskCompletionSound } from '../../stores/taskCompletionSound';
import { useApiKeysStore } from '../../stores/apiKeys';
import { useCanvasStore } from '../../stores/canvas';
import {
  createVideoSubmission,
  recoverExternalVideoSubmission,
  readVideoSubmission,
  validVideoSubmission,
  writeVideoSubmission,
  UNKNOWN_VIDEO_SUBMISSION,
} from '../../services/externalVideoSubmissionRecovery';
import {
  advancedProviderModelOptions,
  advancedProvidersForNode,
  resolveAdvancedProviderSelection,
} from '../../utils/advancedProviders';
import {
  countExcludedMaterials,
  filterExcludedMaterials,
  normalizeExcludedMaterialIds,
} from '../../utils/materialExclusion';
import { isSeedanceTaskMissingError, MAX_SEEDANCE_POLL_ERRORS } from '../../utils/seedancePolling';
import { optimizeVideoPrompt } from '../../agents/videoPromptOptimizerAgent';
import { rememberNodeRatio, rememberNodeSource } from '../../utils/nodeSourceMemory';
import { SD20_RATIO_OPTIONS, SD25_MODEL_ID, SD25_RATIO_OPTIONS, resolveSeedanceVersion, type SeedanceVersion } from '../../providers/models';

// 按节点缓存提示词优化状态（同 LibTV）：关闭编辑面板或切换节点后请求继续，回来仍能查看结果。
type PromptOptimizeState = { loading: boolean; result: string; unviewed: boolean; seq: number; promise: Promise<string | undefined> | null };
const promptOptimizeStates = new Map<string, PromptOptimizeState>();
function getPromptOptimizeState(nodeId: string) {
  let state = promptOptimizeStates.get(nodeId);
  if (!state) {
    state = { loading: false, result: '', unviewed: false, seq: 0, promise: null };
    promptOptimizeStates.set(nodeId, state);
  }
  return state;
}

/**
 * SeedanceNode — 字节 Seedance 2.0 视频分镜节点
 * 完全对齐 gpt-image-2-web runSeedance / pollSeedance:
 *   - 上游 endpoint: /seedance/v3/contents/generations/tasks
 *   - 模型: doubao-seedance-2-0-260128 / doubao-seedance-2-0-fast-260128
 *   - content[]: text + image_url(role=first_frame|last_frame|reference_image)
 *                + video_url(role=reference_video) + audio_url(role=reference_audio)
 *   - 参数: duration / ratio / resolution / generate_audio / return_last_frame
 *           / watermark / web_search(tools)
 *   - 轮询: 默认 10s 间隔, 最少覆盖 3600s
 *
 * 上游连接(支持的输入):
 *   - text 节点 → prompt
 *   - image 节点 / upload 节点 → reference_image
 *   - 多张同时可用作 first_frame / last_frame (UI 中按顺序取第 1、2 张)
 */

const SD20_MODEL_OPTIONS = [
  { value: 'doubao-seedance-2-0-fast-260128', label: 'seedance-2-0-fast' },
  { value: 'doubao-seedance-2-0-260128', label: 'seedance-2-0' },
  { value: 'doubao-seedance-2-0-mini-260615', label: 'seedance-2-0-mini' },
];
const CTYUN_MODEL_OPTIONS = [
  { value: 'cdance2.0-0813', label: 'cdance2.0-0813（标准版）' },
  { value: 'cdance2.0-0611', label: 'cdance2.0' },
  { value: 'cdance2.0-fast-0611', label: 'cdance2.0-fast' },
  { value: 'cdance2.0-mini-0611', label: 'cdance2.0-mini' },
];
const CTYUN_DEFAULT_MODEL = 'cdance2.0-0813';
const SD25_MODEL_OPTIONS = [{ value: SD25_MODEL_ID, label: 'seedance-2-5' }];
const SD20_DEFAULT_MODEL = 'doubao-seedance-2-0-260128';
const SD20_RESOLUTION_OPTIONS = ['480p', '720p', 'native1080p', '1080p', '2k', '4k'];
// Seedance 2.5 官方可选值：480p / 720p / 1080p（默认 720p；不支持 2k / 4k）。
// 1080p 输出为 10bit 位深 + H.265/HEVC，少数老播放器可能放不了。
const SD25_RESOLUTION_OPTIONS = ['480p', '720p', '1080p'];
const SD20_DURATION_OPTIONS = Array.from({ length: 27 }, (_, index) => index + 4);
const ECLOUD_DURATION_OPTIONS = [-1, ...Array.from({ length: 27 }, (_, index) => index + 4)];
const SD25_DURATION_OPTIONS = [-1, ...Array.from({ length: 27 }, (_, index) => index + 4)];
// SD2.5 参考素材上限：30 图 / 10 视频 / 10 音频。

const SEEDANCE_VERSION_OPTIONS: Array<{ value: SeedanceVersion; label: string }> = [
  { value: '2.0', label: 'SD2.0' },
  { value: '2.5', label: 'SD2.5' },
  { value: 'ctyun', label: 'CD视频' },
];
// 旧节点类型按 type 推导版本；「视频生成」节点读取 data.seedanceVersion。
const SEEDANCE_VERSION_DEFAULTS: Record<SeedanceVersion, Record<string, any>> = {
  '2.0': {
    model: SD20_DEFAULT_MODEL,
    providerSource: 'aistarslab',
    providerId: 'aistarslab',
    providerModel: '',
    duration: 5,
    ratio: '16:9',
    resolution: '480p',
    webSearch: true,
  },
  '2.5': {
    model: SD25_MODEL_ID,
    providerSource: 'aistarslab',
    providerId: 'aistarslab',
    providerModel: '',
    duration: -1,
    ratio: 'adaptive',
    resolution: '720p',
    webSearch: true,
  },
  ctyun: {
    model: CTYUN_DEFAULT_MODEL,
    providerSource: 'aistarslab',
    providerId: 'aistarslab',
    providerModel: '',
    duration: 5,
    ratio: '16:9',
    resolution: '720p',
    webSearch: false,
  },
};
const XIXIAPI_SD20_MODEL_PREFERENCE = ['seedance2.0', 'seedance2.0-standard', 'seedance2.0-900-2', 'seedance2.0-fast', 'seedance2.0-mini', 'seedance2.0-svip-900-720p'];
const XIXIAPI_SD25_MODEL_PREFERENCE = ['seedance2.5-720p', 'seedance-2.5', 'seedance2.5-480p'];
const SEEDANCE_POLL_TIMEOUT_SECONDS = 3600;
type SeedanceFrameMode = 'auto' | 'first' | 'firstlast' | 'multiframe';
const FRAME_MODE_LABELS: Record<SeedanceFrameMode, string> = {
  auto: '自动',
  first: '首',
  firstlast: '首尾',
  multiframe: '全能参考',
};
const seedanceMinPollCount = (intervalMs: number) =>
  Math.ceil((SEEDANCE_POLL_TIMEOUT_SECONDS * 1000) / Math.max(1, intervalMs));
const isXixiapiSeedanceModel = (modelId: string) => /seedance/i.test(String(modelId || ''));
const isXixiapiSeedance25Model = (modelId: string) => /seedance[-_.\s]*2[-_.\s]*5/i.test(String(modelId || ''));
const publicAssetPath = (fileName: string): string => {
  const base = import.meta.env.BASE_URL || '/';
  return `${base.endsWith('/') ? base : `${base}/`}${fileName}`;
};
const materialUrl = (material: any): string => {
  if (!material) return '';
  const direct = material.url || material.audioUrl || material.videoUrl || material.imageUrl || material.src || material.path;
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  for (const key of ['audioUrls', 'videoUrls', 'imageUrls', 'urls']) {
    const value = material[key];
    if (Array.isArray(value)) {
      const found = value.find((item) => typeof item === 'string' && item.trim());
      if (found) return found.trim();
    }
  }
  return '';
};
type XixiReferenceBinding = {
  sourceNodeId: string;
  sourceField: string;
  sourceIndex: number;
  sourceKey: string;
  xixiReferenceUrl: string;
  xixiReferenceSource: string;
  xixiReferenceKind: 'image' | 'video' | 'audio';
  xixiReferenceUploadedAt: string;
  xixiReferenceProvider: string;
};

const materialSourceKey = (material: Pick<Material, 'sourceNodeId' | 'sourceField' | 'sourceIndex' | 'sourceKey'>): string => {
  if (material.sourceKey) return material.sourceKey;
  if (!material.sourceNodeId || !material.sourceField) return '';
  return `${material.sourceNodeId}:${material.sourceField}:${Number(material.sourceIndex || 0)}`;
};

const validXixiReferenceUrl = (material: Material, providerId: string): string => {
  const url = String(material.xixiReferenceUrl || '').trim();
  if (!/^https:\/\//i.test(url)) return '';
  if (material.xixiReferenceKind !== material.kind) return '';
  if (String(material.xixiReferenceSource || '') !== material.url) return '';
  if (providerId && material.xixiReferenceProvider && material.xixiReferenceProvider !== providerId) return '';
  return url;
};

const isPublicHttpsUrl = (value: string): boolean => /^https:\/\//i.test(String(value || '').trim());
const ctyunResolutionOptionsFor = (modelId: string): string[] => (
  /-(fast|mini)-0611$/i.test(String(modelId || ''))
    ? ['480p', '720p']
    : ['480p', '720p', '1080p', '4k']
);

const normalizeEcloudDuration = (value: number): number => {
  if (value === -1) return -1;
  if (value < 4) return 4;
  if (value > 30) return 30;
  return Math.round(value);
};

const needsXixiReferenceUpload = (material: Material, providerId: string): boolean => {
  const source = materialUrl(material);
  if (!source) return false;
  if (isPublicHttpsUrl(source)) return false;
  return !validXixiReferenceUrl(material, providerId);
};

const submitUrlForMaterial = (material: Material, useXixiBinding: boolean, providerId: string): string => {
  if (useXixiBinding) {
    const bound = validXixiReferenceUrl(material, providerId);
    if (bound) return bound;
  }
  return materialUrl(material);
};

const submitUrlForMaterialWithBindings = (
  material: Material,
  useXixiBinding: boolean,
  providerId: string,
  uploadedBindings: Map<string, XixiReferenceBinding>,
): string => {
  if (useXixiBinding) {
    const sourceKey = materialSourceKey(material);
    const uploaded = sourceKey ? uploadedBindings.get(sourceKey) : null;
    if (uploaded?.xixiReferenceUrl) return uploaded.xixiReferenceUrl;
  }
  return submitUrlForMaterial(material, useXixiBinding, providerId);
};

function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const restMinutes = minutes % 60;
    return `${hours}:${String(restMinutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function removeMaterialFromPromptMentions(
  text: string,
  mentions: MediaMention[],
  material: Material,
): { text: string; mentions: MediaMention[] } {
  const removedKey = materialMentionKey(material);
  const validMentions = mentions
    .filter((mention) => text.slice(mention.start, mention.end) === mention.token)
    .sort((a, b) => a.start - b.start);
  let cursor = 0;
  let nextText = '';
  const nextMentions: MediaMention[] = [];

  for (const mention of validMentions) {
    if (mention.start < cursor) continue;
    nextText += text.slice(cursor, mention.start);
    cursor = mention.end;
    if (mention.materialKey === removedKey) continue;
    const start = nextText.length;
    nextText += mention.token;
    nextMentions.push({ ...mention, start, end: nextText.length });
  }
  nextText += text.slice(cursor);
  return { text: nextText, mentions: nextMentions };
}

const SeedanceNode = ({ id, data, selected, type }: NodeProps) => {
  const update = useUpdateNodeData(id);
  const updateSource = (patch: Record<string, any>) => {
    update(patch);
    rememberNodeSource(type, patch);
  };
  const { setNodes } = useReactFlow();
  const hasMultipleSelection = useStore((state) => selectedCanvasNodeIds(state.nodes).size > 1);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [xixiUploading, setXixiUploading] = useState(false);
  const [editorPosition, setEditorPosition] = useState<{ left: number; top: number } | null>(null);
  const [editorActivationTick, setEditorActivationTick] = useState(0);
  const [editorDismissed, setEditorDismissed] = useState(false);
  const showPromptEditor = Boolean(selected && !hasMultipleSelection && !editorDismissed && editorPosition);
  const pollTimer = useRef<number | null>(null);
  const activeSubmitRef = useRef<number | null>(null);
  const resumedPollingKey = useRef<string>('');
  const seedanceVersion = resolveSeedanceVersion(type, data || {});
  const isCtyunNode = seedanceVersion === 'ctyun';
  const src = `${isCtyunNode ? 'ctyun-seedance' : 'seedance'}:${id.slice(0, 6)}`;

  // 主题适配
  const themeMode = useThemeStore((state) => state.theme);
  const templateId = useThemeStore((state) => state.templateId);
  const customTemplates = useThemeStore((state) => state.customTemplates);
  const isDark = themeMode === 'dark';
  const themeTokens = useMemo(
    () => getTemplateMode(resolveThemeTemplate(templateId, customTemplates), themeMode).tokens,
    [customTemplates, templateId, themeMode],
  );

  const d = (data as any) || {};
  const isSeedance25 = seedanceVersion === '2.5';
  const isVideoGenNode = type === 'video-gen';
  const nodeLabel = isCtyunNode ? 'CD视频' : (isSeedance25 ? 'SD2.5' : 'SD2.0');
  const defaultTitle = isVideoGenNode ? '视频生成' : nodeLabel;
  const savedTitle = String(d.label || '').trim();
  const displayTitle = savedTitle || defaultTitle;
  const [titleEditing, setTitleEditing] = useState(false);
  const [titleDraft, setTitleDraft] = useState(displayTitle);
  const modelOptions = isCtyunNode ? CTYUN_MODEL_OPTIONS : (isSeedance25 ? SD25_MODEL_OPTIONS : SD20_MODEL_OPTIONS);
  const defaultVolcengineModel = isSeedance25 ? SD25_MODEL_ID : SD20_DEFAULT_MODEL;
  const ratioOptions = isSeedance25 ? SD25_RATIO_OPTIONS : SD20_RATIO_OPTIONS;
  const configuredNodeModel = String(d.model || (isCtyunNode ? CTYUN_DEFAULT_MODEL : modelOptions[0].value));
  const resolutionOptions = isCtyunNode
    ? ctyunResolutionOptionsFor(configuredNodeModel)
    : (isSeedance25 ? SD25_RESOLUTION_OPTIONS : SD20_RESOLUTION_OPTIONS);
  const advancedProviders = useApiKeysStore((s) => s.settings.advancedProviders);
  const videoAdvancedProviders = useMemo(() => {
    const allowedProtocols = isCtyunNode
      ? new Set(['ctyun', 'aistarslab'])
      : isSeedance25
        ? new Set(['volcengine', 'xixiapi', 'aistarslab'])
        : null;
    return advancedProvidersForNode(advancedProviders, 'video')
      .filter((provider) => !allowedProtocols || allowedProtocols.has(provider.protocol));
  }, [advancedProviders, isCtyunNode, isSeedance25]);
  const providerSelection = useMemo(
    () => resolveAdvancedProviderSelection(videoAdvancedProviders, 'video', {
      providerSource: d?.providerSource,
      providerId: d?.providerId,
      providerModel: d?.providerModel,
    }),
    [videoAdvancedProviders, d?.providerSource, d?.providerId, d?.providerModel],
  );
  const isExternalSelected = providerSelection.available && providerSelection.providerSource !== 'zhenzhen';
  const isJimengCliSelected = isExternalSelected && providerSelection.provider?.protocol === 'jimeng-cli';
  const isVolcengineSelected = isExternalSelected && providerSelection.provider?.protocol === 'volcengine';
  const isXixiapiSelected = isExternalSelected && providerSelection.provider?.protocol === 'xixiapi';
  const isCtyunSelected = isExternalSelected && providerSelection.provider?.protocol === 'ctyun';
  const isEcloudSelected = isExternalSelected && providerSelection.provider?.protocol === 'ecloud';
  const isAistarslabSelected = isExternalSelected && providerSelection.provider?.protocol === 'aistarslab';
  const isOpenaiCompatibleSelected = isExternalSelected && providerSelection.provider?.protocol === 'openai-compatible';
  const ctyunKeyConfigured = isCtyunSelected && !!(
    providerSelection.provider?.hasApiKey || String(providerSelection.provider?.apiKey || '').trim()
  );
  const ecloudKeyConfigured = isEcloudSelected && !!(
    providerSelection.provider?.hasApiKey || String(providerSelection.provider?.apiKey || '').trim()
  );
  const savedExternalMissing = !!d?.providerSource && d.providerSource !== 'zhenzhen' && !providerSelection.available;
  const allExternalModelOptions = providerSelection.provider
    ? advancedProviderModelOptions(providerSelection.provider, 'video')
    : [];
  const externalModelOptions = isXixiapiSelected
    ? allExternalModelOptions.filter((modelId) => (
      isSeedance25 ? isXixiapiSeedanceModel(modelId) : !isXixiapiSeedance25Model(modelId)
    ))
    : allExternalModelOptions;
  const preferredXixiapiModel = isXixiapiSelected
    ? ((isSeedance25 ? XIXIAPI_SD25_MODEL_PREFERENCE : XIXIAPI_SD20_MODEL_PREFERENCE)
      .find((modelId) => externalModelOptions.includes(modelId)) || externalModelOptions[0] || '')
    : '';
  const savedExternalProviderModel = providerSelection.providerModel && externalModelOptions.includes(providerSelection.providerModel)
    ? providerSelection.providerModel
    : '';
  const externalProviderModel = savedExternalProviderModel
    || (isVolcengineSelected && externalModelOptions.includes(defaultVolcengineModel) ? defaultVolcengineModel : '')
    || preferredXixiapiModel
    || externalModelOptions[0]
    || '';
  const xixiapiSeedanceNoVideo = isXixiapiSelected && isXixiapiSeedanceModel(externalProviderModel);
  const model: string = configuredNodeModel;
  const duration: number = typeof d.duration === 'number' ? d.duration : (isSeedance25 ? -1 : 5);
  const ratio: string = d.ratio || (isSeedance25 ? 'adaptive' : '16:9');
  const resolution: string = d.resolution || (isSeedance25 ? '720p' : '480p');
  const outputFormat: 'mp4' | 'mov' = d.outputFormat === 'mov' ? 'mov' : 'mp4';
  const generateAudio: boolean = d.generateAudio !== false; // 默认 true
  const returnLastFrame: boolean = d.returnLastFrame === true;
  const watermark: boolean = d.watermark === true;
  const webSearch: boolean = d.webSearch !== false;
  const maxPoll: number = typeof d.maxPoll === 'number' ? d.maxPoll : 360;
  const pollInt: number = typeof d.pollInt === 'number' ? d.pollInt : 10;
  useEffect(() => {
    if (!isCtyunNode || resolutionOptions.includes(resolution)) return;
    update({ resolution: resolutionOptions[0] });
  }, [isCtyunNode, model, resolution, resolutionOptions, update]);
  // 首/末帧使用模式: Jimeng CLI additionally supports explicit intelligent multi-frame.
  const rawFrameMode = String(d.frameMode || 'multiframe');
  const frameMode: SeedanceFrameMode = (
    rawFrameMode === 'first'
    || rawFrameMode === 'firstlast'
    || rawFrameMode === 'multiframe'
  ) ? rawFrameMode : 'auto';
  const activeFrameMode: SeedanceFrameMode = frameMode;

  const status: 'idle' | 'submitting' | 'polling' | 'success' | 'error' = d.status || 'idle';
  const isBusy = status === 'submitting' || status === 'polling';
  const taskId: string | undefined = d.taskId;
  const submissionKey = useRef(`t8.videoSubmission:${useCanvasStore.getState().activeId || ''}:${id}`).current;
  const externalSubmission = validVideoSubmission(d.externalVideoSubmission, submissionKey);
  const recoveringSubmission = useRef<AbortController | null>(null);
  const videoUrl: string | undefined = d.videoUrl;
  const progress: string = d.progress || '';
  const taskStartedAt: number = typeof d.taskStartedAt === 'number' ? d.taskStartedAt : 0;
  const taskFinishedAt: number = typeof d.taskFinishedAt === 'number' ? d.taskFinishedAt : 0;
  const [elapsedNow, setElapsedNow] = useState(() => Date.now());
  useEffect(() => {
    if (!titleEditing) setTitleDraft(displayTitle);
  }, [displayTitle, titleEditing]);

  const saveTitle = () => {
    const nextTitle = titleDraft.trim();
    update({ label: nextTitle || defaultTitle });
    setTitleEditing(false);
  };

  useEffect(() => {
    if (!isBusy) return;
    setElapsedNow(Date.now());
    const timer = window.setInterval(() => setElapsedNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isBusy, taskStartedAt]);
  const taskElapsedLabel = taskStartedAt
    ? formatElapsed((isBusy ? elapsedNow : (taskFinishedAt || elapsedNow)) - taskStartedAt)
    : '';
  const orbBackground = themeTokens.nodeBg || themeTokens.canvasBg || (isDark ? '#030409' : '#f8fafc');
  const liquidOrbUrl = useMemo(
    () => `${publicAssetPath('liquid-orb.html')}?bg=${encodeURIComponent(orbBackground)}`,
    [orbBackground],
  );

  useEffect(() => {
    if (!selected || hasMultipleSelection || typeof window === 'undefined') {
      setEditorDismissed(false);
      setEditorPosition(null);
      return undefined;
    }
    if (editorDismissed || shouldSuppressEditorForBoxSelection() || shouldSuppressPromptForContextMenu(id)) {
      setEditorPosition(null);
      return undefined;
    }
    let frame = 0;
    const updatePosition = () => {
      const rect = rootRef.current?.getBoundingClientRect();
      if (rect) {
        const panelWidth = 760;
        const left = Math.max(8, Math.min(rect.left + rect.width / 2 - panelWidth / 2, window.innerWidth - panelWidth - 8));
        const top = rect.bottom + 12;
        setEditorPosition((current) => (
          current && Math.abs(current.left - left) < 0.5 && Math.abs(current.top - top) < 0.5
            ? current
            : { left, top }
        ));
      }
      frame = window.requestAnimationFrame(updatePosition);
    };
    updatePosition();
    return () => window.cancelAnimationFrame(frame);
  }, [id, selected, hasMultipleSelection, editorActivationTick, editorDismissed]);

  const localPrompt: string = d.prompt || '';
  const promptMentions: MediaMention[] = useMemo(
    () => Array.isArray(d?.promptMentions) ? d.promptMentions : [],
    [d?.promptMentions],
  );
  const assetReferencePlan = useMemo<AssetReference[]>(
    () => Array.isArray(d?.assetReferencePlan) ? d.assetReferencePlan : [],
    [d?.assetReferencePlan],
  );

  const [optLoading, setOptLoading] = useState(() => getPromptOptimizeState(id).loading);
  const [optResult, setOptResult] = useState(() => getPromptOptimizeState(id).result);
  const [optUnviewed, setOptUnviewed] = useState(() => getPromptOptimizeState(id).unviewed);
  const [optOpen, setOptOpen] = useState(false);
  useEffect(() => {
    const state = getPromptOptimizeState(id);
    if (!state.loading || !state.promise) return;
    let alive = true;
    state.promise.finally(() => {
      if (!alive) return;
      setOptLoading(state.loading);
      setOptResult(state.result);
      setOptUnviewed(state.unviewed);
    });
    return () => { alive = false; };
  }, [id]);

  const runPromptOptimize = async () => {
    const prompt = localPrompt.trim();
    if (!prompt) {
      logBus.warn('请先输入提示词再优化', src);
      return undefined;
    }
    const state = getPromptOptimizeState(id);
    const seq = state.seq + 1;
    state.seq = seq;
    state.loading = true;
    setOptLoading(true);
    const promise = (async () => {
      try {
        const result = await optimizeVideoPrompt(localPrompt);
        if (state.seq !== seq) return undefined;
        if (!result) throw new Error('未获取到优化后的提示词');
        Object.assign(state, { result, unviewed: true });
        setOptResult(result);
        return result;
      } catch (err: any) {
        if (state.seq !== seq) return undefined;
        logBus.error(`提示词优化失败：${err?.message || err}`, src);
        return undefined;
      } finally {
        if (state.seq === seq) {
          state.loading = false;
          state.promise = null;
          setOptLoading(false);
        }
      }
    })();
    state.promise = promise;
    return promise;
  };

  const handlePromptOptimizeClick = async () => {
    const state = getPromptOptimizeState(id);
    if (state.result) {
      state.unviewed = false;
      setOptUnviewed(false);
      setOptOpen(true);
      return;
    }
    if (await runPromptOptimize()) {
      setOptUnviewed(true);
      logBus.success('提示词已经生成，可以再次点击提示词优化按钮查看', src);
    }
  };

  const clearPromptOptimizeResult = () => {
    Object.assign(getPromptOptimizeState(id), { result: '', unviewed: false });
    setOptResult('');
    setOptUnviewed(false);
  };

  const closePromptOptimize = () => {
    const state = getPromptOptimizeState(id);
    state.seq += 1;
    state.loading = false;
    state.promise = null;
    setOptLoading(false);
    setOptOpen(false);
  };

  const markPromptInteraction = useDismissPromptOutside(id, showPromptEditor, () => {
    setEditorDismissed(true);
    if (optOpen) closePromptOptimize();
  });

  const regeneratePromptOptimize = async () => {
    clearPromptOptimizeResult();
    if (await runPromptOptimize()) {
      getPromptOptimizeState(id).unviewed = false;
      setOptUnviewed(false);
    }
  };

  const fillOptimizedPrompt = () => {
    if (!optResult) return;
    // 按原有 @ 引用顺序在新文本中重新定位，保留素材绑定
    let cursor = 0;
    const nextMentions = promptMentions
      .slice()
      .sort((a, b) => a.start - b.start)
      .flatMap((mention) => {
        const start = optResult.indexOf(mention.token, cursor);
        if (start < 0) return [];
        cursor = start + mention.token.length;
        return [{ ...mention, start, end: cursor }];
      });
    update({ prompt: optResult, promptMentions: nextMentions });
    clearPromptOptimizeResult();
    closePromptOptimize();
  };

  // === 上游素材聚合 (跨节点统一机制) ===
  const upstream = useUpstreamMaterials(id);
  const excludedMaterialIds = useMemo(
    () => normalizeExcludedMaterialIds(d?.excludedMaterialIds),
    [d?.excludedMaterialIds],
  );
  const visibleUpstreamTexts = useMemo(
    () => filterExcludedMaterials(upstream.texts, excludedMaterialIds),
    [upstream.texts, excludedMaterialIds],
  );
  const visibleUpstreamImages = useMemo(
    () => filterExcludedMaterials(upstream.images, excludedMaterialIds),
    [upstream.images, excludedMaterialIds],
  );
  const excludeUpstreamMaterial = useExcludeUpstreamMaterial(id, [...upstream.texts, ...upstream.images, ...upstream.videos, ...upstream.audios], excludedMaterialIds);
  const visibleUpstreamVideos = useMemo(
    () => filterExcludedMaterials(upstream.videos, excludedMaterialIds),
    [upstream.videos, excludedMaterialIds],
  );
  const visibleUpstreamAudios = useMemo(
    () => filterExcludedMaterials(upstream.audios, excludedMaterialIds),
    [upstream.audios, excludedMaterialIds],
  );
  const excludedUpstreamCount = useMemo(
    () => countExcludedMaterials(excludedMaterialIds, [...upstream.texts, ...upstream.images, ...upstream.videos, ...upstream.audios]),
    [excludedMaterialIds, upstream.texts, upstream.images, upstream.videos, upstream.audios],
  );
  const materialOrder: string[] = Array.isArray(d?.materialOrder) ? d.materialOrder : [];
  const orderedTexts = useOrderedMaterials(visibleUpstreamTexts, materialOrder);
  const orderedImages = useOrderedMaterials(visibleUpstreamImages, materialOrder, promptMentions);
  const orderedVideos = useOrderedMaterials(visibleUpstreamVideos, materialOrder, promptMentions);
  const orderedAudios = useOrderedMaterials(visibleUpstreamAudios, materialOrder, promptMentions);
  const setMaterialOrder = (newOrder: string[]) => {
    const slots = new Map(
      [...orderedTexts, ...orderedImages, ...orderedVideos, ...orderedAudios]
        .map((material) => [material.id, materialOrderKey(material)]),
    );
    const order = newOrder.map((materialId) => slots.get(materialId) || materialId);
    const materials = [
      ...orderMaterials(visibleUpstreamImages, order, promptMentions),
      ...orderMaterials(visibleUpstreamVideos, order, promptMentions),
      ...orderMaterials(visibleUpstreamAudios, order, promptMentions),
      ...localRefMaterials,
    ];
    const referenceSync = syncSeedanceMaterialBindings(localPrompt, promptMentions, assetReferencePlan, materials);
    update({ materialOrder: order, ...referenceSync.patch });
  };
  const handleExcludeUpstreamMaterial = (m: Material) => {
    if (m.origin !== 'upstream') return;
    const nextPrompt = removeMaterialFromPromptMentions(localPrompt, promptMentions, m);
    update({
      excludedMaterialIds: excludeUpstreamMaterial(m),
      materialOrder: materialOrder.filter((itemId) => itemId !== m.id && itemId !== materialOrderKey(m)),
      prompt: nextPrompt.text,
      promptMentions: nextPrompt.mentions,
    });
  };
  const handleRestoreExcludedMaterials = () => update({ excludedMaterialIds: [] });

  // === 本地拖入参考素材 (跨节点 Ctrl 拖拽) ===
  const localRefImages: string[] = Array.isArray(d?.localRefImages) ? d.localRefImages : [];
  const localRefVideos: string[] = Array.isArray(d?.localRefVideos) ? d.localRefVideos : [];
  const localRefAudios: string[] = Array.isArray(d?.localRefAudios) ? d.localRefAudios : [];
  const localXixiBindings = d?.xixiReferenceBindings && typeof d.xixiReferenceBindings === 'object'
    ? d.xixiReferenceBindings as Record<string, Partial<XixiReferenceBinding>>
    : {};
  const localBindingFor = (kind: 'image' | 'video' | 'audio', url: string, field: string, index: number): Partial<Material> => {
    const sourceKey = `${id}:${field}:${index}`;
    const binding = localXixiBindings[sourceKey];
    const refUrl = String(binding?.xixiReferenceUrl || '').trim();
    if (!/^https:\/\//i.test(refUrl)) return { sourceField: field, sourceIndex: index, sourceKey };
    if (binding?.xixiReferenceSource !== url || binding?.xixiReferenceKind !== kind) return { sourceField: field, sourceIndex: index, sourceKey };
    return {
      sourceField: field,
      sourceIndex: index,
      sourceKey,
      xixiReferenceUrl: refUrl,
      xixiReferenceSource: binding.xixiReferenceSource,
      xixiReferenceKind: binding.xixiReferenceKind,
      xixiReferenceUploadedAt: binding.xixiReferenceUploadedAt,
      xixiReferenceProvider: binding.xixiReferenceProvider,
    };
  };
  const localRefMaterials: Material[] = useMemo(
    () => [
      ...localRefImages.map((url, i) => ({
        id: `local::seedance-image:${url}`,
        kind: 'image' as const,
        url,
        sourceNodeId: id,
        origin: 'local' as const,
        label: `本地图片${i + 1}`,
        ...localBindingFor('image', url, 'localRefImages', i),
      })),
      ...localRefVideos.map((url, i) => ({
        id: `local::seedance-video:${url}`,
        kind: 'video' as const,
        url,
        sourceNodeId: id,
        origin: 'local' as const,
        label: `本地视频${i + 1}`,
        ...localBindingFor('video', url, 'localRefVideos', i),
      })),
      ...localRefAudios.map((url, i) => ({
        id: `local::seedance-audio:${url}`,
        kind: 'audio' as const,
        url,
        sourceNodeId: id,
        origin: 'local' as const,
        label: `本地音频${i + 1}`,
        ...localBindingFor('audio', url, 'localRefAudios', i),
      })),
    ],
    [localRefImages, localRefVideos, localRefAudios, id, d?.xixiReferenceBindings],
  );
  const mentionMaterials = useMemo(
    () => [...orderedImages, ...orderedVideos, ...orderedAudios, ...localRefMaterials],
    [orderedImages, orderedVideos, orderedAudios, localRefMaterials],
  );
  const referenceSync = useMemo(
    () => syncSeedanceMaterialBindings(localPrompt, promptMentions, assetReferencePlan, mentionMaterials),
    [localPrompt, promptMentions, assetReferencePlan, mentionMaterials],
  );
  useEffect(() => {
    if (isBusy || !referenceSync.changed || !referenceSync.patch) return;
    const patch = referenceSync.patch;
    setNodes((nodes) => nodes.map((node) => {
      if (node.id !== id || String(node.data.prompt || '') !== localPrompt
        || node.data.promptMentions !== d.promptMentions || node.data.assetReferencePlan !== d.assetReferencePlan
        || node.data.materialOrder !== d.materialOrder) return node;
      return { ...node, data: { ...node.data, ...patch } };
    }));
  }, [isBusy, referenceSync, id, localPrompt, d.promptMentions, d.assetReferencePlan, d.materialOrder, setNodes]);
  const durationOptions = isEcloudSelected
    ? ECLOUD_DURATION_OPTIONS
    : (isSeedance25 ? SD25_DURATION_OPTIONS : SD20_DURATION_OPTIONS);
  useEffect(() => {
    if (!isEcloudSelected) return;
    const normalized = normalizeEcloudDuration(duration);
    if (normalized === duration) return;
    update({ duration: normalized });
  }, [duration, isEcloudSelected, update]);
  const xixiProviderId = isXixiapiSelected ? String(providerSelection.provider?.id || '') : '';
  const xixiUploadableMaterials = useMemo(
    () => mentionMaterials
      .filter((material) => {
        if (xixiapiSeedanceNoVideo) return material.kind === 'image';
        return material.kind === 'image' || material.kind === 'video';
      })
      .filter((material) => materialSourceKey(material) && materialUrl(material)),
    [mentionMaterials, xixiapiSeedanceNoVideo],
  );
  const patchXixiReferenceBindings = (bindings: XixiReferenceBinding[]) => {
    if (!bindings.length) return;
    const byNode = new Map<string, Record<string, XixiReferenceBinding>>();
    for (const binding of bindings) {
      const nodeId = binding.sourceNodeId;
      if (!nodeId || !binding.sourceKey) continue;
      const bucket = byNode.get(nodeId) || {};
      bucket[binding.sourceKey] = binding;
      byNode.set(nodeId, bucket);
    }
    setNodes((nodes) => nodes.map((node) => {
      const bucket = byNode.get(node.id);
      if (!bucket) return node;
      const prevData: any = node.data || {};
      return {
        ...node,
        data: {
          ...prevData,
          xixiReferenceBindings: {
            ...(prevData.xixiReferenceBindings && typeof prevData.xixiReferenceBindings === 'object'
              ? prevData.xixiReferenceBindings
              : {}),
            ...bucket,
          },
        },
      };
    }));
  };

  const uploadXixiReferencesForMaterials = async (materials: Material[], providerId: string) => {
    const uploadedBindings = new Map<string, XixiReferenceBinding>();
    if (!isXixiapiSelected || !providerId) return uploadedBindings;
    const completedBindings: XixiReferenceBinding[] = [];
    let skipped = 0;
    try {
      for (const material of materials) {
        const kind = material.kind;
        if (kind !== 'image' && kind !== 'video' && kind !== 'audio') continue;
        const sourceKey = materialSourceKey(material);
        const source = materialUrl(material);
        if (!sourceKey || !source) continue;
        if (isPublicHttpsUrl(source)) {
          skipped += 1;
          continue;
        }
        if (validXixiReferenceUrl(material, providerId)) {
          skipped += 1;
          continue;
        }
        const uploaded = await uploadXixiReference({
          providerId,
          kind,
          source,
          timeoutMs: 10 * 60 * 1000,
        });
        const binding: XixiReferenceBinding = {
          sourceNodeId: material.sourceNodeId,
          sourceField: material.sourceField || '',
          sourceIndex: Number(material.sourceIndex || 0),
          sourceKey,
          xixiReferenceUrl: uploaded.xixiReferenceUrl,
          xixiReferenceSource: source,
          xixiReferenceKind: kind,
          xixiReferenceUploadedAt: uploaded.xixiReferenceUploadedAt || new Date().toISOString(),
          xixiReferenceProvider: providerId,
        };
        completedBindings.push(binding);
        uploadedBindings.set(sourceKey, binding);
      }
      patchXixiReferenceBindings(completedBindings);
      const message = completedBindings.length
        ? `xixiapi 自动上传参考素材完成：新增 ${completedBindings.length} 个${skipped ? `，已就绪 ${skipped} 个` : ''}`
        : (skipped ? `xixiapi 参考素材已就绪：${skipped} 个` : '');
      if (message) logBus.success(message, src);
      return uploadedBindings;
    } catch (e: any) {
      patchXixiReferenceBindings(completedBindings);
      const message = e?.message || 'xixiapi 参考素材自动上传失败';
      logBus.error(message, src);
      throw new Error(message);
    }
  };

  // 收集上游 prompt + 参考图 + 参考视频 + 参考音频 (按用户拖拽顺序), 并合并本地拖入素材
  const collectUpstream = (uploadedBindings = new Map<string, XixiReferenceBinding>()): {
    prompt: string;
    imageUrls: string[];
    videoUrls: string[];
    audioUrls: string[];
  } => {
    const prompts = orderedTexts.map((t) => materialUrl(t)).filter((s) => !!s);
    const useXixiBinding = isXixiapiSelected;
    const providerId = useXixiBinding ? xixiProviderId : '';
    const toSubmitUrl = (m: Material) => submitUrlForMaterialWithBindings(m, useXixiBinding, providerId, uploadedBindings);
    const upImg = orderedImages.map((m) => toSubmitUrl(m)).filter((s) => !!s);
    const upVid = orderedVideos.map((m) => toSubmitUrl(m)).filter((s) => !!s);
    const upAud = orderedAudios.map((m) => toSubmitUrl(m)).filter((s) => !!s);
    const localImg = localRefMaterials.filter((m) => m.kind === 'image').map((m) => toSubmitUrl(m)).filter(Boolean);
    const localVid = localRefMaterials.filter((m) => m.kind === 'video').map((m) => toSubmitUrl(m)).filter(Boolean);
    const localAud = localRefMaterials.filter((m) => m.kind === 'audio').map((m) => toSubmitUrl(m)).filter(Boolean);
    const dedupe = (arr: string[]) => {
      const out: string[] = [];
      for (const v of arr) if (v && out.indexOf(v) === -1) out.push(v);
      return out;
    };
    return {
      prompt: prompts.join('\n').trim(),
      imageUrls: dedupe([...upImg, ...localImg]),
      videoUrls: dedupe([...upVid, ...localVid]),
      audioUrls: dedupe([...upAud, ...localAud]),
    };
  };

  const externalPollCancelRef = useRef<(() => void) | null>(null);
  const externalRunVersion = useRef(0);
  const stopPoll = () => {
    externalRunVersion.current += 1;
    externalPollCancelRef.current?.();
    externalPollCancelRef.current = null;
    if (pollTimer.current) {
      window.clearInterval(pollTimer.current);
      pollTimer.current = null;
    }
  };

  useEffect(() => () => {
    recoveringSubmission.current?.abort();
    recoveringSubmission.current = null;
    resumedPollingKey.current = '';
    stopPoll();
  }, []);

  // v1.2.9.11: 返回 Promise，调用方 await 直到任务真正成功/失败/超时才 resolve/reject。
  //   在循环器中使用时，不 await 会导致 useRunTrigger 提前 markDone → LoopNode 读不到 videoUrl → result=null → failCount++。
  const startPolling = (tid: string): Promise<void> => {
    stopPoll();
    return new Promise<void>((resolve, reject) => {
      let elapsed = 0;
      const POLL_MS = Math.max(2, pollInt) * 1000;
      const MAX = Math.max(10, maxPoll, seedanceMinPollCount(POLL_MS));
      let lastProgress = '';
      let consecutiveErrors = 0;
      let pollInFlight = false;
      pollTimer.current = window.setInterval(async () => {
        if (pollInFlight) return;
        pollInFlight = true;
        elapsed += 1;
        if (elapsed > MAX) {
          stopPoll();
          update({ status: 'error', error: '轮询超时', taskFinishedAt: Date.now() });
          setError('轮询超时');
          logBus.error(`Seedance 轮询超时(${MAX}次)`, src);
          reject(new Error('轮询超时'));
          return;
        }
        try {
          const r = await querySeedance(tid);
          consecutiveErrors = 0;
          // 进度条估算 (对齐主项目: 30 + a*65/max)
          const pct = Math.min(95, Math.round(30 + (elapsed * 65) / MAX));
          if (r.progress && r.progress !== lastProgress) {
            lastProgress = r.progress;
            logBus.debug(`[${elapsed}/${MAX}] status=${r.status} progress=${r.progress}`, src);
          } else if (elapsed % 3 === 0) {
            logBus.debug(`[${elapsed}/${MAX}] status=${r.status}`, src);
          }
          if (r.status === 'succeeded' && r.videoUrl) {
            stopPoll();
            update({ status: 'success', videoUrl: r.videoUrl, videoUrls: [r.videoUrl], progress: '100%', taskFinishedAt: Date.now() });
            logBus.success(`任务完成 → ${r.videoUrl}`, src);
            taskCompletionSound.notifyComplete(id, 'seedance');
            resolve();
          } else if (r.status === 'failed') {
            stopPoll();
            const msg = r.failReason || '生成失败';
            update({ status: 'error', error: msg, taskFinishedAt: Date.now() });
            setError(msg);
            logBus.error(`生成失败: ${msg}`, src);
            reject(new Error(msg));
          } else {
            update({ status: 'polling', progress: `${pct}%` });
          }
        } catch (e: any) {
          const message = String(e?.message || 'Seedance 轮询失败');
          consecutiveErrors += 1;
          const taskMissing = isSeedanceTaskMissingError(message);
          if (taskMissing || consecutiveErrors >= MAX_SEEDANCE_POLL_ERRORS) {
            stopPoll();
            const finalMessage = taskMissing ? `任务已失效：${message}` : `连续轮询失败：${message}`;
            update({ status: 'error', error: finalMessage, taskId: null, progress: '', taskFinishedAt: Date.now() });
            setError(finalMessage);
            logBus.error(finalMessage, src);
            reject(new Error(finalMessage));
            return;
          }
          console.warn(`Seedance 轮询出错(${consecutiveErrors}/${MAX_SEEDANCE_POLL_ERRORS})`, message);
        } finally {
          pollInFlight = false;
        }
      }, POLL_MS);
    });
  };

  const waitExternalVideo = (tid: string, providerId: string): Promise<string> => (
    new Promise<string>((resolve, reject) => {
      stopPoll();
      const controller = new AbortController();
      externalPollCancelRef.current = () => {
        controller.abort();
        reject(new DOMException('已停止等待视频生成', 'AbortError'));
      };
      let elapsed = 0;
      const POLL_MS = Math.max(2, pollInt) * 1000;
      const MAX = Math.max(10, maxPoll, seedanceMinPollCount(POLL_MS));
      let consecutiveErrors = 0;
      let pollInFlight = false;
      pollTimer.current = window.setInterval(async () => {
        if (pollInFlight) return;
        pollInFlight = true;
        elapsed += 1;
        if (elapsed > MAX) {
          externalPollCancelRef.current = null;
          stopPoll();
          const msg = '扩展平台视频轮询超时';
          update({ status: 'error', error: msg, taskFinishedAt: Date.now() });
          reject(new Error(msg));
          return;
        }
        try {
          const r = await queryExternalVideo({ taskId: tid, providerId, timeoutMs: 30000, signal: controller.signal });
          if (controller.signal.aborted) return;
          const nextUrl = r.videoUrls?.[0] || '';
          if (nextUrl) {
            externalPollCancelRef.current = null;
            stopPoll();
            update({
              status: 'success',
              videoUrl: nextUrl,
              videoUrls: [nextUrl],
              remoteVideoUrls: Array.isArray(r.remoteVideoUrls) ? r.remoteVideoUrls.slice(0, 1) : r.remoteVideoUrls,
              lastFrameUrl: r.lastFrameUrl || null,
              taskId: tid,
              progress: '100%',
              taskFinishedAt: Date.now(),
            });
            resolve(nextUrl);
            return;
          }
          consecutiveErrors = 0;
          const statusText = String(r.status || r.code || 'processing');
          const rawProgress = r.progress || (r.raw as any)?.progress_text || (r.raw as any)?.data?.progress_text || (r.raw as any)?.progress;
          const pct = rawProgress
            ? String(rawProgress).replace(/%?$/, '%')
            : `${Math.min(95, Math.round(15 + (elapsed * 80) / MAX))}%`;
          update({ status: 'polling', progress: pct });
          if (elapsed % 3 === 0) {
            logBus.debug(`扩展平台轮询 [${elapsed}/${MAX}] status=${statusText} progress=${pct}`, src);
          }
        } catch (e: any) {
          if (controller.signal.aborted) return;
          consecutiveErrors += 1;
          const message = String(e?.message || '扩展平台视频轮询失败');
          if (consecutiveErrors >= MAX_SEEDANCE_POLL_ERRORS) {
            externalPollCancelRef.current = null;
            stopPoll();
            const finalMessage = `连续轮询失败：${message}`;
            update({ status: 'error', error: finalMessage, taskFinishedAt: Date.now() });
            reject(new Error(finalMessage));
            return;
          }
          console.warn(`扩展平台轮询出错(${consecutiveErrors}/${MAX_SEEDANCE_POLL_ERRORS})`, message);
        } finally {
          pollInFlight = false;
        }
      }, POLL_MS);
    })
  );

  useEffect(() => {
    const browserTicket = readVideoSubmission(submissionKey);
    const ticket = browserTicket && (
      browserTicket.startedAt > taskStartedAt
      || (browserTicket.startedAt === taskStartedAt && (!externalSubmission || browserTicket.id === externalSubmission.id))
    )
      ? browserTicket
      : externalSubmission;
    if (!ticket || ticket.startedAt < taskStartedAt) return;
    if (ticket.stopped) {
      if (ticket.startedAt === taskStartedAt && (status === 'submitting' || status === 'polling')) {
        update({ status: 'idle', taskId: null, progress: '', externalVideoSubmission: null });
      }
      return;
    }
    if (ticket.startedAt === taskStartedAt && (status !== 'submitting' || taskId)) return;

    const controller = new AbortController();
    recoveringSubmission.current = controller;
    update({
      status: 'submitting',
      taskId: null,
      videoUrl: null,
      videoUrls: [],
      remoteVideoUrls: [],
      lastFrameUrl: null,
      error: null,
      progress: '正在确认上次提交…',
      externalVideoSubmission: ticket,
      taskStartedAt: ticket.startedAt,
      taskFinishedAt: null,
    });
    void recoverExternalVideoSubmission(ticket, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      recoveringSubmission.current = null;
      const videoUrl = result.videoUrls[0];
      if (videoUrl) {
        update({
          status: 'success',
          taskId: result.taskId || null,
          videoUrl,
          videoUrls: [videoUrl],
          remoteVideoUrls: result.remoteVideoUrls,
          lastFrameUrl: result.lastFrameUrl || null,
          progress: '100%',
          taskFinishedAt: Date.now(),
        });
        return;
      }
      logBus.info(`已恢复视频任务 taskId=${result.taskId}，继续查询…`, src);
      update({ status: 'polling', taskId: result.taskId, progress: '已恢复查询', error: null });
    }).catch((error) => {
      if (controller.signal.aborted) return;
      const message = error instanceof Error ? error.message : UNKNOWN_VIDEO_SUBMISSION;
      update({ status: 'error', error: message, progress: '', taskFinishedAt: Date.now() });
      setError(message);
    }).finally(() => {
      if (recoveringSubmission.current === controller) recoveringSubmission.current = null;
    });
    return () => {
      controller.abort();
      if (recoveringSubmission.current === controller) recoveringSubmission.current = null;
    };
  }, [submissionKey, update]);

  useEffect(() => {
    if (status === 'submitting' && !taskId) {
      if (activeSubmitRef.current || recoveringSubmission.current) return;
      update({ status: 'error', error: UNKNOWN_VIDEO_SUBMISSION, progress: '', taskFinishedAt: Date.now() });
      setError(UNKNOWN_VIDEO_SUBMISSION);
      return;
    }
    if (status !== 'polling' || !taskId || pollTimer.current || recoveringSubmission.current) return;
    const latestTicket = readVideoSubmission(submissionKey);
    if (latestTicket?.stopped && latestTicket.startedAt === taskStartedAt) return;

    const expectsExternalProvider = ['xixiapi', 'ctyun', 'ecloud', 'aistarslab', 'openai-compatible']
      .includes(d.providerSource || providerSelection.provider?.protocol || '');
    const externalProviderId = (externalSubmission?.startedAt === taskStartedAt ? externalSubmission.providerId : '')
      || (expectsExternalProvider ? d.providerId || providerSelection.provider?.id : '');
    if (expectsExternalProvider && !externalProviderId) return;
    const resumeKey = `${taskId}:${externalProviderId || 'seedance'}`;
    if (resumedPollingKey.current === resumeKey) return;
    resumedPollingKey.current = resumeKey;

    if (externalProviderId) {
      void waitExternalVideo(taskId, externalProviderId).catch(() => {});
    } else {
      void startPolling(taskId).catch(() => {});
    }
  }, [status, taskId, taskStartedAt, submissionKey, externalSubmission, d.providerSource, d.providerId, providerSelection.provider]);

  const handleGenerate = async (options: { confirm?: boolean } = {}) => {
    setError(null);
    const frameRoles = activeFrameMode === 'firstlast'
      ? ['first_frame', 'last_frame']
      : activeFrameMode === 'first' ? ['first_frame'] : [];
    const wrongFrame = frameRoles.find((role, index) => {
      const expected = assetReferencePlan.find((item) => item?.providerRole === role);
      const actual = orderedImages[index];
      if (!expected) return false;
      if (!actual) return true;
      return expected.materialOrderKey
        ? materialOrderKey(actual) !== expected.materialOrderKey
        : actual.sourceNodeId !== expected.sourceNodeId;
    });
    if (wrongFrame) {
      const message = `${wrongFrame === 'first_frame' ? '首帧' : '尾帧'}与已绑定的素材不一致，请核对素材连线和顺序。`;
      setError(message);
      logBus.error(message, src);
      return;
    }
    const {
      prompt: upstreamPrompt,
      imageUrls: initialImageUrls,
      videoUrls: initialVideoUrls,
      audioUrls: collectedAudioUrls,
    } = collectUpstream();
    if (!upstreamPrompt && referenceSync.unresolvedToken) {
      const message = `无法确认 ${referenceSync.unresolvedToken} 对应的素材，请在编辑器里重新绑定这一项。`;
      setError(message);
      logBus.error(message, src);
      return;
    }
    const localReferences = upstreamPrompt ? undefined : referenceSync.patch;
    const mediaLimit = isSeedance25 ? 10 : 3;
    // @提及只决定「哪些音频优先入选」，不改变顺序：发送顺序与素材预览顺序（统一角标 @audio3…）一致。
    const audioMentionMaterials = orderSelectionByMaterials(
      selectMentionedMaterials(mentionMaterials, localReferences?.promptMentions ?? promptMentions, mediaLimit, ['audio']),
      mentionMaterials,
    );
    const audioMentionUrls = audioMentionMaterials.map((material) => materialUrl(material)).filter(Boolean);
    const initialAudioUrls = [...audioMentionUrls, ...collectedAudioUrls.filter((url) => !audioMentionUrls.includes(url))].slice(0, mediaLimit);
    const finalPrompt = (upstreamPrompt || (localReferences?.prompt ?? localPrompt)).trim();
    if (!finalPrompt) {
      setError('未连接 text 节点也未填写 prompt');
      logBus.error('生成中止: 缺少 prompt', src);
      return;
    }
    if (isCtyunNode && (!isExternalSelected || !providerSelection.provider)) {
      const msg = '请选择已启用的天翼云 Seedance 或 AIStarsLab 平台。';
      setError(msg);
      logBus.error(msg, src);
      return;
    }
    if (isCtyunNode && isCtyunSelected && !ctyunKeyConfigured) {
      const msg = '请先在 API 设置中填写天翼云 AI 网关 API Key。';
      setError(msg);
      logBus.error(msg, src);
      return;
    }
    if (isEcloudSelected && !ecloudKeyConfigured) {
      const msg = '请先在 API 设置中填写移动云 Seedance API Key。';
      setError(msg);
      logBus.error(msg, src);
      return;
    }
    const isFrameTask = isSeedance25
      && initialImageUrls.length > 0
      && (activeFrameMode === 'first' || activeFrameMode === 'firstlast');
    const isVideoEditTask = isSeedance25
      && initialVideoUrls.length > 0
      && /(编辑视频|片段重拍|重拍|重新生成|改拍|增加|加上|删除|去掉|修改|替换|改成)/.test(finalPrompt);
    const isVideoExtendTask = isSeedance25
      && initialVideoUrls.length > 0
      && /(向前延长|向后延长|延续|续写)/.test(finalPrompt);
    const normalizedRatio = !isSeedance25 || SD25_RATIO_OPTIONS.includes(ratio) ? ratio : 'adaptive';
    const normalizedDuration = isEcloudSelected
      ? normalizeEcloudDuration(duration)
      : (!isSeedance25 || duration === -1 || (duration >= 4 && duration <= 30) ? duration : -1);
    const requestResolution = resolutionOptions.includes(resolution) ? resolution : resolutionOptions[0];
    const requestRatio = isFrameTask || isVideoEditTask || isVideoExtendTask ? 'adaptive' : normalizedRatio;
    const requestDuration = isVideoEditTask ? -1 : normalizedDuration;
    if (requestRatio !== ratio || requestDuration !== duration || requestResolution !== resolution) {
      update({ ratio: requestRatio, duration: requestDuration, resolution: requestResolution });
      logBus.warn(
        `${nodeLabel} 已按模型限制自动调整：ratio=${requestRatio}, duration=${requestDuration}, resolution=${requestResolution}`,
        src,
      );
    }
    if (options.confirm) {
      const selectedModel = isExternalSelected && providerSelection.provider
        ? (isCtyunSelected && isCtyunNode
            ? model
            : `${providerSelection.provider.label || providerSelection.provider.id} / ${externalProviderModel || '未选模型'}`)
        : model;
      const ok = window.confirm([
        '确定提交吗？',
        '',
        `模型：${selectedModel}`,
        `时长：${requestDuration === -1 ? '自动' : `${requestDuration}s`}`,
        `比例：${requestRatio}`,
        `分辨率：${requestResolution}`,
        '',
        '模型和时长对吗？',
        '提示词需要再检查一遍吗？',
        '',
        finalPrompt.slice(0, 220),
      ].join('\n'));
      if (!ok) {
        logBus.warn(`用户取消 ${nodeLabel} 提交`, src);
      return;
    }
    if (xixiapiSeedanceNoVideo && initialImageUrls.length < 1) {
      const msg = `${externalProviderModel} 建议连接或拖入 1 张参考图；没有参考图时可能被 xixiapi 上游拒绝。`;
      setError(msg);
      logBus.warn(msg, src);
    }
    }
    taskCompletionSound.primeAudio();
    const startedAt = Date.now();
    const runVersion = externalRunVersion.current;
    activeSubmitRef.current = startedAt;
    writeVideoSubmission(submissionKey, null);
    update({
      ...(referenceSync.changed && localReferences),
      status: 'submitting',
      error: null,
      videoUrl: null,
      videoUrls: [],
      lastFrameUrl: null,
      taskId: null,
      progress: '准备中',
      externalVideoSubmission: null,
      taskStartedAt: startedAt,
      taskFinishedAt: null,
    });

    let imageUrls = initialImageUrls;
    let videoUrls = initialVideoUrls;
    let audioUrls = initialAudioUrls;
    let uploadedBindings = new Map<string, XixiReferenceBinding>();

    if (isExternalSelected && providerSelection.provider && isXixiapiSelected) {
      const pendingUploadCount = xixiUploadableMaterials.filter((material) => needsXixiReferenceUpload(material, xixiProviderId)).length;
      if (pendingUploadCount > 0) {
        update({ progress: `正在上传参考素材 ${pendingUploadCount} 个` });
        logBus.info(`xixiapi 自动上传参考素材：${pendingUploadCount} 个`, src);
      }
      setXixiUploading(true);
      try {
        uploadedBindings = await uploadXixiReferencesForMaterials(xixiUploadableMaterials, xixiProviderId);
      } catch (e: any) {
        if (runVersion !== externalRunVersion.current) return;
        const msg = e?.message || 'xixiapi 参考素材自动上传失败';
        update({ status: 'error', error: msg, progress: '', taskFinishedAt: Date.now() });
        setError(msg);
        activeSubmitRef.current = null;
        return;
      } finally {
        setXixiUploading(false);
      }
      if (runVersion !== externalRunVersion.current) return;
      const collectedAfterUpload = collectUpstream(uploadedBindings);
      imageUrls = collectedAfterUpload.imageUrls;
      videoUrls = xixiapiSeedanceNoVideo ? [] : collectedAfterUpload.videoUrls;
      const audioMentionSubmitUrls = audioMentionMaterials
        .map((material) => submitUrlForMaterialWithBindings(material, true, xixiProviderId, uploadedBindings))
        .filter(Boolean);
      audioUrls = [
        ...audioMentionSubmitUrls,
        ...collectedAfterUpload.audioUrls.filter((url) => !audioMentionSubmitUrls.includes(url)),
      ].slice(0, mediaLimit);
      update({ progress: '参考素材已就绪，正在提交' });
    }

    const buildSeedanceRequest = (selectedModel: string) => {
      let firstFrame: string | undefined;
      let lastFrame: string | undefined;
      let refImages: string[] = [];
      if (activeFrameMode === 'first' && imageUrls.length >= 1) {
        firstFrame = imageUrls[0];
        refImages = imageUrls.slice(1);
      } else if (activeFrameMode === 'firstlast' && imageUrls.length >= 1) {
        firstFrame = imageUrls[0];
        if (imageUrls.length >= 2) lastFrame = imageUrls[1];
        refImages = imageUrls.slice(2);
      } else {
        refImages = imageUrls;
      }

      const payload: SeedanceSubmitRequest = {
        nodeId: id,
        model: selectedModel,
        prompt: finalPrompt,
        duration: requestDuration,
        ratio: requestRatio,
        resolution: requestResolution,
        output_format: outputFormat,
        generate_audio: generateAudio,
        return_last_frame: returnLastFrame,
        watermark,
        web_search: webSearch,
        omni_reference_task_type: d.omniReferenceTaskType === 'extend'
          ? 'extend'
          : (d.omniReferenceTaskType === 'edit' || isVideoEditTask)
            ? 'edit'
            : (isVideoExtendTask ? 'extend' : undefined),
      };
      if (firstFrame) payload.firstFrame = firstFrame;
      if (lastFrame) payload.lastFrame = lastFrame;
      if (refImages.length) payload.refImages = refImages;
      if (videoUrls.length) payload.videos = videoUrls;
      if (audioUrls.length) payload.audios = audioUrls;
      return { payload, firstFrame, lastFrame, refImages };
    };

    try {
      if (isExternalSelected && providerSelection.provider) {
        const providerModel = isCtyunSelected ? (isCtyunNode ? model : externalProviderModel) : externalProviderModel;
        logBus.info(
          `扩展平台 ${nodeLabel} 提交: ${providerSelection.provider.label || providerSelection.provider.id} · ${providerModel} · 图${imageUrls.length}/视${videoUrls.length}/音${audioUrls.length}`,
          src,
        );
        if (isVolcengineSelected) {
          const { payload } = buildSeedanceRequest(providerModel);
          const r = await submitSeedance(payload);
          update({ status: 'polling', taskId: r.taskId, lastPrompt: finalPrompt, progress: '15%', taskStartedAt: startedAt });
          logBus.info(`火山异步任务已提交 taskId=${r.taskId}, 进入轮询…`, src);
          await startPolling(r.taskId);
          return;
        }
        let externalImages: Array<{ url: string; role: string }> = imageUrls.map((url) => ({ url, role: 'reference_image' }));
        if (isCtyunSelected && activeFrameMode === 'first' && imageUrls.length >= 1) {
          externalImages = [
            { url: imageUrls[0], role: 'first_frame' },
            ...imageUrls.slice(1).map((url) => ({ url, role: 'reference_image' })),
          ];
        } else if (isCtyunSelected && activeFrameMode === 'firstlast' && imageUrls.length >= 1) {
          externalImages = [
            { url: imageUrls[0], role: 'first_frame' },
            ...(imageUrls[1] ? [{ url: imageUrls[1], role: 'last_frame' }] : []),
            ...imageUrls.slice(2).map((url) => ({ url, role: 'reference_image' })),
          ];
        }
        const externalVideoPayload = {
          providerId: providerSelection.provider.id,
          providerModel,
          model: providerModel,
          prompt: finalPrompt,
          aspect_ratio: requestRatio,
          ratio: requestRatio,
          duration: requestDuration,
          resolution: requestResolution,
          images: externalImages,
          videos: videoUrls.map((url) => ({ url, role: 'reference_video' })),
          audios: audioUrls.map((url) => ({ url, role: 'reference_audio' })),
          providerParams: isJimengCliSelected
            ? {
                ...(d?.providerParams || {}),
                frameMode: activeFrameMode,
                omni_reference_task_type: d.omniReferenceTaskType || (isVideoExtendTask ? 'extend' : isVideoEditTask ? 'edit' : undefined),
              }
            : {
                ...(d?.providerParams || {}),
                generate_audio: generateAudio,
                return_last_frame: returnLastFrame,
                watermark,
                web_search: (isCtyunSelected || isEcloudSelected) ? false : webSearch,
                output_format: outputFormat,
                frameMode: activeFrameMode,
                omni_reference_task_type: d.omniReferenceTaskType || (isVideoExtendTask ? 'extend' : isVideoEditTask ? 'edit' : undefined),
              },
        };
        if (isXixiapiSelected || isCtyunSelected || isEcloudSelected || isAistarslabSelected || providerSelection.provider.protocol === 'openai-compatible') {
          const ticket = createVideoSubmission(submissionKey, providerSelection.provider.id, startedAt);
          writeVideoSubmission(submissionKey, ticket);
          update({ externalVideoSubmission: ticket, lastPrompt: finalPrompt, progress: '正在等待平台回执…' });
          let submitted;
          try {
            submitted = await submitExternalVideo(externalVideoPayload, ticket.id);
          } catch (error) {
            if (runVersion !== externalRunVersion.current) return;
            if (!(error instanceof TypeError || error instanceof SyntaxError)) throw error;
            const controller = new AbortController();
            recoveringSubmission.current = controller;
            update({ progress: '正在确认提交结果…' });
            try {
              submitted = await recoverExternalVideoSubmission(ticket, controller.signal);
            } finally {
              if (recoveringSubmission.current === controller) recoveringSubmission.current = null;
            }
          }
          if (runVersion !== externalRunVersion.current) return;
          const submittedVideoUrl = submitted.videoUrls?.[0] || '';
          if (submittedVideoUrl) {
            update({
              status: 'success',
              videoUrl: submittedVideoUrl,
              videoUrls: [submittedVideoUrl],
              remoteVideoUrls: Array.isArray(submitted.remoteVideoUrls) ? submitted.remoteVideoUrls.slice(0, 1) : submitted.remoteVideoUrls,
              lastFrameUrl: submitted.lastFrameUrl || null,
              taskId: submitted.taskId || null,
              lastPrompt: finalPrompt,
              progress: '100%',
              taskFinishedAt: Date.now(),
            });
            logBus.success(`扩展平台 ${nodeLabel} 完成 → ${submittedVideoUrl}`, src);
            taskCompletionSound.notifyComplete(id, 'seedance');
            return;
          }
          if (!submitted.taskId) throw new Error('扩展平台没有返回任务号。');
          update({ status: 'polling', taskId: submitted.taskId, lastPrompt: finalPrompt, progress: '15%', taskStartedAt: startedAt });
          logBus.info(`${providerSelection.provider.label || providerSelection.provider.id}异步任务已提交 taskId=${submitted.taskId}, 进入轮询…`, src);
          const completedUrl = await waitExternalVideo(submitted.taskId, providerSelection.provider.id);
          logBus.success(`扩展平台 ${nodeLabel} 完成 → ${completedUrl}`, src);
          taskCompletionSound.notifyComplete(id, 'seedance');
          return;
        }
        const r = await generateExternalVideo(externalVideoPayload);
        const nextVideoUrl = r.videoUrls[0];
        if (!nextVideoUrl) throw new Error('扩展平台没有返回视频。');
        update({
          status: 'success',
          videoUrl: nextVideoUrl,
          videoUrls: [nextVideoUrl],
          remoteVideoUrls: Array.isArray(r.remoteVideoUrls) ? r.remoteVideoUrls.slice(0, 1) : r.remoteVideoUrls,
          taskId: r.taskId || null,
          lastPrompt: finalPrompt,
          progress: '100%',
          taskFinishedAt: Date.now(),
        });
        logBus.success(`扩展平台 ${nodeLabel} 完成 → ${nextVideoUrl}`, src);
        taskCompletionSound.notifyComplete(id, 'seedance');
        return;
      }

      const { payload, firstFrame, lastFrame, refImages } = buildSeedanceRequest(model);

      logBus.info(
          `提交 ${nodeLabel}: model=${model} ${requestDuration}s ${requestRatio} ${requestResolution} ${outputFormat} ` +
          `audio=${generateAudio} retLast=${returnLastFrame} ` +
          `frame=${activeFrameMode} refs=${refImages.length}` +
          (firstFrame ? ' +first' : '') +
          (lastFrame ? ' +last' : '') +
          (videoUrls.length ? ` +${videoUrls.length}video` : '') +
          (audioUrls.length ? ` +${audioUrls.length}audio` : '') +
          ` prompt="${finalPrompt.slice(0, 30)}…"`,
        src,
      );

      const r = await submitSeedance(payload);
      update({ status: 'polling', taskId: r.taskId, lastPrompt: finalPrompt, progress: '15%', taskStartedAt: startedAt });
      logBus.info(`异步任务已提交 taskId=${r.taskId}, 进入轮询…`, src);
      // v1.2.9.11: await 让 useRunTrigger 等到任务真正完成才 markDone，循环器才能拿到 videoUrl
      await startPolling(r.taskId);
    } catch (e: any) {
      const msg = e?.message || '提交失败';
      if (e?.name === 'AbortError') return;
      setError(msg);
      update({ status: 'error', error: msg, taskFinishedAt: Date.now() });
      logBus.error(`提交失败: ${msg}`, src);
    } finally {
      if (activeSubmitRef.current === startedAt) activeSubmitRef.current = null;
    }
  };

  const handleStop = () => {
    activeSubmitRef.current = null;
    recoveringSubmission.current?.abort();
    const ticket = readVideoSubmission(submissionKey) || externalSubmission;
    if (ticket) writeVideoSubmission(submissionKey, { ...ticket, stopped: true });
    stopPoll();
    update({ status: 'idle', taskId: null, progress: '', externalVideoSubmission: null, taskFinishedAt: Date.now() });
    logBus.warn('用户主动停止', src);
  };

  // 批量运行接入
  useRunTrigger(id, async () => {
    if (status === 'submitting' || status === 'polling') return;
    await handleGenerate();
  }, 'seedance');

  // === 跨节点拖拽: source (输出视频可拖出) ===
  const startDrag = useDragMaterialStore((s) => s.start);
  const beginMaterialDrag = (e: React.MouseEvent, payload: MaterialPayload) => {
    if (e.button !== 0 || !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    e.stopPropagation();
    startDrag(payload, e.clientX, e.clientY);
  };

  // === 跨节点拖拽: target (接收 image/video/audio/text) ===
  const handleDrop = (payload: MaterialPayload) => {
    if (payload.kind === 'image' && payload.url) {
      const cur = Array.isArray(d?.localRefImages) ? d.localRefImages : [];
      if (cur.indexOf(payload.url) !== -1) return;
      update({ localRefImages: [...cur, payload.url] });
    } else if (payload.kind === 'video' && payload.url) {
      const cur = Array.isArray(d?.localRefVideos) ? d.localRefVideos : [];
      if (cur.indexOf(payload.url) !== -1) return;
      update({ localRefVideos: [...cur, payload.url] });
    } else if (payload.kind === 'audio' && payload.url) {
      const cur = Array.isArray(d?.localRefAudios) ? d.localRefAudios : [];
      if (cur.indexOf(payload.url) !== -1) return;
      update({ localRefAudios: [...cur, payload.url] });
    } else if (payload.kind === 'text' && typeof payload.text === 'string') {
      update({ prompt: payload.text });
    }
  };
  const { dropProps, isAccepting } = useMaterialDropTarget({
    id,
    accepts: ['image', 'video', 'audio', 'text'],
    onDrop: handleDrop,
  });

  const nodeSize = computeNodeSizeFromRatio(/^\d+:\d+$/.test(ratio) ? ratio : '16:9');
  const maxReferenceImages = isSeedance25 && !isJimengCliSelected ? 30 : 9;
  const maxReferenceMedia = isSeedance25 && !isJimengCliSelected ? 10 : 3;
  const refsCount = orderedImages.length + localRefImages.length;
  const videoRefsCount = orderedVideos.length + localRefVideos.length;
  const audioRefsCount = orderedAudios.length + localRefAudios.length;
  const videoAccent = themeTokens.portVideo || themeTokens.accent;
  const nodeCardStyle: CSSProperties = {
    width: nodeSize.width,
    height: nodeSize.height,
    background: themeTokens.nodeBg,
    border: 'none',
    borderRadius: themeTokens.radiusNode,
    color: themeTokens.textMain,
    boxShadow: isAccepting
      ? `0 0 0 2px color-mix(in srgb, ${themeTokens.success} 42%, transparent)`
      : selected
        ? `0 0 0 2px color-mix(in srgb, ${themeTokens.borderStrong} 32%, transparent)`
        : 'none',
  };
  const handleStyle: CSSProperties = {
    background: videoAccent,
    border: `2px solid ${themeTokens.panelBgElevated}`,
    boxShadow: `0 0 0 4px color-mix(in srgb, ${videoAccent} 18%, transparent), 0 0 12px color-mix(in srgb, ${videoAccent} 36%, transparent)`,
  };
  const titleInputStyle: CSSProperties = {
    background: themeTokens.panelBgMuted,
    color: themeTokens.textMain,
    boxShadow: `inset 0 0 0 1px ${themeTokens.border}`,
  };
  const emptyStateStyle: CSSProperties = {
    width: nodeSize.width,
    height: nodeSize.height,
    color: themeTokens.textMuted,
    background: `linear-gradient(180deg, color-mix(in srgb, ${themeTokens.nodeBg} 88%, ${videoAccent} 12%), ${themeTokens.nodeBg})`,
  };
  const emptyIconStyle: CSSProperties = {
    color: videoAccent,
    background: `color-mix(in srgb, ${videoAccent} 14%, transparent)`,
    borderRadius: '10px',
  };
  const emptyTitleStyle: CSSProperties = { color: themeTokens.textMain };
  const emptyHintStyle: CSSProperties = { color: themeTokens.textDim };

  return (
    <div
      {...dropProps}
      ref={rootRef}
      onPointerDownCapture={(event) => {
        if (event.button !== 0 || hasMultipleSelection || showPromptEditor || !event.currentTarget.contains(event.target as Node)) return;
        clearPromptContextMenuSelection(id);
        clearBoxSelectionEditorSuppression();
        setEditorDismissed(false);
        setEditorActivationTick((value) => value + 1);
      }}
      className="t8-libtv-node-card relative transition-all"
      style={nodeCardStyle}
    >
      <Handle type="target" position={Position.Left} style={handleStyle} />
      <Handle type="source" position={Position.Right} style={handleStyle} />

      <div className="t8-libtv-node-title nodrag nopan" style={{ color: themeTokens.textMuted }}>
        <Film size={13} className="shrink-0" />
        {titleEditing ? (
          <input
            autoFocus
            value={titleDraft}
            onChange={(event) => setTitleDraft(event.target.value)}
            onBlur={saveTitle}
            onKeyDown={(event) => {
              if (event.key === 'Enter') saveTitle();
              if (event.key === 'Escape') {
                setTitleDraft(displayTitle);
                setTitleEditing(false);
              }
            }}
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            className="h-[18px] min-w-0 flex-1 rounded bg-black/70 px-1.5 text-[12px] text-white outline-none ring-1 ring-white/20"
            style={titleInputStyle}
          />
        ) : (
          <button
            type="button"
            onDoubleClick={(event) => {
              event.stopPropagation();
              setTitleDraft(displayTitle);
              setTitleEditing(true);
            }}
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            className="min-w-0 truncate text-left text-[#919191] hover:text-white"
            style={{ color: themeTokens.textMuted }}
            title="双击编辑标题"
          >
            {displayTitle}
          </button>
        )}
      </div>

      {videoUrl ? (
        <div
          className="flex h-full w-full flex-col items-center justify-center gap-2.5 overflow-hidden rounded-[inherit] px-6 text-center"
          style={{
            width: nodeSize.width,
            height: nodeSize.height,
            color: themeTokens.textDim,
            background: `linear-gradient(180deg, color-mix(in srgb, ${themeTokens.nodeBg} 84%, ${videoAccent} 16%), color-mix(in srgb, ${themeTokens.nodeBg} 93%, #000 7%))`,
          }}
        >
          <span
            className="flex h-10 w-10 items-center justify-center"
            style={{ background: `color-mix(in srgb, ${themeTokens.success} 16%, transparent)`, borderRadius: 10, color: themeTokens.success }}
          >
            <Check size={24} />
          </span>
          <div className="min-w-0">
            <div className="text-[12px] font-semibold" style={{ color: themeTokens.textMain }}>已生成视频</div>
            <div className="mt-1 max-w-full truncate text-[11px]" style={{ color: themeTokens.textDim }} title={videoUrl}>{videoUrl.split('/').pop() || '生成视频'}</div>
          </div>
          <div
            className="mt-1 rounded-full px-2.5 py-1 text-[10px] font-semibold"
            style={{
              border: `1px solid color-mix(in srgb, ${themeTokens.success} 32%, transparent)`,
              background: `color-mix(in srgb, ${themeTokens.success} 12%, transparent)`,
              color: themeTokens.success,
            }}
          >
            请在「输出素材节点」查看 / 播放 / 截图
          </div>
        </div>
      ) : isBusy ? (
        <div
          className="relative h-full w-full overflow-hidden rounded-[inherit]"
          style={{ width: nodeSize.width, height: nodeSize.height, backgroundColor: orbBackground }}
        >
          <iframe
            src={liquidOrbUrl}
            title={`${nodeLabel}生成中`}
            allow="webgpu"
            className="pointer-events-none h-full w-full border-0"
          />
          <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center px-4">
            <div className="rounded-full border border-white/18 bg-black/68 px-3 py-1 text-[11px] font-semibold text-cyan-100 shadow-[0_0_24px_rgba(190,240,255,0.22)] backdrop-blur">
              生成中 {progress || '0%'} · 已用时 {taskElapsedLabel || '0:00'}
            </div>
          </div>
        </div>
      ) : (
        <div
          className="flex h-full w-full flex-col items-center justify-center gap-2.5 overflow-hidden rounded-[inherit] px-6 text-center text-[#919191]"
          style={emptyStateStyle}
        >
          <span className="flex h-10 w-10 items-center justify-center text-[#919191]" style={emptyIconStyle}>
            <Film size={24} />
          </span>
          <div>
            <div className="text-[12px] font-semibold text-[#cfcfcf]" style={emptyTitleStyle}>待确认后生成</div>
            <div className="mt-1 text-[11px] text-[#919191]" style={emptyHintStyle}>点击节点编辑视频</div>
          </div>
        </div>
      )}

      {showPromptEditor && editorPosition && typeof document !== 'undefined' && createPortal(
        <div
          data-canvas-floating-ui="seedance-editor"
          data-prompt-owner={id}
          onPointerDownCapture={markPromptInteraction}
          onContextMenuCapture={markPromptInteraction}
          className="t8-seedance-editor t8-seedance-editor-pop nodrag nopan nowheel fixed z-[10020] w-[760px] rounded-2xl border border-[var(--t8-border)] bg-[var(--t8-bg-node)] p-4 text-[var(--t8-text-main)] shadow-[var(--t8-node-shadow)]"
          style={{
            left: editorPosition.left,
            top: editorPosition.top,
            backgroundColor: themeTokens.nodeBg,
            borderColor: themeTokens.border,
            color: themeTokens.textMain,
          }}
          onMouseDown={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
          onWheel={(event) => event.stopPropagation()}
        >
      <div className="flex flex-col gap-2" onMouseDown={(e) => e.stopPropagation()}>
        {savedExternalMissing && (
          <div className="order-[65] rounded border border-amber-400/30 bg-amber-500/10 px-2 py-1 text-[10px] text-amber-100/90">
            当前画布记录的扩展平台未启用或不存在，已临时回到默认来源。
          </div>
        )}

        {isSeedance25 && !isVolcengineSelected && !isXixiapiSelected && !isAistarslabSelected && (
            <div className="order-[60] rounded border border-amber-400/30 bg-amber-500/10 px-2 py-1.5 text-[10px] leading-relaxed text-amber-100/90">
            要直连 Doubao Seedance 2.5，请先在 API 设置中启用“火山方舟”，填写 Ark API Key，并开通模型。
          </div>
        )}

        {isCtyunNode && !ctyunKeyConfigured && (
          <div className="order-[60] rounded border border-amber-400/30 bg-amber-500/10 px-2 py-1.5 text-[10px] leading-relaxed text-amber-100/90">
            请先在 API 设置中填写“天翼云 Seedance”的 AI 网关 API Key；模型还需要完成 BCP 受理和后台加白。
          </div>
        )}

        <div className="order-[70] flex min-w-0 items-center gap-1 overflow-hidden pt-0.5">
          {isVideoGenNode && (
            <select
              value={seedanceVersion}
              disabled={isBusy}
              onChange={(e) => {
                const nextVersion = e.target.value as SeedanceVersion;
                if (nextVersion === seedanceVersion) return;
                // 各版本的模型、来源与参数范围不同，切换时重置参数和旧任务状态。
                resumedPollingKey.current = '';
                writeVideoSubmission(submissionKey, null);
                setError(null);
                updateSource({
                  seedanceVersion: nextVersion,
                  ...SEEDANCE_VERSION_DEFAULTS[nextVersion],
                  outputFormat: 'mp4',
                  frameMode: 'multiframe',
                  omniReferenceTaskType: undefined,
                  status: 'idle',
                  taskId: null,
                  externalVideoSubmission: null,
                  progress: '',
                  error: null,
                  videoUrl: null,
                  videoUrls: [],
                  lastFrameUrl: null,
                  taskStartedAt: null,
                  taskFinishedAt: null,
                });
              }}
              title="版本"
              aria-label="版本"
              className="h-7 w-[76px] shrink-0 rounded-full border border-white/10 bg-white/5 px-2 text-[11px] font-semibold text-white outline-none focus:border-white/30 disabled:opacity-60"
            >
              {SEEDANCE_VERSION_OPTIONS.map((option) => (
                <option key={option.value} value={option.value} className="bg-zinc-900">{option.label}</option>
              ))}
            </select>
          )}
          {videoAdvancedProviders.length > 0 && (
            <select
              value={isExternalSelected ? providerSelection.providerId : 'zhenzhen'}
              onChange={(e) => {
                const nextId = e.target.value;
                if (nextId === 'zhenzhen') {
                  if (isCtyunNode) return;
                  updateSource({ providerSource: 'zhenzhen', providerId: '', providerModel: '' });
                  return;
                }
                const provider = videoAdvancedProviders.find((item) => item.id === nextId);
                if (!provider) return;
                const nextModels = provider.protocol === 'xixiapi'
                  ? advancedProviderModelOptions(provider, 'video').filter((modelId) => (
                    isSeedance25 ? isXixiapiSeedanceModel(modelId) : !isXixiapiSeedance25Model(modelId)
                  ))
                  : advancedProviderModelOptions(provider, 'video');
                updateSource({
                  providerSource: provider.protocol,
                  providerId: provider.id,
                  providerModel: provider.protocol === 'xixiapi'
                    ? ((isSeedance25 ? XIXIAPI_SD25_MODEL_PREFERENCE : XIXIAPI_SD20_MODEL_PREFERENCE)
                      .find((modelId) => nextModels.includes(modelId)) || nextModels[0] || '')
                    : (nextModels[0] || ''),
                });
              }}
              title="来源"
              aria-label="来源"
              className="h-7 w-[96px] shrink-0 rounded-full border border-white/10 bg-white/5 px-2 text-[11px] font-semibold text-white outline-none focus:border-white/30"
            >
              {!isCtyunNode && <option value="zhenzhen" className="bg-zinc-900">通用 API {nodeLabel}</option>}
              {isCtyunNode && !isExternalSelected && (
                <option value="zhenzhen" disabled className="bg-zinc-900">请选择扩展平台</option>
              )}
              {videoAdvancedProviders.map((provider) => (
                <option key={provider.id} value={provider.id} className="bg-zinc-900">
                  {provider.label || provider.id}
                </option>
              ))}
            </select>
          )}
          {isExternalSelected && providerSelection.provider && !(isCtyunNode && isCtyunSelected) ? (
            <select
              value={externalProviderModel}
              onChange={(e) => updateSource({ providerModel: e.target.value })}
              title="模型"
              aria-label="模型"
              className="h-7 w-[120px] shrink-0 rounded-full border border-white/10 bg-white/5 px-2 text-[11px] text-white outline-none focus:border-white/30"
            >
              {externalModelOptions.length ? externalModelOptions.map((m) => (
                <option key={m} value={m} className="bg-zinc-900">{m}</option>
              )) : <option value="" className="bg-zinc-900">无可用模型</option>}
            </select>
          ) : (
            <select
              value={model}
              onChange={(e) => updateSource({
                model: e.target.value,
                ...(isCtyunNode ? { providerModel: e.target.value } : {}),
              })}
              title="模型"
              aria-label="模型"
              className="h-7 w-[94px] shrink-0 rounded-full border border-white/10 bg-white/5 px-2 text-[11px] text-white outline-none focus:border-white/30"
            >
              {modelOptions.map((m) => (
                <option key={m.value} value={m.value} className="bg-zinc-900">{m.label}</option>
              ))}
            </select>
          )}
          <select
            value={String(duration)}
            onChange={(e) => update({ duration: Number(e.target.value) })}
            title="时长"
            aria-label="时长"
            className="h-7 w-[50px] shrink-0 rounded-full border border-white/10 bg-white/5 px-2 text-[11px] text-white outline-none focus:border-white/30"
          >
            {durationOptions.map((s) => (
              <option key={s} value={s} className="bg-zinc-900">{s === -1 ? '自动' : `${s}s`}</option>
            ))}
          </select>
          <select
            value={ratio}
            onChange={(e) => {
              const ratio = e.target.value;
              update({ ratio });
              rememberNodeRatio('video', ratio);
            }}
            title="比例"
            aria-label="比例"
            className="h-7 w-[54px] shrink-0 rounded-full border border-white/10 bg-white/5 px-2 text-[11px] text-white outline-none focus:border-white/30"
          >
            {ratioOptions.map((r) => (
              <option key={r} value={r} className="bg-zinc-900">{r}</option>
            ))}
          </select>
          <select
            value={resolution}
            onChange={(e) => update({ resolution: e.target.value })}
            title="分辨率"
            aria-label="分辨率"
            className="h-7 w-[58px] shrink-0 rounded-full border border-white/10 bg-white/5 px-2 text-[11px] text-white outline-none focus:border-white/30"
          >
            {resolutionOptions.map((r) => (
              <option key={r} value={r} className="bg-zinc-900">{r}</option>
            ))}
          </select>
          {isSeedance25 && (
            <select
              value={outputFormat}
              onChange={(e) => update({ outputFormat: e.target.value })}
              title="输出格式"
              aria-label="输出格式"
              className="h-7 w-[52px] shrink-0 rounded-full border border-white/10 bg-white/5 px-2 text-[11px] text-white outline-none focus:border-white/30"
            >
              <option value="mp4" className="bg-zinc-900">MP4</option>
              <option value="mov" className="bg-zinc-900">MOV</option>
            </select>
          )}
          <select
            value={activeFrameMode}
            onChange={(e) => {
              const nextFrameMode = e.target.value;
              update({
                frameMode: nextFrameMode,
                ...(isSeedance25 && (nextFrameMode === 'first' || nextFrameMode === 'firstlast')
                  ? { ratio: 'adaptive' }
                  : {}),
              });
            }}
            title="参考图模式"
            aria-label="参考图模式"
            className="h-7 w-[76px] shrink-0 rounded-full border border-white/10 bg-white/5 px-2 text-[11px] text-white outline-none focus:border-white/30"
          >
            <option value="auto" className="bg-zinc-900">{FRAME_MODE_LABELS.auto}</option>
            <option value="first" className="bg-zinc-900">{FRAME_MODE_LABELS.first}</option>
            <option value="firstlast" className="bg-zinc-900">{FRAME_MODE_LABELS.firstlast}</option>
            <option value="multiframe" className="bg-zinc-900">{FRAME_MODE_LABELS.multiframe}</option>
          </select>
          {(!isExternalSelected || isVolcengineSelected || isXixiapiSelected || isCtyunSelected || isEcloudSelected) && (
            <div className="flex shrink-0 items-center gap-0.5">
              {[
                { key: 'generateAudio', label: '音', title: '生成音频', active: generateAudio, patch: { generateAudio: !generateAudio } },
                { key: 'returnLastFrame', label: '末', title: '返回末帧', active: returnLastFrame, patch: { returnLastFrame: !returnLastFrame } },
                { key: 'webSearch', label: '搜', title: 'Web Search', active: webSearch, patch: { webSearch: !webSearch } },
                { key: 'watermark', label: '水', title: '水印', active: watermark, patch: { watermark: !watermark } },
              ].filter((item) => !isCtyunNode || item.key !== 'webSearch').map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => update(item.patch)}
                  title={item.title}
                  aria-label={item.title}
                  className={`h-7 w-[26px] rounded-full border px-0 text-[10px] font-semibold ${item.active ? 'border-fuchsia-300/60 bg-fuchsia-500/20 text-fuchsia-100' : 'border-white/10 bg-white/5 text-white/45 hover:text-white/75'}`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => { void handlePromptOptimizeClick(); }}
            disabled={optLoading}
            title="提示词优化"
            aria-label="提示词优化"
            className={`ml-auto relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--t8-text-main)] transition-colors hover:bg-white/10 ${optOpen ? 'bg-white/10' : ''} ${optLoading ? 'pointer-events-none opacity-70' : ''}`}
          >
            {optLoading ? <Loader2 size={16} className="animate-spin opacity-70" /> : <NotepadText size={16} />}
            {optUnviewed && !optLoading && <span className="absolute right-0.5 top-[6px] h-2 w-2 rounded-full bg-[#05A3C5]" />}
          </button>
          {!isBusy ? (
            <button
              onClick={() => handleGenerate({ confirm: true })}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-fuchsia-100 text-fuchsia-950 shadow-lg hover:bg-white"
              title="生成视频"
              aria-label="生成视频"
            >
              <Sparkles size={15} />
            </button>
          ) : (
            <button
              onClick={handleStop}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-500/25 text-zinc-100 shadow-lg hover:bg-zinc-500/35"
              title="停止"
              aria-label="停止"
            >
              <Square size={13} />
            </button>
          )}
        </div>

        {/* 上游素材聚合预览区 (代替原「上游图像计数」, Seedance 支持四类素材全开) */}
        <MaterialPreviewSection
          className="order-[10]"
          texts={orderedTexts}
          images={orderedImages}
          videos={orderedVideos}
          audios={orderedAudios}
          order={materialOrder}
          onReorder={setMaterialOrder}
          onExcludeUpstream={handleExcludeUpstreamMaterial}
          excludedCount={excludedUpstreamCount}
          onRestoreExcluded={handleRestoreExcludedMaterials}
          selected={!!selected}
          isDark={isDark}
          groups={['image', 'video', 'audio']}
          compactReferenceGrid
          imageRowEnd={(
            <>
              {localRefImages.map((url, index) => {
                const name = `本地图片${index + 1}`;
                return (
                  <div key={url} className="w-[48px] shrink-0">
                    <div className="group/local-seedance-image relative h-[48px]">
                      <SmartImage
                        src={url}
                        alt={name}
                        data-drag-source
                        data-drag-kind="image"
                        data-drag-url={url}
                        data-drag-preview={url}
                        data-drag-node-id={id}
                        onMouseDown={(event) => beginMaterialDrag(event, { kind: 'image', url, sourceNodeId: id, previewUrl: url })}
                        className="h-full w-full cursor-grab rounded-md border border-white/10 object-cover"
                        thumbSize={160}
                      />
                      <ImageHoverPreview
                        src={url}
                        alt={name}
                        iconSize={10}
                        buttonClassName="absolute bottom-0.5 left-0.5 z-10 h-4 w-4 min-w-4 rounded-sm p-0 opacity-0 transition group-hover/local-seedance-image:opacity-100 focus:opacity-100"
                      />
                      <button
                        type="button"
                        onClick={() => update({ localRefImages: localRefImages.filter((image) => image !== url) })}
                        className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-rose-500 text-white"
                        title="移除参考图"
                        aria-label="移除参考图"
                      >
                        <X size={9} />
                      </button>
                    </div>
                    <div className="mt-0.5 truncate text-center text-[10px] leading-[14px]" title={name}>{name}</div>
                  </div>
                );
              })}
              <VideoReferenceUploadButton
                nodeId={id}
                limits={{ image: maxReferenceImages, video: xixiapiSeedanceNoVideo ? 0 : maxReferenceMedia, audio: maxReferenceMedia }}
                upstreamUrls={{
                  image: orderedImages.map(({ url }) => url),
                  video: orderedVideos.map(({ url }) => url),
                  audio: orderedAudios.map(({ url }) => url),
                }}
                onError={setError}
              />
              <VideoImageResourcePicker
                nodeId={id}
                existingUrls={[...orderedImages.map(({ url }) => url), ...localRefImages]}
                maxImages={maxReferenceImages}
                addImages={(urls) => update({ localRefImages: [...localRefImages, ...urls] })}
              />
            </>
          )}
          audioPlayable
          title={`上游素材 · 图 ${refsCount} / 视 ${videoRefsCount} / 音 ${audioRefsCount}`}
        />

        {/* 本地拖入参考素材 */}
        {(localRefVideos.length + localRefAudios.length) > 0 && (
          <div className="order-[20] rounded border border-emerald-400/30 bg-emerald-500/5 p-1.5 space-y-1">
            <div className="text-[10px] text-emerald-200/80">
              节点参考素材 · 视{localRefVideos.length} 音{localRefAudios.length}
            </div>
            {localRefVideos.length > 0 && (
              <div className="space-y-1">
                {localRefVideos.map((u, i) => (
                  <div key={`v${i}`} className="flex items-center gap-1">
                    <LoopingVideo
                      src={u}
                      data-drag-source
                      data-drag-kind="video"
                      data-drag-url={u}
                      data-drag-preview={u}
                      data-drag-node-id={id}
                      onMouseDown={(e) => beginMaterialDrag(e, { kind: 'video', url: u, sourceNodeId: id, previewUrl: u })}
                      className="w-12 h-8 object-cover rounded border border-white/10 cursor-grab"
                    />
                    <span className="flex-1 truncate text-[10px] text-white/50">{u.split('/').pop()}</span>
                    <button
                      onClick={() => update({ localRefVideos: localRefVideos.filter((x) => x !== u) })}
                      className="text-rose-300/60 hover:text-rose-200"
                    >
                      <X size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {localRefAudios.length > 0 && (
              <div className="space-y-1">
                {localRefAudios.map((u, i) => (
                  <div key={`a${i}`} className="flex items-center gap-1">
                    <span
                      data-drag-source
                      data-drag-kind="audio"
                      data-drag-url={u}
                      data-drag-node-id={id}
                      onMouseDown={(e) => beginMaterialDrag(e, { kind: 'audio', url: u, sourceNodeId: id, previewUrl: u })}
                      className="text-[14px] cursor-grab"
                      title="按住 Ctrl 拖拽"
                    >♪</span>
                    <span className="flex-1 truncate text-[10px] text-white/50">{u.split('/').pop()}</span>
                    <button
                      onClick={() => update({ localRefAudios: localRefAudios.filter((x) => x !== u) })}
                      className="text-rose-300/60 hover:text-rose-200"
                    >
                      <X size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Prompt */}
        <div className="order-[40]">
          <label className="text-[10px] text-white/50 block mb-1">本地 Prompt(可选)</label>
          <MentionPromptInput
            title={`${nodeLabel} Prompt`}
            value={localPrompt}
            mentions={promptMentions}
            materials={mentionMaterials}
            autoRebind={false}
            onChange={(value, mentions) => update({ prompt: value, promptMentions: mentions })}
            placeholder="备用:无上游连接时使用"
            isDark={isDark}
            autoLink
            promptTemplateKind="video"
            className="w-full h-[120px] resize-none rounded-xl border border-[var(--t8-border)] bg-[var(--t8-bg-panel-muted)] px-3 py-2 text-[12px] text-[var(--t8-text-main)] outline-none placeholder:text-[var(--t8-text-dim)] focus:border-[var(--t8-border-strong)]"
          />
        </div>

        {isBusy && (
          <div className="order-[100] flex items-center gap-1 text-[10px] text-fuchsia-200/80">
            <Loader2 size={11} className="animate-spin" />
            {status === 'submitting'
              ? (isVolcengineSelected ? '上传私域素材并提交...' : '提交任务...')
              : `轮询中 ${progress}`}
            {taskElapsedLabel && <span className="text-white/40">用时 {taskElapsedLabel}</span>}
            {taskId && <span className="ml-auto text-white/30">{taskId.slice(0, 10)}…</span>}
          </div>
        )}

        {error && (
          <div className="order-[100] flex items-start gap-1 text-[10px] text-red-300 bg-red-500/10 border border-red-500/20 rounded px-2 py-1">
            <AlertCircle size={11} className="mt-0.5 flex-shrink-0" />
            <span className="break-all">{error}</span>
          </div>
        )}
      </div>
        </div>,
        document.body,
      )}

      {optOpen && typeof document !== 'undefined' && createPortal(
        <div
          data-canvas-floating-ui="prompt-optimize"
          role="presentation"
          className="nodrag nopan nowheel fixed inset-0 z-[10100] flex items-center justify-center bg-black/60 backdrop-blur-sm"
          onClick={closePromptOptimize}
          onMouseDown={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
          onWheel={(event) => event.stopPropagation()}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label="优化后提示词"
            data-prompt-owner={id}
            className="flex h-[400px] w-[640px] max-w-[calc(100vw-32px)] flex-col gap-4 rounded-xl border p-4"
            style={{ background: themeTokens.nodeBg, borderColor: themeTokens.border, color: themeTokens.textMain, boxShadow: themeTokens.shadowPanel }}
            onClick={(event) => event.stopPropagation()}
          >
            <header className="flex h-6 shrink-0 items-center justify-between">
              <h2 className="text-sm font-medium">优化后提示词</h2>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  aria-label="复制优化后提示词"
                  title="复制"
                  disabled={optLoading || !optResult}
                  onClick={() => { void navigator.clipboard.writeText(optResult).then(() => logBus.success('已复制', src), () => logBus.error('复制失败，请重试', src)); }}
                  className="flex h-6 w-6 items-center justify-center rounded-lg hover:bg-white/10 disabled:pointer-events-none disabled:opacity-40"
                >
                  <Copy size={14} />
                </button>
                <button
                  type="button"
                  aria-label="关闭"
                  title="关闭"
                  onClick={closePromptOptimize}
                  className="flex h-6 w-6 items-center justify-center rounded-lg hover:bg-white/10"
                >
                  <X size={14} />
                </button>
              </div>
            </header>
            <div
              className="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap rounded-xl border p-4 text-sm leading-[25px]"
              style={{ borderColor: themeTokens.border }}
            >
              {optLoading ? (
                <span className="flex items-center gap-2" style={{ color: themeTokens.textMuted }}>
                  <Loader2 size={14} className="animate-spin" />思考中
                </span>
              ) : optResult}
            </div>
            <footer className="flex shrink-0 items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => { void regeneratePromptOptimize(); }}
                disabled={optLoading}
                className="flex h-9 items-center justify-center gap-1.5 rounded-lg px-3 text-[13px] hover:bg-white/10 disabled:cursor-wait disabled:opacity-50"
                style={{ color: themeTokens.textMuted }}
              >
                <RotateCcw size={14} />重新生成
              </button>
              <button
                type="button"
                onClick={fillOptimizedPrompt}
                disabled={optLoading || !optResult}
                className="flex h-9 items-center justify-center rounded-lg bg-white px-4 text-[13px] font-medium text-black hover:bg-white/90 disabled:cursor-wait disabled:opacity-50"
              >
                填充到输入框
              </button>
            </footer>
          </section>
        </div>,
        document.body,
      )}

    </div>
  );
};

export default memo(SeedanceNode);
