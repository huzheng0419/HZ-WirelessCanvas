import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Handle, Position, useReactFlow, type NodeProps } from '@xyflow/react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Clapperboard,
  Copy,
  Download,
  Edit3,
  Grid3x3,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Paintbrush,
  Palette,
  Play,
  Plus,
  Rotate3D,
  Send,
  Sparkles,
  Sun,
  Upload,
  WandSparkles,
  X,
} from 'lucide-react';
import { IMAGE_MODELS } from '../../providers/models';
import {
  queryImageStatus,
  queryRh,
  submitImageAsync,
  submitRh,
  uploadFile,
  uploadRhAsset,
} from '../../services/generation';
import { useRunTrigger } from '../../hooks/useRunTrigger';
import { useThemeStore } from '../../stores/theme';
import { clearBoxSelectionEditorSuppression, shouldSuppressEditorForBoxSelection } from '../../utils/selectionIntent';
import SmartImage from '../SmartImage';
import FullscreenImageViewer from '../FullscreenImageViewer';
import MentionPromptInput from './MentionPromptInput';
import { resolveMediaMentions, selectMentionedMaterials, type MediaMention } from './mediaMentions';
import { useOrderedMaterials } from './useOrderedMaterials';
import { useUpdateNodeData } from './useUpdateNodeData';
import { useUpstreamMaterials, type Material } from './useUpstreamMaterials';
import ImageV3CameraDialog, {
  formatImageV3CameraPrompt,
  type ImageV3CameraParams,
} from './ImageV3CameraDialog';

const IMAGE_V4_MODELS = IMAGE_MODELS.filter((model) => model.paramKind !== 'mj');
const POLL_INTERVAL_MS = 2500;
const MAX_POLLS = 288;
const RH_ANGLE_APP_ID = '2043308188245692417';

type ImageMode = 'text-image' | 'reference-image' | 'angle-control';
type AngleEngine = 'image-model' | 'runninghub';

const MODE_OPTIONS: Array<{ id: ImageMode; label: string; hint: string }> = [
  { id: 'text-image', label: '文生图', hint: '提示词生成图片' },
  { id: 'reference-image', label: '图生图', hint: '参考图重绘' },
  { id: 'angle-control', label: '角度控制', hint: '按方位生成新图' },
];

const STYLE_PRESETS = [
  { id: 'none', label: '无风格', prompt: '' },
  { id: 'ecommerce', label: '电商创意', prompt: '高端电商广告创意图，主体清晰，干净背景，专业布光，质感真实，适合商品详情页与投放海报' },
  { id: 'clean-object', label: '去字幕', prompt: '去除字幕、水印、杂物和多余文字，保持主体完整，背景自然干净，画面真实一致' },
  { id: 'cinematic', label: '电影感', prompt: '电影级构图，真实光影，精致色彩分级，高动态范围，细节丰富' },
  { id: 'product-photo', label: '商业摄影', prompt: '高端商业摄影，棚拍布光，材质细节清晰，画面干净，真实产品质感' },
] as const;

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && !!item.trim()) : [];
}

function fileName(url: string): string {
  try {
    return decodeURIComponent((url.split('?')[0].split('/').pop() || url).slice(0, 34));
  } catch {
    return (url.split('?')[0].split('/').pop() || url).slice(0, 34);
  }
}

function angleLabel(horizontal: number, vertical: number, zoom: number) {
  const dirs = ['正面', '右前侧', '右侧', '右后侧', '背面', '左后侧', '左侧', '左前侧'];
  const index = Math.round((((horizontal % 360) + 360) % 360) / 45) % dirs.length;
  const pitch = vertical > 15 ? '俯视' : vertical < -10 ? '仰视' : '平视';
  const distance = zoom >= 7 ? '近景' : zoom <= 3 ? '远景' : '中景';
  return `${dirs[index]} · ${pitch} · ${distance}`;
}

function formatAnglePrompt(horizontal: number, vertical: number, zoom: number) {
  const label = angleLabel(horizontal, vertical, zoom);
  return [
    `基于参考图生成同一主体的新角度图片：${label}。`,
    `水平角度 ${horizontal} 度，垂直角度 ${vertical} 度，镜头距离 ${zoom}/10。`,
    '必须保持主体身份、材质、颜色、结构和关键细节一致。',
    '只改变观察角度和构图，不添加新主体，不改变产品/人物设定。',
    '画面清晰，真实光影，边缘干净，无字幕，无水印。',
  ].join('\n');
}

