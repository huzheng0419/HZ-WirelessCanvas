import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Handle, NodeResizer, Position, useReactFlow, type NodeProps } from '@xyflow/react';
import {
  AlertCircle,
  Camera,
  GitCompare,
  Image as ImageIcon,
  Loader2,
  Palette,
  Maximize2,
  Plus,
  Sparkles,
  Undo2,
  WandSparkles,
  X,
} from 'lucide-react';
import { IMAGE_MODELS } from '../../providers/models';
import {
  generateExternalImage,
  generateLlm,
  queryImageStatus,
  submitImageAsync,
  uploadFile,
} from '../../services/generation';
import { useMaterialDropTarget } from '../../hooks/useMaterialDropTarget';
import { useRunTrigger } from '../../hooks/useRunTrigger';
import { logBus } from '../../stores/logs';
import { useApiKeysStore } from '../../stores/apiKeys';
import { taskCompletionSound } from '../../stores/taskCompletionSound';
import { useDragMaterialStore, type MaterialPayload } from '../../stores/dragMaterial';
import { useThemeStore } from '../../stores/theme';
import {
  advancedProviderModelOptions,
  advancedProvidersForNode,
  externalImageSizeFor,
} from '../../utils/advancedProviders';
import SmartImage from '../SmartImage';
import FullscreenImageViewer from '../FullscreenImageViewer';
import ImageCompareModal from '../ImageCompareModal';
import ImageHoverPreview from '../ImageHoverPreview';
import {
  extractImagesFromData,
  extractInputCandidatesFromData,
  isImageLikeUrl,
  type ImageCompareCandidate,
} from '../../utils/imageCompare';
import MentionPromptInput from './MentionPromptInput';
import { resolveMediaMentions, selectMentionedMaterials, type MediaMention } from './mediaMentions';
import { useHasAutoOutput } from './useHasAutoOutput';
import { useOrderedMaterials } from './useOrderedMaterials';
import { useUpdateNodeData } from './useUpdateNodeData';
import { useUpstreamMaterials, type Material } from './useUpstreamMaterials';
import ImageV3CameraDialog, {
  formatImageV3CameraPrompt,
  type ImageV3CameraParams,
} from './ImageV3CameraDialog';

const IMAGE_V3_MODELS = IMAGE_MODELS.filter((model) => model.paramKind !== 'mj');
const POLL_INTERVAL_MS = 2500;
const MAX_POLLS = 288;

const STYLE_PRESETS = [
  { id: 'none', label: '无风格', prompt: '' },
  { id: 'cinematic', label: '电影感', prompt: '电影级构图，真实光影，细腻色彩分级，高动态范围' },
  { id: 'concept', label: '概念设计', prompt: '专业概念设计，清晰形体，丰富材质，精细视觉开发' },
  { id: 'anime', label: '动画电影', prompt: '高品质动画电影风格，干净线条，层次鲜明，精致光影' },
  { id: 'photo', label: '商业摄影', prompt: '高端商业摄影，真实材质，专业棚拍布光，画面干净' },
] as const;

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

