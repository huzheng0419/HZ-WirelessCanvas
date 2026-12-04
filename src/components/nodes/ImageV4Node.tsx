import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Handle, Position, useReactFlow, type NodeProps } from '@xyflow/react';
import {
  Aperture,
  AlertCircle,
  Camera,
  CheckCircle2,
  Clapperboard,
  Copy,
  Download,
  Edit3,
  Grid3x3,
  Image as ImageIcon,
  LayoutGrid,
  Loader2,
  Maximize2,
  Paintbrush,
  Play,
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
  codexImageReferenceLimitError,
  generateExternalImage,
  generateLlm,
  queryImageStatus,
  queryRh,
  submitImageAsync,
  submitRh,
  uploadFile,
  uploadRhAsset,
} from '../../services/generation';
import { useRunTrigger } from '../../hooks/useRunTrigger';
import { useCaptureImageGenerationCanvasId } from '../../hooks/useImageGenerationCanvas';
import { ImageTaskError, submitAistarslabImage, waitForAistarslabImage, type AistarslabImageTask } from '../../services/aistarslabImageTask';
import { useApiKeysStore } from '../../stores/apiKeys';
import { useThemeStore } from '../../stores/theme';
import { getTemplateMode, resolveThemeTemplate } from '../../theme/defaultTemplates';
import {
  clearBoxSelectionEditorSuppression,
  clearPromptContextMenuSelection,
  shouldSuppressEditorForBoxSelection,
  shouldSuppressPromptForContextMenu,
} from '../../utils/selectionIntent';
import { useDismissPromptOutside } from '../../hooks/useDismissPromptOutside';
import { dedupeImageResultUrls } from '../../utils/imageResultDedupe';
import { mergeImageReferences } from '../../utils/mergeImageReferences';
import { computeNodeSizeFromNatural, computeNodeSizeFromRatio } from '../../config/nodeSize';
import {
  advancedProviderModelOptions,
  antigravityImageReferenceLimitError,
  canvasImageProviders,
  externalImageSizeFor,
  imageProviderModelLabel,
  SEEDREAM_55_MODEL,
} from '../../utils/advancedProviders';
import SmartImage from '../SmartImage';
import ImageHoverPreview from '../ImageHoverPreview';
import FullscreenImageViewer from '../FullscreenImageViewer';
import ImageEditModal, { type ImageEditProduceMeta } from './ImageEditModal';
import MentionPromptInput from './MentionPromptInput';
import { imageMaterialName, materialMentionKey, resolveMediaMentions, selectMentionedMaterials, type MediaMention } from './mediaMentions';
import { useOrderedMaterials } from './useOrderedMaterials';
import { useMaterialSort } from './useMaterialSort';
import { useUpdateNodeData } from './useUpdateNodeData';
import { useUpstreamMaterials, type Material } from './useUpstreamMaterials';
import { useExcludeUpstreamMaterial } from './useExcludeUpstreamMaterial';
import ImageCameraDialog, {
  formatImageCameraPrompt,
  type ImageCameraParams,
} from './ImageCameraDialog';
import ImageResourcePickerModal, { ImageResourcePickerButton } from './ImageResourcePickerModal';
import ReferenceUploadButton from './ReferenceUploadButton';
import ImagePresetMenu, { isImagePresetAvailable } from './ImagePresetMenu';
import { CAMERA_POSITION_GRID_PROMPT, type ImagePreset } from '../../data/imagePresets';
import { uploadDataUrl } from '../../services/imageOps';
import { getSelectedLlmModel } from '../../stores/llmModel';
import { isLlmBalanceError, uniqueCinematicLlmCandidates } from '../../utils/cinematicLlmFallback';
import { orderConfiguredLlmModels, resolveConfiguredLlmModel } from '../../utils/configuredLlmModel';
import { rememberNodeRatio, rememberNodeSource } from '../../utils/nodeSourceMemory';
import {
  filterExcludedMaterials,
  normalizeExcludedMaterialIds,
} from '../../utils/materialExclusion';
import { runCinematicDirectorAgent } from '../../agents/cinematicDirectorAgent';

const IMAGE_V4_MODELS = IMAGE_MODELS.filter((model) => model.paramKind !== 'mj');
const POLL_INTERVAL_MS = 2500;
const MAX_POLLS = 288;
const MAX_REFERENCE_IMAGES = 15;
const RH_ANGLE_APP_ID = '2043308188245692417';

type ImageMode = 'text-image' | 'reference-image' | 'angle-control';
type AngleEngine = 'image-model' | 'runninghub';
type LightingViewMode = 'perspective' | 'front';
type LightingPresetId = 'left' | 'top' | 'right' | 'front' | 'bottom' | 'back';
type PortraitAdjustTab = 'face' | 'pose' | 'appearance' | 'lighting';
type PortraitPanelTab = Exclude<PortraitAdjustTab, 'lighting'>;
type ImageTransformAction = 'flip-horizontal' | 'flip-vertical' | 'rotate-left' | 'rotate-right';

const LIGHTING_PRESETS: Array<{
  id: LightingPresetId;
  label: string;
  azimuth: number;
  elevation: number;
}> = [
  { id: 'left', label: '左侧', azimuth: 270, elevation: 0 },
  { id: 'top', label: '顶部', azimuth: 0, elevation: 90 },
  { id: 'right', label: '右侧', azimuth: 90, elevation: 0 },
  { id: 'front', label: '前方', azimuth: 0, elevation: 0 },
  { id: 'bottom', label: '底部', azimuth: 0, elevation: -90 },
  { id: 'back', label: '后方', azimuth: 180, elevation: 0 },
];

const MODE_OPTIONS: Array<{ id: ImageMode; label: string; hint: string }> = [
  { id: 'text-image', label: '文生图', hint: '提示词生成图片' },
  { id: 'reference-image', label: '图生图', hint: '参考图重绘' },
  { id: 'angle-control', label: '角度控制', hint: '按方位生成新图' },
];

const STYLE_PRESETS = [
  { id: 'none', label: '无风格', prompt: '' },
  { id: 'ecommerce', label: '电商创意', prompt: '高端电商广告创意图，主体清晰，干净背景，专业布光，质感真实，适合商品详情页与投放海报' },
  { id: 'clean-object', label: '去字幕', prompt: '去除字幕、水印、杂物和多余文字，保持主体完整，背景自然干净，画面真实一致' },
  { id: 'cinematic', label: '基础电影风格', prompt: '电影级构图，真实光影，精致色彩分级，高动态范围，细节丰富' },
  { id: 'product-photo', label: '商业摄影', prompt: '高端商业摄影，棚拍布光，材质细节清晰，画面干净，真实产品质感' },
] as const;

const PORTRAIT_ADJUST_CONFIG: Record<PortraitPanelTab, {
  title: string;
  subtitle: string;
  basePrompt: string;
  sections: Array<{
    id: string;
    label: string;
    options: string[];
  }>;
}> = {
  face: {
    title: '面部控制',
    subtitle: '调整面部状态，人物身份不变',
    basePrompt: '面部控制：保持五官身份、年龄感、脸型、发型和妆容连续，只调整选中的面部状态，避免换脸或重塑五官。',
    sections: [
      { id: 'face.expression', label: '情绪控制', options: ['默认', '开心', '兴奋', '亢奋', '低落', '难过', '严肃', '放松'] },
      { id: 'face.gaze', label: '视线方向', options: ['默认', '看镜头', '看左侧', '看右侧', '低头看', '抬眼看'] },
      { id: 'face.mouth', label: '嘴巴形态', options: ['默认', '闭嘴', '微张嘴', '露齿笑', '自然呼吸', '轻抿嘴'] },
    ],
  },
  pose: {
    title: '姿态调整',
    subtitle: '调整人物姿态，身份服饰不变',
    basePrompt: '姿态调整：保持人物身份、服装、发型、道具、场景和镜头构图连续，只调整选中的身体姿态，让动作自然可信。',
    sections: [
      { id: 'pose.upper', label: '上半身', options: ['默认', '挺直肩颈', '放松肩膀', '身体左转', '身体右转', '轻微前倾'] },
      { id: 'pose.arm', label: '手臂', options: ['默认', '手臂自然垂放', '双手抱臂', '单手叉腰', '手放口袋', '手臂展开'] },
      { id: 'pose.stance', label: '站姿', options: ['默认', '自然站立', '重心左移', '重心右移', '稳定站姿', '动态迈步'] },
      { id: 'pose.energy', label: '动势', options: ['默认', '更松弛', '更挺拔', '更有力量', '更优雅', '更生活化'] },
    ],
  },
  appearance: {
    title: '形象设定',
    subtitle: '改变选中单张人物的内容，身份不变',
    basePrompt: '形象设定：严格保持人物身份、脸部辨识度、人物数量、构图锚点和场景不变，只调整选中的形象设定项。',
    sections: [
      { id: 'appearance.age', label: '年龄', options: ['默认', '儿童', '少年', '青年', '中年', '老年'] },
      { id: 'appearance.skin', label: '肤色', options: ['默认', '白皙', '自然', '小麦', '古铜', '深色'] },
      { id: 'appearance.hair', label: '发型', options: ['光头', '小平头', '波波头', '马尾辫', '长发', '微分碎盖', '法式卷发', '双马尾'] },
      { id: 'appearance.body', label: '体态', options: ['默认', '偏瘦', '标准', '强壮', '微胖', '高挑'] },
    ],
  },
};


function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function buildLightingPrompt(
  azimuth: number,
  elevation: number,
  intensity: number,
  color: string,
  presetId: LightingPresetId | null,
) {
  const presetLabel = LIGHTING_PRESETS.find((item) => item.id === presetId)?.label || '自定义';
  return [
    '基于参考图重新进行专业电影级打光。严格保持参考图中的主体身份、人物数量、五官、发型、服装、姿态、道具、环境、构图、摄影机视角、空间结构和画面比例不变，只调整灯光。',
    `主光源：${presetLabel}；水平环绕角度 ${Math.round(azimuth)}°；高度角 ${Math.round(elevation)}°。`,
    `主光强度：${Math.round(intensity * 10)}%；灯光颜色：${color.toUpperCase()}。`,
    '灯光必须符合真实三维空间和物理照明规律，准确表现主光方向、明暗过渡、受光面、背光面、投影和环境反射，保留自然材质与皮肤质感。',
    '禁止改变原图内容，禁止增减人物或物体，禁止裁切、缩放、换景、换装、换脸或改变动作，无文字、无字幕、无水印。',
  ].join('\n');
}

function firstPortraitSectionId(tab: PortraitPanelTab) {
  return PORTRAIT_ADJUST_CONFIG[tab].sections[0]?.id || `${tab}.default`;
}

function isPortraitPanelTab(value: PortraitAdjustTab): value is PortraitPanelTab {
  return value === 'face' || value === 'pose' || value === 'appearance';
}

function buildPortraitAdjustPrompt(tab: PortraitPanelTab, selections: Record<string, string>) {
  const config = PORTRAIT_ADJUST_CONFIG[tab];
  const selectedLines = config.sections
    .map((section) => {
      const value = selections[section.id];
      return value && value !== '默认' ? `${section.label}：${value}` : '';
    })
    .filter(Boolean);
  return [
    config.basePrompt,
    selectedLines.length ? `本次选择：${selectedLines.join('；')}。` : '本次选择：保持默认，仅做轻微自然优化。',
  ].join('\n');
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && !!item.trim()) : [];
}

function fileName(url: string): string {
  const trimBaseName = (name: string) => {
    const match = name.match(/^(.*?)(\.[a-z0-9]{2,5})$/i);
    if (!match) return name.slice(0, 34);
    const [, stem, ext] = match;
    return `${stem.slice(0, Math.max(1, 34 - ext.length))}${ext}`;
  };
  try {
    return trimBaseName(decodeURIComponent(url.split('?')[0].split('/').pop() || url));
  } catch {
    return trimBaseName(url.split('?')[0].split('/').pop() || url);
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

function publicAssetPath(fileName: string): string {
  const base = import.meta.env.BASE_URL || '/';
  return `${base.endsWith('/') ? base : `${base}/`}${fileName}`;
}

function formatElapsedDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) {
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  const hours = Math.floor(minutes / 60);
  const remainMinutes = minutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(remainMinutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function ratioNumber(value: string): number | null {
  const match = String(value || '').match(/^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/);
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  return width > 0 && height > 0 ? width / height : null;
}

function closestReferenceAspectRatio(width: number, height: number, ratios: string[]): string | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  const sourceRatio = width / height;
  let best: { value: string; distance: number } | null = null;
  for (const value of ratios) {
    if (String(value).toLowerCase() === 'auto') continue;
    const candidate = ratioNumber(value);
    if (!candidate) continue;
    const distance = Math.abs(Math.log(candidate / sourceRatio));
    if (!best || distance < best.distance) best = { value, distance };
  }
  return best?.value || null;
}

function loadImageSize(src: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new window.Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => reject(new Error('无法读取参考图尺寸'));
    image.src = src;
  });
}