function extractFirstUrl(payload: any): string {
  if (!payload) return '';
  const candidates = [
    payload.url,
    payload.imageUrl,
    payload.resultUrl,
    payload.data?.url,
    payload.data?.imageUrl,
    payload.data?.resultUrl,
    payload.data?.urls?.[0],
    payload.data?.imageUrls?.[0],
    payload.urls?.[0],
    payload.imageUrls?.[0],
    payload.files?.[0]?.url,
    payload.outputs?.[0]?.url,
  ];
  return candidates.find((url) => typeof url === 'string' && url.trim()) || '';
}

const ImageV4Node = ({ id, data, selected }: NodeProps) => {
  const d = data as any;
  const update = useUpdateNodeData(id);
  const rf = useReactFlow();
  const isDark = useThemeStore((state) => state.theme === 'dark');
  const rootRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [fullscreenUrl, setFullscreenUrl] = useState<string | null>(null);
  const [cameraDialogOpen, setCameraDialogOpen] = useState(false);
  const [editorPosition, setEditorPosition] = useState<{ left: number; top: number } | null>(null);
  const [editorActivationTick, setEditorActivationTick] = useState(0);
  const [imageNaturalSize, setImageNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const initialTitle = String(d.label || '').trim();
  const nodeTitle = initialTitle && initialTitle !== '图片V4' ? initialTitle : 'Image';
  const [titleEditing, setTitleEditing] = useState(false);
  const [titleDraft, setTitleDraft] = useState(nodeTitle);

  const prompt = String(d.prompt || '');
  const promptMentions: MediaMention[] = Array.isArray(d.promptMentions) ? d.promptMentions : [];
  const referenceImages = asStringArray(d.referenceImages);
  const materialOrder: string[] = Array.isArray(d.materialOrder) ? d.materialOrder : [];
  const mode = (d.imageV4Mode || (referenceImages.length ? 'reference-image' : 'text-image')) as ImageMode;
  const modelId = String(d.model || IMAGE_V4_MODELS[0]?.id || 'gpt-image-2');
  const modelDef = IMAGE_V4_MODELS.find((model) => model.id === modelId) || IMAGE_V4_MODELS[0];
  const apiModel = String(d.apiModel || modelDef?.apiModel || modelId);
  const aspectRatio = String(d.aspectRatio || modelDef?.defaultAspectRatio || '1:1');
  const sizeLevel = String(d.sizeLevel || modelDef?.defaultSize || '2K');
  const quality = String(d.quality || 'auto');
  const imageCount = clamp(Number(d.imageCount || 1), 1, 4);
  const status = String(d.status || 'idle');
  const progress = String(d.progress || '');
  const imageUrl = typeof d.imageUrl === 'string' ? d.imageUrl : '';
  const imageUrls = asStringArray(d.imageUrls).length ? asStringArray(d.imageUrls) : asStringArray(d.urls);
  const angleEngine = (d.angleEngine || 'image-model') as AngleEngine;
  const horizontalAngle = clamp(Number.isFinite(Number(d.horizontalAngle)) ? Number(d.horizontalAngle) : 0, 0, 315);
  const verticalAngle = clamp(Number.isFinite(Number(d.verticalAngle)) ? Number(d.verticalAngle) : 0, -30, 60);
  const zoom = clamp(Number.isFinite(Number(d.zoom)) ? Number(d.zoom) : 5, 0, 10);
  const cameraParams: ImageV3CameraParams = {
    cameraBodyId: d.cameraParams?.cameraBodyId || null,
    lensId: d.cameraParams?.lensId || null,
    focalLengthMm: Number.isFinite(d.cameraParams?.focalLengthMm) ? Number(d.cameraParams.focalLengthMm) : null,
    aperture: typeof d.cameraParams?.aperture === 'string' ? d.cameraParams.aperture : null,
  };
  const cameraActive = Object.values(cameraParams).some(Boolean);

  const upstream = useUpstreamMaterials(id);
  const localImageMaterials = useMemo<Material[]>(
    () => referenceImages.map((url, index) => ({
      id: `image-v4-local:${url}`,
      kind: 'image',
      url,
      sourceNodeId: id,
      origin: 'local',
      label: `参考图 ${index + 1}`,
    })),
    [id, referenceImages],
  );
  const allImages = useMemo(
    () => [...localImageMaterials, ...upstream.images],
    [localImageMaterials, upstream.images],
  );
  const orderedImages = useOrderedMaterials(allImages, materialOrder);
  const orderedTexts = useOrderedMaterials(upstream.texts, materialOrder);
  const maxReferences = Math.max(1, modelDef?.maxReferenceImages || 1);
  const mentionMaterials = orderedImages;
  const resultUrls = imageUrls.length ? imageUrls : imageUrl ? [imageUrl] : [];
  const isGenerating = status === 'generating';
  const hasUpstreamImage = upstream.images.length > 0;

  const switchModel = (nextId: string) => {
    const next = IMAGE_V4_MODELS.find((model) => model.id === nextId) || IMAGE_V4_MODELS[0];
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
      update({
        referenceImages: [...referenceImages, ...uploaded],
        imageV4Mode: 'reference-image',
      });
    } catch (cause: any) {
      setError(cause?.message || '参考图上传失败');
    } finally {
      event.target.value = '';
    }
  };

  const removeLocalReference = (url: string) => {
    update({ referenceImages: referenceImages.filter((item) => item !== url) });
  };

  const applyStyle = (preset: (typeof STYLE_PRESETS)[number]) => {
    const base = prompt.trim();
    const next = preset.prompt ? `${base}\n\n风格要求：${preset.prompt}`.trim() : base;
    update({ prompt: next, selectedStyleId: preset.id, selectedStyleName: preset.label });
  };

  const buildFinalPrompt = () => {
    const selectedMentionMaterials = selectMentionedMaterials(mentionMaterials, promptMentions, maxReferences, ['image']);
    const resolved = resolveMediaMentions(prompt, promptMentions, selectedMentionMaterials).trim();
    const upstreamPrompt = orderedTexts.map((item) => item.url).filter(Boolean).join('\n').trim();
    const base = (resolved || upstreamPrompt).trim();
    const cameraLine = formatImageV3CameraPrompt(cameraParams);
    return cameraLine ? `${base}\n\n摄影参数：${cameraLine}`.trim() : base;
  };

  const pollImageTask = async (taskId: string) => {
    for (let i = 0; i < MAX_POLLS; i += 1) {
      await sleep(POLL_INTERVAL_MS);
      const result = await queryImageStatus(taskId, apiModel);
      update({ progress: result.progress || `${Math.min(99, Math.round(((i + 1) / MAX_POLLS) * 100))}%` });
      if (result.status === 'completed') {
        const urls = result.urls || [];
        if (!urls.length) throw new Error('图片生成完成，但没有返回图片地址');
        return urls;
      }
      if (result.status === 'failed') {
        throw new Error(result.error || '图片生成失败');
      }
    }
    throw new Error('图片生成超时');
  };

  const handleGenerate = async () => {
    if (isGenerating) return;
    const finalPrompt = buildFinalPrompt();
    if (!finalPrompt) {
      setError('请输入提示词，或连接上游文本节点');
      return;
    }
    setError(null);
    update({ status: 'generating', progress: '0%', error: null });
    try {
      const selectedMentionUrls = selectMentionedMaterials(mentionMaterials, promptMentions, maxReferences, ['image'])
        .map((item) => item.url)
        .filter(Boolean);
      const images = mode === 'text-image'
        ? []
        : [
            ...selectedMentionUrls,
            ...orderedImages.map((item) => item.url).filter((url) => !!url && !selectedMentionUrls.includes(url)),
          ].slice(0, maxReferences);
      const result = await submitImageAsync({
        model: modelId,
        apiModel,
        useCommonApi: true,
        prompt: finalPrompt,
        aspectRatio,
        aspect_ratio: aspectRatio,
        sizeLevel,
        image_size: sizeLevel,
        images,
        n: imageCount,
        quality,
      });
      const urls = result.sync ? (result.urls || []) : await pollImageTask(result.taskId || '');
      if (!urls.length) throw new Error('没有返回图片地址');
      update({
        status: 'success',
        progress: '100%',
        prompt,
        previousPrompt: finalPrompt,
        imageUrl: urls[0],
        imageUrls: urls,
        urls,
        textSegments: finalPrompt ? [finalPrompt] : [],
        error: null,
      });
    } catch (cause: any) {
      const message = cause?.message || '图片生成失败';
      setError(message);
      update({ status: 'error', error: message });
    }
  };

  const pollRhTask = async (taskId: string) => {
    for (let i = 0; i < 180; i += 1) {
      await sleep(3000);
      const result = await queryRh(taskId);
      const statusText = String(result.status || '').toUpperCase();
      update({ progress: `${Math.min(99, Math.round(((i + 1) / 180) * 100))}%` });
      if (statusText === 'SUCCESS') {
        const urls = Array.isArray(result.urls) ? result.urls : [];
        if (!urls.length) throw new Error('RunningHub 完成，但没有返回图片地址');
        return urls;
      }
      if (statusText === 'FAILED') {
        throw new Error(result.failReason || 'RunningHub 角度控制失败');
      }
    }
    throw new Error('RunningHub 角度控制超时');
  };

  const createAngleResultNode = (url: string) => {
    const sourceNode = rf.getNode(id);
    if (!sourceNode) return;
    const childId = `image-v4-angle-${Date.now()}`;
    rf.addNodes({
      id: childId,
      type: 'image-v4',
      position: { x: sourceNode.position.x + 460, y: sourceNode.position.y + 80 },
      data: {
        label: `图片V4 · ${angleLabel(horizontalAngle, verticalAngle, zoom)}`,
        imageV4Mode: 'reference-image',
        model: modelId,
        apiModel,
        aspectRatio,
        sizeLevel,
        quality,
        referenceImages: [url],
        prompt: '',
        status: 'success',
        imageUrl: url,
        imageUrls: [url],
        urls: [url],
        autoCreated: true,
        horizontalAngle,
        verticalAngle,
        zoom,
      },
    });
    rf.addEdges({
      id: `e-${id}-${childId}`,
      source: id,
      target: childId,
      sourceHandle: 'image',
      targetHandle: 'image',
    });
  };

  const handleAngleGenerate = async () => {
    if (isGenerating) return;
    const sourceImage = orderedImages[0]?.url || imageUrl;
    if (!sourceImage) {
      setError('角度控制需要一张参考图，先上传或连接上游图片');
      return;
    }
    setError(null);
    update({ status: 'generating', progress: '0%', error: null });
    try {
      let urls: string[] = [];
      const anglePrompt = formatAnglePrompt(horizontalAngle, verticalAngle, zoom);
      if (angleEngine === 'runninghub') {
        const uploaded = await uploadRhAsset(sourceImage);
        const customNodeInfoList = [
          { nodeId: '10', fieldName: 'image', fieldValue: uploaded.fileName, description: 'image' },
          { nodeId: '15', fieldName: 'horizontal_angle', fieldValue: String(Math.round(horizontalAngle)), description: 'horizontal_angle' },
          { nodeId: '15', fieldName: 'vertical_angle', fieldValue: String(Math.round(verticalAngle)), description: 'vertical_angle' },
          { nodeId: '15', fieldName: 'zoom', fieldValue: String(Math.round(zoom * 10) / 10), description: 'zoom' },
        ];
        const submitted = await submitRh({
          webappId: RH_ANGLE_APP_ID,
          customNodeInfoList,
          nodeInfoList: customNodeInfoList,
          inputs: {
            image: uploaded.fileName,
            horizontal_angle: Math.round(horizontalAngle),
            vertical_angle: Math.round(verticalAngle),
            zoom: Math.round(zoom * 10) / 10,
          },
        });
        urls = await pollRhTask(submitted.taskId);
      } else {
        const result = await submitImageAsync({
          model: modelId,
          apiModel,
          useCommonApi: true,
          prompt: anglePrompt,
          aspectRatio,
          aspect_ratio: aspectRatio,
          sizeLevel,
          image_size: sizeLevel,
          images: [sourceImage],
          n: 1,
          quality,
        });
        urls = result.sync ? (result.urls || []) : await pollImageTask(result.taskId || '');
      }
      if (!urls.length) throw new Error('角度控制没有返回图片地址');
      update({
        status: 'success',
        progress: '100%',
        imageUrl: urls[0],
        imageUrls: urls,
        urls,
        previousPrompt: anglePrompt,
        textSegments: anglePrompt ? [anglePrompt] : [],
        error: null,
      });
      createAngleResultNode(urls[0]);
    } catch (cause: any) {
      const message = cause?.message || '角度控制失败';
      setError(message);
      update({ status: 'error', error: message });
    }
  };

  useRunTrigger(id, async () => {
    if (mode === 'angle-control') await handleAngleGenerate();
    else await handleGenerate();
  });

  useEffect(() => {
    if (!selected || typeof window === 'undefined') {
      setEditorPosition(null);
      return undefined;
    }
    if (shouldSuppressEditorForBoxSelection()) {
      setEditorPosition(null);
      return undefined;
    }
    let frame = 0;
    const updatePosition = () => {
      const rect = rootRef.current?.getBoundingClientRect();
      if (rect) {
        const panelWidth = 660;
        const left = clamp(rect.left + rect.width / 2 - panelWidth / 2, 8, window.innerWidth - panelWidth - 8);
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
  }, [selected, editorActivationTick]);

  const previewImage = resultUrls[0] || orderedImages[0]?.url || '';
  const hasImage = Boolean(previewImage);
  const isDownstreamNode = Boolean(d.autoCreated) || (hasUpstreamImage && hasImage && status === 'success');
  const border = selected
    ? 'border-transparent'
    : 'border-[#303030]';

  // 图片变化时保留旧尺寸，新图片加载后再更新
  useEffect(() => {
    // 不立即清除，等新图onLoad后再更新
  }, [previewImage]);

  // 根据图片比例计算容器尺寸，确保图片完整显示且无空白
  const [finalWidth, finalHeight] = useMemo(() => {
    if (!imageNaturalSize) {
      return [365, 250];
    }
    const ratio = imageNaturalSize.width / imageNaturalSize.height;
    // 以365px宽度为基准计算高度
    const targetHeight = 365 / ratio;
    // 限制高度范围
    const height = Math.min(400, Math.max(200, targetHeight));
    // 根据最终高度反推宽度，确保比例精确匹配
    const width = Math.round(height * ratio);
    return [width, height];
  }, [imageNaturalSize]);

  const runCurrentMode = () => {
    if (mode === 'angle-control') void handleAngleGenerate();
    else void handleGenerate();
  };

  const downloadPreview = () => {
    if (!previewImage) return;
    const anchor = document.createElement('a');
    anchor.href = previewImage;
    anchor.download = fileName(previewImage) || 'image-v4.png';
    anchor.click();
  };

  const copyPreview = async () => {
    if (!previewImage) return;
    try {
      await navigator.clipboard.writeText(previewImage);
    } catch {
      setError('复制图片地址失败');
    }
  };

  const saveTitle = () => {
    const nextTitle = titleDraft.trim() || 'Image';
    setTitleDraft(nextTitle);
    setTitleEditing(false);
    update({ label: nextTitle });
  };

  const tryItems = [
    { label: '图生图', icon: ImageIcon, action: () => fileInputRef.current?.click() },
    { label: '图生视频', icon: Clapperboard, action: () => update({ imageV4Mode: 'reference-image' }) },
    { label: '图片换背景', icon: ImageIcon, action: () => applyStyle(STYLE_PRESETS[1]) },
    { label: '首帧图生视频', icon: Clapperboard, action: () => update({ imageV4Mode: 'reference-image' }) },
  ];

  const toolbarItems = [
    { label: '编辑', icon: Edit3, action: () => update({ imageV4Mode: 'reference-image' }) },
    { label: '角度', icon: Camera, action: () => update({ imageV4Mode: 'angle-control' }) },
    { label: '涂鸦', icon: Paintbrush, action: () => update({ imageV4Mode: 'reference-image' }) },
    { label: '打光', icon: Sun, action: () => applyStyle(STYLE_PRESETS[4]) },
    { label: '宫格', icon: Grid3x3, action: () => update({ imageCount: Math.max(4, imageCount) }) },
    { label: '导演台', icon: Clapperboard, action: () => update({ imageV4Mode: 'reference-image' }) },
    { label: '复制', icon: Copy, action: copyPreview },
    { label: '下载', icon: Download, action: downloadPreview },
    { label: '预览', icon: Maximize2, action: () => setFullscreenUrl(previewImage) },
  ];

  return (
    <div
      ref={rootRef}
      className="relative overflow-visible rounded-2xl"
      style={{ width: finalWidth }}
      onPointerDown={() => {
        clearBoxSelectionEditorSuppression();
        setEditorActivationTick((value) => value + 1);
      }}
    >
      <div className="nodrag nopan absolute -top-7 left-1 z-20 flex h-5 max-w-[260px] items-center gap-2 text-[13px] font-semibold text-white/72">
        <ImageIcon size={13} className="shrink-0 text-white/58" />
        {titleEditing ? (
          <input
            autoFocus
            value={titleDraft}
            onChange={(event) => setTitleDraft(event.target.value)}
            onBlur={saveTitle}
            onKeyDown={(event) => {
              if (event.key === 'Enter') saveTitle();
              if (event.key === 'Escape') {
                setTitleDraft(nodeTitle);
                setTitleEditing(false);
              }
            }}
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            className="h-5 w-[160px] rounded bg-black/70 px-1.5 text-[13px] text-white outline-none ring-1 ring-white/20"
          />
        ) : (
          <button
            type="button"
            onDoubleClick={(event) => {
              event.stopPropagation();
              setTitleDraft(nodeTitle);
              setTitleEditing(true);
            }}
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            className="truncate text-left text-white/72 hover:text-white"
            title="双击编辑标题"
          >
            {nodeTitle}
          </button>
        )}
      </div>
      <div className={`t8-node relative overflow-hidden rounded-2xl border bg-[#1b1b1b] text-[#f2f2f2] ${border}`}>
        {hasImage && <div className="absolute inset-x-3 top-0 h-[3px] rounded-full bg-[#f4a000]" />}
        <input ref={fileInputRef} type="file" accept="image/*" multiple hidden onChange={handleFiles} />

        {hasImage ? (
          <div
            className="group relative block cursor-grab overflow-hidden active:cursor-grabbing"
            style={{
              width: finalWidth,
              height: finalHeight,
              backgroundColor: '#101010',
            }}
            onDoubleClick={() => setFullscreenUrl(previewImage)}
          >
            <SmartImage
              src={previewImage}
              alt="图片V4"
              className="h-full w-full object-cover"
              thumbSize={520}
              draggable={false}
              loading="eager"
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  setImageNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
                }
              }}
            />
            {isGenerating && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/55 text-amber-200">
                <Loader2 size={24} className="animate-spin" />
                <span className="text-xs">生成中 {progress || ''}</span>
              </div>
            )}
            <span className="absolute right-3 top-3 hidden rounded-lg bg-black/65 p-1.5 text-white group-hover:block">
              <Maximize2 size={14} />
            </span>
          </div>
        ) : (
          <div className="px-10 py-8">
            <div className="mb-6 text-sm text-[#a7a7a7]">尝试:</div>
            <div className="space-y-7">
              {tryItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.label}
                    type="button"
                    onClick={item.action}
                    className="flex w-full items-center gap-5 text-left text-sm font-semibold text-[#ececec] hover:text-[#ffd400]"
                  >
                    <Icon size={17} className="text-[#9a9a9a]" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {(error || d.error) && (
          <div className="mx-4 mb-4 flex items-start gap-2 rounded-lg bg-red-500/10 px-3 py-2 text-[11px] text-red-300">
            <AlertCircle size={13} className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-words">{error || d.error}</span>
          </div>
        )}

        {status === 'success' && !error && !d.error && progress === '100%' && !isDownstreamNode && (
          <div className="mx-4 mb-4 flex items-center gap-2 rounded-lg bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-300">
            <CheckCircle2 size={13} />
            <span>生成完成</span>
          </div>
        )}
      </div>

      <Handle type="target" id="text" position={Position.Left} style={{ top: '50%', transform: 'translateY(-50%)', background: '#38bdf8' }} />
      <Handle type="target" id="image" position={Position.Left} style={{ top: '50%', transform: 'translateY(-50%)', background: '#f59e0b' }} />
      <Handle type="source" id="image" position={Position.Right} style={{ top: '50%', transform: 'translateY(-50%)', background: '#f59e0b' }} />

      {selected && hasImage && (
        <div className="t8-image-v4-toolbar-pop nodrag nopan absolute left-1/2 top-[-50px] z-40 flex -translate-x-1/2 items-center gap-1 rounded-xl border border-[var(--t8-border)] bg-[var(--t8-bg-node)] px-2 py-2 text-xs text-[var(--t8-text-main)] shadow-[var(--t8-node-shadow)]">
          {toolbarItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                type="button"
                onClick={item.action}
                className="flex h-7 min-w-[48px] items-center justify-center gap-1 rounded-lg px-2 whitespace-nowrap text-[var(--t8-text-main)] hover:bg-[var(--t8-bg-panel-muted)]"
                title={item.label}
              >
                <Icon size={13} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {selected && editorPosition && typeof document !== 'undefined' && createPortal(
        <div
          data-canvas-floating-ui="image-v4-editor"
          className="t8-image-v4-editor-pop nodrag nopan nowheel fixed z-40 w-[660px] rounded-2xl border border-[var(--t8-border)] bg-[var(--t8-bg-node)] p-4 text-[var(--t8-text-main)] shadow-[var(--t8-node-shadow)]"
          style={{ left: editorPosition.left, top: editorPosition.top }}
          onMouseDown={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
          onWheel={(event) => event.stopPropagation()}
        >
          <div className="mb-3 flex items-center justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="rounded-full bg-[#2a2a2a] px-3 py-1.5 text-xs text-[#d9d9d9]">
                参考生图
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center gap-1.5 rounded-lg border border-[#383838] px-3 py-1.5 text-xs text-[#bfc0c2] hover:border-[#ffd400]/70 hover:text-[#ffd400]"
              >
                <ImageIcon size={13} />
                参考图
              </button>
              <button type="button" className="flex items-center gap-1.5 rounded-lg bg-[#3a3120] px-3 py-1.5 text-xs text-[#ffd36a]">
                <Palette size={13} />
                角色库
              </button>
            </div>
            <span className="rounded-full bg-[#2a2a2a] px-3 py-1.5 text-xs text-[#bfc0c2]">Prompt</span>
          </div>

          <div className="mb-4 flex gap-3 overflow-visible pb-1">
            {orderedImages.slice(0, maxReferences).map((material, index) => (
              <div key={material.id} className="group relative h-[48px] w-[48px] shrink-0 overflow-visible rounded-lg border border-[#383838] bg-[#111]">
                <div className="h-full w-full overflow-hidden rounded-lg">
                  <SmartImage src={material.url} alt={material.label || fileName(material.url)} className="h-full w-full object-cover" thumbSize={96} />
                </div>
                <span className="absolute -left-1 -top-1 flex h-6 min-w-6 items-center justify-center rounded-full bg-[#d5ad50] px-1 text-xs font-bold text-[#151515] shadow">
                  {index + 1}
                </span>
                {material.origin === 'local' && (
                  <button
                    type="button"
                    onClick={() => removeLocalReference(material.url)}
                    className="absolute right-1 top-1 z-10 hidden rounded-full bg-black/75 p-0.5 text-white group-hover:block"
                    title="移除参考图"
                  >
                    <X size={11} />
                  </button>
                )}
                {/* 悬停预览 */}
                <div className="pointer-events-none absolute left-1/2 top-full z-50 mt-2 hidden -translate-x-1/2 group-hover:block">
                  <div className="overflow-hidden rounded-lg border border-[#444] bg-[#111] p-1 shadow-2xl">
                    <img
                      src={material.url}
                      alt={material.label || fileName(material.url)}
                      className="max-h-[280px] max-w-[280px] object-contain"
                    />
                  </div>
                </div>
              </div>
            ))}
            {orderedImages.length < maxReferences && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex h-[48px] w-[48px] shrink-0 items-center justify-center rounded-lg border border-dashed border-[#3f3f3f] bg-[#171717] text-[#8a8a8a] hover:border-[#ffd400]/60 hover:text-[#ffd400]"
                title="上传参考图"
                aria-label="上传参考图"
              >
                <Plus size={14} />
              </button>
            )}
            <button
              type="button"
              className="flex h-[48px] w-[48px] shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-[#6e5a22] bg-[#211b10] text-xs font-semibold text-[#d5ad50] hover:border-[#ffd400]/70 hover:text-[#ffd400]"
              title="角色库"
              aria-label="角色库"
            >
              <Palette size={16} />
              <span>角色库</span>
            </button>
          </div>

          <MentionPromptInput
            value={prompt}
            mentions={promptMentions}
            materials={mentionMaterials}
            isDark={isDark}
            promptTemplateKind="image"
            placeholder="描述需要生成的内容，上方可调整输入内容，下方可选择模型和参数；输入 @ 引用参考图"
            className="t8-image-v4-prompt h-[82px] w-full overflow-y-auto rounded-xl border border-[var(--t8-border)] bg-[var(--t8-bg-panel-muted)] px-4 py-3 text-sm text-[var(--t8-text-main)] outline-none placeholder:text-[var(--t8-text-dim)] focus:border-[var(--t8-border-strong)]"
            onChange={(value, mentions) => update({ prompt: value, promptMentions: mentions })}
          />

          {mode === 'angle-control' && (
            <div className="mt-3 rounded-xl border border-[#3a3320] bg-[#211d13] p-3">
              <div className="mb-3 flex items-center justify-between text-xs text-[#ffd36a]">
                <span className="flex items-center gap-2 font-semibold">
                  <Rotate3D size={14} />
                  图像角度控制
                </span>
                <select
                  value={angleEngine}
                  onChange={(event) => update({ angleEngine: event.target.value })}
                  className="rounded-lg border border-[#3f3f3f] bg-[#151515] px-2 py-1 text-xs text-[#f3f3f3] outline-none"
                >
                  <option value="image-model">图片模型</option>
                  <option value="runninghub">RunningHub</option>
                </select>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <label className="text-[11px] text-[#c9c9c9]">
                  水平 {horizontalAngle}°
                  <input type="range" min={0} max={315} step={45} value={horizontalAngle} onChange={(event) => update({ horizontalAngle: Number(event.target.value) })} className="w-full accent-[#ffd400]" />
                </label>
                <label className="text-[11px] text-[#c9c9c9]">
                  俯仰 {verticalAngle}°
                  <input type="range" min={-30} max={60} step={15} value={verticalAngle} onChange={(event) => update({ verticalAngle: Number(event.target.value) })} className="w-full accent-[#ffd400]" />
                </label>
                <label className="text-[11px] text-[#c9c9c9]">
                  远近 {zoom}
                  <input type="range" min={0} max={10} step={1} value={zoom} onChange={(event) => update({ zoom: Number(event.target.value) })} className="w-full accent-[#ffd400]" />
                </label>
              </div>
            </div>
          )}

          <div className="mt-4 flex min-w-0 items-center gap-1.5 overflow-hidden">
            <div className="flex min-w-0 shrink items-center gap-1.5">
              <select
                value={modelId}
                onChange={(event) => switchModel(event.target.value)}
                className="h-8 w-[128px] rounded-full border border-[#333] bg-[#141414] px-2 text-xs text-[#f3f3f3] outline-none"
              >
                {IMAGE_V4_MODELS.map((model) => (
                  <option key={model.id} value={model.id}>{model.label}</option>
                ))}
              </select>
              <select
                value={sizeLevel}
                onChange={(event) => update({ sizeLevel: event.target.value })}
                className="h-8 w-[58px] rounded-full border border-[#333] bg-[#141414] px-2 text-xs text-[#f3f3f3] outline-none"
              >
                {(modelDef?.sizes || ['1K', '2K']).map((size) => (
                  <option key={size} value={size}>{size.toLowerCase()}</option>
                ))}
              </select>
              <select
                value={imageCount}
                onChange={(event) => update({ imageCount: clamp(Number(event.target.value || 1), 1, 4) })}
                className="h-8 w-[58px] rounded-full border border-[#333] bg-[#141414] px-2 text-xs text-[#f3f3f3] outline-none"
              >
                {[1, 2, 3, 4].map((count) => (
                  <option key={count} value={count}>{count}张</option>
                ))}
              </select>
              <select
                value={aspectRatio}
                onChange={(event) => update({ aspectRatio: event.target.value })}
                className="h-8 w-[62px] rounded-full border border-[#333] bg-[#141414] px-2 text-xs text-[#f3f3f3] outline-none"
              >
                {(modelDef?.aspectRatios || ['1:1']).map((ratio) => (
                  <option key={ratio} value={ratio}>{ratio}</option>
                ))}
              </select>
              <select
                value={quality}
                onChange={(event) => update({ quality: event.target.value })}
                className="h-8 w-[84px] rounded-full border border-[#333] bg-[#141414] px-2 text-xs text-[#f3f3f3] outline-none"
                aria-label="生成画质"
                title="生成画质"
              >
                <option value="auto">自动画质</option>
                <option value="low">低画质</option>
                <option value="medium">标准画质</option>
                <option value="high">高画质</option>
              </select>
            </div>
            <button
              type="button"
              onClick={() => setCameraDialogOpen(true)}
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-xs hover:border-[#ffd400]/70 ${
                cameraActive ? 'border-emerald-400/60 bg-emerald-500/10 text-emerald-200' : 'border-[#333] bg-[#141414] text-[#f3f3f3]'
              }`}
              title="相机参数"
              aria-label="相机参数"
            >
              <Camera size={13} />
            </button>
            <button
              type="button"
              onClick={() => applyStyle(STYLE_PRESETS[4])}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-[#6e5a22] bg-[#2b2415] px-3 text-xs font-semibold text-[#ffd36a] hover:border-[#ffd400]"
              title="润色"
              aria-label="润色"
            >
              <WandSparkles size={14} />
              润色
            </button>
            <button
              type="button"
              onClick={runCurrentMode}
              disabled={isGenerating}
              className="ml-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#f5f5f5] text-[#111] shadow-lg disabled:cursor-not-allowed disabled:opacity-60"
              title="生成"
              aria-label="生成"
            >
              {isGenerating ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
            </button>
          </div>
        </div>
      , document.body)}

      {fullscreenUrl && <FullscreenImageViewer src={fullscreenUrl} title="图片V4" onClose={() => setFullscreenUrl(null)} />}
      <ImageV3CameraDialog
        open={cameraDialogOpen}
        value={cameraParams}
        onApply={(value) => update({ cameraParams: value })}
        onClose={() => setCameraDialogOpen(false)}
      />
    </div>
  );
};

export default memo(ImageV4Node);