const ImageV3Node = ({ id, data, selected }: NodeProps) => {
  const d = data as any;
  const update = useUpdateNodeData(id);
  const hasAutoOutput = useHasAutoOutput(id);
  const rf = useReactFlow();
  const isDark = useThemeStore((state) => state.theme === 'dark');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const resumeTaskKeyRef = useRef('');
  const [error, setError] = useState<string | null>(null);
  const [isTitleEditing, setIsTitleEditing] = useState(false);
  const [cameraDialogOpen, setCameraDialogOpen] = useState(false);
  const [fullscreenUrl, setFullscreenUrl] = useState<string | null>(null);
  const [compareState, setCompareState] = useState<{
    resultUrl: string;
    candidates: ImageCompareCandidate[];
  } | null>(null);
  const [showStyles, setShowStyles] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const nodePointerDownRef = useRef<{ x: number; y: number; time: number } | null>(null);

  const rememberPointerDown = (event: React.PointerEvent) => {
    if (event.button !== 0) return;
    nodePointerDownRef.current = { x: event.clientX, y: event.clientY, time: Date.now() };
  };

  const prompt = String(d.prompt || '');
  const promptMentions: MediaMention[] = Array.isArray(d.promptMentions) ? d.promptMentions : [];
  const referenceImages: string[] = Array.isArray(d.referenceImages) ? d.referenceImages : [];
  const materialOrder: string[] = Array.isArray(d.materialOrder) ? d.materialOrder : [];
  const modelId = String(d.model || IMAGE_V3_MODELS[0]?.id || 'gpt-image-2');
  const modelDef = IMAGE_V3_MODELS.find((model) => model.id === modelId) || IMAGE_V3_MODELS[0];
  const apiModel = String(d.apiModel || modelDef.apiModel);
  const aspectRatio = String(d.aspectRatio || modelDef.defaultAspectRatio);
  const sizeLevel = String(d.sizeLevel || modelDef.defaultSize || '2K');
  const status = String(d.status || 'idle');
  const imageUrl = typeof d.imageUrl === 'string' ? d.imageUrl : '';
  const previousPrompt = typeof d.previousPrompt === 'string' ? d.previousPrompt : '';
  const cameraParams: ImageV3CameraParams = {
    cameraBodyId: d.cameraParams?.cameraBodyId || null,
    lensId: d.cameraParams?.lensId || null,
    focalLengthMm: Number.isFinite(d.cameraParams?.focalLengthMm) ? Number(d.cameraParams.focalLengthMm) : null,
    aperture: typeof d.cameraParams?.aperture === 'string' ? d.cameraParams.aperture : null,
  };
  const cameraActive = Object.values(cameraParams).some(Boolean);
  const quality = String(d.quality || 'auto');
  const imageCount = Math.max(1, Math.min(4, Number(d.imageCount || 1)));
  const advancedProviders = useApiKeysStore((state) => state.settings.advancedProviders);
  const imageProviders = useMemo(
    () => advancedProvidersForNode(advancedProviders, 'image'),
    [advancedProviders],
  );
  const selectedProviderId = String(d.imageV3ProviderId || 'builtin');
  const selectedProvider = imageProviders.find((provider) => provider.id === selectedProviderId) || null;
  const isExternalProvider = !!selectedProvider;
  const externalModels = selectedProvider ? advancedProviderModelOptions(selectedProvider, 'image') : [];
  const externalModel = String(d.providerModel || externalModels[0] || '');
  useEffect(() => {
    if (!isTitleEditing) return;
    window.requestAnimationFrame(() => {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    });
  }, [isTitleEditing]);

  const upstream = useUpstreamMaterials(id);
  const localImageMaterials = useMemo<Material[]>(
    () => referenceImages.map((url, index) => ({
      id: `image-v3-local:${url}`,
      kind: 'image',
      url,
      sourceNodeId: id,
      origin: 'local',
      label: `图片 ${index + 1}`,
    })),
    [id, referenceImages],
  );
  const allImages = useMemo(
    () => [...localImageMaterials, ...upstream.images],
    [localImageMaterials, upstream.images],
  );
  const orderedImages = useOrderedMaterials(allImages, materialOrder);
  const orderedTexts = useOrderedMaterials(upstream.texts, materialOrder);
  const maxReferences = isExternalProvider ? 9 : Math.max(1, modelDef.maxReferenceImages || 1);
  const mentionMaterials = orderedImages;

  const switchModel = (nextId: string) => {
    const next = IMAGE_V3_MODELS.find((model) => model.id === nextId) || IMAGE_V3_MODELS[0];
    update({
      model: next.id,
      apiModel: next.apiModel,
      aspectRatio: next.aspectRatios.includes(aspectRatio) ? aspectRatio : next.defaultAspectRatio,
      sizeLevel: next.sizes.includes(sizeLevel) ? sizeLevel : next.defaultSize,
    });
  };

  const handleFiles = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    if (!files.length) return;
    setError(null);
    try {
      const remaining = Math.max(0, maxReferences - referenceImages.length);
      const uploaded: string[] = [];
      for (const file of files.slice(0, remaining)) {
        const result = await uploadFile(file);
        uploaded.push(result.url);
      }
      update({ referenceImages: [...referenceImages, ...uploaded] });
    } catch (cause: any) {
      setError(cause?.message || '参考图上传失败');
    } finally {
      event.target.value = '';
    }
  };

  const removeLocalReference = (material: Material) => {
    if (material.origin !== 'local') return;
    update({ referenceImages: referenceImages.filter((url) => url !== material.url) });
  };

  const applyStyle = (preset: (typeof STYLE_PRESETS)[number]) => {
    const base = prompt.replace(/\n\n风格要求：.*$/s, '').trim();
    update({
      prompt: preset.prompt ? `${base}\n\n风格要求：${preset.prompt}`.trim() : base,
      selectedStyleId: preset.id,
      selectedStyleName: preset.label,
    });
    setShowStyles(false);
  };

  const optimizePrompt = async () => {
    if (!prompt.trim() || optimizing) return;
    setOptimizing(true);
    setError(null);
    try {
      const result = await generateLlm({
        model: 'gemini-3.1-flash-lite-preview',
        temperature: 0.45,
        max_tokens: 1200,
        messages: [
          {
            role: 'system',
            content: '你是专业的 AI 图像提示词优化师。保留用户原意和所有主体，只补全构图、景别、光影、材质、环境与画面质量。直接输出优化后的中文提示词，不要解释。',
          },
          { role: 'user', content: prompt.trim() },
        ],
      });
      const optimized = String(result.content || '').trim();
      if (!optimized) throw new Error('优化服务未返回内容');
      update({ previousPrompt: prompt, prompt: optimized });
    } catch (cause: any) {
      setError(cause?.message || '提示词优化失败');
    } finally {
      setOptimizing(false);
    }
  };

  const buildFinalPrompt = () => {
    const selectedMentionMaterials = selectMentionedMaterials(mentionMaterials, promptMentions, maxReferences, ['image']);
    const resolved = resolveMediaMentions(prompt, promptMentions, selectedMentionMaterials).trim();
    const upstreamPrompt = orderedTexts.map((item) => item.url).filter(Boolean).join('\n').trim();
    const base = resolved || upstreamPrompt;
    const cameraLine = formatImageV3CameraPrompt(cameraParams);
    return cameraLine ? `${base}\n\n摄影参数：${cameraLine}`.trim() : base;
  };

  const handleGenerate = async () => {
    if (status === 'generating') return;
    const finalPrompt = buildFinalPrompt();
    if (!finalPrompt) {
      setError('请输入提示词或连接上游文本节点');
      return;
    }
    setError(null);
    taskCompletionSound.primeAudio();
    update({ status: 'generating', progress: '0%', error: null });
    const source = `image-v3:${id.slice(0, 6)}`;
    try {
      const selectedMentionUrls = selectMentionedMaterials(mentionMaterials, promptMentions, maxReferences, ['image'])
        .map((item) => item.url)
        .filter(Boolean);
      const images = [
        ...selectedMentionUrls,
        ...orderedImages.map((item) => item.url).filter((url) => !!url && !selectedMentionUrls.includes(url)),
      ].slice(0, maxReferences);
      if (selectedProvider) {
        if (!externalModel) throw new Error('当前扩展供应商没有可用的图像模型');
        const result = await generateExternalImage({
          providerId: selectedProvider.id,
          provider: selectedProvider,
          providerModel: externalModel,
          model: externalModel,
          prompt: finalPrompt,
          size: externalImageSizeFor(aspectRatio, sizeLevel),
          images,
          n: imageCount,
          providerParams: {
            ...(d.providerParams || {}),
            quality,
            aspectRatio,
            sizeLevel,
            cameraParams,
          },
        });
        if (!result.imageUrls.length) throw new Error('扩展供应商完成请求但未返回图片');
        update({
          status: 'success',
          progress: '100%',
          imageUrl: result.imageUrls[0],
          imageUrls: result.imageUrls,
          remoteImageUrls: result.remoteImageUrls,
          taskId: result.taskId,
          lastPrompt: finalPrompt,
          usedI2I: images.length > 0,
        });
        taskCompletionSound.notifyComplete(id, 'image');
        return;
      }
      const submit = await submitImageAsync({
        model: modelDef.id,
        apiModel,
        paramKind: modelDef.paramKind,
        prompt: finalPrompt,
        aspectRatio,
        aspect_ratio: aspectRatio,
        sizeLevel,
        image_size: sizeLevel,
        images,
        image: images[0],
        quality,
        n: imageCount,
      });
      if (submit.sync && submit.urls?.length) {
        update({
          status: 'success',
          progress: '100%',
          imageUrl: submit.urls[0],
          imageUrls: submit.urls,
          lastPrompt: finalPrompt,
          usedI2I: images.length > 0,
        });
        taskCompletionSound.notifyComplete(id, 'image');
        return;
      }
      if (!submit.taskId) throw new Error('提交成功但未返回任务 ID');
      update({ taskId: submit.taskId, progress: submit.progress || '5%' });
      for (let index = 0; index < MAX_POLLS; index += 1) {
        await sleep(POLL_INTERVAL_MS);
        const result = await queryImageStatus(submit.taskId, apiModel);
        update({ progress: result.progress || `${Math.min(99, 5 + index)}%` });
        if (result.status === 'failed') throw new Error(result.error || '图像生成失败');
        if (result.status === 'completed' && result.urls?.length) {
          update({
            status: 'success',
            progress: '100%',
            imageUrl: result.urls[0],
            imageUrls: result.urls,
            lastPrompt: finalPrompt,
            usedI2I: images.length > 0,
          });
          logBus.success('图像V3生成完成', source);
          taskCompletionSound.notifyComplete(id, 'image');
          return;
        }
      }
      throw new Error('图像生成等待超时');
    } catch (cause: any) {
      const message = cause?.message || '图像生成失败';
      setError(message);
      update({ status: 'error', error: message });
      logBus.error(message, source);
    }
  };

  useRunTrigger(id, handleGenerate, 'image');

  const startDrag = useDragMaterialStore((state) => state.start);
  const beginMaterialDrag = (event: React.MouseEvent, payload: MaterialPayload) => {
    if (event.button !== 0 || (!event.ctrlKey && !event.metaKey)) return;
    event.preventDefault();
    event.stopPropagation();
    startDrag(payload, event.clientX, event.clientY);
  };
  const { dropProps, isAccepting } = useMaterialDropTarget({
    id,
    accepts: ['image', 'text'],
    onDrop: (payload) => {
      if (payload.kind === 'image' && payload.url && !referenceImages.includes(payload.url)) {
        update({ referenceImages: [...referenceImages, payload.url].slice(0, maxReferences) });
      }
      if (payload.kind === 'text' && payload.text) update({ prompt: payload.text });
    },
  });

  const chipClass = isDark
    ? 'border-white/15 bg-black/35 text-zinc-100 hover:bg-white/10'
    : 'border-black/15 bg-white/80 text-zinc-800 hover:bg-black/5';

  const imageUrls: string[] = Array.isArray(d.imageUrls) ? d.imageUrls : (imageUrl ? [imageUrl] : []);
  const showImageArea = imageUrls.length > 0 || status === 'generating';

  const buildCompareCandidates = (resultUrl: string): ImageCompareCandidate[] => {
    const nodes = rf.getNodes();
    const edges = rf.getEdges();
    const nodeMap = new Map(nodes.map((node) => [node.id, node]));
    const seen = new Set<string>([resultUrl]);
    const out: ImageCompareCandidate[] = [];

    const push = (url: any, label: string, sourceNodeId?: string, sourceType?: string) => {
      if (typeof url !== 'string') return;
      const s = url.trim();
      if (!s || !isImageLikeUrl(s) || seen.has(s)) return;
      seen.add(s);
      out.push({ url: s, label, sourceNodeId, sourceType });
    };

    orderedImages.slice(0, maxReferences).forEach((material, index) => {
      push(material.url, material.label || `??? ${index + 1}`, material.sourceNodeId, material.origin || 'image-reference');
    });

    edges.filter((edge) => edge.target === id).forEach((edge: any) => {
      const sourceNode = nodeMap.get(edge.source);
      if (!sourceNode) return;
      const sourceType = String(sourceNode.type || '');
      extractImagesFromData(sourceNode.data, edge.sourceHandle ?? null).forEach((url, index) => {
        push(url, `????? ${index + 1}`, sourceNode.id, sourceType);
      });
      out.push(...extractInputCandidatesFromData(sourceNode.data, sourceNode.id, sourceType, seen));
    });

    imageUrls.forEach((url, index) => {
      push(url, `???? ${index + 1}`, id, 'image-v3');
    });

    return out;
  };

  const openImageCompare = (resultUrl: string) => {
    setCompareState({
      resultUrl,
      candidates: buildCompareCandidates(resultUrl),
    });
  };

  useEffect(() => {
    const taskId = typeof d.taskId === 'string' ? d.taskId : '';
    if (status !== 'generating' || !taskId || imageUrls.length > 0 || isExternalProvider) return;
    const key = `${taskId}:${apiModel}`;
    if (resumeTaskKeyRef.current === key) return;
    resumeTaskKeyRef.current = key;
    let cancelled = false;
    const source = `image-v3:${id.slice(0, 6)}`;

    const poll = async () => {
      try {
        for (let index = 0; index < MAX_POLLS && !cancelled; index += 1) {
          const result = await queryImageStatus(taskId, apiModel);
          if (cancelled) return;
          if (result.progress) update({ progress: result.progress });
          if (result.status === 'failed') throw new Error(result.error || '??????');
          if (result.status === 'completed' && result.urls?.length) {
            update({
              status: 'success',
              progress: '100%',
              imageUrl: result.urls[0],
              imageUrls: result.urls,
              usedI2I: orderedImages.length > 0,
            });
            logBus.success('??V3????', source);
            taskCompletionSound.notifyComplete(id, 'image');
            return;
          }
          await sleep(POLL_INTERVAL_MS);
        }
        throw new Error('????????');
      } catch (cause: any) {
        if (cancelled) return;
        const message = cause?.message || '??????';
        setError(message);
        update({ status: 'error', error: message });
        logBus.error(message, source);
      }
    };

    void poll();
    return () => {
      cancelled = true;
    };
  }, [apiModel, d.taskId, id, imageUrls.length, isExternalProvider, orderedImages.length, status, update]);

  return (
    <div
      {...dropProps}
      className={`relative flex h-[500px] min-h-[500px] max-h-[500px] w-full min-w-[370px] max-w-[370px] flex-col overflow-visible rounded-[16px] border shadow-[0_16px_40px_rgba(0,0,0,0.28)] transition-colors ${
        isDark ? 'border-white/30 bg-[#111214]' : 'border-black/25 bg-[#f7f7f6]'
      } ${selected ? 'ring-1 ring-blue-400/45' : ''} ${isAccepting ? 'ring-2 ring-cyan-400' : ''}`}
      onPointerDownCapture={rememberPointerDown}
    >
      <NodeResizer
        minWidth={370}
        minHeight={500}
        maxWidth={370}
        maxHeight={500}
        isVisible={!!selected}
        lineClassName="!border-white/20"
        handleClassName="!h-2 !w-2 !border-white/50 !bg-zinc-900"
      />

      {/* 标题栏 */}
      <div className="flex h-11 shrink-0 items-center gap-2 px-3">
        <Sparkles size={15} className="text-blue-300" />
        {isTitleEditing ? (
          <input
            ref={titleInputRef}
            value={String(d.label || '图像V3')}
            onChange={(event) => update({ label: event.target.value })}
            onBlur={() => setIsTitleEditing(false)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === 'Escape') titleInputRef.current?.blur();
            }}
            className={`nodrag min-w-0 flex-1 bg-transparent text-sm font-semibold outline-none ${
              isDark ? 'text-zinc-100' : 'text-zinc-900'
            }`}
            aria-label="节点标题"
          />
        ) : (
          <div
            className={`min-w-0 flex-1 truncate text-sm font-semibold ${isDark ? 'text-zinc-100' : 'text-zinc-900'}`}
            onDoubleClick={(event) => {
              event.stopPropagation();
              const pointerDown = nodePointerDownRef.current;
              const moved = pointerDown ? Math.hypot(event.clientX - pointerDown.x, event.clientY - pointerDown.y) : 0;
              if (event.ctrlKey || event.metaKey || event.shiftKey || moved > 6) return;
              setIsTitleEditing(true);
            }}
            title="双击编辑标题"
          >
            {String(d.label || '图像V3')}
          </div>
        )}
        {status === 'generating' && (
          <span className="flex items-center gap-1 text-[10px] text-blue-300">
            <Loader2 size={11} className="animate-spin" /> {d.progress || '生成中'}
          </span>
        )}
      </div>

      {/* 红框区域：图片显示区（上半部分） */}
      <div className={`nodrag mx-2 mb-2 h-[220px] shrink-0 overflow-hidden rounded-[14px] border border-white/15 bg-black/30 ${showImageArea ? '' : 'flex items-center justify-center'}`}>
        {status === 'generating' && imageUrls.length === 0 && (
          <div className="flex flex-col items-center justify-center gap-2 text-zinc-400">
            <Loader2 size={28} className="animate-spin text-blue-400" />
            <span className="text-xs">{d.progress || '图像生成中...'}</span>
          </div>
        )}
        {imageUrls.length > 0 && (
          <div className={`grid h-full w-full ${imageUrls.length === 1 ? 'grid-cols-1' : 'grid-cols-2'} gap-1 p-1`}>
            {imageUrls.map((url, index) => (
              <div
                key={`${url}-${index}`}
                className="group/image-v3-result relative overflow-hidden rounded-lg"
                title="Ctrl+?????????"
              >
                <SmartImage
                  src={url}
                  alt={`???? ${index + 1}`}
                  className="h-full w-full object-cover"
                  thumbSize={320}
                  data-drag-source
                  data-drag-kind="image"
                  data-drag-url={url}
                  data-drag-preview={url}
                  data-drag-node-id={id}
                  onMouseDown={(event) => beginMaterialDrag(event, {
                    kind: 'image',
                    url,
                    previewUrl: url,
                    sourceNodeId: id,
                  })}
                />
                <button
                  type="button"
                  className="nodrag nopan t8-btn t8-mini-icon-button absolute right-1.5 top-1.5 z-10 h-7 w-7 p-0 opacity-100 shadow-md transition sm:opacity-0 sm:group-hover/image-v3-result:opacity-100 sm:focus:opacity-100"
                  title="????"
                  aria-label="????"
                  onPointerDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setFullscreenUrl(url);
                  }}
                >
                  <Maximize2 size={13} />
                </button>
                <button
                  type="button"
                  className="nodrag nopan t8-btn t8-mini-icon-button absolute right-1.5 top-10 z-10 h-7 w-7 p-0 opacity-100 shadow-md transition sm:opacity-0 sm:group-hover/image-v3-result:opacity-100 sm:focus:opacity-100"
                  title="?????????"
                  aria-label="?????????"
                  onPointerDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    openImageCompare(url);
                  }}
                >
                  <GitCompare size={13} />
                </button>
                <ImageHoverPreview
                  src={url}
                  alt={`???? ${index + 1}`}
                  buttonClassName="absolute right-1.5 top-[4.5rem] z-10 h-7 w-7 p-0 opacity-0 shadow-md transition group-hover/image-v3-result:opacity-100 focus:opacity-100"
                />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 蓝框区域：提示词输入 + 控制按钮（下半部分） */}
      <div className="nodrag mx-2 mb-2 flex min-h-0 flex-1 flex-col gap-2">
        {/* 提示词输入框 */}
        <div className={`t8-image-v3-prompt-frame h-[96px] shrink-0 overflow-hidden rounded-[14px] border ${
          isDark ? 'border-white/20 bg-[#151618]' : 'border-black/15 bg-white'
        }`}>
          <MentionPromptInput
            title="图像V3提示词"
            value={prompt}
            mentions={promptMentions}
            materials={mentionMaterials}
            onChange={(value, mentions) => update({ prompt: value, promptMentions: mentions })}
            placeholder="描述任何你想要生成或编辑的内容"
            isDark={isDark}
            promptTemplateKind="image"
            className="t8-image-v3-prompt h-full min-h-0 w-full resize-none overflow-y-auto border-0 bg-transparent px-3 py-2 text-sm leading-5 text-black outline-none"
          />
        </div>

        {/* 参考图区域 */}
        <div className={`h-[44px] shrink-0 overflow-x-auto overflow-y-hidden rounded-xl border px-2 py-1.5 ${
          isDark ? 'border-white/10 bg-black/15' : 'border-black/10 bg-black/[0.025]'
        }`}>
          {orderedImages.length ? (
            <div className="flex flex-nowrap items-center gap-1.5">
              {orderedImages.slice(0, maxReferences).map((material, index) => (
                <div
                  key={material.id}
                  className={`group relative flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-1.5 pr-2 ${
                    isDark ? 'border-white/15 bg-white/[0.04]' : 'border-black/10 bg-white'
                  }`}
                  title={material.label || `图片 ${index + 1}`}
                >
                  <SmartImage
                    src={material.url}
                    alt={material.label || `图片 ${index + 1}`}
                    className="h-6 w-6 rounded-md object-cover"
                    thumbSize={160}
                  />
                  <span className={`max-w-16 truncate text-[10px] ${isDark ? 'text-zinc-300' : 'text-zinc-600'}`}>
                    @图{index + 1}
                  </span>
                  {material.origin === 'local' && (
                    <button
                      type="button"
                      onClick={() => removeLocalReference(material)}
                      className="absolute -right-1.5 -top-1.5 hidden h-4 w-4 items-center justify-center rounded-full bg-red-500 text-white shadow group-hover:flex"
                      title="移除参考图"
                      aria-label="移除参考图"
                    >
                      <X size={9} />
                    </button>
                  )}
                </div>
              ))}
              {referenceImages.length < maxReferences && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-dashed ${chipClass}`}
                  title="上传参考图"
                  aria-label="上传参考图"
                >
                  <Plus size={14} />
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className={`flex min-h-[24px] w-full items-center gap-2 rounded-lg px-2 text-left text-[11px] ${
                isDark ? 'text-zinc-400 hover:bg-white/5' : 'text-zinc-500 hover:bg-black/5'
              }`}
            >
              <ImageIcon size={13} /> 连接上游图片后，输入 @ 可在提示词里插入参考图。
            </button>
          )}
        </div>

        {/* 控制按钮 */}
        <div className="flex flex-col gap-1.5">
          <div className="min-w-0 overflow-hidden">
            <div className="flex min-w-full flex-wrap items-center gap-1">
              <select
                value={modelId}
                onChange={(event) => switchModel(event.target.value)}
                className={`h-7 w-[110px] rounded-lg border px-2 text-[11px] font-semibold outline-none ${chipClass}`}
                aria-label="图像模型"
              >
                {IMAGE_V3_MODELS.map((model) => (
                  <option key={model.id} value={model.id}>{model.label}</option>
                ))}
              </select>
              <select
                value={apiModel}
                onChange={(event) => update({ apiModel: event.target.value })}
                className={`h-7 w-[108px] rounded-lg border px-2 text-[11px] outline-none ${chipClass}`}
                aria-label="具体模型"
              >
                {modelDef.apiModelOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
              <select
                value={aspectRatio}
                onChange={(event) => update({ aspectRatio: event.target.value })}
                className={`h-7 w-[50px] rounded-lg border px-1.5 text-[11px] outline-none ${chipClass}`}
                aria-label="画面比例"
              >
                {modelDef.aspectRatios.map((ratio) => <option key={ratio} value={ratio}>{ratio}</option>)}
              </select>
              {!!modelDef.sizes.length && (
                <select
                  value={sizeLevel}
                  onChange={(event) => update({ sizeLevel: event.target.value })}
                  className={`h-7 w-[44px] rounded-lg border px-1.5 text-[11px] outline-none ${chipClass}`}
                  aria-label="分辨率"
                >
                  {modelDef.sizes.map((size) => <option key={size} value={size}>{size}</option>)}
                </select>
              )}
            </div>
          </div>

          <div className="flex min-w-0 items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setShowStyles((value) => !value);
                setCameraDialogOpen(false);
              }}
              className={`flex h-7 w-7 items-center justify-center rounded-lg border ${chipClass}`}
              title="风格模板"
              aria-label="风格模板"
            >
              <Palette size={14} />
            </button>
            <button
              type="button"
              onClick={() => {
                setCameraDialogOpen(true);
                setShowStyles(false);
              }}
              className={`flex h-7 w-7 items-center justify-center rounded-lg border ${chipClass} ${
                cameraActive ? '!border-emerald-400/60 !text-emerald-300' : ''
              }`}
              title="相机参数"
              aria-label="相机参数"
            >
              <Camera size={14} />
            </button>
            <select
              value={quality}
              onChange={(event) => update({ quality: event.target.value })}
              className={`h-7 w-[68px] rounded-lg border px-1.5 text-[11px] outline-none ${chipClass}`}
              aria-label="生成质量"
              title="生成质量"
            >
              <option value="auto">自动质</option>
              <option value="low">低质</option>
              <option value="medium">标质</option>
              <option value="high">高质</option>
            </select>
            <select
              value={imageCount}
              onChange={(event) => update({ imageCount: Number(event.target.value) })}
              className={`h-7 w-[52px] rounded-lg border px-1.5 text-[11px] outline-none ${chipClass}`}
              aria-label="生成数量"
              title="生成数量"
            >
              {[1, 2, 3, 4].map((count) => (
                <option key={count} value={count}>{count}张</option>
              ))}
            </select>
            <button
              type="button"
              onClick={optimizePrompt}
              disabled={!prompt.trim() || optimizing}
              className={`flex h-7 w-7 items-center justify-center rounded-lg border disabled:opacity-40 ${chipClass}`}
              title="优化提示词"
              aria-label="优化提示词"
            >
              {optimizing ? <Loader2 size={14} className="animate-spin" /> : <WandSparkles size={14} />}
            </button>
            <button
              type="button"
              onClick={() => update({ prompt: previousPrompt, previousPrompt: '' })}
              disabled={!previousPrompt}
              className={`flex h-7 w-7 items-center justify-center rounded-lg border disabled:opacity-40 ${chipClass}`}
              title="撤销提示词优化"
              aria-label="撤销提示词优化"
            >
              <Undo2 size={14} />
            </button>
            <button
              type="button"
              onClick={handleGenerate}
              disabled={status === 'generating'}
              className="flex h-7 w-[60px] shrink-0 items-center justify-center gap-1 rounded-lg bg-blue-500 px-2 text-[11px] font-semibold text-white shadow-[0_6px_18px_rgba(59,130,246,0.32)] transition hover:bg-blue-400 disabled:cursor-wait disabled:opacity-60"
            >
              {status === 'generating' ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
              {status === 'generating' ? '生成中' : '生成'}
            </button>
          </div>

          {showStyles && (
            <div
              className={`relative z-[70] w-full rounded-xl border p-1 shadow-2xl ${
                isDark ? 'border-white/15 bg-[#202124]' : 'border-black/15 bg-white'
              }`}
            >
              {STYLE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyStyle(preset)}
                  className={`w-full rounded-lg px-2 py-1.5 text-left text-[11px] ${
                    d.selectedStyleId === preset.id
                      ? 'bg-blue-500/20 text-blue-300'
                      : isDark ? 'text-zinc-200 hover:bg-white/10' : 'text-zinc-700 hover:bg-black/5'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          )}

          <div className={`h-[16px] overflow-hidden text-[10px] ${error ? 'text-red-300' : 'text-zinc-500'}`}>
            {error ? (
              <span className="flex items-center gap-1 truncate"><AlertCircle size={11} className="shrink-0" />{error}</span>
            ) : ''}
          </div>
        </div>
      </div>

      <input ref={fileInputRef} type="file" accept="image/*" multiple onChange={handleFiles} className="hidden" />

      {compareState && (
        <ImageCompareModal
          resultUrl={compareState.resultUrl}
          inputCandidates={compareState.candidates}
          onClose={() => setCompareState(null)}
        />
      )}

      {fullscreenUrl && (
        <FullscreenImageViewer
          src={fullscreenUrl}
          onClose={() => setFullscreenUrl(null)}
        />
      )}

      <ImageV3CameraDialog
        open={cameraDialogOpen}
        value={cameraParams}
        onApply={(value) => update({ cameraParams: value })}
        onClose={() => setCameraDialogOpen(false)}
      />

      <Handle type="target" position={Position.Left} className="!h-2.5 !w-2.5 !border-2 !border-zinc-800 !bg-blue-500" />
      <Handle type="source" position={Position.Right} className="!h-2.5 !w-2.5 !border-2 !border-zinc-800 !bg-blue-500" />
    </div>
  );
};

ImageV3Node.displayName = 'ImageV3Node';

export default memo(ImageV3Node);
