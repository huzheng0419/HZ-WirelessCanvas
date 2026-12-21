import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Handle, Position, useReactFlow, type NodeProps } from '@xyflow/react';
import { AlertCircle, Loader2, Video as VideoIcon, Sparkles, Square, X } from 'lucide-react';
import {
  VIDEO_MODELS,
  VIDEO_SECONDS,
  MAX_VIDEO_SECONDS,
  normalizeVideoSeconds,
  VIDEO_SEEDANCE_RATIOS,
  resolveVideoModel,
  isFalVideoModel,
  VIDEO_FAL_REGISTRY,
  VEO_FAL_RATIOS,
  VEO_FAL_DURATIONS,
  VEO_FAL_RESOLUTIONS,
  GROK_FAL_RATIOS,
  GROK_FAL_RESOLUTIONS,
  GROK_FAL_MODES,
  SORA2_FAL_MODES,
  SORA2_FAL_RATIOS,
  SORA2_FAL_DURATIONS,
  SORA2_FAL_RESOLUTIONS,
} from '../../providers/models';
import {
  generateExternalVideo,
  submitVideo,
  queryVideo,
  submitVideoFal,
  queryVideoFal,
  submitSeedance,
  querySeedance,
  type SeedanceSubmitRequest,
  type VideoSubmitRequest,
  type VideoFalSubmitRequest,
} from '../../services/generation';
import { useUpdateNodeData } from './useUpdateNodeData';
import { rememberNodeRatio } from '../../utils/nodeSourceMemory';
import { useHasAutoOutput } from './useHasAutoOutput';
import { useRunTrigger } from '../../hooks/useRunTrigger';
import { logBus } from '../../stores/logs';
import { useThemeStore } from '../../stores/theme';
import { getTemplateMode, resolveThemeTemplate } from '../../theme/defaultTemplates';
import { useUpstreamMaterials, type Material } from './useUpstreamMaterials';
import { useExcludeUpstreamMaterial } from './useExcludeUpstreamMaterial';
import { useOrderedMaterials } from './useOrderedMaterials';
import MaterialPreviewSection from './MaterialPreviewSection';
import { VideoImageResourcePicker } from './ImageResourcePickerModal';
import VideoReferenceUploadButton from './VideoReferenceUploadButton';
import MentionPromptInput from './MentionPromptInput';
import LoopingVideo from '../LoopingVideo';
import SmartImage from '../SmartImage';
import { orderSelectionByMaterials, resolveMediaMentions, selectMentionedMaterials, type MediaMention } from './mediaMentions';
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
  filterExcludedMaterials,
  normalizeExcludedMaterialIds,
} from '../../utils/materialExclusion';

/**
 * VideoNode - 异步视频生成(完全对齐 gpt-image-2-web)
 * 支持:
 *   - Veo      (kind=veo)       — 默认 veo-omni-10s / 旧 Veo 3.1 子模型 / images(≤3)
 *   - Grok Video(kind=grok)     — Grok Video 1.5 FAL 默认 / 旧版 FAL / grok-video-3 / images(≤7)
 *   - Sora2    (kind=sora)      — Zhenzhen API + FAL 双渠道 / Base64 参考图(≤1)
 *   - Seedance  (kind=seedance) — 零破坏兼容旧 veo 字段
 * 流程: submit → poll(5s 间隔) → 转存 → 展示
 */
const VIDEO_POLL_TIMEOUT_SECONDS = 3600;
const VIDEO_POLL_INTERVAL_MS = 5000;
const VIDEO_MAX_POLL = Math.ceil((VIDEO_POLL_TIMEOUT_SECONDS * 1000) / VIDEO_POLL_INTERVAL_MS);
const VIDEO_FAL_POLL_INTERVAL_MS = 6000;
const VIDEO_FAL_MAX_POLL = Math.ceil((VIDEO_POLL_TIMEOUT_SECONDS * 1000) / VIDEO_FAL_POLL_INTERVAL_MS);
const JIMENG_SEEDANCE_LIMITS = { images: 9, videos: 3, audios: 3 };
type JimengSeedanceMode = 'omni' | 'first' | 'firstlast' | 'multiframe';
const JIMENG_SEEDANCE_MODE_OPTIONS: Array<{ value: JimengSeedanceMode; label: string }> = [
  { value: 'omni', label: '全能参考' },
  { value: 'first', label: '首帧图生视频' },
  { value: 'firstlast', label: '首尾帧生视频' },
  { value: 'multiframe', label: '智能多帧' },
];

const splitGrokFalRefUrls = (raw: string): string[] =>
  String(raw || '')
    .split(/[\n,，]+/)
    .map((s) => s.trim())
    .filter(Boolean);

const normalizeJimengSeedanceMode = (value: unknown): JimengSeedanceMode => {
  const text = String(value || '').trim().toLowerCase();
  if (text === 'first') return 'first';
  if (text === 'firstlast' || text === 'first_last' || text === 'frames2video') return 'firstlast';
  if (text === 'multiframe' || text === 'smart' || text === 'smart-multiframe') return 'multiframe';
  return 'omni';
};