async function transformImageUrl(src: string, action: ImageTransformAction): Promise<string> {
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new window.Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('无法处理当前图片'));
    img.src = src;
  });
  const swap = action === 'rotate-left' || action === 'rotate-right';
  const canvas = document.createElement('canvas');
  canvas.width = swap ? image.naturalHeight : image.naturalWidth;
  canvas.height = swap ? image.naturalWidth : image.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建图片处理画布');
  if (action === 'flip-horizontal') {
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(image, 0, 0);
  } else if (action === 'flip-vertical') {
    ctx.translate(0, canvas.height);
    ctx.scale(1, -1);
    ctx.drawImage(image, 0, 0);
  } else if (action === 'rotate-left') {
    ctx.translate(0, canvas.height);
    ctx.rotate(-Math.PI / 2);
    ctx.drawImage(image, 0, 0);
  } else {
    ctx.translate(canvas.width, 0);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(image, 0, 0);
  }
  return uploadDataUrl(canvas.toDataURL('image/png'), `portrait-${action}`);
}

const ImageV4Node = ({ id, data, selected, dragging }: NodeProps) => {
  const d = data as any;
  const update = useUpdateNodeData(id);
  const captureImageGenerationCanvasId = useCaptureImageGenerationCanvasId();
  const rf = useReactFlow();
  const { getViewport, setViewport } = rf;
  const themeMode = useThemeStore((state) => state.theme);
  const templateId = useThemeStore((state) => state.templateId);
  const customTemplates = useThemeStore((state) => state.customTemplates);
  const isDark = themeMode === 'dark';
  const rootRef = useRef<HTMLDivElement | null>(null);
  const externalImageWaits = useRef(new Map<string, Promise<void>>());
  const [editorDismissed, setEditorDismissed] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [fullscreenUrl, setFullscreenUrl] = useState<string | null>(null);
  const [editingUrl, setEditingUrl] = useState<string | null>(null);
  const [editingInitialMode, setEditingInitialMode] = useState<'brush' | 'crop'>('brush');
  const [resourcePickerOpen, setResourcePickerOpen] = useState(false);
  const [cameraDialogOpen, setCameraDialogOpen] = useState(false);
  const [editorPosition, setEditorPosition] = useState<{ left: number; top: number; scrollable: boolean } | null>(null);
  const editorPanelRef = useRef<HTMLDivElement | null>(null);
  const [lightingOpen, setLightingOpen] = useState(false);
  const [presetMenuOpen, setPresetMenuOpen] = useState(false);
  const [portraitAdjustOpen, setPortraitAdjustOpen] = useState(false);
  const [portraitAdjustPosition, setPortraitAdjustPosition] = useState<{ left: number; top: number } | null>(null);
  const [portraitAdjustTab, setPortraitAdjustTab] = useState<PortraitAdjustTab>('pose');
  const [portraitOpenSectionId, setPortraitOpenSectionId] = useState(() => firstPortraitSectionId('pose'));
  const [portraitSelections, setPortraitSelections] = useState<Record<string, string>>({});
  const [lightingPosition, setLightingPosition] = useState<{ left: number; top: number } | null>(null);
  const [lightingViewMode, setLightingViewMode] = useState<LightingViewMode>('perspective');
  const [lightingPresetId, setLightingPresetId] = useState<LightingPresetId | null>('front');
  const [lightingAzimuth, setLightingAzimuth] = useState(0);
  const [lightingElevation, setLightingElevation] = useState(0);
  const [lightingIntensity, setLightingIntensity] = useState(3);
  const [lightingColor, setLightingColor] = useState('#ffffff');
  const [editorActivationTick, setEditorActivationTick] = useState(0);
  const [elapsedNow, setElapsedNow] = useState(() => Date.now());
  const initialTitle = String(d.label || '').trim();
  const nodeTitle = initialTitle && !['图片V4', '图像生成'].includes(initialTitle) ? initialTitle : '图像生成';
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
  const aspectRatio = String(d.aspectRatio || 'Auto');
  const sizeLevel = String(d.sizeLevel || modelDef?.defaultSize || '2K');
  const quality = String(d.quality || 'medium');
  const imageCount = clamp(Number(d.imageCount || 1), 1, 4);
  const status = String(d.status || 'idle');
  const progress = String(d.progress || '');
  const imageUrl = typeof d.imageUrl === 'string' ? d.imageUrl : '';
  const imageUrls = dedupeImageResultUrls(asStringArray(d.imageUrls).length ? asStringArray(d.imageUrls) : asStringArray(d.urls));
  const angleEngine = (d.angleEngine || 'image-model') as AngleEngine;
  const horizontalAngle = clamp(Number.isFinite(Number(d.horizontalAngle)) ? Number(d.horizontalAngle) : 0, 0, 315);
  const verticalAngle = clamp(Number.isFinite(Number(d.verticalAngle)) ? Number(d.verticalAngle) : 0, -90, 90);
  const zoom = clamp(Number.isFinite(Number(d.zoom)) ? Number(d.zoom) : 5, 0, 10);
  const cameraParams: ImageCameraParams = useMemo(() => ({
    cameraBodyId: d.cameraParams?.cameraBodyId || null,
    lensId: d.cameraParams?.lensId || null,
    focalLengthMm: Number.isFinite(d.cameraParams?.focalLengthMm) ? Number(d.cameraParams.focalLengthMm) : null,
    aperture: typeof d.cameraParams?.aperture === 'string' ? d.cameraParams.aperture : null,
  }), [
    d.cameraParams?.cameraBodyId,
    d.cameraParams?.lensId,
    d.cameraParams?.focalLengthMm,
    d.cameraParams?.aperture,
  ]);
  const cameraActive = Object.values(cameraParams).some(Boolean);
  const apiSettings = useApiKeysStore((state) => state.settings);
  const advancedProviders = apiSettings.advancedProviders;
  const imageProviders = useMemo(
    () => canvasImageProviders(advancedProviders),
    [advancedProviders],
  );
  const selectedProviderId = String(d.imageV4ProviderId || 'aistarslab');
  const selectedProvider = imageProviders.find((provider) => provider.id === selectedProviderId) || null;
  const isExternalProvider = !!selectedProvider;
  const effectiveProviderId = selectedProvider ? selectedProviderId : 'builtin';
  const externalModels = selectedProvider ? advancedProviderModelOptions(selectedProvider, 'image') : [];
  const externalModel = String(d.providerModel || externalModels[0] || '');
  const isCodexImage = selectedProvider?.protocol === 'codex-cli';
  const isDoubaoImageCli = selectedProvider?.protocol === 'doubao-cli';
  const isAntigravityImageCli = selectedProvider?.protocol === 'antigravity-cli';
  const isCliImage = isCodexImage || isDoubaoImageCli || isAntigravityImageCli;
  const isSeedream55 = selectedProvider?.protocol === 'volcengine' && externalModel === SEEDREAM_55_MODEL;
  const singleImageProvider = isCliImage || isSeedream55;
  const effectiveSizeLevel = isSeedream55 && sizeLevel === '4K' ? '2K' : sizeLevel;

  const upstream = useUpstreamMaterials(id);
  const excludedMaterialIds = useMemo(
    () => normalizeExcludedMaterialIds(d.excludedMaterialIds),
    [d.excludedMaterialIds],
  );
  const upstreamImages = useMemo(
    () => filterExcludedMaterials(upstream.images, excludedMaterialIds),
    [upstream.images, excludedMaterialIds],
  );
  const excludeUpstreamMaterial = useExcludeUpstreamMaterial(id, [...upstream.images, ...upstream.texts], excludedMaterialIds);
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
    () => mergeImageReferences(localImageMaterials, upstreamImages),
    [localImageMaterials, upstreamImages],
  );
  const orderedImages = useOrderedMaterials(allImages, materialOrder);
  const showPromptEditor = Boolean(selected && !editorDismissed && !lightingOpen && editorPosition);
  const { sortScope, sortDrag, beginSortDrag } = useMaterialSort(
    orderedImages,
    (order) => update({ materialOrder: order }),
    showPromptEditor,
  );
  const orderedTexts = useOrderedMaterials(upstream.texts, materialOrder);
  const maxReferences = MAX_REFERENCE_IMAGES;
  const mentionMaterials = orderedImages;
  const codexReferenceWarning = isCodexImage ? codexImageReferenceLimitError(orderedImages.filter(({ url }) => Boolean(url)).length) : null;
  const referenceWarning = isAntigravityImageCli
    ? antigravityImageReferenceLimitError(orderedImages.filter(({ url }) => Boolean(url)).length)
    : codexReferenceWarning;
  const resultUrls = imageUrls.length ? imageUrls : imageUrl ? [imageUrl] : [];
  const isGenerating = status === 'generating';
  const hasUpstreamImage = upstreamImages.length > 0;
  const themeTokens = useMemo(
    () => getTemplateMode(resolveThemeTemplate(templateId, customTemplates), themeMode).tokens,
    [customTemplates, templateId, themeMode],
  );
  const orbBackground = themeTokens.nodeBg || themeTokens.canvasBg || (isDark ? '#030409' : '#f8fafc');
  const liquidOrbUrl = useMemo(
    () => `${publicAssetPath('liquid-orb.html')}?bg=${encodeURIComponent(orbBackground)}`,
    [orbBackground],
  );
  const submittedAt = Number(d.imageV4SubmittedAt || 0);
  const elapsedText = isGenerating && submittedAt > 0
    ? formatElapsedDuration(elapsedNow - submittedAt)
    : '00:00';

  useEffect(() => {
    if (!isGenerating || submittedAt <= 0) return undefined;
    setElapsedNow(Date.now());
    const timer = window.setInterval(() => setElapsedNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isGenerating, submittedAt]);

  const updateSource = (patch: Record<string, any>) => {
    update(patch);
    rememberNodeSource('image-v4', patch);
  };

  const switchModel = (nextId: string) => {
    const next = IMAGE_V4_MODELS.find((model) => model.id === nextId) || IMAGE_V4_MODELS[0];
    updateSource({
      model: next.id,
      apiModel: next.apiModel,
      aspectRatio: next.aspectRatios.includes(aspectRatio) ? aspectRatio : next.defaultAspectRatio,
      sizeLevel: next.sizes.includes(sizeLevel) ? sizeLevel : next.defaultSize,
    });
  };

  const switchProvider = (nextId: string) => {
    if (nextId === 'builtin') {
      updateSource({ imageV4ProviderId: 'builtin', providerModel: '', providerSource: 'zhenzhen' });
      return;
    }
    const nextProvider = imageProviders.find((provider) => provider.id === nextId);
    const nextModels = nextProvider ? advancedProviderModelOptions(nextProvider, 'image') : [];
    updateSource({
      imageV4ProviderId: nextId,
      providerSource: nextProvider?.protocol || '',
      providerModel: nextModels[0] || '',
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

  const withoutReferenceMentions = (material: Material) => {
    const targetKey = materialMentionKey(material);
    const removeSpans = promptMentions
      .filter((mention) => (
        mention.materialKey === targetKey ||
        (mention.kind === material.kind && mention.url === material.url)
      ))
      .map((mention) => {
        let end = mention.end;
        if (prompt.slice(mention.start, mention.end) === mention.token && prompt[end] === ' ') end += 1;
        return { start: mention.start, end };
      })
      .filter((span) => span.end > span.start)
      .sort((a, b) => a.start - b.start);

    if (!removeSpans.length) return { promptMentions };

    let nextPrompt = prompt;
    for (const span of removeSpans.slice().sort((a, b) => b.start - a.start)) {
      nextPrompt = `${nextPrompt.slice(0, span.start)}${nextPrompt.slice(span.end)}`;
    }

    const nextMentions = promptMentions
      .filter((mention) => !removeSpans.some((span) => mention.start < span.end && mention.end > span.start))
      .map((mention) => {
        const shift = removeSpans
          .filter((span) => span.end <= mention.start)
          .reduce((sum, span) => sum + (span.end - span.start), 0);
        return { ...mention, start: mention.start - shift, end: mention.end - shift };
      })
      .filter((mention) => nextPrompt.slice(mention.start, mention.end) === mention.token);

    return { prompt: nextPrompt, promptMentions: nextMentions };
  };

  const removeLocalReference = (material: Material) => {
    if (material.origin !== 'local') return;
    update({
      ...withoutReferenceMentions(material),
      referenceImages: referenceImages.filter((item) => item !== material.url),
      materialOrder: materialOrder.filter((item) => item !== material.id),
    });
  };

  const removeUpstreamReference = (material: Material) => {
    if (material.origin !== 'upstream') return;
    update({
      ...withoutReferenceMentions(material),
      referenceImages: referenceImages.filter((item) => item !== material.url),
      excludedMaterialIds: excludeUpstreamMaterial(material),
      materialOrder: materialOrder.filter((item) => item !== material.id),
    });
  };

  const removeReference = (material: Material) => {
    if (material.origin === 'local') {
      removeLocalReference(material);
      return;
    }
    removeUpstreamReference(material);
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
    const cameraLine = formatImageCameraPrompt(cameraParams);
    return cameraLine ? `${base}\n\n摄影参数：${cameraLine}`.trim() : base;
  };

  const resolveSubmissionAspectRatio = async (images: string[], requestedAspectRatio = aspectRatio) => {
    if (requestedAspectRatio !== 'Auto' || !images[0]) return requestedAspectRatio;
    try {
      const naturalSize = await loadImageSize(images[0]);
      return closestReferenceAspectRatio(
        naturalSize.width,
        naturalSize.height,
        modelDef?.aspectRatios || [],
      ) || requestedAspectRatio;
    } catch {
      return requestedAspectRatio;
    }
  };

  const addResourceImages = async (items: Array<{ fileUrl: string; thumbUrl?: string }>) => {
    const remaining = Math.max(0, maxReferences - orderedImages.length);
    const urls = items
      .map((item) => item.fileUrl || item.thumbUrl || '')
      .filter(Boolean)
      .filter((url, index, list) => !referenceImages.includes(url) && list.indexOf(url) === index)
      .slice(0, remaining);
    if (!urls.length) throw new Error(remaining ? '所选资源没有可用图片地址' : `当前节点最多可添加 ${maxReferences} 张参考图`);
    update({ referenceImages: [...referenceImages, ...urls], imageV4Mode: 'reference-image' });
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

  const finishExternalImageTask = (task: AistarslabImageTask): Promise<void> => {
    const key = `${task.providerId}:${task.taskId}`;
    const existing = externalImageWaits.current.get(key);
    if (existing) return existing;
    const waiting = waitForAistarslabImage(task).then((result) => {
      const urls = dedupeImageResultUrls(result.imageUrls);
      setError(null);
      update({
        status: 'success', progress: '100%', previousPrompt: task.prompt,
        imageUrl: urls[0], imageUrls: urls, urls, remoteImageUrls: result.remoteImageUrls,
        taskId: task.taskId, externalImageTask: null, imageV4GeneratedAt: Date.now(), error: null,
        textSegments: [], segments: [], texts: [], outputText: '', text: '', reply: '',
      });
    }).catch((cause) => {
      setError(cause.message);
      update({ status: 'error', error: cause.message,
        externalImageTask: cause instanceof ImageTaskError && cause.terminal ? null : task });
      throw cause;
    }).finally(() => externalImageWaits.current.delete(key));
    externalImageWaits.current.set(key, waiting);
    return waiting;
  };

  useEffect(() => {
    if (status === 'generating' && d.externalImageTask?.taskId) {
      void finishExternalImageTask(d.externalImageTask).catch(() => {});
    }
  }, [status, d.externalImageTask]);

  const handleGenerate = async (options: {
    promptOverride?: string;
    imagesOverride?: string[];
    imageCountOverride?: number;
    modeOverride?: ImageMode;
    aspectRatioOverride?: string;
    sizeLevelOverride?: string;
  } = {}) => {
    if (isGenerating) return false;
    const canvasId = captureImageGenerationCanvasId();
    if (isDoubaoImageCli && !canvasId) {
      setError('当前画布尚未加载，加载完成后再提交豆包 CLI 生图。');
      return false;
    }
    const finalPrompt = options.promptOverride ?? buildFinalPrompt();
    if (!finalPrompt) {
      setError('请输入提示词，或连接上游文本节点');
      return false;
    }
    const selectedMentionMaterials = selectMentionedMaterials(mentionMaterials, promptMentions, maxReferences, ['image']);
    const selectedMentionUrls = selectedMentionMaterials.map((item) => item.url).filter(Boolean);
    const hasReferenceInputs = orderedImages.some((item) => !!item.url);
    const submissionMode = options.modeOverride ?? (
      mode === 'text-image' && hasReferenceInputs ? 'reference-image' : mode
    );
    const referenceUrls = submissionMode === 'text-image' ? [] : [
      ...selectedMentionUrls,
      ...orderedImages.map((item) => item.url).filter((url) => !!url && !selectedMentionUrls.includes(url)),
    ];
    const images = options.imagesOverride ?? (isCodexImage ? referenceUrls : referenceUrls.slice(0, maxReferences));
    const referenceError = isCodexImage ? codexImageReferenceLimitError(images.length) : null;
    if (referenceError) {
      setError(referenceError);
      return false;
    }
    setError(null);
    update({ status: 'generating', progress: '0%', error: null, externalImageTask: null, imageV4SubmittedAt: Date.now() });
    try {
      const submissionImageCount = singleImageProvider ? 1 : (options.imageCountOverride ?? imageCount);
      const requestedAspectRatio = options.aspectRatioOverride ?? aspectRatio;
      const submissionAspectRatio = await resolveSubmissionAspectRatio(images, requestedAspectRatio);
      const requestedSizeLevel = options.sizeLevelOverride ?? effectiveSizeLevel;
      const submissionSizeLevel = isSeedream55 && requestedSizeLevel === '4K' ? '2K' : requestedSizeLevel;
      const materialsByUrl = new Map<string, Material>();
      [...selectedMentionMaterials, ...orderedImages].forEach((item) => {
        if (item.url && !materialsByUrl.has(item.url)) materialsByUrl.set(item.url, item);
      });
      const referenceItems = images.map((url) => {
        const item = materialsByUrl.get(url);
        return {
          url,
          source: item?.xixiReferenceSource || url,
        };
      });
      if (selectedProvider) {
        if (!externalModel) throw new Error('当前高级来源没有可用的图像模型');
        const externalRequest = {
          providerId: selectedProvider.id,
          provider: selectedProvider,
          providerModel: externalModel,
          model: externalModel,
          prompt: finalPrompt,
          size: isCodexImage ? undefined : externalImageSizeFor(submissionAspectRatio, submissionSizeLevel),
          images: isCliImage || isSeedream55 ? images : referenceItems,
          n: submissionImageCount,
          providerParams: {
            ...(d.providerParams || {}),
            quality,
            aspectRatio: submissionAspectRatio,
            sizeLevel: submissionSizeLevel,
            cameraParams,
            imageV4Mode: submissionMode,
          },
        };
        if (selectedProvider.protocol === 'aistarslab') {
          const task = await submitAistarslabImage(externalRequest);
          update({ taskId: task.taskId, externalImageTask: task });
          await finishExternalImageTask(task);
          return true;
        }
        const external = await generateExternalImage(externalRequest, canvasId);
        const resultImageUrls = dedupeImageResultUrls(external.imageUrls);
        if (!resultImageUrls.length) throw new Error('高级来源完成请求但未返回图片');
        update({
          status: 'success',
          progress: '100%',
          previousPrompt: finalPrompt,
          imageUrl: resultImageUrls[0],
          imageUrls: resultImageUrls,
          remoteImageUrls: external.remoteImageUrls,
          urls: resultImageUrls,
          taskId: external.taskId,
          textSegments: [],
          segments: [],
          texts: [],
          outputText: '',
          text: '',
          reply: '',
          imageV4GeneratedAt: Date.now(),
          error: null,
        });
        return true;
      }
      const result = await submitImageAsync({
        model: modelId,
        apiModel,
          paramKind: modelDef?.paramKind,
          prompt: finalPrompt,
          aspectRatio: submissionAspectRatio,
          aspect_ratio: submissionAspectRatio,
          sizeLevel: submissionSizeLevel,
          image_size: submissionSizeLevel,
          images: referenceItems,
          n: submissionImageCount,
          quality,
      });
      const urls = result.sync ? (result.urls || []) : await pollImageTask(result.taskId || '');
      const resultImageUrls = dedupeImageResultUrls(urls);
      if (!resultImageUrls.length) throw new Error('没有返回图片地址');
      update({
        status: 'success',
        progress: '100%',
        previousPrompt: finalPrompt,
        imageUrl: resultImageUrls[0],
        imageUrls: resultImageUrls,
        urls: resultImageUrls,
        textSegments: [],
        segments: [],
        texts: [],
        outputText: '',
        text: '',
        reply: '',
        imageV4GeneratedAt: Date.now(),
        error: null,
      });
      return true;
    } catch (cause: any) {
      const message = cause?.message || '图片生成失败';
      setError(message);
      update({ status: 'error', error: message });
      return false;
    }
  };

  const handleCinematicGenerate = async () => {
    if (isGenerating) return;
    const referenceUrls = [...new Set([previewImage, ...orderedImages.map((item) => item.url)].filter(Boolean))];
    const referenceError = isCodexImage ? codexImageReferenceLimitError(referenceUrls.length) : null;
    if (referenceError) {
      setError(referenceError);
      return;
    }
    const images = referenceUrls.slice(0, maxReferences);
    if (!images.length) {
      setError('请先生成、上传或连接一张参考图片，再生成电影感画面');
      return;
    }

    setError(null);
    update({ status: 'generating', cinematicStatus: null, progress: '电影感提示词编导中…', error: null, imageV4SubmittedAt: Date.now() });
    try {
      const requestedCinematicModel = getSelectedLlmModel();
      const cinematicCandidates = uniqueCinematicLlmCandidates(
        orderConfiguredLlmModels(requestedCinematicModel, apiSettings.llmModels)
          .map((model) => ({ source: 'direct', model, label: `默认 LLM · ${model}` })),
      );
      if (!cinematicCandidates.length) {
        throw new Error(`电影感当前选择的模型 ${requestedCinematicModel || '未设置'} 没有对应服务商，请先在 API 设置中配置可用的 LLM 模型。`);
      }
      const { promptPackage, visiblePrompt, generatedPrompt } = await runCinematicDirectorAgent({
        candidates: cinematicCandidates,
        images,
        onProgress: (progress) => update({ progress }),
      });
      update({
        prompt: generatedPrompt,
        promptMentions: [],
        cinematicStatus: 'prompt-ready',
        cinematicPrompt: visiblePrompt,
        cinematicPromptPackage: promptPackage,
        cinematicReferenceImages: images,
      });
      const generated = await handleGenerate({
        promptOverride: generatedPrompt,
        imagesOverride: images,
        modeOverride: 'reference-image',
        imageCountOverride: imageCount,
      });
      if (!generated) return;
      update({
        cinematicStatus: 'generated',
        outputText: visiblePrompt,
        text: visiblePrompt,
        reply: visiblePrompt,
      });
    } catch (cause: any) {
      const message = cause?.message || '电影感提示词编导失败，请先配置可用的 LLM。';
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

  const handleAngleGenerate = async () => {
    if (isGenerating) return;
    const canvasId = captureImageGenerationCanvasId();
    if (angleEngine !== 'runninghub' && isDoubaoImageCli && !canvasId) {
      setError('当前画布尚未加载，加载完成后再提交豆包 CLI 生图。');
      return;
    }
    const sourceImage = previewImage;
    if (!sourceImage) {
      setError('角度控制需要一张参考图，先上传或连接上游图片');
      return;
    }
    setError(null);
    const angleSizeLevel = '2K';
    update({ status: 'generating', progress: '0%', error: null, imageV4SubmittedAt: Date.now(), aspectRatio: 'Auto', sizeLevel: angleSizeLevel });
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
        const submissionAspectRatio = await resolveSubmissionAspectRatio([sourceImage], 'Auto');
        if (selectedProvider) {
          if (!externalModel) throw new Error('当前高级来源没有可用的图像模型');
          const external = await generateExternalImage({
            providerId: selectedProvider.id,
            provider: selectedProvider,
            providerModel: externalModel,
            model: externalModel,
            prompt: anglePrompt,
            size: isCodexImage ? undefined : externalImageSizeFor(submissionAspectRatio, angleSizeLevel),
            images: [sourceImage],
            n: 1,
            providerParams: {
              ...(d.providerParams || {}),
              quality,
              aspectRatio: submissionAspectRatio,
              sizeLevel: angleSizeLevel,
              cameraParams,
              imageV4Mode: 'angle-control',
            },
          }, canvasId);
          urls = external.imageUrls || [];
        } else {
        const result = await submitImageAsync({
          model: modelId,
          apiModel,
          paramKind: modelDef?.paramKind,
          prompt: anglePrompt,
          aspectRatio: submissionAspectRatio,
          aspect_ratio: submissionAspectRatio,
          sizeLevel: angleSizeLevel,
          image_size: angleSizeLevel,
          images: [sourceImage],
          n: 1,
          quality,
        });
        urls = result.sync ? (result.urls || []) : await pollImageTask(result.taskId || '');
        }
      }
      const resultImageUrls = dedupeImageResultUrls(urls);
      if (!resultImageUrls.length) throw new Error('角度控制没有返回图片地址');
      update({
        status: 'success',
        progress: '100%',
        imageUrl: resultImageUrls[0],
        imageUrls: resultImageUrls,
        urls: resultImageUrls,
        previousPrompt: anglePrompt,
        textSegments: [],
        segments: [],
        texts: [],
        outputText: '',
        text: '',
        reply: '',
        imageV4GeneratedAt: Date.now(),
        error: null,
      });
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
      setEditorDismissed(false);
      setEditorPosition(null);
      return undefined;
    }
    if (editorDismissed || shouldSuppressEditorForBoxSelection() || shouldSuppressPromptForContextMenu(id)) {
      setEditorPosition(null);
      return undefined;
    }
    let frame = 0;
    const trackPosition = () => {
      const rect = rootRef.current?.getBoundingClientRect();
      if (rect) {
        const panelWidth = Math.min(840, window.innerWidth - 16);
        const left = clamp(rect.left + rect.width / 2 - panelWidth / 2, 8, window.innerWidth - panelWidth - 8);
        const top = Math.max(8, rect.bottom + 12);
        const panel = editorPanelRef.current;
        const scrollable = !!panel && panel.scrollHeight + panel.offsetHeight - panel.clientHeight > window.innerHeight - top - 8;
        setEditorPosition((current) => (
          current && Math.abs(current.left - left) < 0.5 && Math.abs(current.top - top) < 0.5 && current.scrollable === scrollable
            ? current
            : { left, top, scrollable }
        ));
      }
      frame = window.requestAnimationFrame(trackPosition);
    };
    trackPosition();
    return () => window.cancelAnimationFrame(frame);
  }, [id, selected, editorActivationTick, editorDismissed]);

  useLayoutEffect(() => {
    if (!showPromptEditor || dragging) return;
    let previousViewportHeight = window.innerHeight;
    const revealPrompt = () => {
      const node = rootRef.current?.getBoundingClientRect();
      const panel = editorPanelRef.current;
      const viewportHeight = window.innerHeight;
      const wasInView = node && node.bottom > 0 && node.top < Math.max(previousViewportHeight, viewportHeight);
      previousViewportHeight = viewportHeight;
      if (!node || !panel || !wasInView) return;

      // Leave part of the selected node in view, even when the prompt panel is taller than the window.
      const reservedSpace = Math.min(96, viewportHeight / 3);
      const panelHeight = Math.min(panel.scrollHeight + panel.offsetHeight - panel.clientHeight, viewportHeight - reservedSpace);
      const overflow = Math.ceil(node.bottom + 12 + panelHeight + 8 - viewportHeight);
      if (overflow <= 0) return;

      const viewport = getViewport();
      void setViewport({ ...viewport, y: viewport.y - overflow }, { duration: 0 });
    };
    revealPrompt();
    window.addEventListener('resize', revealPrompt);
    return () => window.removeEventListener('resize', revealPrompt);
  }, [dragging, getViewport, setViewport, showPromptEditor]);

  const markPromptInteraction = useDismissPromptOutside(id, showPromptEditor, () => {
    setEditorDismissed(true);
    setPresetMenuOpen(false);
    setResourcePickerOpen(false);
    setCameraDialogOpen(false);
  });

  useEffect(() => {
    if (!selected || !lightingOpen || typeof window === 'undefined') {
      setLightingPosition(null);
      return undefined;
    }
    let frame = 0;
    const updatePosition = () => {
      const rect = rootRef.current?.getBoundingClientRect();
      if (rect) {
        const panelWidth = Math.min(640, window.innerWidth - 16);
        const panelHeight = 458;
        const left = clamp(rect.left + rect.width / 2 - panelWidth / 2, 8, window.innerWidth - panelWidth - 8);
        const belowTop = rect.bottom + 12;
        const top = belowTop + panelHeight <= window.innerHeight - 8
          ? belowTop
          : Math.max(8, rect.top - panelHeight - 12);
        setLightingPosition((current) => (
          current && Math.abs(current.left - left) < 0.5 && Math.abs(current.top - top) < 0.5
            ? current
            : { left, top }
        ));
      }
      frame = window.requestAnimationFrame(updatePosition);
    };
    updatePosition();
    return () => window.cancelAnimationFrame(frame);
  }, [selected, lightingOpen]);

  useEffect(() => {
    if (!selected || !portraitAdjustOpen || typeof window === 'undefined') {
      setPortraitAdjustPosition(null);
      return undefined;
    }
    let frame = 0;
    const updatePosition = () => {
      const rect = rootRef.current?.getBoundingClientRect();
      if (rect) {
        const panelWidth = Math.min(680, window.innerWidth - 16);
        const panelHeight = 590;
        const left = clamp(rect.left + rect.width / 2 - panelWidth / 2, 8, window.innerWidth - panelWidth - 8);
        const aboveTop = rect.top - panelHeight - 58;
        const top = aboveTop >= 8
          ? aboveTop
          : Math.min(window.innerHeight - panelHeight - 8, rect.bottom + 12);
        setPortraitAdjustPosition((current) => (
          current && Math.abs(current.left - left) < 0.5 && Math.abs(current.top - top) < 0.5
            ? current
            : { left, top }
        ));
      }
      frame = window.requestAnimationFrame(updatePosition);
    };
    updatePosition();
    return () => window.cancelAnimationFrame(frame);
  }, [selected, portraitAdjustOpen]);

  const previewImage = resultUrls[0] || orderedImages[0]?.url || '';
  const hasImage = Boolean(previewImage);
  const isDownstreamNode = Boolean(d.autoCreated) || (hasUpstreamImage && hasImage && status === 'success');
  const border = selected
    ? 'border-[#6aa8ff] shadow-[0_0_0_2px_rgba(106,168,255,0.22)]'
    : 'border-[rgb(54,54,54)]';

  const contentWidth = Number(d.contentWidth);
  const contentHeight = Number(d.contentHeight);
  const nodeSize = previewImage && contentWidth > 0 && contentHeight > 0
    ? { width: contentWidth, height: contentHeight }
    : computeNodeSizeFromRatio(/^\d+:\d+$/.test(aspectRatio) ? aspectRatio : '16:9');
  const finalWidth = nodeSize.width;
  const finalHeight = nodeSize.height;

  useEffect(() => {
    if (!previewImage) {
      if (d.contentWidth || d.contentHeight) update({ contentWidth: undefined, contentHeight: undefined });
      return;
    }
    let cancelled = false;
    loadImageSize(previewImage)
      .then(({ width, height }) => {
        if (cancelled) return;
        const next = computeNodeSizeFromNatural(width, height);
        if (next.width !== d.contentWidth || next.height !== d.contentHeight) update({ contentWidth: next.width, contentHeight: next.height });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [previewImage, d.contentWidth, d.contentHeight, update]);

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

  const applyImageTransform = async (action: ImageTransformAction) => {
    if (!previewImage) {
      setError('请先生成或连接一张图片，再进行人像调节');
      return;
    }
    if (isGenerating) return;
    setError(null);
    update({ status: 'generating', progress: '处理中', error: null, imageV4SubmittedAt: Date.now() });
    try {
      const url = await transformImageUrl(previewImage, action);
      update({
        status: 'success',
        progress: '100%',
        imageV4Mode: 'reference-image',
        imageUrl: url,
        imageUrls: [url],
        urls: [url],
        previousPrompt: `人像调节：${action}`,
        textSegments: [],
        segments: [],
        texts: [],
        outputText: '',
        text: '',
        reply: '',
        imageV4GeneratedAt: Date.now(),
        error: null,
      });
    } catch (cause: any) {
      const message = cause?.message || '人像调节处理失败';
      setError(message);
      update({ status: 'error', error: message });
    }
  };

  const openBrushEditor = () => {
    if (!previewImage) {
      setError('请先生成或连接一张图片，再打开涂鸦编辑');
      return;
    }
    setEditingInitialMode('brush');
    setEditingUrl(previewImage);
  };

  const handleLineArtGenerate = () => {
    if (!previewImage) {
      setError('请先生成或连接一张图片，再生成线稿');
      return;
    }
    update({ aspectRatio: 'Auto', sizeLevel: '1K' });
    void handleGenerate({
      promptOverride: '生成简单黑白线稿图，保留背景细节不变。',
      imagesOverride: [previewImage],
      imageCountOverride: 1,
      modeOverride: 'reference-image',
      aspectRatioOverride: 'Auto',
      sizeLevelOverride: '1K',
    });
  };

  const selectLightingPreset = (preset: (typeof LIGHTING_PRESETS)[number]) => {
    setLightingPresetId(preset.id);
    setLightingAzimuth(preset.azimuth);
    setLightingElevation(preset.elevation);
  };

  const resetLighting = () => {
    setLightingViewMode('perspective');
    setLightingPresetId('front');
    setLightingAzimuth(0);
    setLightingElevation(0);
    setLightingIntensity(3);
    setLightingColor('#ffffff');
  };

  const handleLightingGenerate = () => {
    if (!previewImage) {
      setError('请先生成或连接一张图片，再进行打光');
      return;
    }
    setError(null);
    update({ aspectRatio: 'Auto' });
    void handleGenerate({
      promptOverride: buildLightingPrompt(
        lightingAzimuth,
        lightingElevation,
        lightingIntensity,
        lightingColor,
        lightingPresetId,
      ),
      imagesOverride: [previewImage],
      imageCountOverride: 1,
      modeOverride: 'reference-image',
      aspectRatioOverride: 'Auto',
    });
  };

  const handlePortraitAdjustGenerate = () => {
    if (!previewImage) {
      setError('请先生成或连接一张图片，再进行人像调节');
      return;
    }
    const activePortraitTab = isPortraitPanelTab(portraitAdjustTab) ? portraitAdjustTab : 'pose';
    const tabText: Record<PortraitAdjustTab, string> = {
      pose: buildPortraitAdjustPrompt('pose', portraitSelections),
      face: buildPortraitAdjustPrompt('face', portraitSelections),
      appearance: buildPortraitAdjustPrompt('appearance', portraitSelections),
      lighting: buildLightingPrompt(lightingAzimuth, lightingElevation, lightingIntensity, lightingColor, lightingPresetId),
    };
    setError(null);
    update({ aspectRatio: 'Auto' });
    void handleGenerate({
      promptOverride: [
        '基于参考图进行人像调节。严格保持主体身份、人物数量、构图锚点、服装、发型、道具、环境和画面比例不变。',
        tabText[activePortraitTab],
        '只改变当前选择的人像调节项，其余内容不变；画面真实清晰，无文字、无字幕、无水印。',
      ].join('\n'),
      imagesOverride: [previewImage],
      imageCountOverride: 1,
      modeOverride: 'reference-image',
      aspectRatioOverride: 'Auto',
    });
  };

  const handleCameraPositionGridGenerate = () => {
    if (!previewImage) {
      setError('请先生成或连接一张图片，再生成九机位图');
      return;
    }
    update({ aspectRatio: 'Auto', sizeLevel: '4K' });
    void handleGenerate({
      promptOverride: CAMERA_POSITION_GRID_PROMPT,
      imagesOverride: [previewImage],
      imageCountOverride: 1,
      modeOverride: 'reference-image',
      aspectRatioOverride: 'Auto',
      sizeLevelOverride: '4K',
    });
  };

  const handlePresetGenerate = async (preset: ImagePreset, presetOptions: Record<string, string>, emotion: string) => {
    if (isGenerating) return;
    if (!isImagePresetAvailable(preset, !!previewImage, !!prompt.trim())) {
      setError(preset.input === 'image' ? '该预设需要一张当前图像，请先生成或连接图片' : '该预设需要先填写文字描述');
      return;
    }
    setError(null);
    setPresetMenuOpen(false);

    const userText = buildFinalPrompt();
    const anchorImage = previewImage;
    update({ aspectRatio: 'Auto', sizeLevel: preset.sizeLevel });
    try {
      let plan = '';
      if (preset.planner) {
        const requestedModel = getSelectedLlmModel();
        const plannerModel = resolveConfiguredLlmModel(requestedModel, apiSettings.llmModels);
        if (!plannerModel) {
          throw new Error(`预设「${preset.label}」需要 LLM 编导，但当前模型 ${requestedModel || '未设置'} 不在 API 设置的 LLM 模型列表中，请先在 API 设置中添加可用模型。`);
        }
        update({ status: 'generating', progress: 'LLM 编导中…', error: null, imageV4SubmittedAt: Date.now() });
        const instruction = [preset.planner.instruction, userText].filter(Boolean).join('\n\n');
        const plannerContent = anchorImage
          ? [
              { type: 'text' as const, text: instruction },
              { type: 'image_url' as const, image_url: { url: anchorImage } },
            ]
          : instruction;
        const plannerMessages = [
          { role: 'system' as const, content: preset.planner.system },
          { role: 'user' as const, content: plannerContent },
        ];
        const plannerResult = await generateLlm({ model: plannerModel, messages: plannerMessages, temperature: 0.5, max_tokens: 2048 })
          .catch((cause) => {
            if (isLlmBalanceError(cause)) throw new Error(`LLM 余额不足：${plannerModel}。请在服务商后台补充余额，或在 API 设置中启用其他 LLM。`);
            throw cause;
          });
        plan = plannerResult.content.trim();
        if (!plan) throw new Error('LLM 没有返回分镜内容，请更换 LLM 模型后重试');
      }

      const finalPrompt = preset.buildPrompt({ userText, plan, hasImage: !!anchorImage, options: presetOptions, emotion });
      const presetAspectRatio = preset.aspectRatios.find((ratio) => ratio === 'Auto' || (modelDef?.aspectRatios || []).includes(ratio)) || 'Auto';
      await handleGenerate({
        promptOverride: finalPrompt,
        imagesOverride: anchorImage ? [anchorImage] : [],
        imageCountOverride: 1,
        modeOverride: anchorImage ? 'reference-image' : 'text-image',
        aspectRatioOverride: presetAspectRatio,
        sizeLevelOverride: preset.sizeLevel,
      });
    } catch (cause: any) {
      const message = cause?.message || `预设「${preset.label}」执行失败`;
      setError(message);
      update({ status: 'error', error: message });
    }
  };

  const handleEditProduce = (urls: string[], _meta: ImageEditProduceMeta) => {
    const nextUrls = dedupeImageResultUrls(Array.isArray(urls) ? urls : []);
    if (!nextUrls.length) return;
    update({
      status: 'success',
      progress: '100%',
      imageV4Mode: 'reference-image',
      imageUrl: nextUrls[0],
      imageUrls: nextUrls,
      urls: nextUrls,
      textSegments: [],
      segments: [],
      texts: [],
      outputText: '',
      text: '',
      reply: '',
      error: null,
    });
    setEditingUrl(null);
  };

  const connectGridCrop = () => {
    if (!previewImage) {
      setError('请先生成或连接一张图片，再发送到宫格剪裁');
      return;
    }
    const sourceNode = rf.getNode(id);
    if (!sourceNode) return;
    const nodes = rf.getNodes();
    const edges = rf.getEdges();
    const existingEdge = edges.find((edge) => {
      if (edge.source !== id) return false;
      const targetNode = nodes.find((node) => node.id === edge.target);
      return targetNode?.type === 'grid-crop';
    });
    if (existingEdge) {
      rf.setNodes((prev) => prev.map((node) => ({ ...node, selected: node.id === existingEdge.target })));
      return;
    }
    const stamp = Date.now();
    const gridId = `grid-crop-${id}-${stamp}`;
    const nodeWidth = (sourceNode as any).measured?.width || (sourceNode as any).width || finalWidth || 365;
    rf.addNodes({
      id: gridId,
      type: 'grid-crop',
      position: {
        x: (sourceNode.position?.x || 0) + nodeWidth + 120,
        y: sourceNode.position?.y || 0,
      },
      data: {
        rows: 3,
        cols: 3,
        gap: 0,
        orderMode: 'row',
      },
      selected: true,
    });
    rf.addEdges({
      id: `edge-${id}-${gridId}-${stamp}`,
      source: id,
      target: gridId,
      // grid-crop 使用 ImageOpFrame 的 Handle，未定义 id（即 null），因此 targetHandle 必须为 null。
      // 若写成 'image' 会找不到对应 Handle 导致这条连线根本不绘制。
      sourceHandle: null,
      targetHandle: null,
      type: 'default',
      data: { portType: 'image' },
      style: { stroke: '#f59e0b', strokeWidth: 2 },
    });
  };

  const saveTitle = () => {
    const nextTitle = titleDraft.trim() || 'Image';
    setTitleDraft(nextTitle);
    setTitleEditing(false);
    update({ label: nextTitle });
  };

  const openPortraitAdjust = (tab: PortraitPanelTab) => {
    setPortraitAdjustTab(tab);
    setPortraitOpenSectionId(firstPortraitSectionId(tab));
    setPortraitAdjustOpen(true);
    setLightingOpen(false);
  };

  const portraitMenuItems = [
    { id: 'face', label: '面部控制', hint: '表情 / 视线', icon: Sparkles, action: () => openPortraitAdjust('face') },
    { id: 'pose', label: '姿态调整', hint: '身体 / 手臂', icon: Camera, action: () => openPortraitAdjust('pose') },
    { id: 'appearance', label: '形象设定', hint: '年龄 / 发型', icon: WandSparkles, action: () => openPortraitAdjust('appearance') },
  ] as const;
  const portraitToolbarItems = [
    { id: 'edit', label: '编辑', icon: Edit3, action: openBrushEditor },
    { id: 'cinematic', label: '电影感', icon: Clapperboard, action: handleCinematicGenerate },
    { id: 'portrait', label: '人像', icon: Sparkles, action: () => { setPortraitAdjustOpen((open) => !open); setPortraitAdjustTab((tab) => (isPortraitPanelTab(tab) ? tab : 'pose')); setPortraitOpenSectionId((sectionId) => sectionId || firstPortraitSectionId('pose')); setLightingOpen(false); } },
    { id: 'angle', label: '角度', icon: Camera, action: () => { setPortraitAdjustOpen(false); update({ imageV4Mode: 'angle-control' }); } },
    { id: 'lineart', label: '线稿', icon: Paintbrush, action: handleLineArtGenerate },
    { id: 'lighting', label: '打光', icon: Sun, action: () => { setPortraitAdjustOpen(false); setPortraitAdjustTab('lighting'); setLightingOpen((open) => !open); } },
    { id: 'camera', label: '机位', icon: Aperture, action: handleCameraPositionGridGenerate },
    { id: 'grid', label: '宫格', icon: Grid3x3, action: connectGridCrop },
    { id: 'director', label: '导演台', icon: Clapperboard, action: () => update({ imageV4Mode: 'reference-image' }) },
    { id: 'copy', label: '复制', icon: Copy, action: copyPreview },
    { id: 'download', label: '下载', icon: Download, action: downloadPreview },
    { id: 'preview', label: '预览', icon: Maximize2, action: () => setFullscreenUrl(previewImage) },
  ] as const;

  const tryItems = [
    { label: '图生图', icon: ImageIcon, action: () => fileInputRef.current?.click() },
    { label: '图生视频', icon: Clapperboard, action: () => update({ imageV4Mode: 'reference-image' }) },
    { label: '图片换背景', icon: ImageIcon, action: () => applyStyle(STYLE_PRESETS[1]) },
    { label: '首帧图生视频', icon: Clapperboard, action: () => update({ imageV4Mode: 'reference-image' }) },
  ];

  const portraitPanelTab = isPortraitPanelTab(portraitAdjustTab) ? portraitAdjustTab : 'pose';
  const portraitConfig = PORTRAIT_ADJUST_CONFIG[portraitPanelTab];
  const normalizedPortraitOpenSectionId = portraitConfig.sections.some((section) => section.id === portraitOpenSectionId)
    ? portraitOpenSectionId
    : firstPortraitSectionId(portraitPanelTab);

  const lightingAzimuthRad = (lightingAzimuth * Math.PI) / 180;
  const lightingElevationRad = (lightingElevation * Math.PI) / 180;
  const lightingMarkerLeft = 50 + Math.sin(lightingAzimuthRad) * Math.cos(lightingElevationRad) * 39;
  const lightingMarkerTop = 50 - Math.sin(lightingElevationRad) * 39;
  const selectedPortraitSummary = portraitConfig.sections
    .map((section) => portraitSelections[section.id])
    .filter((value) => value && value !== '默认')
    .slice(0, 3)
    .join(' / ') || '默认';
  const selectPortraitOption = (sectionId: string, option: string) => {
    setPortraitSelections((current) => ({ ...current, [sectionId]: option }));
  };
  const resetPortraitSelections = () => {
    const ids = new Set(portraitConfig.sections.map((section) => section.id));
    setPortraitSelections((current) => {
      const next = { ...current };
      ids.forEach((sectionId) => delete next[sectionId]);
      return next;
    });
  };
  const renderFixedPortraitBust = (compact = false) => (
    <div className={`relative mx-auto overflow-hidden rounded-xl bg-gradient-to-b from-[#303236] to-[#17181b] ${compact ? 'h-[194px] w-[192px]' : 'h-full w-full'}`}>
      <div className="absolute left-1/2 top-[18%] h-[36%] w-[34%] -translate-x-1/2 rounded-[48%_48%_44%_44%] bg-gradient-to-b from-[#d9c1ae] to-[#a98572] shadow-[inset_-12px_0_20px_rgba(0,0,0,0.16)]" />
      <div className="absolute left-[30%] top-[35%] h-[7%] w-[6%] rounded-full bg-[#b7927f]" />
      <div className="absolute right-[30%] top-[35%] h-[7%] w-[6%] rounded-full bg-[#b7927f]" />
      <div className="absolute left-[39%] top-[34%] h-[3px] w-[9%] rounded-full bg-[#4b403e]" />
      <div className="absolute right-[39%] top-[34%] h-[3px] w-[9%] rounded-full bg-[#4b403e]" />
      <div className="absolute left-[41%] top-[38%] h-[3px] w-[4%] rounded-full bg-[#222]" />
      <div className="absolute right-[41%] top-[38%] h-[3px] w-[4%] rounded-full bg-[#222]" />
      <div className="absolute left-1/2 top-[45%] h-[8%] w-[4%] -translate-x-1/2 rounded-full border-b border-[#6f4f45]" />
      <div className="absolute left-1/2 top-[56%] h-[2px] w-[14%] -translate-x-1/2 rounded-full bg-[#69463e]" />
      <div className="absolute left-1/2 top-[54%] h-[18%] w-[16%] -translate-x-1/2 rounded-b-full bg-[#b48f7c]" />
      <div className="absolute left-1/2 bottom-[4%] h-[34%] w-[68%] -translate-x-1/2 rounded-t-[44%] bg-gradient-to-b from-[#f4f4f2] to-[#cfcfca]" />
      <div className="absolute left-1/2 bottom-[23%] h-[15%] w-[16%] -translate-x-1/2 rounded-b-full bg-[#b48f7c]" />
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_28%,rgba(255,255,255,0.18),transparent_24%),radial-gradient(circle_at_50%_95%,rgba(0,0,0,0.32),transparent_44%)]" />
    </div>
  );
  const renderFaceGuide = () => {
    const points = [
      [29, 23], [37, 23], [46, 23], [54, 23], [63, 23], [71, 23],
      [29, 34], [37, 34], [46, 34], [54, 34], [63, 34], [71, 34],
      [29, 45], [37, 45], [46, 45], [54, 45], [63, 45], [71, 45],
      [29, 56], [37, 56], [46, 56], [54, 56], [63, 56], [71, 56],
      [29, 67], [37, 67], [46, 67], [54, 67], [63, 67], [71, 67],
    ];
    return (
      <div className="border-t border-[var(--t8-border)]">
        <div className="grid grid-cols-3 gap-3 px-2 py-3">
          {portraitConfig.sections.map((section) => {
            const active = normalizedPortraitOpenSectionId === section.id;
            return (
              <button
                key={section.id}
                type="button"
                onClick={() => setPortraitOpenSectionId(section.id)}
                className={`h-8 rounded-lg text-xs font-semibold transition ${active ? 'bg-[var(--t8-bg-panel-muted)] text-[var(--t8-text-main)]' : 'text-[var(--t8-text-muted)] hover:bg-[var(--t8-bg-panel-muted)] hover:text-[var(--t8-text-main)]'}`}
              >
                {section.label}
              </button>
            );
          })}
        </div>
        <div className="grid grid-cols-[1fr_208px] border-t border-[var(--t8-border)]">
          <div className="p-4 pr-5">
          <div className="mb-3 text-sm font-bold">
            {portraitConfig.sections.find((section) => section.id === normalizedPortraitOpenSectionId)?.label || '情绪控制'}
            <span className="ml-2 text-[11px] font-normal text-[var(--t8-text-muted)]">当前：{portraitSelections[normalizedPortraitOpenSectionId] || '默认'}</span>
          </div>
          <div className="relative h-[318px] overflow-hidden rounded-xl bg-black">
            {renderFixedPortraitBust()}
            <div className="absolute left-1/2 top-[16%] h-[68%] w-px -translate-x-1/2 bg-white/22" />
            <div className="absolute left-[20%] top-1/2 h-px w-[60%] bg-white/22" />
            {points.map(([left, top]) => (
              <span key={`${left}-${top}`} className="absolute h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/45" style={{ left: `${left}%`, top: `${top}%` }} />
            ))}
            <span className="absolute left-1/2 top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/70 bg-white/75 shadow-[0_0_18px_rgba(255,255,255,0.45)]" />
            <span className="absolute left-[47%] top-[14%] text-xs text-white/78">兴奋</span>
            <span className="absolute left-[20%] top-1/2 -translate-y-1/2 text-xs text-white/78">难过</span>
            <span className="absolute right-[20%] top-1/2 -translate-y-1/2 text-xs text-white/78">开心</span>
            <span className="absolute left-1/2 bottom-[10%] -translate-x-1/2 text-xs text-white/78">低落</span>
          </div>
          <div className="mt-2 text-[10px] text-[var(--t8-text-muted)]">拖动中心位置后，实时预览这里查看</div>
          </div>
          <div className="border-l border-[var(--t8-border)] p-4">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-sm font-bold">实时预览</span>
            <button type="button" className="rounded-lg border border-[var(--t8-border)] bg-[var(--t8-bg-panel-muted)] px-2 py-1 text-[10px] text-[var(--t8-text-muted)]">预设情绪 ›</button>
          </div>
          {renderFixedPortraitBust(true)}
          <div className="mt-2 rounded-lg bg-[var(--t8-bg-panel-muted)] p-2">
            <div className="mb-2 text-xs font-bold">快速定位</div>
            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              {['开心', '亢奋', '低落', '难过'].map((option) => (
                <button key={option} type="button" onClick={() => selectPortraitOption(normalizedPortraitOpenSectionId, option)} className="rounded-md bg-black/20 py-1.5 text-[var(--t8-text-muted)] hover:text-[var(--t8-text-main)]">{option}</button>
              ))}
            </div>
          </div>
          </div>
        </div>
      </div>
    );
  };
  const renderPoseGuide = () => (
    <div className="border-t border-[var(--t8-border)] p-4">
      <div className="relative h-[298px] overflow-hidden rounded-xl bg-black">
        <div className="absolute left-4 top-4 z-10 flex items-center gap-3 text-sm font-bold">
          姿态控制
          <span className="text-[11px] font-normal text-[var(--t8-text-muted)]">比例锁定</span>
          <span className="relative h-4 w-7 rounded-full bg-white"><span className="absolute right-0.5 top-0.5 h-3 w-3 rounded-full bg-[#111]" /></span>
        </div>
        <button type="button" onClick={resetPortraitSelections} className="absolute right-4 top-4 z-10 flex h-7 items-center gap-1 rounded-lg border border-white/15 bg-white/10 px-2 text-[10px] text-white hover:bg-white/15">
          <Rotate3D size={11} />
          重置
        </button>
        <svg className="absolute left-1/2 top-1/2 h-[218px] w-[170px] -translate-x-1/2 -translate-y-1/2" viewBox="0 0 170 218" aria-hidden="true">
          <line x1="85" y1="42" x2="85" y2="116" stroke="#777" strokeWidth="11" strokeLinecap="round" />
          <line x1="85" y1="63" x2="50" y2="89" stroke="#777" strokeWidth="8" strokeLinecap="round" />
          <line x1="85" y1="63" x2="120" y2="89" stroke="#777" strokeWidth="8" strokeLinecap="round" />
          <line x1="50" y1="89" x2="39" y2="120" stroke="#777" strokeWidth="8" strokeLinecap="round" />
          <line x1="120" y1="89" x2="131" y2="120" stroke="#777" strokeWidth="8" strokeLinecap="round" />
          <line x1="85" y1="116" x2="70" y2="154" stroke="#777" strokeWidth="9" strokeLinecap="round" />
          <line x1="85" y1="116" x2="100" y2="154" stroke="#777" strokeWidth="9" strokeLinecap="round" />
          <line x1="70" y1="154" x2="66" y2="193" stroke="#777" strokeWidth="9" strokeLinecap="round" />
          <line x1="100" y1="154" x2="104" y2="193" stroke="#777" strokeWidth="9" strokeLinecap="round" />
          {[85, 85, 50, 120, 39, 131, 70, 100, 66, 104].map((x, index) => {
            const y = [22, 63, 89, 89, 120, 120, 154, 154, 193, 193][index];
            const active = index === 1;
            return <circle key={`${x}-${y}`} cx={x} cy={y} r={active ? 12 : 7} fill={active ? '#686a70' : '#f2f2f2'} stroke="#d8d8d8" strokeWidth={active ? 3 : 1.5} />;
          })}
          <circle cx="85" cy="22" r="13" fill="#5f6168" stroke="#d8d8d8" strokeWidth="2" />
        </svg>
        <div className="absolute bottom-4 left-4 text-[10px] text-white/45">拖动关节点调整人物姿态</div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px]">
        <span className="mr-1 font-semibold">本次人物调节包括</span>
        {portraitConfig.sections.map((section) => (
          <button
            key={section.id}
            type="button"
            onClick={() => selectPortraitOption(section.id, section.options.find((option) => option !== '默认') || '默认')}
            className="rounded-full border border-[var(--t8-border)] bg-[var(--t8-bg-panel-muted)] px-3 py-1.5 text-[var(--t8-text-muted)] hover:text-[var(--t8-text-main)]"
            title={section.label}
          >
            {section.label} · {portraitSelections[section.id] || '默认'}
          </button>
        ))}
      </div>
    </div>
  );
  const renderAppearanceGuide = () => (
    <div className="grid grid-cols-[318px_minmax(0,1fr)] gap-3 border-t border-[var(--t8-border)] p-4">
      <div className="flex min-h-[338px] flex-col">
        <div className="mb-2 flex items-center justify-between text-[10px] font-semibold text-[var(--t8-text-muted)]">
          <span className="flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--t8-text-muted)]" />
            修改选项后，预览会实时更新
          </span>
          <button type="button" onClick={resetPortraitSelections} className="flex h-7 items-center gap-1 rounded-lg border border-[var(--t8-border)] bg-[var(--t8-bg-panel-muted)] px-2 text-[10px] text-[var(--t8-text-main)] hover:border-[var(--t8-border-strong)]">
            <Rotate3D size={11} />
            重置
          </button>
        </div>
        <div className="flex-1 overflow-hidden rounded-xl border border-[var(--t8-border)] bg-gradient-to-b from-[#2e3033] to-[#18191b]">
          {renderFixedPortraitBust()}
        </div>
        <div className="mt-3 flex items-center gap-2 text-[11px]">
          <span className="font-semibold">本次形象设定</span>
          <span className="rounded-full border border-[var(--t8-border)] bg-[var(--t8-bg-panel-muted)] px-2.5 py-1 text-[10px] text-[var(--t8-text-main)]">{selectedPortraitSummary}</span>
        </div>
      </div>
      <div className="min-w-0 space-y-2">
        {portraitConfig.sections.map((section) => {
          const selectedOption = portraitSelections[section.id] || '';
          const expanded = normalizedPortraitOpenSectionId === section.id;
          return (
            <div key={section.id} className="overflow-hidden rounded-xl bg-[var(--t8-bg-panel-muted)]">
              <button type="button" onClick={() => setPortraitOpenSectionId(expanded ? '' : section.id)} className="flex h-10 w-full items-center justify-between px-3 text-left">
                <span className="text-sm font-bold">{section.label}</span>
                <span className="flex items-center gap-2 text-[11px] text-[var(--t8-text-main)]">
                  {selectedOption || '未选择'}
                  <span className="text-[15px] leading-none text-[var(--t8-text-muted)]">{expanded ? '⌃' : '›'}</span>
                </span>
              </button>
              {expanded && (
                <div className="grid grid-cols-4 gap-2 px-3 pb-3 pt-1">
                  {section.options.map((option, optionIndex) => {
                    const selected = selectedOption === option || (!selectedOption && option === '默认');
                    return (
                      <button key={option} type="button" onClick={() => selectPortraitOption(section.id, option)} className={`min-w-0 rounded-lg border p-1.5 transition ${selected ? 'border-[var(--t8-accent)] bg-black/25 text-[var(--t8-accent)]' : 'border-transparent bg-black/25 text-[var(--t8-text-main)] hover:border-[var(--t8-border-strong)]'}`} title={option}>
                        <span className="relative mb-1 block h-11 overflow-hidden rounded-md bg-gradient-to-b from-[#555] to-[#181818]">
                          <span className="absolute left-1/2 top-2 h-5 w-5 -translate-x-1/2 rounded-full" style={{ background: `hsl(${(optionIndex * 38 + portraitConfig.title.length * 12) % 360} 9% ${option === '默认' ? 72 : 58}%)` }} />
                          <span className="absolute bottom-1 left-1/2 h-6 w-8 -translate-x-1/2 rounded-t-full bg-[#222]" style={{ borderRadius: section.id.endsWith('hair') ? '45% 45% 18% 18%' : '50% 50% 20% 20%' }} />
                          {section.id.endsWith('hair') && <span className="absolute left-1/2 top-1 h-5 w-7 -translate-x-1/2 bg-[#111]" style={{ borderRadius: option.includes('马尾') || option.includes('双马尾') ? '55% 55% 35% 35%' : option.includes('光头') ? '50%' : '45% 45% 24% 24%', transform: option.includes('双马尾') ? 'translateX(-50%) scaleX(1.18)' : 'translateX(-50%)' }} />}
                        </span>
                        <span className="block truncate text-[10px] font-semibold">{option}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <div
      ref={rootRef}
      className="t8-image-v4-node-root relative overflow-visible rounded-xl"
      style={{ width: finalWidth }}
      onPointerDown={(event) => {
        if (event.button !== 0 || showPromptEditor || !event.currentTarget.contains(event.target as Node)) return;
        clearPromptContextMenuSelection(id);
        clearBoxSelectionEditorSuppression();
        setEditorDismissed(false);
        setEditorActivationTick((value) => value + 1);
      }}
    >
      <div className="t8-libtv-node-title nodrag nopan">
        <ImageIcon size={13} className="shrink-0" />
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
            className="truncate text-left"
            style={{ color: themeTokens.textMuted }}
            title="双击编辑标题"
          >
            {nodeTitle}
          </button>
        )}
      </div>
      <div className={`t8-node t8-libtv-node-card relative ${border}`}>
        <input ref={fileInputRef} type="file" accept="image/*" multiple hidden onChange={handleFiles} />

        {isGenerating ? (
          <div
            className="relative block overflow-hidden rounded-[inherit]"
            style={{
              width: finalWidth,
              height: finalHeight,
              backgroundColor: orbBackground,
            }}
          >
            <iframe
              src={liquidOrbUrl}
              title="图像生成中"
              allow="webgpu"
              className="pointer-events-none h-full w-full border-0"
            />
            <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center px-4">
              <div className="rounded-full border border-white/18 bg-black/68 px-3 py-1 text-[11px] font-semibold text-cyan-100 shadow-[0_0_24px_rgba(190,240,255,0.22)] backdrop-blur">
                已用时 {elapsedText}
              </div>
            </div>
          </div>
        ) : hasImage ? (
          <div
            className="group relative block cursor-grab overflow-hidden rounded-[inherit] active:cursor-grabbing"
            style={{
              width: finalWidth,
              height: finalHeight,
              backgroundColor: '#101010',
            }}
            onDoubleClick={() => setFullscreenUrl(previewImage)}
          >
            <SmartImage
              src={previewImage}
              alt="图像生成"
              className="h-full w-full object-cover"
              thumbSize={520}
              draggable={false}
              loading="eager"
            />
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 overflow-hidden rounded-[inherit] px-6 text-center">
            <div className="text-[11px] text-[#919191]">尝试：</div>
            <div className="space-y-2">
              {tryItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.label}
                    type="button"
                    onClick={item.action}
                    className="flex w-full items-center justify-center gap-2 text-left text-[12px] font-semibold text-[#d8d8d8] hover:text-white"
                  >
                    <Icon size={13} className="text-[#919191]" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {(error || d.error) && (
          <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex items-start gap-2 rounded-lg bg-red-500/15 px-3 py-2 text-[11px] text-red-200 shadow-lg backdrop-blur">
            <AlertCircle size={13} className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-words">{error || d.error}</span>
          </div>
        )}

        {status === 'success' && !error && !d.error && progress === '100%' && !isDownstreamNode && (
          <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex items-center gap-2 rounded-lg bg-emerald-500/15 px-3 py-2 text-[11px] text-emerald-200 shadow-lg backdrop-blur">
            <CheckCircle2 size={13} />
            <span>生成完成</span>
          </div>
        )}
      </div>

      <Handle type="target" id="text" position={Position.Left} style={{ top: '50%', transform: 'translateY(-50%)', background: '#38bdf8' }} />
      <Handle type="target" id="image" position={Position.Left} style={{ top: '50%', transform: 'translateY(-50%)', background: '#f59e0b' }} />
      {/* SOURCE 句柄刻意不带 id（null）：@xyflow/react 在懒加载/Suspense 阶段会先以
          Placeholder 测量句柄，导致 “image” 这个 id 在 handleBounds 里解析不到
          （error008），于是 sourceHandle="image" 的连线永远不绘制。
          改成 null 后，边都会走「取第一个 source 句柄」的路径，连线稳定可见，
          与 image/video/seedance 等节点一致。 */}
      <Handle type="source" position={Position.Right} style={{ top: '50%', transform: 'translateY(-50%)', background: '#f59e0b' }} />
      {selected && hasImage && (
        <div className="nodrag nopan absolute left-1/2 top-[-76px] z-40 flex -translate-x-1/2 items-center gap-1 rounded-xl border border-[var(--t8-border)] bg-[var(--t8-bg-node)] px-2 py-2 text-xs text-[var(--t8-text-main)] shadow-[var(--t8-node-shadow)]">
          {portraitToolbarItems.map((item) => {
            const Icon = item.icon;
            const active = item.id === 'lighting' ? lightingOpen : item.id === 'portrait' ? portraitAdjustOpen : false;
            return (
              <button
                key={item.id}
                type="button"
                onClick={item.action}
                className={`flex h-7 min-w-[48px] items-center justify-center gap-1 rounded-lg px-2 whitespace-nowrap ${active ? 'bg-[var(--t8-bg-panel-muted)] text-[var(--t8-accent)]' : 'text-[var(--t8-text-main)] hover:bg-[var(--t8-bg-panel-muted)]'}`}
                title={item.label}
              >
                <Icon size={13} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {selected && portraitAdjustOpen && portraitAdjustPosition && typeof document !== 'undefined' && createPortal(
        <div
          data-canvas-floating-ui="image-v4-portrait-adjust"
          className="t8-image-v4-portrait-pop nodrag nopan nowheel fixed z-[10060] w-[680px] max-w-[calc(100vw-16px)] overflow-hidden rounded-2xl border border-[var(--t8-border)] bg-[var(--t8-bg-node)] p-4 text-[var(--t8-text-main)] shadow-[var(--t8-node-shadow)]"
          style={{ left: portraitAdjustPosition.left, top: portraitAdjustPosition.top }}
          onClick={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
          onWheel={(event) => event.stopPropagation()}
        >
          <div className="mb-3 flex items-center justify-between">
            <div className="flex min-w-0 items-baseline gap-3">
              <div className="shrink-0 text-lg font-bold">{portraitConfig.title}</div>
              <div className="truncate text-[11px] text-[var(--t8-text-muted)]">{portraitConfig.subtitle}</div>
            </div>
            <button
              type="button"
              onClick={() => setPortraitAdjustOpen(false)}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--t8-text-muted)] hover:bg-[var(--t8-bg-panel-muted)] hover:text-[var(--t8-text-main)]"
              aria-label="关闭人像调节面板"
            >
              <X size={15} />
            </button>
          </div>

          <div className="mb-3 flex gap-2">
            {portraitMenuItems.map((item) => {
              const Icon = item.icon;
              const active = portraitAdjustTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={item.action}
                  className={`flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg border text-xs font-semibold transition ${active ? 'border-[var(--t8-accent)] bg-[var(--t8-bg-panel-muted)] text-[var(--t8-accent)]' : 'border-[var(--t8-border)] bg-[var(--t8-bg-panel-muted)] text-[var(--t8-text-muted)] hover:text-[var(--t8-text-main)]'}`}
                  title={item.hint}
                >
                  <Icon size={13} />
                  {item.label}
                </button>
              );
            })}
          </div>

          {portraitPanelTab === 'face' && renderFaceGuide()}
          {portraitPanelTab === 'pose' && renderPoseGuide()}
          {portraitPanelTab === 'appearance' && renderAppearanceGuide()}

          <div className="mt-4 flex items-center gap-2 border-t border-[var(--t8-border)] pt-3">
            <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[11px] text-[var(--t8-text-muted)]">
              <CheckCircle2 size={13} />
              <span className="truncate">已启用身份、构图、服饰、场景保护项</span>
            </div>
            <span className="rounded-full border border-[var(--t8-border)] bg-[var(--t8-bg-panel-muted)] px-3 py-2 text-xs">2K⌄</span>
            <span className="rounded-full border border-[var(--t8-border)] bg-[var(--t8-bg-panel-muted)] px-3 py-2 text-xs">1X⌄</span>
            <span className="rounded-full border border-[var(--t8-border)] bg-black/20 px-4 py-2 text-xs font-semibold text-[var(--t8-text-muted)]">¥ 0.27</span>
            <button
              type="button"
              onClick={handlePortraitAdjustGenerate}
              disabled={isGenerating}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--t8-text-main)] text-[var(--t8-bg-node)] shadow-lg transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-55"
              title="开始人像调节"
              aria-label="开始人像调节"
            >
              {isGenerating ? <Loader2 size={17} className="animate-spin" /> : <Send size={17} />}
            </button>
          </div>
        </div>,
        document.body,
      )}

      {selected && lightingOpen && lightingPosition && typeof document !== 'undefined' && createPortal(
        <div
          data-canvas-floating-ui="image-v4-lighting"
          className="t8-image-v4-lighting-pop nodrag nopan nowheel fixed z-[10060] w-[640px] max-w-[calc(100vw-16px)] overflow-hidden rounded-2xl border border-[var(--t8-border)] bg-[var(--t8-bg-node)] p-4 text-[var(--t8-text-main)] shadow-[var(--t8-node-shadow)]"
          style={{ left: lightingPosition.left, top: lightingPosition.top }}
          onClick={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
          onWheel={(event) => event.stopPropagation()}
        >
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Sun size={16} className="text-[var(--t8-accent)]" />
              打光
            </div>
            <button
              type="button"
              onClick={() => setLightingOpen(false)}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--t8-text-muted)] hover:bg-[var(--t8-bg-panel-muted)] hover:text-[var(--t8-text-main)]"
              aria-label="关闭打光面板"
            >
              <X size={15} />
            </button>
          </div>

          <div className="grid grid-cols-[278px_minmax(0,1fr)] gap-5">
            <div className="flex min-h-[382px] flex-col rounded-xl border border-[var(--t8-border)] bg-[var(--t8-bg-panel-muted)] p-3">
              <div className="mx-auto flex rounded-full border border-[var(--t8-border)] bg-[var(--t8-bg-node)] p-1 text-[11px]">
                <button
                  type="button"
                  onClick={() => setLightingViewMode('perspective')}
                  className={`rounded-full px-3 py-1.5 ${lightingViewMode === 'perspective' ? 'bg-[var(--t8-accent)] font-semibold text-white' : 'text-[var(--t8-text-muted)]'}`}
                >
                  透视
                </button>
                <button
                  type="button"
                  onClick={() => setLightingViewMode('front')}
                  className={`rounded-full px-3 py-1.5 ${lightingViewMode === 'front' ? 'bg-[var(--t8-accent)] font-semibold text-white' : 'text-[var(--t8-text-muted)]'}`}
                >
                  正面
                </button>
              </div>

              <div className="relative mx-auto mt-4 h-[238px] w-[238px] overflow-hidden rounded-full border border-[var(--t8-border)] shadow-inner"
                style={{
                  background: `radial-gradient(circle at 38% 32%, color-mix(in srgb, ${lightingColor} 24%, transparent), transparent 38%), radial-gradient(circle at 50% 55%, var(--t8-bg-node), var(--t8-bg-panel-muted) 72%)`,
                }}
              >
                <div className="absolute inset-[17px] rounded-full border border-dashed border-[var(--t8-border)] opacity-70" />
                <div className="absolute left-1/2 top-1/2 h-px w-[82%] -translate-x-1/2 bg-[var(--t8-border)] opacity-55" />
                <div className="absolute left-1/2 top-[9%] h-[82%] w-px -translate-x-1/2 bg-[var(--t8-border)] opacity-45" />
                <div
                  className="absolute left-1/2 top-1/2 h-[82px] w-[118px] overflow-hidden rounded-md border border-white/25 bg-black shadow-2xl transition-transform duration-300"
                  style={{
                    transform: lightingViewMode === 'perspective'
                      ? 'translate(-50%, -50%) perspective(360px) rotateX(8deg) rotateY(-20deg)'
                      : 'translate(-50%, -50%)',
                  }}
                >
                  <SmartImage src={previewImage} alt="打光参考图" className="h-full w-full object-cover" thumbSize={240} />
                </div>
                <div
                  className="absolute z-10 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white transition-[left,top,background-color] duration-300"
                  style={{
                    left: `${lightingMarkerLeft}%`,
                    top: `${lightingMarkerTop}%`,
                    backgroundColor: lightingColor,
                    boxShadow: `0 0 ${12 + lightingIntensity * 3}px ${lightingColor}`,
                  }}
                  title={`水平 ${Math.round(lightingAzimuth)}°，高度 ${Math.round(lightingElevation)}°`}
                />
              </div>

              <button
                type="button"
                onClick={resetLighting}
                className="mx-auto mt-auto flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs text-[var(--t8-text-muted)] hover:bg-[var(--t8-bg-node)] hover:text-[var(--t8-text-main)]"
              >
                <Rotate3D size={13} />
                重置
              </button>
            </div>

            <div className="flex min-w-0 flex-col">
              <div className="mb-2 text-sm font-semibold">主光源</div>
              <div className="grid grid-cols-3 gap-2">
                {LIGHTING_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => selectLightingPreset(preset)}
                    className={`rounded-lg border px-2 py-2 text-xs transition ${lightingPresetId === preset.id ? 'border-[var(--t8-accent)] bg-[var(--t8-bg-panel-muted)] font-semibold text-[var(--t8-accent)]' : 'border-[var(--t8-border)] bg-[var(--t8-bg-panel-muted)] text-[var(--t8-text-muted)] hover:text-[var(--t8-text-main)]'}`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="my-3 h-px bg-[var(--t8-border)]" />
              <div className="mb-2 text-xs font-semibold text-[var(--t8-text-muted)]">全局</div>

              <label className="mb-3 block text-xs">
                <span className="mb-1.5 flex items-center justify-between">
                  <span>水平环绕</span>
                  <span className="tabular-nums text-[var(--t8-text-muted)]">{Math.round(lightingAzimuth)}°</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={360}
                  step={1}
                  value={lightingAzimuth}
                  onChange={(event) => {
                    setLightingAzimuth(Number(event.target.value));
                    setLightingPresetId(null);
                  }}
                  className="w-full accent-[var(--t8-accent)]"
                />
              </label>

              <label className="mb-3 block text-xs">
                <span className="mb-1.5 flex items-center justify-between">
                  <span>高度</span>
                  <span className="tabular-nums text-[var(--t8-text-muted)]">{Math.round(lightingElevation)}°</span>
                </span>
                <input
                  type="range"
                  min={-90}
                  max={90}
                  step={1}
                  value={lightingElevation}
                  onChange={(event) => {
                    setLightingElevation(Number(event.target.value));
                    setLightingPresetId(null);
                  }}
                  className="w-full accent-[var(--t8-accent)]"
                />
              </label>

              <label className="mb-3 block text-xs">
                <span className="mb-1.5 flex items-center justify-between">
                  <span>强度</span>
                  <span className="tabular-nums text-[var(--t8-text-muted)]">{Math.round(lightingIntensity * 10)}%</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={10}
                  step={0.1}
                  value={lightingIntensity}
                  onChange={(event) => setLightingIntensity(Number(event.target.value))}
                  className="w-full accent-[var(--t8-accent)]"
                />
              </label>

              <div className="mb-4 flex items-center justify-between text-xs">
                <span>灯光颜色</span>
                <label className="flex items-center gap-2 rounded-lg border border-[var(--t8-border)] bg-[var(--t8-bg-panel-muted)] px-2 py-1.5">
                  <input
                    type="color"
                    value={lightingColor}
                    onChange={(event) => setLightingColor(event.target.value)}
                    className="h-5 w-7 cursor-pointer border-0 bg-transparent p-0"
                    aria-label="灯光颜色"
                  />
                  <span className="font-mono text-[11px] text-[var(--t8-text-muted)]">{lightingColor.toUpperCase()}</span>
                </label>
              </div>

              <button
                type="button"
                onClick={handleLightingGenerate}
                disabled={isGenerating}
                className="mt-auto flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[var(--t8-accent)] text-sm font-semibold text-white shadow-lg transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-55"
              >
                {isGenerating ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
                {isGenerating ? '生成中' : '开始生成'}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {showPromptEditor && editorPosition && typeof document !== 'undefined' && createPortal(
        <div
          ref={editorPanelRef}
          data-canvas-floating-ui="image-v4-editor"
          data-prompt-owner={id}
          className="t8-image-v4-editor-pop nodrag nopan nowheel fixed z-40 w-[840px] max-w-[calc(100vw-16px)] rounded-2xl border border-[var(--t8-border)] bg-[var(--t8-bg-node)] p-4 text-[var(--t8-text-main)] shadow-[var(--t8-node-shadow)]"
          style={{
            left: editorPosition.left,
            top: editorPosition.top,
            maxHeight: `max(0px, calc(100dvh - ${editorPosition.top + 8}px))`,
            overflowY: editorPosition.scrollable ? 'auto' : undefined,
          }}
          onPointerDownCapture={markPromptInteraction}
          onContextMenuCapture={markPromptInteraction}
          onMouseDown={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
          onWheel={(event) => event.stopPropagation()}
        >
          {referenceWarning && (
            <p className="mb-2 text-xs text-amber-500" role="status">{referenceWarning}</p>
          )}
          <div className="mb-4 flex min-w-0 flex-wrap items-start gap-3 overflow-visible pb-1" data-image-reference-strip>
            {orderedImages.slice(0, maxReferences).map((material, index) => {
              const name = imageMaterialName(material);
              const isSorting = sortDrag?.moved && sortDrag.activeId === material.id;
              const isSortOver = sortDrag?.moved && sortDrag.overId === material.id && !isSorting;
              return (
                <div
                  key={material.id}
                  className={`nodrag nopan w-[48px] shrink-0 touch-none select-none ${isSorting ? 'cursor-grabbing opacity-60' : 'cursor-grab'}`}
                  data-material-preview-section={sortScope}
                  data-material-preview-thumb-id={material.id}
                  onPointerDownCapture={(event) => beginSortDrag(event, material.id)}
                  title={name}
                >
                  <div className={`group group/image-v4-reference relative h-[48px] w-full overflow-visible rounded-lg border border-[#383838] bg-[#111] ${isSortOver ? 'outline outline-2 outline-offset-2 outline-[var(--t8-accent)]' : ''}`}>
                    <div className="h-full w-full overflow-hidden rounded-lg">
                      <SmartImage src={material.url} alt={name} className="h-full w-full object-cover" draggable={false} thumbSize={96} />
                    </div>
                    <span className="absolute -left-1 -top-1 flex h-6 min-w-6 items-center justify-center rounded-full bg-[#d5ad50] px-1 text-xs font-bold text-[#151515] shadow">
                      {index + 1}
                    </span>
                    <button
                      type="button"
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
                        removeReference(material);
                      }}
                      className="absolute right-1 top-1 z-10 hidden rounded-full bg-black/75 p-0.5 text-white group-hover:block"
                      title={material.origin === 'upstream' ? '排除上游参考图' : '移除参考图'}
                      aria-label={material.origin === 'upstream' ? '排除上游参考图' : '移除参考图'}
                    >
                      <X size={11} />
                    </button>
                    <ImageHoverPreview
                      src={material.url}
                      alt={name}
                      iconSize={10}
                      buttonClassName="absolute left-0.5 bottom-0.5 z-10 h-4 w-4 min-w-4 rounded-sm p-0 opacity-0 transition group-hover/image-v4-reference:opacity-100 focus:opacity-100"
                    />
                  </div>
                  <div className="mt-0.5 truncate text-center text-[10px] leading-[14px]" title={name}>{name}</div>
                </div>
              );
            })}
            {orderedImages.length < maxReferences && (
              <ReferenceUploadButton onClick={() => fileInputRef.current?.click()} />
            )}
            <ImageResourcePickerButton onClick={() => setResourcePickerOpen(true)} />
          </div>

          <MentionPromptInput
            value={prompt}
            mentions={promptMentions}
            materials={mentionMaterials}
            isDark={isDark}
            autoLink
            promptTemplateKind="image"
            placeholder="描述需要生成的内容，上方可调整输入内容，下方可选择模型和参数；输入 @ 引用参考图"
            className="t8-image-v4-prompt h-[82px] w-full overflow-y-auto rounded-xl border border-[var(--t8-border)] bg-[var(--t8-bg-panel-muted)] px-4 py-3 text-sm text-[var(--t8-text-main)] outline-none placeholder:text-[var(--t8-text-dim)] focus:border-[var(--t8-border-strong)]"
            onChange={(value, mentions) => update({ prompt: value, promptMentions: mentions })}
          />
          {d.externalImageTask?.taskId && !isGenerating && (
            <button type="button" className="t8-btn mt-2 px-3 py-1 text-xs"
              onClick={() => { setError(null); update({ status: 'generating', error: null }); }}>
              重新查询结果（不重新生成）
            </button>
          )}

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
                  <input type="range" min={-90} max={90} step={15} value={verticalAngle} onChange={(event) => update({ verticalAngle: Number(event.target.value) })} className="w-full accent-[#ffd400]" />
                </label>
                <label className="text-[11px] text-[#c9c9c9]">
                  远近 {zoom}
                  <input type="range" min={0} max={10} step={1} value={zoom} onChange={(event) => update({ zoom: Number(event.target.value) })} className="w-full accent-[#ffd400]" />
                </label>
              </div>
            </div>
          )}

          <div className="mt-4 flex min-w-0 flex-wrap items-center gap-2 overflow-visible">
            <div className="flex min-w-0 max-w-full flex-none flex-wrap items-center gap-1.5">
              <select
                value={effectiveProviderId}
                onChange={(event) => switchProvider(event.target.value)}
                className="h-8 w-[118px] rounded-full border border-[#333] bg-[#141414] px-2 text-xs font-semibold text-[#f3f3f3] outline-none"
                aria-label="高级来源"
                title={isAntigravityImageCli ? 'Antigravity CLI 通过 Nano Banana 2 单次生成一张图，支持本机画布参考图。'
                  : isDoubaoImageCli ? '豆包 CLI 支持文生图和参考图编辑，单次最多 10 张参考图。' : '高级来源'}
              >
                <option value="builtin">通用 API</option>
                {imageProviders.map((provider) => (
                  <option key={provider.id} value={provider.id}>{provider.label || provider.protocol}</option>
                ))}
              </select>
              <select
                value={modelId}
                onChange={(event) => switchModel(event.target.value)}
                className={`h-8 w-[128px] rounded-full border border-[#333] bg-[#141414] px-2 text-xs text-[#f3f3f3] outline-none ${isExternalProvider ? 'hidden' : ''}`}
              >
                {IMAGE_V4_MODELS.map((model) => (
                  <option key={model.id} value={model.id}>{model.label}</option>
                ))}
              </select>
              {isExternalProvider && (
                <select
                  value={externalModel}
                  onChange={(event) => updateSource({ providerModel: event.target.value })}
                  disabled={externalModels.length < 2}
                  className="h-8 w-[150px] rounded-full border border-[#333] bg-[#141414] px-2 text-xs text-[#f3f3f3] outline-none"
                  aria-label="服务商模型"
                  title={externalModel ? imageProviderModelLabel(externalModel) : '无可用模型'}
                >
                  {externalModels.length ? externalModels.map((option) => (
                    <option key={option} value={option}>{imageProviderModelLabel(option)}</option>
                  )) : <option value="">无可用模型</option>}
                </select>
              )}
              <select
                value={effectiveSizeLevel}
                onChange={(event) => update({ sizeLevel: event.target.value })}
                title={isCliImage ? '目标分辨率，实际尺寸由生成工具决定' : undefined}
                className="h-8 w-[58px] rounded-full border border-[#333] bg-[#141414] px-2 text-xs text-[#f3f3f3] outline-none"
              >
                {(isSeedream55 ? ['1K', '2K'] : (modelDef?.sizes || ['1K', '2K'])).map((size) => (
                  <option key={size} value={size}>{size.toLowerCase()}</option>
                ))}
              </select>
              <select
                value={singleImageProvider ? 1 : imageCount}
                disabled={singleImageProvider}
                title={singleImageProvider ? '此模型单次生成一张图片' : undefined}
                onChange={(event) => update({ imageCount: clamp(Number(event.target.value || 1), 1, 4) })}
                className="h-8 w-[58px] rounded-full border border-[#333] bg-[#141414] px-2 text-xs text-[#f3f3f3] outline-none"
              >
                {(singleImageProvider ? [1] : [1, 2, 3, 4]).map((count) => (
                  <option key={count} value={count}>{count}张</option>
                ))}
              </select>
              <select
                value={aspectRatio}
                onChange={(event) => {
                  const aspectRatio = event.target.value;
                  update({ aspectRatio });
                  rememberNodeRatio('image', aspectRatio);
                }}
                aria-label="比例"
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
            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => setPresetMenuOpen((open) => !open)}
                className={`flex h-8 w-8 items-center justify-center rounded-full border text-xs hover:border-[#ffd400]/70 ${
                  presetMenuOpen ? 'border-[var(--t8-accent)] bg-[var(--t8-bg-panel-muted)] text-[var(--t8-accent)]' : 'border-[#333] bg-[#141414] text-[#f3f3f3]'
                }`}
                title="预设"
                aria-label="预设"
              >
                <LayoutGrid size={13} />
              </button>
              {presetMenuOpen && (
                <>
                  <div data-image-editor-backdrop className="fixed inset-0 z-40" onClick={() => setPresetMenuOpen(false)} />
                  <div className="absolute bottom-full left-0 z-50 mb-2">
                    <ImagePresetMenu
                      hasImage={!!previewImage}
                      hasText={!!prompt.trim()}
                      disabled={isGenerating}
                      onPick={handlePresetGenerate}
                    />
                  </div>
                </>
              )}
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

      {fullscreenUrl && <FullscreenImageViewer src={fullscreenUrl} title="图像生成" onClose={() => setFullscreenUrl(null)} />}
      {editingUrl && (
        <ImageEditModal
          srcUrl={editingUrl}
          initialMode={editingInitialMode}
          onClose={() => setEditingUrl(null)}
          onProduce={handleEditProduce}
        />
      )}
      <ImageResourcePickerModal
        promptOwnerId={id}
        open={resourcePickerOpen}
        maxSelect={Math.max(0, maxReferences - orderedImages.length)}
        onClose={() => setResourcePickerOpen(false)}
        onAdd={addResourceImages}
      />
      <ImageCameraDialog
        promptOwnerId={id}
        open={cameraDialogOpen}
        value={cameraParams}
        onApply={(value) => update({ cameraParams: value })}
        onClose={() => setCameraDialogOpen(false)}
      />
    </div>
  );
};

export default memo(ImageV4Node);
