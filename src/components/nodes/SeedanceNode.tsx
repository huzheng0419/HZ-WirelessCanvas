import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Handle, Position, useReactFlow, type NodeProps } from '@xyflow/react';
import { AlertCircle, Loader2, Film, Sparkles, Square, X } from 'lucide-react';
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
import { useHasAutoOutput } from './useHasAutoOutput';
import { useRunTrigger } from '../../hooks/useRunTrigger';
import { logBus } from '../../stores/logs';
import { useThemeStore } from '../../stores/theme';
import { useUpstreamMaterials, type Material } from './useUpstreamMaterials';
import { useOrderedMaterials } from './useOrderedMaterials';
import MaterialPreviewSection from './MaterialPreviewSection';
import MentionPromptInput from './MentionPromptInput';
import LoopingVideo from '../LoopingVideo';
import SmartImage from '../SmartImage';
import ImageHoverPreview from '../ImageHoverPreview';
import { resolveMediaMentions, selectMentionedMaterials, type MediaMention } from './mediaMentions';
import { useDragMaterialStore, type MaterialPayload } from '../../stores/dragMaterial';
import { useMaterialDropTarget } from '../../hooks/useMaterialDropTarget';
import { taskCompletionSound } from '../../stores/taskCompletionSound';
import { useApiKeysStore } from '../../stores/apiKeys';
import {
  advancedProviderModelOptions,
  advancedProvidersForNode,
  resolveAdvancedProviderSelection,
} from '../../utils/advancedProviders';
import {
  countExcludedMaterials,
  excludeMaterialId,
  filterExcludedMaterials,
  normalizeExcludedMaterialIds,
} from '../../utils/materialExclusion';
import { isSeedanceTaskMissingError, MAX_SEEDANCE_POLL_ERRORS } from '../../utils/seedancePolling';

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
const SD25_MODEL_ID = 'doubao-seedance-2-5-260628';
const SD25_MODEL_OPTIONS = [{ value: SD25_MODEL_ID, label: 'seedance-2-5' }];
const SD20_DEFAULT_MODEL = 'doubao-seedance-2-0-260128';
const SD20_RATIO_OPTIONS = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', '9:21', 'adaptive'];
const SD25_RATIO_OPTIONS = ['adaptive', '16:9', '4:3', '1:1', '3:4', '9:16', '21:9'];
const SD20_RESOLUTION_OPTIONS = ['480p', '720p', 'native1080p', '1080p', '2k', '4k'];
const SD25_RESOLUTION_OPTIONS = ['480p', '720p'];
const SD20_DURATION_OPTIONS = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
const SD25_DURATION_OPTIONS = [-1, ...Array.from({ length: 27 }, (_, index) => index + 4)];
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
const isXixiapiSeedance25Model = (modelId: string) => /seedance[-_.\s]*2[-_.\s]*5/i.test(String(modelId || ''));
const isXixiapiSeedance20ImageModel = (modelId: string) => /seedance2\.0-900-2|seedance2\.0-svip-900-720p/i.test(String(modelId || ''));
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