const VideoNode = ({ id, data, selected }: NodeProps) => {
  const update = useUpdateNodeData(id);
  const updateRatio = (field: 'ratio' | 'vfRatio' | 'gkfRatio' | 'soraRatio', ratio: string) => {
    update({ [field]: ratio });
    rememberNodeRatio('video', ratio);
  };
  const hasAutoOutput = useHasAutoOutput(id);
  const { getEdges, getNodes } = useReactFlow();
  const [error, setError] = useState<string | null>(null);
  const pollTimer = useRef<number | null>(null);
  const src = `video:${id.slice(0, 6)}`;

  // 主题适配
  const themeMode = useThemeStore((state) => state.theme);
  const templateId = useThemeStore((state) => state.templateId);
  const customTemplates = useThemeStore((state) => state.customTemplates);
  const isDark = themeMode === 'dark';
  const themeTokens = useMemo(
    () => getTemplateMode(resolveThemeTemplate(templateId, customTemplates), themeMode).tokens,
    [customTemplates, templateId, themeMode],
  );

  const d = data as any;
  const providerParams = (d?.providerParams && typeof d.providerParams === 'object') ? d.providerParams : {};
  const advancedProviders = useApiKeysStore((s) => s.settings.advancedProviders);
  const videoAdvancedProviders = useMemo(
    () => advancedProvidersForNode(advancedProviders, 'video'),
    [advancedProviders],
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
  const savedExternalMissing = !!d?.providerSource && d.providerSource !== 'zhenzhen' && !providerSelection.available;
  const externalModelOptions = providerSelection.provider
    ? advancedProviderModelOptions(providerSelection.provider, 'video')
    : [];
  const externalProviderModel = providerSelection.providerModel || externalModelOptions[0] || '';
  const isJimengCliSelected = isExternalSelected && providerSelection.provider?.protocol === 'jimeng-cli';
  const isJimengSeedanceSelected = isJimengCliSelected && /seedance|jimeng-video|video/i.test(externalProviderModel);
  const jimengSeedanceMode = normalizeJimengSeedanceMode(providerParams.frameMode ?? d?.jimengFrameMode);
  const updateProviderParams = (patch: Record<string, any>) => update({ providerParams: { ...providerParams, ...patch } });
  const modelDef = useMemo(() => resolveVideoModel(d?.mainId, d?.model), [d?.mainId, d?.model]);
  const isSeedanceModel = !isExternalSelected && modelDef.kind === 'seedance';
  // 子模型(上游真实 model 名)
  const apiModel: string = d?.model && modelDef.apiModelOptions.some((o) => o.value === d.model) ? d.model : modelDef.apiModelOptions[0].value;
  // 各参数(跳过着调用 update 默认值)
  const ratio: string = d?.ratio || modelDef.defaultRatio;
  const requestedDuration = Number(d?.duration ?? modelDef.defaultDuration ?? 5);
  const duration = isExternalSelected || isSeedanceModel || modelDef.kind === 'grok'
    ? normalizeVideoSeconds(requestedDuration, false)
    : modelDef.defaultDuration ?? 0;
  const resolution: string = d?.resolution || ((isSeedanceModel || isJimengSeedanceSelected) ? '720p' : modelDef.defaultResolution || '');
  const seed: number = typeof d?.seed === 'number' ? d.seed : 0;
  const enhancePrompt: boolean = d?.enhancePrompt ?? false;
  const enableUpsample: boolean = d?.enableUpsample ?? false;
  const generateAudio: boolean = d?.generateAudio ?? true;
  const returnLastFrame: boolean = d?.returnLastFrame ?? false;
  const watermark: boolean = d?.watermark ?? false;
  const outputFormat: 'mp4' | 'mov' = d?.outputFormat === 'mov' ? 'mov' : 'mp4';

  // FAL 专属参数
  const isFal = isFalVideoModel(apiModel);
  const falReg = isFal ? VIDEO_FAL_REGISTRY[apiModel] : null;
  const isGrokFalV15 = apiModel === 'grok-imagine-video-1.5';
  const isSoraZhenzhen = !isExternalSelected && modelDef.kind === 'sora' && !isFal;
  const isVeoOmni = !isExternalSelected && apiModel === 'veo-omni-10s';
  const showBuiltinFalControls = !isExternalSelected && isFal && !!falReg;
  const showGenericVideoControls = isExternalSelected || !isFal;
  const ratioOptions = isSeedanceModel || isJimengSeedanceSelected
    ? VIDEO_SEEDANCE_RATIOS
    : modelDef.ratios;
  const durationOptions = isExternalSelected ? VIDEO_SECONDS : modelDef.durations || [];
  const resolutionOptions = isSeedanceModel || isJimengSeedanceSelected
    ? ['480p', '720p', '1080p']
    : modelDef.resolutions || [];
  // veo-fal 专属
  const vfRatio: string = d?.vfRatio || '16:9';
  const vfDuration: string = d?.vfDuration || '8s';
  const vfResolution: string = d?.vfResolution || '720p';
  const vfAudio: boolean = d?.vfAudio ?? false;
  const vfSafety: number = d?.vfSafety ?? 4;
  // grok-fal 专属
  const gkfMode: 'image_to_video' | 'reference_to_video' = isGrokFalV15
    ? 'image_to_video'
    : d?.gkfMode === 'image_to_video' ? 'image_to_video' : 'reference_to_video';
  const gkfRatio: string = d?.gkfRatio || '16:9';
  const gkfDuration = normalizeVideoSeconds(Number(d?.gkfDuration ?? 6), false, 1);
  const gkfResolution: string = d?.gkfResolution || '720p';
  const gkfReferenceUrls: string = d?.gkfReferenceUrls || '';
  // sora-fal 专属(图片传入默认 base64,与 gpt-image-2-web srf_imgway 默认一致)
  const soraMode: 'auto' | 'text_to_video' | 'image_to_video' = d?.soraMode || 'auto';
  const soraRatio: string = d?.soraRatio || '16:9';
  const soraDuration: number = d?.soraDuration ?? 4;
  const soraResolution: string = d?.soraResolution || '720p';
  const soraDeleteVideo: boolean = d?.soraDeleteVideo ?? true;
  const soraBlockIp: boolean = d?.soraBlockIp ?? false;
  const soraCharacterIds: string = d?.soraCharacterIds || '';
  const soraPrivate: boolean = d?.soraPrivate ?? true;

  const status: 'idle' | 'submitting' | 'polling' | 'success' | 'error' = d?.status || 'idle';
  const taskId: string | undefined = d?.taskId;
  const videoUrl: string | undefined = d?.videoUrl;
  const progress: string = d?.progress || '';
  const localPrompt: string = d?.prompt || '';
  const promptMentions: MediaMention[] = Array.isArray(d?.promptMentions) ? d.promptMentions : [];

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
  const orderedImages = useOrderedMaterials(visibleUpstreamImages, materialOrder);
  const orderedVideos = useOrderedMaterials(visibleUpstreamVideos, materialOrder);
  const orderedAudios = useOrderedMaterials(visibleUpstreamAudios, materialOrder);
  const setMaterialOrder = (newOrder: string[]) => update({ materialOrder: newOrder });
  const handleExcludeUpstreamMaterial = (m: Material) => {
    if (m.origin !== 'upstream') return;
    update({
      excludedMaterialIds: excludeUpstreamMaterial(m),
      materialOrder: materialOrder.filter((itemId) => itemId !== m.id),
    });
  };
  const handleRestoreExcludedMaterials = () => update({ excludedMaterialIds: [] });

  // === 本地拖入参考素材 (跨节点 Ctrl 拖拽) ===
  const localRefImages: string[] = Array.isArray(d?.localRefImages) ? d.localRefImages : [];
  const localRefVideos: string[] = Array.isArray(d?.localRefVideos) ? d.localRefVideos : [];
  const localRefAudios: string[] = Array.isArray(d?.localRefAudios) ? d.localRefAudios : [];
  const localRefMaterials: Material[] = useMemo(
    () => [
      ...localRefImages.map((url, i) => ({
        id: `local::video-image:${url}`,
        kind: 'image' as const,
        url,
        sourceNodeId: id,
        origin: 'local' as const,
        label: `本地图片${i + 1}`,
      })),
      ...localRefVideos.map((url, i) => ({
        id: `local::video-video:${url}`,
        kind: 'video' as const,
        url,
        sourceNodeId: id,
        origin: 'local' as const,
        label: `本地视频${i + 1}`,
      })),
      ...localRefAudios.map((url, i) => ({
        id: `local::video-audio:${url}`,
        kind: 'audio' as const,
        url,
        sourceNodeId: id,
        origin: 'local' as const,
        label: `本地音频${i + 1}`,
      })),
    ],
    [localRefImages, localRefVideos, localRefAudios, id],
  );
  const maxMentionRefs =
    isVeoOmni
      ? 1
      : isSeedanceModel
      ? modelDef.maxRefImages
      : isJimengSeedanceSelected
      ? JIMENG_SEEDANCE_LIMITS.images
      : isFal && falReg
      ? falReg.paramKind === 'grok-fal' && (isGrokFalV15 || gkfMode !== 'reference_to_video')
        ? 1
        : falReg.maxRefImages
      : modelDef.maxRefImages;
  const maxMentionVideos = isSeedanceModel ? 10 : isJimengSeedanceSelected ? JIMENG_SEEDANCE_LIMITS.videos : 0;
  const maxMentionAudios = isSeedanceModel ? 10 : isJimengSeedanceSelected ? JIMENG_SEEDANCE_LIMITS.audios : 0;
  const mentionMaterials = useMemo(
    () => [
      ...orderedImages,
      ...orderedVideos,
      ...orderedAudios,
      ...localRefMaterials,
    ],
    [orderedImages, orderedVideos, orderedAudios, localRefMaterials],
  );

  // 分组动态跟随子模型: Seedance / 即梦 CLI 支持 image/video/audio, 其他 (grok/veo/sora) 仅 image
  const previewGroups = useMemo<ReadonlyArray<'text' | 'image' | 'video' | 'audio'>>(
    () => (modelDef.kind === 'seedance' || isJimengSeedanceSelected ? ['text', 'image', 'video', 'audio'] : ['text', 'image']),
    [modelDef.kind, isJimengSeedanceSelected],
  );

  // 收集上游 prompt + 参考图/视频/音频 (按用户拖拽顺序), 合并本地拖入素材
  const collectUpstream = (): { prompt: string; imageUrls: string[]; videoUrls: string[]; audioUrls: string[] } => {
    const prompts = orderedTexts.map((t) => t.url).filter((s) => !!s);
    const upImageUrls = orderedImages.map((m) => m.url).filter((s) => !!s);
    const upVideoUrls = orderedVideos.map((m) => m.url).filter((s) => !!s);
    const upAudioUrls = orderedAudios.map((m) => m.url).filter((s) => !!s);
    const dedupe = (items: string[]) => {
      const out: string[] = [];
      for (const item of items) if (item && !out.includes(item)) out.push(item);
      return out;
    };
    return {
      prompt: prompts.join('\n').trim(),
      imageUrls: dedupe([...upImageUrls, ...localRefImages]),
      videoUrls: dedupe([...upVideoUrls, ...localRefVideos]),
      audioUrls: dedupe([...upAudioUrls, ...localRefAudios]),
    };
  };

  // 本地 URL 转 base64(veo/seedance 路径使用;grok 可直接传 URL)
  const urlToBase64 = async (url: string): Promise<string> => {
    const r = await fetch(url);
    const blob = await r.blob();
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  };

  const externalAbortRef = useRef<AbortController | null>(null);
  const stopPoll = () => {
    externalAbortRef.current?.abort();
    if (pollTimer.current) {
      window.clearInterval(pollTimer.current);
      pollTimer.current = null;
    }
  };

  useEffect(() => () => stopPoll(), []);

  // 切主模型时重置所有参数为该模型默认值(避免跨模型参数遗留)
  const switchMainModel = (nextId: string) => {
    const def = VIDEO_MODELS.find((m) => m.id === nextId) || VIDEO_MODELS[0];
    const nextModel = def.apiModelOptions[0].value;
    update({
      mainId: def.id,
      model: nextModel,
      ratio: def.defaultRatio,
      duration: def.defaultDuration ?? def.durations?.[0],
      resolution: def.defaultResolution || '',
      ...(nextModel === 'grok-imagine-video-1.5' ? { gkfMode: 'image_to_video' } : {}),
    });
  };

  // v1.2.9.11: 返回 Promise，调用方 await 直到任务真正成功/失败/超时才 resolve/reject。
  //   原设计中 startPolling 启动 setInterval 后立即返回 → handleGenerate 提交成功后也立即返回 →
  //   useRunTrigger 认为 runFn 完成 markDone(true)。 但实际任务 videoUrl 还未赋值 → LoopNode awaitNode
  //   立即继续 → extractFromNode 读不到 videoUrl → result=null → failCount++。
  //   修复: 轮询完成才 resolve，handleGenerate await 它，markDone 时机=任务真正结束。
  const startPolling = (tid: string): Promise<void> => {
    stopPoll();
    return new Promise<void>((resolve, reject) => {
      let elapsed = 0;
      const POLL_INT = VIDEO_POLL_INTERVAL_MS;
      const MAX = VIDEO_MAX_POLL; // 60 分钟
      let lastProgress = '';
      let pollInFlight = false;
      pollTimer.current = window.setInterval(async () => {
        if (pollInFlight) return;
        pollInFlight = true;
        elapsed += 1;
        if (elapsed > MAX) {
          stopPoll();
          update({ status: 'error', error: '轮询超时' });
          setError('轮询超时');
          logBus.error('轮询超时', src);
          reject(new Error('轮询超时'));
          return;
        }
        try {
          const r = isSeedanceModel
            ? await querySeedance(tid)
            : await queryVideo(tid, apiModel);
          if (r.progress && r.progress !== lastProgress) {
            lastProgress = r.progress;
            logBus.debug(`[${elapsed}/${MAX}] status=${r.status} progress=${r.progress}`, src);
          }
          if ((r.status === 'SUCCESS' || r.status === 'succeeded') && r.videoUrl) {
            stopPoll();
            update({ status: 'success', videoUrl: r.videoUrl, videoUrls: [r.videoUrl], progress: '100%' });
            logBus.success(`任务完成 → ${r.videoUrl}`, src);
            taskCompletionSound.notifyComplete(id, 'video');
            resolve();
          } else if (r.status === 'FAILURE' || r.status === 'failed') {
            stopPoll();
            const msg = r.failReason || '生成失败';
            update({ status: 'error', error: msg });
            setError(msg);
            logBus.error(`生成失败: ${msg}`, src);
            reject(new Error(msg));
          } else {
            update({ status: 'polling', progress: r.progress || '' });
          }
        } catch (e: any) {
          // 偶尔失败不停止
          console.warn('轮询出错', e?.message);
        } finally {
          pollInFlight = false;
        }
      }, POLL_INT);
    });
  };

  // FAL 轮询
  const falPollRef = useRef<{ responseUrl?: string; endpoint?: string; requestId?: string } | null>(null);

  // v1.2.9.11: 同样改造为 Promise（理由同 startPolling）
  const startFalPolling = (): Promise<void> => {
    stopPoll();
    return new Promise<void>((resolve, reject) => {
      let elapsed = 0;
      const POLL_INT = VIDEO_FAL_POLL_INTERVAL_MS;
      const MAX = VIDEO_FAL_MAX_POLL; // 60分钟
      let pollInFlight = false;
      pollTimer.current = window.setInterval(async () => {
        if (pollInFlight) return;
        pollInFlight = true;
        elapsed += 1;
        if (elapsed > MAX) {
          stopPoll();
          update({ status: 'error', error: 'FAL 轮询超时' });
          setError('FAL 轮询超时');
          logBus.error('FAL 轮询超时', src);
          reject(new Error('FAL 轮询超时'));
          return;
        }
        try {
          const r = await queryVideoFal(falPollRef.current!);
          if (elapsed % 10 === 0) logBus.debug(`[FAL ${elapsed}/${MAX}] status=${r.status}`, src);
          if (r.status === 'completed' && r.videoUrl) {
            stopPoll();
            update({ status: 'success', videoUrl: r.videoUrl, videoUrls: [r.videoUrl], progress: '100%' });
            logBus.success(`FAL 视频完成 → ${r.videoUrl}`, src);
            taskCompletionSound.notifyComplete(id, 'video');
            resolve();
          } else if (r.status === 'failed') {
            stopPoll();
            const msg = r.error || 'FAL 生成失败';
            update({ status: 'error', error: msg });
            setError(msg);
            logBus.error(`FAL 生成失败: ${msg}`, src);
            reject(new Error(msg));
          } else {
            update({ status: 'polling', progress: `${Math.min(95, Math.round(20 + elapsed / MAX * 75))}%` });
          }
        } catch (e: any) {
          console.warn('FAL 轮询出错', e?.message);
        } finally {
          pollInFlight = false;
        }
      }, POLL_INT);
    });
  };

  const handleGenerate = async () => {
    setError(null);
    const { prompt: upstreamPrompt, imageUrls, videoUrls, audioUrls } = collectUpstream();
    // @提及只决定「哪些素材优先入选」（模型可用参考图数量有限时，保证被引用的素材一定进来），
    // 不改变素材顺序：发送顺序始终跟随节点里的素材预览顺序，与统一角标 @image1 / @video2 / @audio3 一致。
    const imageCandidates = [...orderedImages, ...localRefMaterials.filter((m) => m.kind === 'image')];
    const videoCandidates = [...orderedVideos, ...localRefMaterials.filter((m) => m.kind === 'video')];
    const audioCandidates = [...orderedAudios, ...localRefMaterials.filter((m) => m.kind === 'audio')];
    const imageMentionMaterials = orderSelectionByMaterials(
      selectMentionedMaterials(
        imageCandidates,
        promptMentions,
        Math.max(1, maxMentionRefs || modelDef.maxRefImages || 8),
        ['image'],
      ),
      imageCandidates,
    );
    const videoMentionMaterials = orderSelectionByMaterials(
      selectMentionedMaterials(videoCandidates, promptMentions, maxMentionVideos, ['video']),
      videoCandidates,
    );
    const audioMentionMaterials = orderSelectionByMaterials(
      selectMentionedMaterials(audioCandidates, promptMentions, maxMentionAudios, ['audio']),
      audioCandidates,
    );
    const selectedMentionMaterials = [...imageMentionMaterials, ...videoMentionMaterials, ...audioMentionMaterials];
    const prioritizeUrls = (urls: string[], selected: Material[], limit: number) => {
      const picked = selected.map((material) => material.url).filter(Boolean);
      return [...picked, ...urls.filter((url) => !picked.includes(url))].slice(0, Math.max(0, limit));
    };
    const resolvedLocalPrompt = resolveMediaMentions(localPrompt, promptMentions, selectedMentionMaterials);
    const finalPrompt = (upstreamPrompt || resolvedLocalPrompt || '').trim();
    if (!finalPrompt) {
      setError('未连接 text 节点也未填写 prompt');
      logBus.error('生成中止: 缺少 prompt', src);
      return;
    }
    if (isVeoOmni && imageUrls.length === 0) {
      setError('veo-omni-10s 需要 1 张参考图');
      logBus.error('生成中止: veo-omni-10s 缺少参考图', src);
      return;
    }
    taskCompletionSound.primeAudio();
      update({ status: 'submitting', error: null, videoUrl: null, videoUrls: [], taskId: null });
    try {
      if (isExternalSelected && providerSelection.provider) {
        const providerModel = externalProviderModel;
        const refs = prioritizeUrls(imageUrls, imageMentionMaterials, Math.max(1, maxMentionRefs || modelDef.maxRefImages || 8));
        const videoRefs = prioritizeUrls(videoUrls, videoMentionMaterials, maxMentionVideos);
        const audioRefs = prioritizeUrls(audioUrls, audioMentionMaterials, maxMentionAudios);
        logBus.info(
          isJimengSeedanceSelected
            ? `扩展平台视频提交: ${providerSelection.provider.label || providerSelection.provider.id} · ${providerModel} · 图${refs.length}/视${videoRefs.length}/音${audioRefs.length}`
            : `扩展平台视频提交: ${providerSelection.provider.label || providerSelection.provider.id} · ${providerModel} · refs=${refs.length}`,
          src,
        );
        const externalController = new AbortController();
        externalAbortRef.current = externalController;
        const r = await generateExternalVideo({
          providerId: providerSelection.provider.id,
          providerModel,
          model: providerModel,
          prompt: finalPrompt,
          aspect_ratio: ratio,
          ratio,
          duration,
          resolution,
          seed: seed > 0 ? seed : undefined,
          images: refs,
          videos: videoRefs,
          audios: audioRefs,
          providerParams: isJimengSeedanceSelected
            ? { ...providerParams, frameMode: jimengSeedanceMode }
            : providerParams,
        }, providerSelection.provider.protocol === 'openai-compatible' ? {
          signal: externalController.signal,
          onSubmitted: (taskId) => {
            update({ status: 'polling', taskId, lastPrompt: finalPrompt, progress: '已提交，等待生成' });
            logBus.info(`扩展视频任务已提交 taskId=${taskId}`, src);
          },
        } : undefined);
        if (externalController.signal.aborted) return;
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
        });
        logBus.success(`扩展平台视频完成 → ${nextVideoUrl}`, src);
        taskCompletionSound.notifyComplete(id, 'video');
        return;
      }

      // === FAL 分支 ===
      if (isFal && falReg) {
        const falMaxRefs =
          falReg.paramKind === 'grok-fal' && (isGrokFalV15 || gkfMode !== 'reference_to_video')
            ? 1
            : falReg.maxRefImages;
        const refs = prioritizeUrls(imageUrls, imageMentionMaterials, falMaxRefs);
        let images: string[] | undefined;
        if (refs.length > 0) {
          // FAL 参考图直传 URL 或 base64，后端会处理上传
          images = refs;
        }

        const falReq: VideoFalSubmitRequest = { apiModel, prompt: finalPrompt };
        if (images && images.length) falReq.images = images;

        if (falReg.paramKind === 'veo-fal') {
          falReq.aspect_ratio = vfRatio;
          falReq.duration = vfDuration;
          falReq.resolution = vfResolution;
          falReq.generate_audio = vfAudio;
          falReq.safety_tolerance = vfSafety;
        } else if (falReg.paramKind === 'grok-fal') {
          const effectiveGkfMode = isGrokFalV15 ? 'image_to_video' : gkfMode;
          const pastedReferenceUrls = isGrokFalV15
            ? []
            : splitGrokFalRefUrls(gkfReferenceUrls).slice(0, Math.max(0, 7 - (images?.length || 0)));
          if (isGrokFalV15 && (!images || images.length === 0)) {
            throw new Error('Grok Video 1.5 需要至少 1 张参考图');
          }
          if (!isGrokFalV15 && effectiveGkfMode === 'reference_to_video' && (!images || images.length === 0) && pastedReferenceUrls.length === 0) {
            throw new Error('Grok FAL 参考生视频需要至少 1 张参考图或 URL');
          }
          falReq.gkMode = effectiveGkfMode;
          if (!isGrokFalV15) {
            falReq.gkRatio = effectiveGkfMode === 'reference_to_video' && gkfRatio === 'auto' ? '16:9' : gkfRatio;
          }
          falReq.gkDuration = gkfDuration;
          falReq.resolution = gkfResolution;
          falReq.image_mode = falReg.defaultImageMode || 'base64';
          if (pastedReferenceUrls.length) falReq.gkReferenceUrls = pastedReferenceUrls;
        } else if (falReg.paramKind === 'sora-fal') {
          if (soraMode === 'image_to_video' && (!images || images.length === 0)) {
            throw new Error('Sora2 图生视频需要 1 张参考图');
          }
          falReq.soraMode = soraMode;
          falReq.soraRatio = soraRatio;
          falReq.soraDuration = soraDuration;
          falReq.soraResolution = soraResolution;
          falReq.soraDeleteVideo = soraDeleteVideo;
          falReq.soraBlockIp = soraBlockIp;
          falReq.soraCharacterIds = soraCharacterIds;
          falReq.image_mode = falReg.defaultImageMode || 'base64';
        }

        const falInfo =
          falReg.paramKind === 'veo-fal'
            ? `ratio=${vfRatio} dur=${vfDuration} res=${vfResolution} audio=${vfAudio}`
            : falReg.paramKind === 'grok-fal'
              ? isGrokFalV15
                ? `model=1.5 mode=image_to_video dur=${gkfDuration}s res=${gkfResolution} image=${falReg.defaultImageMode || 'base64'}`
                : `mode=${gkfMode} ratio=${gkfMode === 'reference_to_video' && gkfRatio === 'auto' ? '16:9' : gkfRatio} dur=${gkfDuration}s res=${gkfResolution} image=${falReg.defaultImageMode || 'base64'} urls=${splitGrokFalRefUrls(gkfReferenceUrls).length}`
              : `mode=${soraMode} ratio=${soraRatio} dur=${soraDuration}s res=${soraResolution} image=base64`;
        logBus.info(
          `提交 FAL 视频: ${apiModel} ${falInfo} refs=${images?.length || 0} prompt="${finalPrompt.slice(0, 30)}…"`,
          src,
        );

        const r = await submitVideoFal(falReq);
        if (r.sync && r.videoUrl) {
          update({ status: 'success', videoUrl: r.videoUrl, videoUrls: [r.videoUrl], lastPrompt: finalPrompt, progress: '100%' });
          logBus.success(`FAL 同步完成 → ${r.videoUrl}`, src);
          taskCompletionSound.notifyComplete(id, 'video');
        } else {
          falPollRef.current = { responseUrl: r.responseUrl, endpoint: r.endpoint, requestId: r.requestId };
          update({ status: 'polling', lastPrompt: finalPrompt, progress: '15%' });
          logBus.info(`FAL 异步任务 requestId=${r.requestId} 进入轮询…`, src);
          // v1.2.9.11: await 让 useRunTrigger 等到任务真正完成才 markDone
          await startFalPolling();
        }
        return;
      }

      // === 原有通用 API 分支 ===
      // 参考图预处理:
      //   - Grok: 直接传 URL (本地 /files/* 也可,后端会转上游 URL)
      //   - Veo / Sora2 / Seedance: 转 base64
      if (isSeedanceModel) {
        const refs = prioritizeUrls(imageUrls, imageMentionMaterials, maxMentionRefs);
        const videoRefs = prioritizeUrls(videoUrls, videoMentionMaterials, maxMentionVideos);
        const audioRefs = prioritizeUrls(audioUrls, audioMentionMaterials, maxMentionAudios);
        const seedanceReq: SeedanceSubmitRequest = {
          nodeId: id,
          model: apiModel,
          prompt: finalPrompt,
          ratio,
          duration: Number(duration),
          resolution,
          generate_audio: generateAudio,
          return_last_frame: returnLastFrame,
          watermark,
          output_format: outputFormat,
          seed: seed > 0 ? seed : undefined,
          refImages: refs,
          videos: videoRefs,
          audios: audioRefs,
          omni_reference_task_type: videoRefs.length ? 'auto' : undefined,
        };
        const frameMode = normalizeJimengSeedanceMode(providerParams.frameMode ?? d?.jimengFrameMode);
        if (frameMode === 'first' && refs[0]) seedanceReq.firstFrame = refs[0];
        if (frameMode === 'firstlast' && refs.length > 1) {
          seedanceReq.firstFrame = refs[0];
          seedanceReq.lastFrame = refs[1];
          seedanceReq.refImages = refs.slice(2);
        }
        logBus.info(`Seedance 片段提交: ${apiModel} ${duration}s ${ratio} ${resolution} refs=${refs.length} videos=${videoRefs.length}`, src);
        const r = await submitSeedance(seedanceReq);
        update({ status: 'polling', taskId: r.taskId, lastPrompt: finalPrompt, progress: '0%' });
        await startPolling(r.taskId);
        return;
      }

      const refs = prioritizeUrls(imageUrls, imageMentionMaterials, isVeoOmni ? 1 : modelDef.maxRefImages);
      let images: string[] | undefined;
      if (modelDef.supportImages && refs.length > 0) {
        if (modelDef.kind === 'grok') {
          images = refs;
        } else {
          const arr: string[] = [];
          for (const u of refs) {
            try { arr.push(await urlToBase64(u)); }
            catch (e) { console.warn('图像编码失败', e); }
          }
          if (arr.length) images = arr;
        }
      }

      // 按 kind 走不同字段(完全对齐 gpt-image-2-web payload)
      const payload: VideoSubmitRequest = { model: apiModel, prompt: finalPrompt };
      if (modelDef.kind === 'grok') {
        payload.ratio = ratio;
        payload.duration = Number(duration) || modelDef.defaultDuration || 15;
        payload.resolution = resolution || modelDef.defaultResolution || '720P';
        if (seed > 0) payload.seed = seed;
      } else if (modelDef.kind === 'sora') {
        payload.aspect_ratio = ratio;
        payload.duration = Number(duration) || modelDef.defaultDuration || 15;
        payload.private = soraPrivate;
        if (seed > 0) payload.seed = seed;
      } else {
        // veo / seedance
        payload.aspect_ratio = ratio;
        if (isVeoOmni) {
          payload.duration = 10;
        } else {
          payload.enhance_prompt = enhancePrompt;
          if (enableUpsample) payload.enable_upsample = true;
        }
        if (seed > 0) payload.seed = seed;
      }
      if (images && images.length) payload.images = images;

      logBus.info(
        `提交任务: kind=${modelDef.kind} model=${apiModel} ratio=${ratio}` +
        (modelDef.kind === 'grok'
          ? ` duration=${payload.duration}s resolution=${payload.resolution}`
          : modelDef.kind === 'sora'
            ? ` duration=${payload.duration}s private=${payload.private}`
            : isVeoOmni
              ? ' duration=10s endpoint=/v1/videos'
              : ` enhance=${payload.enhance_prompt}`) +
        ` refs=${images?.length || 0} prompt="${finalPrompt.slice(0, 30)}…"`,
        src,
      );

      const r = await submitVideo(payload);
      update({ status: 'polling', taskId: r.taskId, lastPrompt: finalPrompt, progress: '0%' });
      logBus.info(`异步任务已提交 taskId=${r.taskId} 进入轮询…`, src);
      // v1.2.9.11: await 让 useRunTrigger 等到任务真正完成才 markDone
      await startPolling(r.taskId);
    } catch (e: any) {
      const msg = e?.message || '提交失败';
      if (e?.name === 'AbortError') return;
      setError(msg);
      update({ status: 'error', error: msg });
      logBus.error(`提交失败: ${msg}`, src);
    }
  };

  const handleStop = () => {
    stopPoll();
    update({ status: 'idle' });
    logBus.warn('用户主动停止', src);
  };

  // 批量运行接入
  useRunTrigger(id, async () => {
    if (status === 'submitting' || status === 'polling') return;
    await handleGenerate();
  }, 'video');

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
      const cap = isSeedanceModel ? modelDef.maxRefImages : isJimengSeedanceSelected ? JIMENG_SEEDANCE_LIMITS.images : (modelDef.maxRefImages || 7) + 4;
      if (cur.length >= cap) return;
      update({ localRefImages: [...cur, payload.url] });
    } else if (payload.kind === 'video' && payload.url && (isSeedanceModel || isJimengSeedanceSelected)) {
      const cur = Array.isArray(d?.localRefVideos) ? d.localRefVideos : [];
      if (cur.indexOf(payload.url) !== -1 || cur.length >= maxMentionVideos) return;
      update({ localRefVideos: [...cur, payload.url] });
    } else if (payload.kind === 'audio' && payload.url && (isSeedanceModel || isJimengSeedanceSelected)) {
      const cur = Array.isArray(d?.localRefAudios) ? d.localRefAudios : [];
      if (cur.indexOf(payload.url) !== -1 || cur.length >= maxMentionAudios) return;
      update({ localRefAudios: [...cur, payload.url] });
    } else if (payload.kind === 'text' && typeof payload.text === 'string') {
      update({ prompt: payload.text });
    }
  };
  const { dropProps, isAccepting } = useMaterialDropTarget({
    id,
    accepts: isSeedanceModel || isJimengSeedanceSelected ? ['image', 'video', 'audio', 'text'] : ['image', 'text'],
    onDrop: handleDrop,
  });

  const isBusy = status === 'submitting' || status === 'polling';
  const refsCount = orderedImages.length + localRefImages.length;
  const videoRefsCount = orderedVideos.length + localRefVideos.length;
  const audioRefsCount = orderedAudios.length + localRefAudios.length;
  const previewTitle = isJimengSeedanceSelected
    ? `上游素材 · 图${Math.min(refsCount, JIMENG_SEEDANCE_LIMITS.images)}/${JIMENG_SEEDANCE_LIMITS.images} 视${Math.min(videoRefsCount, JIMENG_SEEDANCE_LIMITS.videos)}/${JIMENG_SEEDANCE_LIMITS.videos} 音${Math.min(audioRefsCount, JIMENG_SEEDANCE_LIMITS.audios)}/${JIMENG_SEEDANCE_LIMITS.audios}`
    : `上游素材 · 参考图 ${Math.min(refsCount, maxMentionRefs)}/${maxMentionRefs}`;
  const videoAccent = themeTokens.portVideo || themeTokens.accent;
  const nodeBorderColor = selected
    ? themeTokens.borderStrong
    : isAccepting
      ? themeTokens.success
      : themeTokens.border;
  const nodeCardStyle: CSSProperties = {
    background: themeTokens.nodeBg,
    borderColor: nodeBorderColor,
    borderRadius: themeTokens.radiusNode,
    color: themeTokens.textMain,
    backdropFilter: 'blur(8px)',
    boxShadow: isAccepting
      ? `0 0 0 2px color-mix(in srgb, ${themeTokens.success} 42%, transparent), 0 12px 30px color-mix(in srgb, ${themeTokens.success} 18%, transparent)`
      : selected
        ? `${themeTokens.shadowPanel}, 0 0 0 2px color-mix(in srgb, ${themeTokens.borderStrong} 32%, transparent)`
        : themeTokens.shadowPanel,
  };
  const handleStyle: CSSProperties = {
    background: videoAccent,
    border: `2px solid ${themeTokens.panelBgElevated}`,
    boxShadow: `0 0 0 4px color-mix(in srgb, ${videoAccent} 18%, transparent), 0 0 12px color-mix(in srgb, ${videoAccent} 36%, transparent)`,
  };
  const iconStyle: CSSProperties = {
    background: `color-mix(in srgb, ${videoAccent} 18%, transparent)`,
    color: videoAccent,
    boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${videoAccent} 46%, transparent)`,
  };

  return (
    <div
      {...dropProps}
      className="t8-video-node relative rounded-xl border-2 transition-all w-[300px]"
      style={nodeCardStyle}
    >
      <Handle type="target" position={Position.Left} style={handleStyle} />
      <Handle type="source" position={Position.Right} style={handleStyle} />

      <div className="flex items-center gap-2 px-3 py-2 border-b border-white/10" style={{ borderColor: themeTokens.border }}>
        <div
          className="w-6 h-6 rounded flex items-center justify-center"
          style={iconStyle}
        >
          <VideoIcon size={13} />
        </div>
        <div className="flex-1">
          <div className="text-sm font-semibold text-white" style={{ color: themeTokens.textMain }}>视频</div>
          <div className="text-[10px] text-white/40" style={{ color: themeTokens.textDim }}>
            {isExternalSelected && providerSelection.provider
              ? `${providerSelection.provider.label || providerSelection.provider.id} · ${externalProviderModel || '未选模型'}`
              : `${modelDef.label} · ${modelDef.kind}`}
          </div>
        </div>
      </div>

      <div className="p-2.5 space-y-2" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex min-w-0 items-center gap-1.5">
          {videoAdvancedProviders.length > 0 && (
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
                const nextModels = advancedProviderModelOptions(provider, 'video');
                update({
                  providerSource: provider.protocol,
                  providerId: provider.id,
                  providerModel: nextModels[0] || '',
                });
              }}
              title="来源"
              aria-label="来源"
              className="w-[42%] shrink-0 rounded bg-white/5 border border-white/10 px-2 py-1 text-xs font-semibold text-white outline-none focus:border-white/30"
            >
              <option value="zhenzhen" className="bg-zinc-900">通用 API</option>
              {videoAdvancedProviders.map((provider) => (
                <option key={provider.id} value={provider.id} className="bg-zinc-900">
                  {provider.label || provider.id}
                </option>
              ))}
            </select>
          )}
          {isExternalSelected && providerSelection.provider ? (
            <select
              value={externalProviderModel}
              onChange={(e) => update({ providerModel: e.target.value })}
              title="模型"
              aria-label="模型"
              className="min-w-0 flex-1 rounded bg-white/5 border border-white/10 px-2 py-1 text-xs text-white outline-none focus:border-white/30"
            >
              {externalModelOptions.length ? externalModelOptions.map((m) => (
                <option key={m} value={m} className="bg-zinc-900">{m}</option>
              )) : <option value="" className="bg-zinc-900">无可用模型</option>}
            </select>
          ) : (
            <select
              value={modelDef.id}
              onChange={(e) => switchMainModel(e.target.value)}
              title="模型"
              aria-label="模型"
              className="min-w-0 flex-1 rounded bg-white/5 border border-white/10 px-2 py-1 text-xs text-white outline-none focus:border-white/30"
            >
              {VIDEO_MODELS.map((m) => (
                <option key={m.id} value={m.id} className="bg-zinc-900">{m.label}</option>
              ))}
            </select>
          )}
        </div>

        {savedExternalMissing && (
          <div className="text-[10px] text-amber-200 bg-amber-500/10 border border-amber-500/20 rounded px-2 py-1">
            当前画布记录的扩展平台未启用或不存在，已临时回到默认来源。
          </div>
        )}

        {/* 子模型(主项目 veo_model / gk_model) */}
        {!isExternalSelected && modelDef.apiModelOptions.length > 1 && (
          <div>
            <label className="text-[10px] text-white/50 block mb-1">具体模型</label>
            <select
              value={apiModel}
              onChange={(e) => {
                const nextModel = e.target.value;
                update({
                  model: nextModel,
                  ...(nextModel === 'grok-imagine-video-1.5' ? { gkfMode: 'image_to_video' } : {}),
                  ...(nextModel === 'sora-2-zhenzhen' ? { ratio: '16:9', duration: 15, resolution: '' } : {}),
                  ...(nextModel === 'veo-omni-10s' ? { ratio: '16:9', duration: 10, resolution: '' } : {}),
                });
              }}
              className="w-full rounded bg-white/5 border border-white/10 px-2 py-1 text-xs text-white outline-none focus:border-white/30"
            >
              {modelDef.apiModelOptions.map((o) => (
                <option key={o.value} value={o.value} className="bg-zinc-900">{o.label}</option>
              ))}
            </select>
          </div>
        )}

        {/* === FAL 专属参数面板 === */}
        {showBuiltinFalControls && falReg?.paramKind === 'veo-fal' && (
          <>
            <div className="grid grid-cols-2 gap-1.5">
              <div>
                <label className="text-[10px] text-white/50 block mb-1">比例 (FAL)</label>
                <select value={vfRatio} onChange={(e) => updateRatio('vfRatio', e.target.value)} className="w-full rounded bg-white/5 border border-white/10 px-2 py-1 text-xs text-white outline-none focus:border-white/30">
                  {VEO_FAL_RATIOS.map((r) => <option key={r} value={r} className="bg-zinc-900">{r}</option>)}
                </select>
              </div>
              <div>
                <label className="text-[10px] text-white/50 block mb-1">时长</label>
                <select value={vfDuration} onChange={(e) => update({ vfDuration: e.target.value })} className="w-full rounded bg-white/5 border border-white/10 px-2 py-1 text-xs text-white outline-none focus:border-white/30">
                  {VEO_FAL_DURATIONS.map((d) => <option key={d} value={d} className="bg-zinc-900">{d}</option>)}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <div>
                <label className="text-[10px] text-white/50 block mb-1">分辨率</label>
                <select value={vfResolution} onChange={(e) => update({ vfResolution: e.target.value })} className="w-full rounded bg-white/5 border border-white/10 px-2 py-1 text-xs text-white outline-none focus:border-white/30">
                  {VEO_FAL_RESOLUTIONS.map((r) => <option key={r} value={r} className="bg-zinc-900">{r}</option>)}
                </select>
              </div>
              <div>
                <label className="text-[10px] text-white/50 block mb-1">安全等级</label>
                <select value={String(vfSafety)} onChange={(e) => update({ vfSafety: Number(e.target.value) })} className="w-full rounded bg-white/5 border border-white/10 px-2 py-1 text-xs text-white outline-none focus:border-white/30">
                  {[1,2,3,4,5,6].map((s) => <option key={s} value={s} className="bg-zinc-900">{s}</option>)}
                </select>
              </div>
            </div>
            <label className="flex items-center gap-1 text-[10px] text-white/60 cursor-pointer">
              <input type="checkbox" checked={vfAudio} onChange={(e) => update({ vfAudio: e.target.checked })} className="accent-rose-400" />
              生成音频
            </label>
          </>
        )}

        {showBuiltinFalControls && falReg?.paramKind === 'grok-fal' && (
          <>
            {isGrokFalV15 ? (
              <div className="rounded border border-white/10 bg-white/5 px-2 py-1.5 text-[10px] leading-relaxed text-white/60">
                Grok Video 1.5 仅支持图生视频，必须有 1 张参考图；图像传入模式默认 Base64，不发送比例参数。
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-1.5">
                <div>
                  <label className="text-[10px] text-white/50 block mb-1">模式 (FAL)</label>
                  <select
                    value={gkfMode}
                    onChange={(e) => {
                      const next = e.target.value as 'image_to_video' | 'reference_to_video';
                      update({
                        gkfMode: next,
                        ...(next === 'reference_to_video' && gkfRatio === 'auto' ? { gkfRatio: '16:9' } : {}),
                      });
                    }}
                    className="w-full rounded bg-white/5 border border-white/10 px-2 py-1 text-xs text-white outline-none focus:border-white/30"
                  >
                    {GROK_FAL_MODES.map((m) => <option key={m.value} value={m.value} className="bg-zinc-900">{m.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-[10px] text-white/50 block mb-1">比例 (FAL)</label>
                  <select value={gkfRatio} onChange={(e) => updateRatio('gkfRatio', e.target.value)} className="w-full rounded bg-white/5 border border-white/10 px-2 py-1 text-xs text-white outline-none focus:border-white/30">
                    {GROK_FAL_RATIOS.map((r) => <option key={r} value={r} className="bg-zinc-900">{r}</option>)}
                  </select>
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-1.5">
              <div>
                <label className="text-[10px] text-white/50 block mb-1">时长(s)</label>
                <input type="number" value={gkfDuration} min={1} max={MAX_VIDEO_SECONDS} onChange={(e) => update({ gkfDuration: normalizeVideoSeconds(Number(e.target.value) || 6, false, 1) })} className="w-full rounded bg-white/5 border border-white/10 px-2 py-1 text-xs text-white outline-none focus:border-white/30" />
              </div>
              <div>
                <label className="text-[10px] text-white/50 block mb-1">分辨率</label>
                <select value={gkfResolution} onChange={(e) => update({ gkfResolution: e.target.value })} className="w-full rounded bg-white/5 border border-white/10 px-2 py-1 text-xs text-white outline-none focus:border-white/30">
                  {GROK_FAL_RESOLUTIONS.map((r) => <option key={r} value={r} className="bg-zinc-900">{r}</option>)}
                </select>
              </div>
            </div>
            {!isGrokFalV15 && gkfMode === 'reference_to_video' && (
              <div>
                <label className="text-[10px] text-white/50 block mb-1">公开参考 URL(可选)</label>
                <textarea
                  value={gkfReferenceUrls}
                  onChange={(e) => update({ gkfReferenceUrls: e.target.value })}
                  placeholder="每行或逗号分隔，最多补足到 7 张"
                  className="w-full h-12 resize-none rounded bg-white/5 border border-white/10 px-2 py-1 text-xs text-white outline-none focus:border-white/30"
                />
              </div>
            )}
            <div className="text-[10px] text-white/45 leading-relaxed">
              {isGrokFalV15
                ? '只取第 1 张参考图，提交到 v1.5 image-to-video；Base64 为默认传入方式。'
                : gkfMode === 'reference_to_video'
                ? '参考生视频最多 7 张，优先使用上游/本地图，再补充 URL。'
                : '图生视频只取第 1 张参考图；无图时保留文生视频 fallback。'}
            </div>
          </>
        )}

        {showBuiltinFalControls && falReg?.paramKind === 'sora-fal' && (
          <>
            <div className="grid grid-cols-2 gap-1.5">
              <div>
                <label className="text-[10px] text-white/50 block mb-1">FAL Mode</label>
                <select value={soraMode} onChange={(e) => update({ soraMode: e.target.value })} className="w-full rounded bg-white/5 border border-white/10 px-2 py-1 text-xs text-white outline-none focus:border-white/30">
                  {SORA2_FAL_MODES.map((m) => <option key={m.value} value={m.value} className="bg-zinc-900">{m.label}</option>)}
                </select>
              </div>
              <div>
                <label className="text-[10px] text-white/50 block mb-1">比例</label>
                <select value={soraRatio} onChange={(e) => updateRatio('soraRatio', e.target.value)} className="w-full rounded bg-white/5 border border-white/10 px-2 py-1 text-xs text-white outline-none focus:border-white/30">
                  {SORA2_FAL_RATIOS.map((r) => <option key={r} value={r} className="bg-zinc-900">{r}</option>)}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <div>
                <label className="text-[10px] text-white/50 block mb-1">时长</label>
                <select value={String(soraDuration)} onChange={(e) => update({ soraDuration: Number(e.target.value) || 4 })} className="w-full rounded bg-white/5 border border-white/10 px-2 py-1 text-xs text-white outline-none focus:border-white/30">
                  {SORA2_FAL_DURATIONS.map((d) => <option key={d} value={d} className="bg-zinc-900">{d}s</option>)}
                </select>
              </div>
              <div>
                <label className="text-[10px] text-white/50 block mb-1">分辨率</label>
                <select value={soraResolution} onChange={(e) => update({ soraResolution: e.target.value })} className="w-full rounded bg-white/5 border border-white/10 px-2 py-1 text-xs text-white outline-none focus:border-white/30">
                  {SORA2_FAL_RESOLUTIONS.map((r) => <option key={r} value={r} className="bg-zinc-900">{r}</option>)}
                </select>
              </div>
            </div>
            <div>
              <label className="text-[10px] text-white/50 block mb-1">Character IDs</label>
              <input
                value={soraCharacterIds}
                onChange={(e) => update({ soraCharacterIds: e.target.value })}
                placeholder="id1, id2"
                className="w-full rounded bg-white/5 border border-white/10 px-2 py-1 text-xs text-white outline-none focus:border-white/30 placeholder:text-white/25"
              />
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <label className="flex items-center gap-1 text-[10px] text-white/60 cursor-pointer">
                <input type="checkbox" checked={soraDeleteVideo} onChange={(e) => update({ soraDeleteVideo: e.target.checked })} className="accent-rose-400" />
                Delete Video
              </label>
              <label className="flex items-center gap-1 text-[10px] text-white/60 cursor-pointer">
                <input type="checkbox" checked={soraBlockIp} onChange={(e) => update({ soraBlockIp: e.target.checked })} className="accent-rose-400" />
                Block IP
              </label>
            </div>
            <div className="rounded border border-white/10 bg-white/5 px-2 py-1 text-[10px] leading-relaxed text-white/45">
              默认用 Base64 传入第 1 张参考图；Auto 无图时走文生视频。
            </div>
          </>
        )}

        {isSoraZhenzhen && (
          <div className="rounded border border-white/10 bg-white/5 px-2 py-1.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold text-white/70">Sora2 Zhenzhen API</span>
              <span className="text-[9px] text-white/35">参考图 ≤ 1</span>
            </div>
            <label className="flex items-center gap-1.5 text-[10px] text-white/60 cursor-pointer">
              <input
                type="checkbox"
                checked={soraPrivate}
                onChange={(e) => update({ soraPrivate: e.target.checked })}
                className="accent-rose-400"
              />
              Private
            </label>
            <div className="text-[10px] text-white/40 leading-relaxed">
              提交到 /v2/videos/generations，真实模型名为 sora-2；参考图会转为裸 Base64。
            </div>
          </div>
        )}

        {isVeoOmni && (
          <div className="rounded border border-white/10 bg-white/5 px-2 py-1.5 text-[10px] leading-relaxed text-white/45">
            Veo Omni 走 /v1/videos，固定调用 omni_flash-10s，需要 1 张参考图；16:9=1280x720，9:16=720x1280。
          </div>
        )}

        {isJimengSeedanceSelected && (
          <div className="rounded border border-white/10 bg-white/5 p-1.5 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[10px] text-white/50">即梦模式</label>
              <span className="text-[9px] text-white/35">图9 / 视3 / 音3</span>
            </div>
            <select
              value={jimengSeedanceMode}
              onChange={(e) => updateProviderParams({ frameMode: e.target.value })}
              className="w-full rounded bg-white/5 border border-white/10 px-2 py-1 text-xs text-white outline-none focus:border-white/30"
            >
              {JIMENG_SEEDANCE_MODE_OPTIONS.map((item) => (
                <option key={item.value} value={item.value} className="bg-zinc-900">{item.label}</option>
              ))}
            </select>
            <div className="text-[10px] text-white/40 leading-relaxed">
              {jimengSeedanceMode === 'omni'
                ? '全能参考支持图片、视频和音频混合输入；纯多图也会走全能参考。'
                : jimengSeedanceMode === 'first'
                  ? '只取第 1 张图作为首帧。'
                  : jimengSeedanceMode === 'firstlast'
                    ? '取第 1 张为首帧，第 2 张为尾帧。'
                    : '仅使用图片序列生成智能多帧。'}
            </div>
          </div>
        )}

        {/* 比例(非 FAL 时显示原始控件) */}
        {isSeedanceModel && (
          <div className="rounded border border-rose-300/20 bg-rose-500/5 p-1.5 space-y-1.5">
            <div className="text-[10px] font-semibold text-rose-200/80">Seedance 2.5 片段设置</div>
            <div className="grid grid-cols-2 gap-1.5">
              <label className="flex items-center gap-1 text-[10px] text-white/60 cursor-pointer">
                <input type="checkbox" checked={generateAudio} onChange={(e) => update({ generateAudio: e.target.checked })} className="accent-rose-400" />
                生成音频
              </label>
              <label className="flex items-center gap-1 text-[10px] text-white/60 cursor-pointer">
                <input type="checkbox" checked={returnLastFrame} onChange={(e) => update({ returnLastFrame: e.target.checked })} className="accent-rose-400" />
                返回末帧
              </label>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <label className="text-[10px] text-white/50">格式
                <select value={outputFormat} onChange={(e) => update({ outputFormat: e.target.value })} className="mt-1 w-full rounded bg-white/5 border border-white/10 px-2 py-1 text-xs text-white">
                  <option value="mp4">MP4</option><option value="mov">MOV</option>
                </select>
              </label>
              <label className="flex items-center gap-1 text-[10px] text-white/60 cursor-pointer pt-4">
                <input type="checkbox" checked={watermark} onChange={(e) => update({ watermark: e.target.checked })} className="accent-rose-400" />
                水印
              </label>
            </div>
          </div>
        )}

        {showGenericVideoControls && (
        <div className="grid grid-cols-2 gap-1.5">
          <div>
            <label className="text-[10px] text-white/50 block mb-1">比例</label>
            <select
              value={ratio}
              onChange={(e) => updateRatio('ratio', e.target.value)}
              className="w-full rounded bg-white/5 border border-white/10 px-2 py-1 text-xs text-white outline-none focus:border-white/30"
            >
              {ratioOptions.map((r) => (
                <option key={r} value={r} className="bg-zinc-900">{r}</option>
              ))}
            </select>
          </div>
          {/* 时长(grok / seedance) */}
          {durationOptions.length > 0 && (
            <div>
              <label className="text-[10px] text-white/50 block mb-1">时长(s)</label>
              <select
                value={String(duration)}
                onChange={(e) => update({ duration: Number(e.target.value) })}
              className="w-full rounded bg-white/5 border border-white/10 px-2 py-1 text-xs text-white outline-none focus:border-white/30"
            >
                {durationOptions.map((s) => (
                  <option key={s} value={s} className="bg-zinc-900">{s}s</option>
                ))}
              </select>
            </div>
          )}
        </div>
        )}

        {/* 分辨率(仅 grok 非FAL) */}
        {showGenericVideoControls && resolutionOptions.length > 0 && (
          <div>
            <label className="text-[10px] text-white/50 block mb-1">分辨率</label>
            <select
              value={resolution || resolutionOptions[0]}
              onChange={(e) => update({ resolution: e.target.value })}
              className="w-full rounded bg-white/5 border border-white/10 px-2 py-1 text-xs text-white outline-none focus:border-white/30"
            >
              {resolutionOptions.map((r) => (
                <option key={r} value={r} className="bg-zinc-900">{r}</option>
              ))}
            </select>
          </div>
        )}

        {/* veo 专用选项(非FAL) */}
        {!isExternalSelected && !isFal && modelDef.kind === 'veo' && !isVeoOmni && (
          <div className="grid grid-cols-2 gap-1.5">
            <label className="flex items-center gap-1 text-[10px] text-white/60 cursor-pointer">
              <input
                type="checkbox"
                checked={enhancePrompt}
                onChange={(e) => update({ enhancePrompt: e.target.checked })}
                className="accent-rose-400"
              />
              Enhance Prompt
            </label>
            <label className="flex items-center gap-1 text-[10px] text-white/60 cursor-pointer">
              <input
                type="checkbox"
                checked={enableUpsample}
                onChange={(e) => update({ enableUpsample: e.target.checked })}
                className="accent-rose-400"
              />
              Upsample
            </label>
          </div>
        )}

        {/* Seed(非FAL) */}
        {showGenericVideoControls && (
        <div>
          <label className="text-[10px] text-white/50 block mb-1">Seed (0=随机)</label>
          <input
            type="number"
            value={seed}
            min={0}
            max={2147483647}
            onChange={(e) => update({ seed: Number(e.target.value) || 0 })}
            className="w-full rounded bg-white/5 border border-white/10 px-2 py-1 text-xs text-white outline-none focus:border-white/30"
          />
        </div>
        )}

        {/* 上游素材聚合预览区 (代替原「参考图(上游)」计数提示) */}
        {modelDef.supportImages && (
          <MaterialPreviewSection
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
            groups={previewGroups}
            actions={(
              <>
                <VideoReferenceUploadButton
                  nodeId={id}
                  limits={{ image: maxMentionRefs, video: maxMentionVideos, audio: maxMentionAudios }}
                  upstreamUrls={{
                    image: orderedImages.map(({ url }) => url),
                    video: orderedVideos.map(({ url }) => url),
                    audio: orderedAudios.map(({ url }) => url),
                  }}
                  soraImageMode={isFal && falReg?.paramKind === 'sora-fal'}
                  onError={setError}
                />
                <VideoImageResourcePicker
                  nodeId={id}
                  existingUrls={[...orderedImages.map(({ url }) => url), ...localRefImages]}
                  maxImages={maxMentionRefs}
                  addImages={(urls) => update({
                    localRefImages: [...localRefImages, ...urls],
                    ...(isFal && falReg?.paramKind === 'sora-fal' && soraMode === 'text_to_video'
                      ? { soraMode: 'image_to_video' }
                      : {}),
                  })}
                />
              </>
            )}
            title={previewTitle}
          />
        )}

        {/* 本地拖入参考素材 (Ctrl+拖拽自其他节点) */}
        {modelDef.supportImages && (localRefImages.length + localRefVideos.length + localRefAudios.length) > 0 && (
          <div className="rounded border border-emerald-400/30 bg-emerald-500/5 p-1.5 space-y-1">
            <div className="text-[10px] text-emerald-200/80">
              节点参考素材 · 图{localRefImages.length} 视{localRefVideos.length} 音{localRefAudios.length}
            </div>
            {localRefImages.length > 0 && (
              <div className="flex gap-1 flex-wrap">
                {localRefImages.map((u, i) => (
                  <div key={`img-${i}`} className="relative w-10 h-10">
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
                  <div key={`vid-${i}`} className="flex items-center gap-1">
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
                  <div key={`aud-${i}`} className="flex items-center gap-1">
                    <span
                      data-drag-source
                      data-drag-kind="audio"
                      data-drag-url={u}
                      data-drag-node-id={id}
                      onMouseDown={(e) => beginMaterialDrag(e, { kind: 'audio', url: u, sourceNodeId: id, previewUrl: u })}
                      className="text-[14px] cursor-grab"
                      title="按住 Ctrl 拖拽"
                    >
                      ♪
                    </span>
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
        <div>
          <label className="text-[10px] text-white/50 block mb-1">本地 Prompt(可选)</label>
          <MentionPromptInput
            title="视频 Prompt"
            value={localPrompt}
            mentions={promptMentions}
            materials={mentionMaterials}
            onChange={(value, mentions) => update({ prompt: value, promptMentions: mentions })}
            placeholder="备用:无上游连接时使用"
            isDark={isDark}
            promptTemplateKind="video"
            className="w-full h-12 resize-none rounded bg-white/5 border border-white/10 px-2 py-1 text-[11px] text-white outline-none focus:border-white/30 placeholder:text-white/30"
          />
        </div>

        {!isBusy ? (
          <button
            onClick={handleGenerate}
            className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 text-xs font-medium transition-colors"
          >
            <Sparkles size={12} /> 生成视频
          </button>
        ) : (
          <button
            onClick={handleStop}
            className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded bg-zinc-500/20 hover:bg-zinc-500/30 text-zinc-200 text-xs font-medium transition-colors"
          >
            <Square size={11} /> 停止({progress || (status === 'submitting' ? '提交中' : '排队中')})
          </button>
        )}

        {isBusy && (
          <div className="flex items-center gap-1 text-[10px] text-rose-200/80">
            <Loader2 size={11} className="animate-spin" />
            {status === 'submitting' ? '提交任务...' : `轮询中 ${progress}`}
            {taskId && <span className="ml-auto text-white/30">{taskId.slice(0, 10)}…</span>}
          </div>
        )}

        {error && (
          <div className="flex items-start gap-1 text-[10px] text-red-300 bg-red-500/10 border border-red-500/20 rounded px-2 py-1">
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
            style={{ aspectRatio: ratio.replace(':', '/') }}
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

export default memo(VideoNode);