const SeedanceNode = ({ id, data, selected, type }: NodeProps) => {
  const update = useUpdateNodeData(id);
  const { setNodes } = useReactFlow();
  const hasAutoOutput = useHasAutoOutput(id);
  const [error, setError] = useState<string | null>(null);
  const [xixiUploading, setXixiUploading] = useState(false);
  const pollTimer = useRef<number | null>(null);
  const src = `seedance:${id.slice(0, 6)}`;

  // 主题适配
  const { theme } = useThemeStore();
  const isDark = theme === 'dark';

  const d = (data as any) || {};
  const isSeedance25 = type === 'seedance-2-5' || d.seedanceVersion === '2.5' || d.model === SD25_MODEL_ID;
  const nodeLabel = isSeedance25 ? 'SD2.5' : 'SD2.0';
  const modelOptions = isSeedance25 ? SD25_MODEL_OPTIONS : SD20_MODEL_OPTIONS;
  const defaultVolcengineModel = isSeedance25 ? SD25_MODEL_ID : SD20_DEFAULT_MODEL;
  const ratioOptions = isSeedance25 ? SD25_RATIO_OPTIONS : SD20_RATIO_OPTIONS;
  const resolutionOptions = isSeedance25 ? SD25_RESOLUTION_OPTIONS : SD20_RESOLUTION_OPTIONS;
  const durationOptions = isSeedance25 ? SD25_DURATION_OPTIONS : SD20_DURATION_OPTIONS;
  const advancedProviders = useApiKeysStore((s) => s.settings.advancedProviders);
  const videoAdvancedProviders = useMemo(
    () => advancedProvidersForNode(advancedProviders, 'video')
      .filter((provider) => !isSeedance25 || provider.protocol === 'volcengine' || provider.protocol === 'xixiapi'),
    [advancedProviders, isSeedance25],
  );
  const providerSelection = useMemo(
    () => resolveAdvancedProviderSelection(advancedProviders, 'video', {
      providerSource: d?.providerSource,
      providerId: d?.providerId,
      providerModel: d?.providerModel,
    }),
    [advancedProviders, d?.providerSource, d?.providerId, d?.providerModel],
  );
  const isExternalSelected = providerSelection.available && providerSelection.providerSource !== 'zhenzhen';
  const isJimengCliSelected = isExternalSelected && providerSelection.provider?.protocol === 'jimeng-cli';
  const isVolcengineSelected = isExternalSelected && providerSelection.provider?.protocol === 'volcengine';
  const isXixiapiSelected = isExternalSelected && providerSelection.provider?.protocol === 'xixiapi';
  const savedExternalMissing = !!d?.providerSource && d.providerSource !== 'zhenzhen' && !providerSelection.available;
  const allExternalModelOptions = providerSelection.provider
    ? advancedProviderModelOptions(providerSelection.provider, 'video')
    : [];
  const externalModelOptions = isXixiapiSelected
    ? allExternalModelOptions.filter((modelId) => (
      isSeedance25 ? isXixiapiSeedance25Model(modelId) : !isXixiapiSeedance25Model(modelId)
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
  const model: string = d.model || modelOptions[0].value;
  const duration: number = typeof d.duration === 'number' ? d.duration : (isSeedance25 ? 4 : 5);
  const ratio: string = d.ratio || '16:9';
  const resolution: string = d.resolution || (isSeedance25 ? '720p' : '480p');
  const outputFormat: 'mp4' | 'mov' = d.outputFormat === 'mov' ? 'mov' : 'mp4';
  const generateAudio: boolean = d.generateAudio !== false; // 默认 true
  const returnLastFrame: boolean = d.returnLastFrame === true;
  const watermark: boolean = d.watermark === true;
  const webSearch: boolean = d.webSearch !== false;
  const maxPoll: number = typeof d.maxPoll === 'number' ? d.maxPoll : 360;
  const pollInt: number = typeof d.pollInt === 'number' ? d.pollInt : 10;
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
  const videoUrl: string | undefined = d.videoUrl;
  const progress: string = d.progress || '';
  const taskStartedAt: number = typeof d.taskStartedAt === 'number' ? d.taskStartedAt : 0;
  const taskFinishedAt: number = typeof d.taskFinishedAt === 'number' ? d.taskFinishedAt : 0;
  const [elapsedNow, setElapsedNow] = useState(() => Date.now());
  useEffect(() => {
    if (!isBusy) return;
    setElapsedNow(Date.now());
    const timer = window.setInterval(() => setElapsedNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isBusy, taskStartedAt]);
  const taskElapsedLabel = taskStartedAt
    ? formatElapsed((isBusy ? elapsedNow : (taskFinishedAt || elapsedNow)) - taskStartedAt)
    : '';
  const localPrompt: string = d.prompt || '';
  const promptMentions: MediaMention[] = useMemo(
    () => Array.isArray(d?.promptMentions) ? d.promptMentions : [],
    [d?.promptMentions],
  );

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
  const orderedImages = useOrderedMaterials(visibleUpstreamImages, materialOrder);
  const orderedVideos = useOrderedMaterials(visibleUpstreamVideos, materialOrder);
  const orderedAudios = useOrderedMaterials(visibleUpstreamAudios, materialOrder);
  const setMaterialOrder = (newOrder: string[]) => update({ materialOrder: newOrder });
  const handleExcludeUpstreamMaterial = (m: Material) => {
    if (m.origin !== 'upstream') return;
    update({
      excludedMaterialIds: excludeMaterialId(excludedMaterialIds, m.id),
      materialOrder: materialOrder.filter((itemId) => itemId !== m.id),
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
  const xixiProviderId = isXixiapiSelected ? String(providerSelection.provider?.id || '') : '';
  const xixiUploadableMaterials = useMemo(
    () => mentionMaterials
      .filter((material) => {
        if (isXixiapiSelected && isSeedance25) return material.kind === 'image';
        return material.kind === 'image' || material.kind === 'video' || material.kind === 'audio';
      })
      .filter((material) => materialSourceKey(material) && materialUrl(material)),
    [isSeedance25, isXixiapiSelected, mentionMaterials],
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

  const stopPoll = () => {
    if (pollTimer.current) {
      window.clearInterval(pollTimer.current);
      pollTimer.current = null;
    }
  };

  useEffect(() => () => stopPoll(), []);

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
      pollTimer.current = window.setInterval(async () => {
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
            update({ status: 'success', videoUrl: r.videoUrl, progress: '100%', taskFinishedAt: Date.now() });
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
        }
      }, POLL_MS);
    });
  };

  useEffect(() => {
    if (status === 'submitting' && !taskId) {
      update({ status: 'idle', taskId: null, progress: '', error: null });
      logBus.warn('检测到上次中断的提交状态，已恢复为空闲', src);
    } else if (status === 'polling' && taskId) {
      void startPolling(taskId).catch(() => {});
    }
  }, []);

  const waitExternalVideo = (tid: string, providerId: string): Promise<string> => (
    new Promise<string>((resolve, reject) => {
      stopPoll();
      let elapsed = 0;
      const POLL_MS = Math.max(2, pollInt) * 1000;
      const MAX = Math.max(10, maxPoll, seedanceMinPollCount(POLL_MS));
      let consecutiveErrors = 0;
      pollTimer.current = window.setInterval(async () => {
        elapsed += 1;
        if (elapsed > MAX) {
          stopPoll();
          const msg = '扩展平台视频轮询超时';
          update({ status: 'error', error: msg, taskFinishedAt: Date.now() });
          reject(new Error(msg));
          return;
        }
        try {
          const r = await queryExternalVideo({ taskId: tid, providerId, timeoutMs: 30000 });
          const nextUrl = r.videoUrls?.[0] || '';
          if (nextUrl) {
            stopPoll();
            update({
              status: 'success',
              videoUrl: nextUrl,
              videoUrls: r.videoUrls,
              remoteVideoUrls: r.remoteVideoUrls,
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
          consecutiveErrors += 1;
          const message = String(e?.message || '扩展平台视频轮询失败');
          if (consecutiveErrors >= MAX_SEEDANCE_POLL_ERRORS) {
            stopPoll();
            const finalMessage = `连续轮询失败：${message}`;
            update({ status: 'error', error: finalMessage, taskFinishedAt: Date.now() });
            reject(new Error(finalMessage));
            return;
          }
          console.warn(`扩展平台轮询出错(${consecutiveErrors}/${MAX_SEEDANCE_POLL_ERRORS})`, message);
        }
      }, POLL_MS);
    })
  );

  const handleGenerate = async (options: { confirm?: boolean } = {}) => {
    setError(null);
    const {
      prompt: upstreamPrompt,
      imageUrls: initialImageUrls,
      videoUrls: initialVideoUrls,
      audioUrls: collectedAudioUrls,
    } = collectUpstream();
    const xixiSeedance25ImageOnly = isXixiapiSelected && isSeedance25;
    const mediaLimit = isSeedance25 ? 10 : 3;
    const audioMentionMaterials = selectMentionedMaterials(mentionMaterials, promptMentions, mediaLimit, ['audio']);
    const audioMentionUrls = audioMentionMaterials.map((material) => materialUrl(material)).filter(Boolean);
    const initialAudioUrls = xixiSeedance25ImageOnly
      ? []
      : [...audioMentionUrls, ...collectedAudioUrls.filter((url) => !audioMentionUrls.includes(url))].slice(0, mediaLimit);
    const resolvedLocalPrompt = resolveMediaMentions(localPrompt, promptMentions, mentionMaterials);
    const finalPrompt = (upstreamPrompt || resolvedLocalPrompt || '').trim();
    if (!finalPrompt) {
      setError('未连接 text 节点也未填写 prompt');
      logBus.error('生成中止: 缺少 prompt', src);
      return;
    }
    const isFrameTask = isSeedance25
      && initialImageUrls.length > 0
      && (activeFrameMode === 'first' || activeFrameMode === 'firstlast');
    const isVideoEditTask = isSeedance25
      && initialVideoUrls.length > 0
      && /(编辑视频|增加|加上|删除|去掉|修改|替换|改成)/.test(finalPrompt);
    const isVideoExtendTask = isSeedance25
      && initialVideoUrls.length > 0
      && /(向前延长|向后延长|延续|续写)/.test(finalPrompt);
    const providerModelForLimits = isExternalSelected && providerSelection.provider ? externalProviderModel : '';
    const xixiapiImageOnlySd20 = isXixiapiSelected && isXixiapiSeedance20ImageModel(providerModelForLimits);
    const normalizedRatio = !isSeedance25 || SD25_RATIO_OPTIONS.includes(ratio) ? ratio : 'adaptive';
    const normalizedDuration = xixiapiImageOnlySd20
      ? Math.max(5, Math.min(15, duration === -1 ? 5 : duration))
      : (!isSeedance25 || duration === -1 || (duration >= 4 && duration <= 30) ? duration : -1);
    const requestResolution = xixiapiImageOnlySd20
      ? '720p'
      : (!isSeedance25 || SD25_RESOLUTION_OPTIONS.includes(resolution) ? resolution : '720p');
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
        ? `${providerSelection.provider.label || providerSelection.provider.id} / ${externalProviderModel || '未选模型'}`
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
        logBus.warn('用户取消 Seedance2.0 提交', src);
      return;
    }
    if (xixiapiImageOnlySd20 && initialImageUrls.length < 1) {
      const msg = `${externalProviderModel} 建议连接或拖入 1 张参考图；没有参考图时可能被 xixiapi 上游拒绝。`;
      setError(msg);
      logBus.warn(msg, src);
    }
    }
    taskCompletionSound.primeAudio();
    const startedAt = Date.now();
    update({
      status: 'submitting',
      error: null,
      videoUrl: null,
      taskId: null,
      progress: '准备中',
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
        const msg = e?.message || 'xixiapi 参考素材自动上传失败';
        update({ status: 'error', error: msg, progress: '', taskFinishedAt: Date.now() });
        setError(msg);
        setXixiUploading(false);
        return;
      } finally {
        setXixiUploading(false);
      }
      const collectedAfterUpload = collectUpstream(uploadedBindings);
      imageUrls = collectedAfterUpload.imageUrls;
      videoUrls = xixiSeedance25ImageOnly ? [] : collectedAfterUpload.videoUrls;
      const audioMentionSubmitUrls = audioMentionMaterials
        .map((material) => submitUrlForMaterialWithBindings(material, true, xixiProviderId, uploadedBindings))
        .filter(Boolean);
      audioUrls = xixiSeedance25ImageOnly
        ? []
        : [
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
        const providerModel = externalProviderModel;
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
        const externalVideoPayload = {
          providerId: providerSelection.provider.id,
          providerModel,
          model: providerModel,
          prompt: finalPrompt,
          aspect_ratio: requestRatio,
          ratio: requestRatio,
          duration: requestDuration,
          resolution: requestResolution,
          images: imageUrls.map((url) => ({ url, role: 'reference_image' })),
          videos: videoUrls.map((url) => ({ url, role: 'reference_video' })),
          audios: audioUrls.map((url) => ({ url, role: 'reference_audio' })),
          providerParams: isJimengCliSelected
            ? {
                ...(d?.providerParams || {}),
                frameMode: activeFrameMode,
              }
            : {
                ...(d?.providerParams || {}),
                generate_audio: generateAudio,
                return_last_frame: returnLastFrame,
                watermark,
                web_search: webSearch,
                output_format: outputFormat,
                frameMode: activeFrameMode,
              },
        };
        if (isXixiapiSelected) {
          const submitted = await submitExternalVideo(externalVideoPayload);
          const submittedVideoUrl = submitted.videoUrls?.[0] || '';
          if (submittedVideoUrl) {
            update({
              status: 'success',
              videoUrl: submittedVideoUrl,
              videoUrls: submitted.videoUrls,
              remoteVideoUrls: submitted.remoteVideoUrls,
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
          logBus.info(`xixiapi 异步任务已提交 taskId=${submitted.taskId}, 进入轮询…`, src);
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
          videoUrls: r.videoUrls,
          remoteVideoUrls: r.remoteVideoUrls,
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
      setError(msg);
      update({ status: 'error', error: msg, taskFinishedAt: Date.now() });
      logBus.error(`提交失败: ${msg}`, src);
    }
  };

  const handleStop = () => {
    stopPoll();
    update({ status: 'idle', taskId: null, progress: '', taskFinishedAt: Date.now() });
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

  const refsCount = orderedImages.length + localRefImages.length;
  const videoRefsCount = orderedVideos.length + localRefVideos.length;
  const audioRefsCount = orderedAudios.length + localRefAudios.length;

  return (
    <div
      {...dropProps}
      className={`relative rounded-xl border-2 transition-all w-[600px] ${
        selected ? 'border-fuchsia-400 shadow-2xl shadow-fuchsia-500/20' : isAccepting ? 'border-emerald-400' : 'border-white/15 hover:border-white/30'
      }`}
      style={{
        background: 'rgba(20,20,22,.92)',
        backdropFilter: 'blur(8px)',
        boxShadow: isAccepting ? '0 0 0 2px rgba(52,211,153,.45), 0 12px 30px rgba(52,211,153,.18)' : undefined,
      }}
    >
      <Handle type="target" position={Position.Left} className="!bg-fuchsia-400 !border-0" />
      <Handle type="source" position={Position.Right} className="!bg-fuchsia-400 !border-0" />

      <div className="flex items-center gap-2 px-3 py-2 border-b border-white/10">
        <div
          className="w-6 h-6 rounded flex items-center justify-center"
          style={{ background: 'rgba(217,70,239,.2)', color: '#f0abfc', boxShadow: 'inset 0 0 0 1px rgba(217,70,239,.45)' }}
        >
          <Film size={13} />
        </div>
        <div className="flex-1">
          <div className="text-sm font-semibold text-white">{nodeLabel}</div>
          <div className="text-[10px] text-white/40">
            {isExternalSelected && providerSelection.provider
              ? `${providerSelection.provider.label || providerSelection.provider.id} · ${externalProviderModel || '未选模型'}`
              : `Seedance ${isSeedance25 ? '2.5' : '2.0'} · 字节`}
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2 p-2.5" onMouseDown={(e) => e.stopPropagation()}>
        {videoAdvancedProviders.length > 0 && (
          <div className="order-[60] rounded border border-white/10 bg-white/[0.03] p-2 space-y-2">
            <button
              type="button"
              onClick={() => update({ advancedProviderOpen: !d?.advancedProviderOpen })}
              className="w-full flex items-center justify-between text-[10px] font-semibold text-white/70 hover:text-white"
            >
              <span>高级来源</span>
              <span>{isExternalSelected && providerSelection.provider ? providerSelection.provider.label : `默认 ${nodeLabel}`}</span>
            </button>
            {d?.advancedProviderOpen && (
              <div className="space-y-2">
                <div>
                  <label className="text-[10px] text-white/50 block mb-1">平台</label>
                  <select
                    value={isExternalSelected ? providerSelection.providerId : 'zhenzhen'}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      if (nextId === 'zhenzhen') {
                        update({ providerSource: 'zhenzhen', providerId: '', providerModel: '' });
                        return;
                      }
                      const provider = videoAdvancedProviders.find((item) => item.id === nextId);
                      if (!provider) return;
                      const nextModels = provider.protocol === 'xixiapi'
                        ? advancedProviderModelOptions(provider, 'video').filter((modelId) => (
                          isSeedance25 ? isXixiapiSeedance25Model(modelId) : !isXixiapiSeedance25Model(modelId)
                        ))
                        : advancedProviderModelOptions(provider, 'video');
                      update({
                        providerSource: provider.protocol,
                        providerId: provider.id,
                        providerModel: provider.protocol === 'xixiapi'
                          ? ((isSeedance25 ? XIXIAPI_SD25_MODEL_PREFERENCE : XIXIAPI_SD20_MODEL_PREFERENCE)
                            .find((modelId) => nextModels.includes(modelId)) || nextModels[0] || '')
                          : (nextModels[0] || ''),
                      });
                    }}
                    style={{ background: '#18181b', color: '#ffffff' }}
                    className="w-full rounded border border-white/10 px-2 py-1 text-xs outline-none focus:border-white/30"
                  >
                    <option value="zhenzhen" style={{ background: '#18181b', color: '#ffffff' }}>通用 API {nodeLabel}</option>
                    {videoAdvancedProviders.map((provider) => (
                      <option key={provider.id} value={provider.id} style={{ background: '#18181b', color: '#ffffff' }}>
                        {provider.label || provider.id}
                      </option>
                    ))}
                  </select>
                </div>
                {isExternalSelected && providerSelection.provider && (
                  <div>
                    <label className="text-[10px] text-white/50 block mb-1">外部模型</label>
                    <select
                      value={externalProviderModel}
                      onChange={(e) => update({ providerModel: e.target.value })}
                      style={{ background: '#18181b', color: '#ffffff' }}
                      className="w-full rounded border border-white/10 px-2 py-1 text-xs outline-none focus:border-white/30"
                    >
                      {externalModelOptions.map((m) => (
                        <option key={m} value={m} style={{ background: '#18181b', color: '#ffffff' }}>{m}</option>
                      ))}
                    </select>
                  </div>
                )}
                {savedExternalMissing && (
                  <div className="text-[10px] text-amber-200 bg-amber-500/10 border border-amber-500/20 rounded px-2 py-1">
                    当前画布记录的扩展平台未启用或不存在，已临时回到默认来源。
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {isSeedance25 && !isVolcengineSelected && !isXixiapiSelected && (
            <div className="order-[60] rounded border border-amber-400/30 bg-amber-500/10 px-2 py-1.5 text-[10px] leading-relaxed text-amber-100/90">
            要直连 Doubao Seedance 2.5，请先在 API 设置中启用“火山方舟”，填写 Ark API Key，并开通模型。
          </div>
        )}

        <div className="order-[70] flex min-w-0 items-center gap-1 overflow-hidden pt-0.5">
          {isExternalSelected && providerSelection.provider ? (
            <div
              className="h-7 w-[90px] truncate rounded-full border border-amber-300/20 bg-amber-500/10 px-2 py-1 text-[11px] font-semibold text-amber-100"
              title={`${providerSelection.provider.label || providerSelection.provider.id} / ${externalProviderModel || '未选模型'}`}
            >
              {externalProviderModel || providerSelection.provider.label || providerSelection.provider.id}
            </div>
          ) : (
            <select
              value={model}
              onChange={(e) => update({ model: e.target.value })}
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
            onChange={(e) => update({ ratio: e.target.value })}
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
          {(!isExternalSelected || isVolcengineSelected || isXixiapiSelected) && (
            <div className="flex shrink-0 items-center gap-0.5">
              {[
                { key: 'generateAudio', label: '音', title: '生成音频', active: generateAudio, patch: { generateAudio: !generateAudio } },
                { key: 'returnLastFrame', label: '末', title: '返回末帧', active: returnLastFrame, patch: { returnLastFrame: !returnLastFrame } },
                { key: 'webSearch', label: '搜', title: 'Web Search', active: webSearch, patch: { webSearch: !webSearch } },
                { key: 'watermark', label: '水', title: '水印', active: watermark, patch: { watermark: !watermark } },
              ].map((item) => (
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
          {!isBusy ? (
            <button
              onClick={() => handleGenerate({ confirm: true })}
              className="ml-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-fuchsia-100 text-fuchsia-950 shadow-lg hover:bg-white"
              title="生成视频"
              aria-label="生成视频"
            >
              <Sparkles size={15} />
            </button>
          ) : (
            <button
              onClick={handleStop}
              className="ml-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-500/25 text-zinc-100 shadow-lg hover:bg-zinc-500/35"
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
          title={`上游素材 · 图 ${refsCount} / 视 ${videoRefsCount} / 音 ${audioRefsCount}`}
        />

        {/* 本地拖入参考素材 */}
        {(localRefImages.length + localRefVideos.length + localRefAudios.length) > 0 && (
          <div className="order-[20] rounded border border-emerald-400/30 bg-emerald-500/5 p-1.5 space-y-1">
            <div className="text-[10px] text-emerald-200/80">
              本地拖入 · 图{localRefImages.length} 视{localRefVideos.length} 音{localRefAudios.length}
            </div>
            {localRefImages.length > 0 && (
              <div className="flex gap-1 flex-wrap">
                {localRefImages.map((u, i) => (
                  <div key={`i${i}`} className="group/local-seedance-image relative w-10 h-10">
                    <SmartImage
                      src={u}
                      alt=""
                      data-drag-source
                      data-drag-kind="image"
                      data-drag-url={u}
                      data-drag-preview={u}
                      data-drag-node-id={id}
                      onMouseDown={(e) => beginMaterialDrag(e, { kind: 'image', url: u, sourceNodeId: id, previewUrl: u })}
                      className="w-10 h-10 object-cover rounded border border-white/10 cursor-grab"
                      thumbSize={160}
                    />
                    <ImageHoverPreview
                      src={u}
                      alt={`参考图 ${i + 1}`}
                      iconSize={10}
                      buttonClassName="absolute left-0.5 bottom-0.5 z-10 h-4 w-4 min-w-4 rounded-sm p-0 opacity-0 transition group-hover/local-seedance-image:opacity-100 focus:opacity-100"
                    />
                    <button
                      onClick={() => update({ localRefImages: localRefImages.filter((x) => x !== u) })}
                      className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-500 text-white flex items-center justify-center"
                    >
                      <X size={9} />
                    </button>
                  </div>
                ))}
              </div>
            )}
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
            onChange={(value, mentions) => update({ prompt: value, promptMentions: mentions })}
            placeholder="备用:无上游连接时使用"
            isDark={isDark}
            autoSaveExpandedDraft
            promptTemplateKind="video"
            className="w-full h-[72px] resize-none rounded-xl bg-white/5 border border-white/10 px-3 py-2 text-[12px] text-white outline-none focus:border-white/30 placeholder:text-white/30"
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

      {videoUrl && !hasAutoOutput && (
        <div className="border-t border-white/10 p-2">
          <LoopingVideo
            src={videoUrl}
            controls
            className="w-full rounded"
            style={{ aspectRatio: ratio === 'adaptive' ? undefined : ratio.replace(':', '/') }}
            data-drag-source
            data-drag-kind="video"
            data-drag-url={videoUrl}
            data-drag-preview={videoUrl}
            data-drag-node-id={id}
            data-resource-title={videoUrl.split('/').pop() || '生成视频'}
            data-prompt-template-kind="video"
            data-prompt-template-category="video-image-to-video"
            data-prompt-template-prompt={d?.lastPrompt || localPrompt}
            onMouseDown={(e) => beginMaterialDrag(e, { kind: 'video', url: videoUrl, sourceNodeId: id, previewUrl: videoUrl })}
            title="按住 Ctrl 拖拽到其他节点"
          />
        </div>
      )}
    </div>
  );
};

export default memo(SeedanceNode);
