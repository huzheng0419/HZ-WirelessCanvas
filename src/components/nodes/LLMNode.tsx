import { createPortal } from 'react-dom';
import { memo, useCallback, useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react';
import { Handle, Position, useNodes, useReactFlow, type Node, type NodeProps } from '@xyflow/react';
import {
  AlertCircle,
  Brain,
  FileText,
  Image as ImageIcon,
  Loader2,
  Plus,
  Save,
  Scissors,
  Send,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { hasPresetSystem, getPresetSystem } from '../../config/nodeRegistry';
import {
  fileToDataUrl,
  generateExternalLlm,
  generateLlm,
  generateLlmStream,
  type LlmContentPart,
  type LlmMessage,
} from '../../services/generation';
import { useUpdateNodeData } from './useUpdateNodeData';
import { useRunTrigger } from '../../hooks/useRunTrigger';
import { logBus } from '../../stores/logs';
import { PORT_COLOR } from '../../config/portTypes';
import { useDragMaterialStore, type MaterialPayload } from '../../stores/dragMaterial';
import { useMaterialDropTarget } from '../../hooks/useMaterialDropTarget';
import { useUpstreamMaterials, type Material } from './useUpstreamMaterials';
import { useExcludeUpstreamMaterial } from './useExcludeUpstreamMaterial';
import { useOrderedMaterials } from './useOrderedMaterials';
import MaterialPreviewSection from './MaterialPreviewSection';
import { useThemeStore } from '../../stores/theme';
import MentionPromptInput from './MentionPromptInput';
import SmartImage from '../SmartImage';
import PromptTextarea from '../PromptTextarea';
import { resolveMediaMentions, type MediaMention } from './mediaMentions';
import { splitText } from '../../utils/textSplit';
import { defaultSizeOf, placeBatchNodes, type Rect as PlacementRect } from '../../utils/nodePlacement';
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
import { buildLlmModelOptions, hasImageOutputLlm } from '../../utils/llmModels';
import { clearBoxSelectionEditorSuppression, shouldSuppressEditorForBoxSelection } from '../../utils/selectionIntent';

/**
 * LLM / Vision 节点 —— 完全对齐 gpt-image-2-web Chat (index.html L1600 / L8128~L8400)
 *  - 6 个模型: gemini-3.1-flash-lite-preview(默认) / gemini-3.5-flash / gpt-4o / gemini-3.1-pro-preview / gpt-5 / gpt-image-2-all
 *  - temperature(0~2) + max_tokens(100~128000)
 *  - 系统提示词 + localStorage 预设保存/加载
 *  - 图像上传(多模态 vision)
 *  - 多轮会话历史(可清空 / 新建会话)
 *  - 流式 SSE 增量更新
 *  - gpt-image-2-all 非流式 + 自动检测 generate_image 指令(简化版,标记生成提示)
 *  - 上游: text(prompt) + image(URL/dataURL) 自动作为多模态用户消息
 *  - 输出: data.prompt = 最后一条回复(下游可消费)
 *  - useRunTrigger 接入批量运行总线
 */

interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
  images?: string[];
  videos?: string[];
}

const PRESET_KEY = 't8-llm-sys-presets';

function loadPresets(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(PRESET_KEY) || '{}');
  } catch {
    return {};
  }
}
function savePresets(map: Record<string, string>) {
  try {
    localStorage.setItem(PRESET_KEY, JSON.stringify(map));
  } catch {
    /* noop */
  }
}

/** 原生 wheel 事件拦截 —— 阻止冒泡到 ReactFlow 画布缩放 */
function attachWheelBlock(el: HTMLElement | null) {
  if (!el) return;
  // 避免重复绑定
  if ((el as any).__wheelBlocked) return;
  (el as any).__wheelBlocked = true;
  el.addEventListener(
    'wheel',
    (e: WheelEvent) => {
      e.stopPropagation();
    },
    { passive: false, capture: false }
  );
  // 同时在 capture 阶段也拦截，防止 ReactFlow capture 监听
  el.addEventListener(
    'wheel',
    (e: WheelEvent) => {
      e.stopPropagation();
    },
    { passive: false, capture: true }
  );
}

const LLM_REPLY_BLOCK_RE = /^\s*(?:#{1,6}\s+|[-*]\s+|>\s*)?(?:\*\*)?(?:宫格|镜头|分镜|场景|画面|提示词|方案|Scene|Shot)\s*(?:第\s*)?(?:\d{1,4}|[一二三四五六七八九十百千万零〇两]+)?\s*(?:[:：、.)）\-—]\s*)?/i;
const LLM_REPLY_NUMBER_RE = /^\s*(?:\d{1,4}|[一二三四五六七八九十百千万零〇两]+)\s*[.、)）:：\-—]\s+\S/;

function splitAssistantReplyForScatter(input: string): string[] {
  const text = String(input || '').replace(/\r\n?/g, '\n').replace(/[\u2028\u2029]/g, '\n').trim();
  if (!text) return [];

  const lines = text.split('\n');
  const blocks: string[] = [];
  let current: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    const probe = trimmed.replace(/^\*\*/, '').replace(/\*\*:?$/, '');
    const startsBlock =
      LLM_REPLY_BLOCK_RE.test(probe) ||
      LLM_REPLY_NUMBER_RE.test(probe) ||
      /^[-*]\s+\S/.test(trimmed);
    if (startsBlock && current.length > 0) {
      blocks.push(current.join('\n').trim());
      current = [];
    }
    current.push(line);
  }
  if (current.length > 0) blocks.push(current.join('\n').trim());
  const structured = blocks.filter(Boolean);
  if (structured.length > 1) return structured;

  const fallbacks = [
    splitText(text, { mode: 'storyboard', removeEmpty: true, trim: true }),
    splitText(text, { mode: 'paragraph', removeEmpty: true, trim: true }),
    splitText(text, { mode: 'line', removeEmpty: true, trim: true }),
  ];
  return fallbacks.find((parts) => parts.length > 1) || [text];
}

type ScriptBreakdownKind = 'storyboard' | 'character' | 'scene' | 'prop';
interface ScriptBreakdownItem {
  key: string;
  title: string;
  prompt: string;
}

const SCRIPT_BREAKDOWN_KINDS: ScriptBreakdownKind[] = ['storyboard', 'character', 'scene', 'prop'];
const SHORTFILM_PRESET_NODE_TYPES = new Set([
  'llm-director',
  'llm-storyboard-review',
  'llm-character-extract',
  'llm-scene-extract',
  'llm-prop-extract',
]);
const SCRIPT_BREAKDOWN_LABEL: Record<ScriptBreakdownKind, string> = {
  storyboard: '分镜提示词',
  character: '人设提示词',
  scene: '场景提示词',
  prop: '道具提示词',
};

function detectScriptBreakdownKind(line: string): ScriptBreakdownKind | null {
  const headingMatch = line.match(/^\s{0,3}(#{1,6})\s+/);
  const headingLevel = headingMatch ? headingMatch[1].length : 0;
  const hasSectionHeading = headingLevel > 0 && headingLevel <= 2;
  const cleaned = line
    .replace(/^\s{0,3}#{1,6}\s*/, '')
    .replace(/\*\*/g, '')
    .trim();
  if (!cleaned) return null;
  if (/^(分镜提示词|视频分镜提示词|Seedance分镜提示词)\s*$/.test(cleaned)) return 'storyboard';
  if (/^(人设提示词|角色提示词|角色卡提示词|人物立绘提示词)\s*$/.test(cleaned)) return 'character';
  if (/^(场景提示词|场景资产提示词|空镜背景提示词)\s*$/.test(cleaned)) return 'scene';
  if (/^(道具提示词|道具资产提示词|白底道具提示词)\s*$/.test(cleaned)) return 'prop';
  if (!hasSectionHeading) return null;
  if (/^分镜(?:提示词)?(?:\s*[:：].*)?$/.test(cleaned)) return 'storyboard';
  if (/^(?:人设|角色|角色卡|人物立绘)(?:提示词)?(?:\s*[:：].*)?$/.test(cleaned)) return 'character';
  if (/^(?:场景|场景资产|空镜背景)(?:提示词)?(?:\s*[:：].*)?$/.test(cleaned)) return 'scene';
  if (/^(?:道具|道具资产|白底道具)(?:提示词)?(?:\s*[:：].*)?$/.test(cleaned)) return 'prop';
  return null;
}

function headingRemainder(line: string): string {
  return line
    .replace(/^\s{0,3}#{1,6}\s*/, '')
    .replace(/^\s*[-*]\s*/, '')
    .replace(/\*\*/g, '')
    .replace(/^[^:：]*[:：]\s*/, '')
    .trim();
}

function extractScriptBreakdownSections(input: string): Record<ScriptBreakdownKind, string> {
  const out: Record<ScriptBreakdownKind, string> = {
    storyboard: '',
    character: '',
    scene: '',
    prop: '',
  };
  let active: ScriptBreakdownKind | null = null;
  const buckets: Record<ScriptBreakdownKind, string[]> = {
    storyboard: [],
    character: [],
    scene: [],
    prop: [],
  };
  for (const rawLine of String(input || '').replace(/\r\n?/g, '\n').split('\n')) {
    const nextKind = detectScriptBreakdownKind(rawLine);
    if (nextKind) {
      active = nextKind;
      const rest = headingRemainder(rawLine);
      if (rest) buckets[active].push(rest);
      continue;
    }
    if (active) buckets[active].push(rawLine);
  }
  for (const kind of SCRIPT_BREAKDOWN_KINDS) {
    out[kind] = buckets[kind].join('\n').trim();
  }
  if (!out.storyboard && !out.character && !out.scene && !out.prop) {
    out.storyboard = String(input || '').trim();
  }
  return out;
}

function normalizeScriptBreakdownItemKey(value: string, fallback: string): string {
  const cleaned = String(value || '')
    .replace(/^\s{0,3}#{1,6}\s*/, '')
    .replace(/\*\*/g, '')
    .replace(/^(人设|角色|角色卡|人物立绘|场景|场景资产|空镜背景|道具|道具资产|白底道具)\s*[:：]\s*/, '')
    .trim();
  return (cleaned || fallback)
    .replace(/\s+/g, '-')
    .replace(/[^\u4e00-\u9fa5\w-]+/g, '')
    .slice(0, 48) || fallback;
}

function displayScriptBreakdownTitle(kind: ScriptBreakdownKind, heading: string, index: number): string {
  const cleaned = String(heading || '')
    .replace(/^\s{0,3}#{1,6}\s*/, '')
    .replace(/\*\*/g, '')
    .replace(/^(人设|角色|角色卡|人物立绘|场景|场景资产|空镜背景|道具|道具资产|白底道具)\s*[:：]\s*/, '')
    .trim();
  return cleaned || `${SCRIPT_BREAKDOWN_LABEL[kind]} ${index + 1}`;
}

function splitScriptBreakdownItems(kind: ScriptBreakdownKind, section: string): ScriptBreakdownItem[] {
  const text = String(section || '').replace(/\r\n?/g, '\n').trim();
  if (!text) return [];
  const lines = text.split('\n');
  const headingRe: Record<ScriptBreakdownKind, RegExp> = {
    storyboard: /^\s{0,3}#{2,6}\s+/,
    character: /^\s{0,3}#{3,6}\s*(?:人设|角色|角色卡|人物立绘)\s*[:：]/,
    scene: /^\s{0,3}#{3,6}\s*(?:场景|场景资产|空镜背景)\s*[:：]/,
    prop: /^\s{0,3}#{3,6}\s*(?:道具|道具资产|白底道具)\s*[:：]/,
  };
  const items: Array<{ heading: string; lines: string[] }> = [];
  let current: { heading: string; lines: string[] } | null = null;
  for (const line of lines) {
    if (headingRe[kind].test(line)) {
      if (current) items.push(current);
      current = { heading: line, lines: [line] };
      continue;
    }
    if (current) current.lines.push(line);
  }
  if (current) items.push(current);
  if (items.length === 0) {
    return [{
      key: `${kind}-1`,
      title: SCRIPT_BREAKDOWN_LABEL[kind],
      prompt: text,
    }];
  }
  return items
    .map((item, index) => {
      const title = displayScriptBreakdownTitle(kind, item.heading, index);
      return {
        key: normalizeScriptBreakdownItemKey(title, `${kind}-${index + 1}`),
        title,
        prompt: item.lines.join('\n').trim(),
      };
    })
    .filter((item) => item.prompt);
}

const LLMNode = ({ id, data, selected }: NodeProps) => {
  const update = useUpdateNodeData(id);
  const { getEdges, getNodes, getNode, addNodes, setNodes } = useReactFlow();
  const canvasNodes = useNodes();
  const [error, setError] = useState<string | null>(null);
  const [streamingText, setStreamingText] = useState('');
  const [presetMap, setPresetMap] = useState<Record<string, string>>(() => loadPresets());
  const [pickedFiles, setPickedFiles] = useState<{ name: string; dataUrl: string }[]>([]);
  const [pickedVideos, setPickedVideos] = useState<{ name: string; url: string }[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [editorPosition, setEditorPosition] = useState<{ left: number; top: number } | null>(null);
  const [editorActivationTick, setEditorActivationTick] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [editText, setEditText] = useState('');

  const sysRef = useCallback((el: HTMLElement | null) => attachWheelBlock(el), []);
  const userRef = useCallback((el: HTMLElement | null) => attachWheelBlock(el), []);
  const chatRef = useCallback((el: HTMLDivElement | null) => attachWheelBlock(el), []);

  const d = data as any;
  const hasMultipleSelection = useMemo(
    () => canvasNodes.filter((node) => node.selected).length > 1,
    [canvasNodes],
  );
  // 获取当前节点类型（用于预设 system 提示词判断）
  const currentNode = getNode(id);
  const nodeType: string = (currentNode?.type as string) || 'llm';
  const isShortfilmPresetNode = SHORTFILM_PRESET_NODE_TYPES.has(nodeType);
  const isScriptBreakdownNode = nodeType === 'llm-script-breakdown';
  const isPresetNode: boolean = hasPresetSystem(nodeType);
  const apiSettings = useApiKeysStore((s) => s.settings);
  const advancedProviders = apiSettings.advancedProviders;
  const llmModelOptions = useMemo(() => {
    const options = buildLlmModelOptions(apiSettings, 'llm', { includeImageOutput: true, includeAdvanced: false, includeBuiltins: false });
    return options;
  }, [apiSettings]);
  const model: string = llmModelOptions.some((item) => item.id === d?.model)
    ? d.model
    : llmModelOptions[0]?.id || '';
  const llmAdvancedProviders = useMemo(
    () => advancedProvidersForNode(advancedProviders, 'llm'),
    [advancedProviders],
  );
  const providerSelection = useMemo(
    () => resolveAdvancedProviderSelection(advancedProviders, 'llm', {
      providerSource: d?.providerSource,
      providerId: d?.providerId,
      providerModel: d?.providerModel,
    }),
    [advancedProviders, d?.providerSource, d?.providerId, d?.providerModel],
  );
  const isExternalSelected = providerSelection.available && providerSelection.providerSource !== 'zhenzhen';
  const savedExternalMissing = !!d?.providerSource && d.providerSource !== 'zhenzhen' && !providerSelection.available;
  const externalModelOptions = providerSelection.provider
    ? advancedProviderModelOptions(providerSelection.provider, 'llm')
    : [];
  const externalProviderModel = providerSelection.providerModel || externalModelOptions[0] || '';
  const status: 'idle' | 'generating' | 'success' | 'error' = d?.status || 'idle';

  // === 思考时长计时器: status 变为 'generating' 时开始, 每 1 秒更新;
  //     显示为"思考中 XX秒" 或 "思考中 M分N秒"
  const [thinkingElapsed, setThinkingElapsed] = useState(0);
  useEffect(() => {
    if (status !== 'generating') {
      setThinkingElapsed(0);
      return;
    }
    setThinkingElapsed(0);
    const start = Date.now();
    const timer = window.setInterval(() => {
      setThinkingElapsed(Math.floor((Date.now() - start) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [status]);
  const formatTime = (sec: number) => {
    if (sec <= 0) return '';
    if (sec < 60) return `${sec}秒`;
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}分${s}秒`;
  };

    // 用户输入框值: 改用 d.userPrompt 私有字段（避免与对下游开放的 d.prompt=助手回复 冲突，
    // 否则下游 useUpstreamMaterials 会同时 pushText(d.prompt) + pushText(d.reply) 出现两条文本）
    // 兼容旧画布: 若仅有 d.prompt 而无 d.userPrompt 也无 d.reply（即历史数据从未生成过），按用户输入读取一次
    const localPrompt: string = d?.userPrompt ?? (d?.reply == null && typeof d?.prompt === 'string' ? d.prompt : '');
  const userPromptMentions: MediaMention[] = Array.isArray(d?.userPromptMentions) ? d.userPromptMentions : [];
  // 预设节点（如导演分镜）使用代码中的预设提示词，不从 data.system 读取，也不显示在前端
  const systemPrompt: string = isPresetNode
    ? getPresetSystem(nodeType) || ''
    : d?.system ?? '你是一个提示词专家，将用户的提示词优化';
  const temperature: number = typeof d?.temperature === 'number' ? d.temperature : 0.7;
  const maxTokens: number = typeof d?.maxTokens === 'number' ? d.maxTokens : 4096;
  const useStream: boolean = d?.stream !== false; // 默认开
  const llmVideoMode: 'frames' | 'native-base64' | 'url' =
    d?.llmVideoMode === 'url'
      ? 'url'
      : d?.llmVideoMode === 'native-base64' || d?.llmVideoMode === 'video-base64' || d?.llmVideoMode === 'compressed-base64'
        ? 'native-base64'
        : 'frames';
  const videoMaxWidth: number = typeof d?.videoMaxWidth === 'number' ? d.videoMaxWidth : 720;
  const videoMaxHeight: number = typeof d?.videoMaxHeight === 'number' ? d.videoMaxHeight : 720;
  const videoMaxBase64Mb: number = typeof d?.videoMaxBase64Mb === 'number' ? d.videoMaxBase64Mb : 8;
  const videoCrf: number = typeof d?.videoCrf === 'number' ? d.videoCrf : 32;
  const videoFrameCount: number = typeof d?.videoFrameCount === 'number' ? d.videoFrameCount : 12;
  const history: ChatTurn[] = Array.isArray(d?.history) ? d.history : [];
  const generatedImages: string[] = Array.isArray(d?.generatedImages) ? d.generatedImages : [];

  const activeModel = isExternalSelected ? externalProviderModel : model;
  const src = `LLM·${activeModel || model}·#${id.slice(-4)}`;
  const isImgOut = !isExternalSelected && hasImageOutputLlm(model, llmModelOptions);

  // 上游素材实时订阅(跟随上游 data 变化重渲染) —— 用于节点内预览。
  // 跟 ImageNode / SeedanceNode 同一套机制(useNodeConnections + useNodesData),
  // 仅负责画面预览;实际发送仍走已有 collectUpstream 退路, 隐式零破坏。
  const upstreamMats = useUpstreamMaterials(id);
  const excludedMaterialIds = useMemo(
    () => normalizeExcludedMaterialIds(d?.excludedMaterialIds),
    [d?.excludedMaterialIds],
  );
  const visibleUpstreamImages = useMemo(
    () => filterExcludedMaterials(upstreamMats.images, excludedMaterialIds),
    [upstreamMats.images, excludedMaterialIds],
  );
  const excludeUpstreamMaterial = useExcludeUpstreamMaterial(id, [...upstreamMats.images, ...upstreamMats.texts, ...upstreamMats.videos], excludedMaterialIds);
  const visibleUpstreamTexts = useMemo(
    () => filterExcludedMaterials(upstreamMats.texts, excludedMaterialIds),
    [upstreamMats.texts, excludedMaterialIds],
  );
  const visibleUpstreamVideos = useMemo(
    () => filterExcludedMaterials(upstreamMats.videos, excludedMaterialIds),
    [upstreamMats.videos, excludedMaterialIds],
  );
  const excludedUpstreamCount = useMemo(
    () => countExcludedMaterials(excludedMaterialIds, [...upstreamMats.images, ...upstreamMats.texts, ...upstreamMats.videos]),
    [excludedMaterialIds, upstreamMats.images, upstreamMats.texts, upstreamMats.videos],
  );

  // === 主题适配 (dark) ===
  const { theme } = useThemeStore();
  const isDark = theme === 'dark';

  // 本地拾取的图片 → 包装为 Material(origin='local') 与上游素材统一在 MaterialPreviewSection 里呈现
  const localImageMaterials: Material[] = useMemo(
    () =>
      pickedFiles.map((f, i) => ({
        id: `local::image:${i}:${f.name}`,
        kind: 'image' as const,
        url: f.dataUrl,
        sourceNodeId: id,
        origin: 'local' as const,
        label: f.name || `本地${i + 1}`,
      })),
    [pickedFiles, id],
  );
  const localVideoMaterials: Material[] = useMemo(
    () =>
      pickedVideos.map((f, i) => ({
        id: `local::video:${i}:${f.name}`,
        kind: 'video' as const,
        url: f.url,
        sourceNodeId: id,
        origin: 'local' as const,
        label: f.name || `本地视频${i + 1}`,
      })),
    [pickedVideos, id],
  );
  const allImagesUnordered = useMemo(
    () => [...localImageMaterials, ...visibleUpstreamImages],
    [localImageMaterials, visibleUpstreamImages],
  );
  const allVideosUnordered = useMemo(
    () => [...localVideoMaterials, ...visibleUpstreamVideos],
    [localVideoMaterials, visibleUpstreamVideos],
  );
  const materialOrder: string[] = Array.isArray(d?.materialOrder) ? d.materialOrder : [];
  const orderedImages = useOrderedMaterials(allImagesUnordered, materialOrder);
  const orderedVideos = useOrderedMaterials(allVideosUnordered, materialOrder);
  const orderedTexts = useOrderedMaterials(visibleUpstreamTexts, materialOrder);
  const setMaterialOrder = (newOrder: string[]) => update({ materialOrder: newOrder });
  const handleRemoveLocalMaterial = (m: Material) => {
    if (m.origin !== 'local') return;
    if (m.kind === 'image') setPickedFiles((s) => s.filter((f) => f.dataUrl !== m.url));
    if (m.kind === 'video') setPickedVideos((s) => s.filter((f) => f.url !== m.url));
  };
  const handleExcludeUpstreamMaterial = (m: Material) => {
    if (m.origin !== 'upstream') return;
    update({
      excludedMaterialIds: excludeUpstreamMaterial(m),
      materialOrder: materialOrder.filter((itemId) => itemId !== m.id),
    });
  };
  const handleRestoreExcludedMaterials = () => update({ excludedMaterialIds: [] });

  // 上游: 收集 text + image + video (使用按用户拖拽顺序排好的 ordered 列表，与预览区呈现一致)
  const collectUpstream = (): { text: string; images: string[]; videos: string[] } => {
    const texts = orderedTexts.map((t) => t.url).filter((s) => !!s);
    // orderedImages / orderedVideos 已包含上游与本地拾取，不需额外 concat
    const images = orderedImages.map((m) => m.url).filter((s) => !!s);
    const videos = orderedVideos.map((m) => m.url).filter((s) => !!s);
    void getEdges; // 保留引用避免 unused警告
    void getNodes;
    return { text: texts.join('\n').trim(), images, videos };
  };

  const createScriptBreakdownNodes = useCallback((replyText: string) => {
    const parts = extractScriptBreakdownSections(replyText);
    const characterItems = splitScriptBreakdownItems('character', parts.character);
    const sceneItems = splitScriptBreakdownItems('scene', parts.scene);
    const propItems = splitScriptBreakdownItems('prop', parts.prop);
    if (!parts.storyboard && characterItems.length === 0 && sceneItems.length === 0 && propItems.length === 0) {
      logBus.warn('没有解析到可拆出的剧本拆解段落', src);
      return;
    }

    const current = getNode(id);
    const currentW = ((current as any)?.measured?.width || (current as any)?.width || 580);
    const baseX = (current?.position.x || 0) + currentW + 80;
    const baseY = (current?.position.y || 0) + 40;
    const textSize = defaultSizeOf('text');
    const imageSize = defaultSizeOf('image');
    const gapX = 44;
    const gapY = 44;
    const imageBaseX = baseX + textSize.w + gapX;
    const imageSpecs = [
      ...characterItems.map((item, index) => ({ kind: 'character' as const, item, col: 0, row: index })),
      ...sceneItems.map((item, index) => ({ kind: 'scene' as const, item, col: 1, row: index })),
      ...propItems.map((item, index) => ({ kind: 'prop' as const, item, col: 2, row: index })),
    ];
    const specs: Array<{
      kind: ScriptBreakdownKind;
      itemKey: string;
      type: 'text' | 'image';
      x: number;
      y: number;
      w: number;
      h: number;
      data: Record<string, any>;
    }> = [];
    if (parts.storyboard) {
      specs.push({
        kind: 'storyboard',
        itemKey: 'storyboard',
        type: 'text',
        x: baseX,
        y: baseY,
        w: textSize.w,
        h: textSize.h,
        data: {
          label: SCRIPT_BREAKDOWN_LABEL.storyboard,
          prompt: parts.storyboard,
          text: parts.storyboard,
          scriptBreakdownSourceId: id,
          scriptBreakdownKind: 'storyboard',
          scriptBreakdownItemKey: 'storyboard',
        },
      });
    }
    for (const spec of imageSpecs) {
      specs.push({
        kind: spec.kind,
        itemKey: spec.item.key,
        type: 'image',
        x: imageBaseX + spec.col * (imageSize.w + gapX),
        y: baseY + spec.row * (imageSize.h + gapY),
        w: imageSize.w,
        h: imageSize.h,
        data: {
          label: `${SCRIPT_BREAKDOWN_LABEL[spec.kind]} · ${spec.item.title}`,
          model: 'gpt-image-2',
          apiModel: 'gpt-image-2',
          aspectRatio: spec.kind === 'scene' ? '16:9' : '1:1',
          sizeLevel: '1K',
          referenceImages: [],
          prompt: spec.item.prompt,
          scriptBreakdownSourceId: id,
          scriptBreakdownKind: spec.kind,
          scriptBreakdownItemKey: spec.item.key,
          scriptBreakdownItemTitle: spec.item.title,
        },
      });
    }

    const nodes = getNodes();
    const specKey = (kind: ScriptBreakdownKind, itemKey: string) => `${kind}:${itemKey || kind}`;
    const firstSpecItemKeyByKind = new Map<ScriptBreakdownKind, string>();
    for (const spec of specs) {
      if (!firstSpecItemKeyByKind.has(spec.kind)) firstSpecItemKeyByKind.set(spec.kind, spec.itemKey);
    }
    const existingByKey = new Map<string, Node>();
    const controlledIds = new Set<string>();
    for (const node of nodes) {
      const nodeData = (node.data as any) || {};
      if (nodeData.scriptBreakdownSourceId !== id) continue;
      if (SCRIPT_BREAKDOWN_KINDS.includes(nodeData.scriptBreakdownKind)) {
        const kind = nodeData.scriptBreakdownKind as ScriptBreakdownKind;
        const itemKey = String(nodeData.scriptBreakdownItemKey || firstSpecItemKeyByKind.get(kind) || kind);
        existingByKey.set(specKey(kind, itemKey), node);
        controlledIds.add(node.id);
      }
    }

    const desired: PlacementRect[] = specs.map((spec) => ({
      x: spec.x,
      y: spec.y,
      w: spec.w,
      h: spec.h,
    }));
    const offset = desired.length > 0
      ? placeBatchNodes(desired, nodes, {
          excludeIds: new Set([id, ...controlledIds]),
          source: `placement:script-breakdown:${id}`,
        })
      : { dx: 0, dy: 0 };
    const specByKey = new Map(specs.map((spec, index) => [specKey(spec.kind, spec.itemKey), { spec, index }]));
    const missing = specs.filter((spec) => !existingByKey.has(specKey(spec.kind, spec.itemKey)) && String(spec.data.prompt || '').trim());
    if (existingByKey.size > 0) {
      setNodes((currentNodes) =>
        currentNodes.map((node) => {
          const nodeData = (node.data as any) || {};
          if (nodeData.scriptBreakdownSourceId !== id) return node;
          const kind = nodeData.scriptBreakdownKind as ScriptBreakdownKind;
          const itemKey = String(nodeData.scriptBreakdownItemKey || firstSpecItemKeyByKind.get(kind) || kind);
          const hit = specByKey.get(specKey(kind, itemKey));
          if (!hit) return node;
          return {
            ...node,
            position: {
              x: desired[hit.index].x + offset.dx,
              y: desired[hit.index].y + offset.dy,
            },
            data: { ...nodeData, ...hit.spec.data },
          };
        }),
      );
    }

    if (missing.length > 0) {
      const stamp = Date.now();
      addNodes(missing.map((spec) => {
        const index = specs.indexOf(spec);
        return {
          id: `${spec.type}-script-breakdown-${id}-${spec.kind}-${spec.itemKey}-${stamp}-${Math.random().toString(36).slice(2, 6)}`,
          type: spec.type,
          position: {
            x: desired[index].x + offset.dx,
            y: desired[index].y + offset.dy,
          },
          selected: false,
          data: spec.data,
        };
      }));
    }

    logBus.success(existingByKey.size > 0 ? '已更新并排齐剧本拆解输出节点' : '已生成剧本拆解输出节点', src);
  }, [addNodes, getNode, getNodes, id, setNodes, src]);

  // 选本地图片
  const handlePickImages = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const next: { name: string; dataUrl: string }[] = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (!f.type.startsWith('image/')) continue;
      try {
        const url = await fileToDataUrl(f);
        next.push({ name: f.name, dataUrl: url });
      } catch (e: any) {
        logBus.warn(`图片读取失败: ${e?.message || '未知错误'}`, src);
      }
    }
    if (next.length) setPickedFiles((s) => [...s, ...next]);
  };

  const removePickedAt = (i: number) => setPickedFiles((s) => s.filter((_, idx) => idx !== i));

  // 构造 messages 数组(对齐主项目 _doSendChat)
  const buildMessages = (userText: string, userImages: string[], userVideos: string[]): LlmMessage[] => {
    const msgs: LlmMessage[] = [];
    if (systemPrompt.trim()) {
      msgs.push({ role: 'system', content: systemPrompt.trim() });
    }
    // 注入历史
    history.forEach((t) => {
      if (t.role === 'user' && ((t.images && t.images.length) || (t.videos && t.videos.length))) {
        const parts: LlmContentPart[] = [];
        if (t.text) parts.push({ type: 'text', text: t.text });
        (t.images || []).forEach((u) => parts.push({ type: 'image_url', image_url: { url: u } }));
        (t.videos || []).forEach((u) => parts.push({ type: 'video_url', video_url: { url: u } }));
        msgs.push({ role: 'user', content: parts });
      } else {
        msgs.push({ role: t.role, content: t.text });
      }
    });
    // 当前用户消息
    if (userImages.length || userVideos.length) {
      const parts: LlmContentPart[] = [];
      if (userText) parts.push({ type: 'text', text: userText });
      userImages.forEach((u) => parts.push({ type: 'image_url', image_url: { url: u } }));
      userVideos.forEach((u) => parts.push({ type: 'video_url', video_url: { url: u } }));
      msgs.push({ role: 'user', content: parts });
    } else {
      msgs.push({ role: 'user', content: userText });
    }
    return msgs;
  };

  const handleSend = async () => {
    setError(null);
    setStreamingText('');
    const upstream = collectUpstream();
    const resolvedLocalPrompt = resolveMediaMentions(localPrompt, userPromptMentions, orderedImages);
    const userText = (upstream.text || resolvedLocalPrompt || '').trim();
    // 注: orderedImages 已包含本地 pickedFiles + 上游，不再重复拼接
    const userImages = upstream.images;
    const userVideos = upstream.videos;
    if (!userText && userImages.length === 0 && userVideos.length === 0) {
      setError('未提供用户输入(无上游 prompt / 本地输入 / 图片 / 视频)');
      logBus.error('缺少用户输入', src);
      return;
    }
    if (!isExternalSelected && !model) {
      setError('请先在 API 设置中填写 LLM 模型');
      logBus.error('未配置 LLM 模型', src);
      return;
    }
    const llmVideoOptions = { llmVideoMode, videoMaxWidth, videoMaxHeight, videoMaxBase64Mb, videoCrf, videoFrameCount };

    taskCompletionSound.primeAudio();
    update({ status: 'generating', error: null });
    logBus.info(
      `发送到 ${isExternalSelected && providerSelection.provider ? providerSelection.provider.label : model} · ${
        !isExternalSelected && useStream && !isImgOut && userVideos.length === 0 ? 'SSE' : '非流式'
      } · imgs=${userImages.length} · videos=${userVideos.length}${userVideos.length ? ` · ${llmVideoMode}` : ''}`,
      src,
    );

    const messages = buildMessages(userText, userImages, userVideos);
    // 立即把当前轮加入历史(回复占位)
    const userTurn: ChatTurn = {
      role: 'user',
      text: userText,
      images: userImages.length ? userImages : undefined,
      videos: userVideos.length ? userVideos : undefined,
    };
    const nextHistory: ChatTurn[] = [...history, userTurn];

    try {
      if (!isExternalSelected && useStream && !isImgOut && userVideos.length === 0) {
        // ====== 流式 ======
        const ctrl = new AbortController();
        abortRef.current = ctrl;
        const { content } = await generateLlmStream(
          { model, messages, temperature, max_tokens: maxTokens, ...llmVideoOptions },
          {
            onDelta: (chunk) => setStreamingText((s) => s + chunk),
            signal: ctrl.signal,
          }
        );
        abortRef.current = null;
        const replyText = content || '';
        const finalHistory: ChatTurn[] = [...nextHistory, { role: 'assistant', text: replyText }];
        update({
          status: 'success',
          history: finalHistory,
          reply: replyText,
          prompt: replyText, // 下游可作为 prompt 消费
          // 记录本轮被「消化」的上游文本: 下游 useUpstreamMaterials 聚合时
          // 会跳过这些文本, 避免「原始 TextNode + LLM 优化结果」同时出现 2 条文本。
          consumedTexts: orderedTexts.map((t) => t.url).filter((s) => !!s),
        });
        setStreamingText('');
        setPickedFiles([]);
        setPickedVideos([]);
        logBus.success(`完成 · ${replyText.length} 字`, src);
        taskCompletionSound.notifyComplete(id, 'llm');
        if (isScriptBreakdownNode) createScriptBreakdownNodes(replyText);
      } else {
        // ====== 非流式(出图模型 或 关流式) ======
        const res = isExternalSelected && providerSelection.provider
          ? await generateExternalLlm({
              providerId: providerSelection.provider.id,
              providerModel: externalProviderModel,
              model: externalProviderModel,
              messages,
              temperature,
              max_tokens: maxTokens,
              ...llmVideoOptions,
              providerParams: d?.providerParams || {},
            })
          : await generateLlm({ model, messages, temperature, max_tokens: maxTokens, ...llmVideoOptions });
        const replyText = res.content || '';
        const imgs = res.imageUrls || [];
        const finalHistory: ChatTurn[] = [
          ...nextHistory,
          { role: 'assistant', text: replyText, images: imgs.length ? imgs : undefined },
        ];
        update({
          status: 'success',
          history: finalHistory,
          reply: replyText,
          prompt: replyText,
          generatedImages: imgs.length ? [...generatedImages, ...imgs] : generatedImages,
          imageUrls: imgs.length ? imgs : undefined,
          // 同上: 记录被消化的上游文本(非流式分支)
          consumedTexts: orderedTexts.map((t) => t.url).filter((s) => !!s),
        });
        setPickedFiles([]);
        setPickedVideos([]);
        if (imgs.length) logBus.success(`完成 · ${replyText.length} 字 + ${imgs.length} 图`, src);
        else logBus.success(`完成 · ${replyText.length} 字`, src);
        taskCompletionSound.notifyComplete(id, 'llm');
        if (isScriptBreakdownNode) createScriptBreakdownNodes(replyText);
        // 注意:主项目还会进一步检测 streamed text 中的 generate_image JSON 块自动调
        // /v1/images/generations。本节点版用户可通过下游 ImageNode 直接消费 prompt 输出实现等价能力。
        if (isImgOut && /"generate_image"\s*:/.test(replyText) && imgs.length === 0) {
          logBus.warn('检测到 generate_image 指令但上游未返回图,可将本节点 prompt 输出连到下游图像节点自动出图', src);
        }
      }
    } catch (e: any) {
      const msg = e?.message || '调用失败';
      setError(msg);
      update({ status: 'error', error: msg });
      logBus.error(msg, src);
    }
  };

  const handleStop = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
      logBus.warn('用户中止流式请求', src);
    }
  };

  const handleClear = () => {
    update({ history: [], reply: '', generatedImages: [], imageUrls: [] });
    setStreamingText('');
    setPickedFiles([]);
    setPickedVideos([]);
  };

  const syncHistoryOutput = (nextHistory: ChatTurn[]) => {
    const lastAssistant = [...nextHistory].reverse().find((turn) => turn.role === 'assistant');
    const nextImages = nextHistory.flatMap((turn) => turn.role === 'assistant' ? turn.images || [] : []);
    update({
      history: nextHistory,
      reply: lastAssistant?.text || '',
      prompt: lastAssistant?.text || '',
      generatedImages: nextImages,
      imageUrls: nextImages.length ? nextImages : undefined,
    });
  };

  const handleDeleteConversationTurn = (assistantIdx: number) => {
    if (history[assistantIdx]?.role !== 'assistant') return;
    const removeIndexes = new Set([assistantIdx]);
    if (history[assistantIdx - 1]?.role === 'user') {
      removeIndexes.add(assistantIdx - 1);
    }
    const nextHistory = history.filter((_, idx) => !removeIndexes.has(idx));
    syncHistoryOutput(nextHistory);
    if (editingIdx !== null && removeIndexes.has(editingIdx)) {
      setEditingIdx(null);
    }
  };

  // 预设
  const handleSavePreset = () => {
    const name = window.prompt('为当前系统提示词命名:', '');
    if (!name) return;
    if (!systemPrompt.trim()) {
      window.alert('系统提示词为空,无法保存');
      return;
    }
    const map = { ...presetMap, [name]: systemPrompt };
    savePresets(map);
    setPresetMap(map);
  };
  const handleDeletePreset = (name: string) => {
    const { [name]: _del, ...rest } = presetMap;
    void _del;
    savePresets(rest);
    setPresetMap(rest);
  };

  // 双击编辑助手消息
  const handleDoubleClickMsg = (idx: number) => {
    const turn = history[idx];
    if (turn?.role !== 'assistant') return;
    setEditingIdx(idx);
    setEditText(turn.text);
  };
  const handleEditBlur = () => {
    if (editingIdx === null) return;
    const newHistory = [...history];
    newHistory[editingIdx] = { ...newHistory[editingIdx], text: editText };
    // 最后一条助手消息编辑后同步更新输出
    const lastAssistant = [...newHistory].reverse().find(t => t.role === 'assistant');
    update({
      history: newHistory,
      reply: lastAssistant?.text || '',
      prompt: lastAssistant?.text || '',
      // 双击编辑助手回复后保持已有 consumedTexts (即上一次 send 时的上游)。
      // 此处不重新计算: 用户编辑期间 orderedTexts 可能与生成时不同, 不应覆盖。
    });
    setEditingIdx(null);
  };
  const handleEditKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      setEditingIdx(null);
    }
  };

  const scatterAssistantText = useCallback((text: string, mode: 'smart' | 'single' = 'smart') => {
    const normalized = String(text || '').trim();
    const segments = mode === 'single' ? (normalized ? [normalized] : []) : splitAssistantReplyForScatter(text);
    if (segments.length === 0) return;
    const current = getNode(id);
    const size = defaultSizeOf('text');
    const baseX = (current?.position.x || 0) + ((current as any)?.measured?.width || (current as any)?.width || 580) + 80;
    const baseY = (current?.position.y || 0) + 40;
    const desired: PlacementRect[] = segments.map((_, index) => ({
      x: baseX + (index % 2) * (size.w + 36),
      y: baseY + Math.floor(index / 2) * (size.h + 36),
      w: size.w,
      h: size.h,
    }));
    const offset = placeBatchNodes(desired, getNodes(), {
      excludeIds: new Set([id]),
      source: `placement:llm-reply-scatter:${id}`,
    });
    const stamp = Date.now();
    const textNodes: Node[] = segments.map((segment, index) => ({
      id: `text-llm-${id}-${stamp}-${index}-${Math.random().toString(36).slice(2, 6)}`,
      type: 'text',
      position: {
        x: desired[index].x + offset.dx,
        y: desired[index].y + offset.dy,
      },
      selected: false,
      data: {
        prompt: segment,
        text: segment,
      },
    }));
    addNodes(textNodes);
    logBus.success(
      mode === 'single' ? '已生成 1 个完整助手回复文本节点' : `已智能打散 ${segments.length} 段助手回复`,
      src,
    );
  }, [addNodes, getNode, getNodes, id, src]);

  // 接入运行总线
  useRunTrigger(id, handleSend, 'llm');

  // === 跨节点拖拽: source (生成图可拖出) ===
  const startDrag = useDragMaterialStore((s) => s.start);
  const beginMaterialDrag = (e: React.MouseEvent, payload: MaterialPayload) => {
    if (e.button !== 0 || !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    e.stopPropagation();
    startDrag(payload, e.clientX, e.clientY);
  };

  // === 跨节点拖拽: target (接收 image/video → 本地素材, text → prompt) ===
  const handleDrop = (payload: MaterialPayload) => {
    if (payload.kind === 'image' && payload.url) {
      const url = payload.url;
      setPickedFiles((s) => (s.some((f) => f.dataUrl === url) ? s : [...s, { name: url.split('/').pop() || 'dropped', dataUrl: url }]));
      logBus.info(`已接受拖入图像 · ${url.slice(-40)}`, src);
    } else if (payload.kind === 'video' && payload.url) {
      const url = payload.url;
      setPickedVideos((s) => (s.some((f) => f.url === url) ? s : [...s, { name: url.split('/').pop() || 'dropped-video', url }]));
      logBus.info(`已接受拖入视频 · ${url.slice(-40)}`, src);
    } else if (payload.kind === 'text' && typeof payload.text === 'string') {
      update({ userPrompt: payload.text });
    }
  };
  const { dropProps, isAccepting } = useMaterialDropTarget({
    id,
    accepts: ['image', 'video', 'text'],
    onDrop: handleDrop,
  });

  const handleColor = PORT_COLOR.text; // 输出 text;输入兼容 text+image+video(由 portTypes.llm 决定)

  const mainRef = useRef<HTMLDivElement>(null);
  const hasChat = history.length > 0 || !!streamingText;

  // 用 state + useLayoutEffect 精确测量左侧主体高度，确保右侧面板底部对齐
  const [mainH, setMainH] = useState<number>(0);
  useLayoutEffect(() => {
    if (mainRef.current) {
      setMainH(mainRef.current.offsetHeight);
    }
  });

  useEffect(() => {
    if (!selected || hasMultipleSelection || typeof window === 'undefined') {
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
        const panelWidth = Math.min(760, window.innerWidth - 16);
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
  }, [selected, hasMultipleSelection, editorActivationTick]);

  return (
    <div
      ref={rootRef}
      onClickCapture={() => {
        if (hasMultipleSelection) return;
        clearBoxSelectionEditorSuppression();
        setEditorActivationTick((value) => value + 1);
      }}
      className={`relative flex h-full w-full min-w-0 items-start gap-0 t8-llm-node-shell t8-llm-node-${nodeType} ${isShortfilmPresetNode ? 't8-llm-shortfilm-node' : ''}`}
      {...dropProps}
    >
      {/* 输入 Handle — 固定在整体左侧 */}
      <Handle
        type="target"
        position={Position.Left}
        className="!bg-sky-300 !border-0 !z-10"
      />
      {/* 输出 Handle — 固定在整体右侧 */}
      <Handle
        type="source"
        position={Position.Right}
        className="!bg-sky-300 !border-0 !z-10"
      />
    {/* 主体 */}
    <div
      ref={mainRef}
      className={`t8-llm-main relative flex h-full w-full min-w-0 flex-none flex-col overflow-hidden rounded-xl border-2 transition-all ${
        selected ? 'border-emerald-400 shadow-2xl shadow-emerald-500/20' : isAccepting ? 'border-emerald-400' : 'border-white/15 hover:border-white/30'
      }`}
      style={{
        background: 'rgba(20,20,22,.92)',
        boxShadow: isAccepting ? '0 0 0 2px rgba(52,211,153,.45), 0 12px 30px rgba(52,211,153,.18)' : undefined,
      }}
    >

      {/* Header */}
      <div className="t8-llm-header flex items-center gap-2 px-3 py-2 border-b border-white/10">
        <div
          className="t8-llm-icon w-6 h-6 rounded flex items-center justify-center"
          style={{ background: 'rgba(16,185,129,.2)', color: '#6ee7b7', boxShadow: 'inset 0 0 0 1px rgba(16,185,129,.45)' }}
        >
          <Brain size={13} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold text-white truncate">{d?.label || 'LLM / Vision'}</div>
          <div className="text-[10px] text-white/40 truncate">
            {isExternalSelected && providerSelection.provider
              ? `${providerSelection.provider.label || providerSelection.provider.id} · ${externalProviderModel || '未选模型'}`
              : `独立 Key · ${llmModelOptions.length} 模型 · 多模态 · 流式`}
          </div>
        </div>
        {history.length > 0 && (
          <button
            onClick={handleClear}
            title="清空会话 / 新建"
            className="text-[10px] text-white/50 hover:text-rose-300 flex items-center gap-1"
          >
            <Plus size={11} /> 新会话
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2.5 space-y-2" onMouseDown={(e) => e.stopPropagation()}>
        <div className="hidden">
        {llmAdvancedProviders.length > 0 && (
          <div className="rounded border border-white/10 bg-white/[0.03] p-2 space-y-2">
            <button
              type="button"
              onClick={() => update({ advancedProviderOpen: !d?.advancedProviderOpen })}
              className="w-full flex items-center justify-between text-[10px] font-semibold text-white/70 hover:text-white"
            >
              <span>高级来源</span>
              <span>{isExternalSelected && providerSelection.provider ? providerSelection.provider.label : '默认 LLM Key'}</span>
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
                      const provider = llmAdvancedProviders.find((item) => item.id === nextId);
                      if (!provider) return;
                      const nextModels = advancedProviderModelOptions(provider, 'llm');
                      update({
                        providerSource: provider.protocol,
                        providerId: provider.id,
                        providerModel: nextModels[0] || '',
                        stream: false,
                      });
                    }}
                    style={{ background: '#18181b', color: '#ffffff' }}
                    className="w-full rounded border border-white/10 px-2 py-1 text-xs outline-none focus:border-white/30"
                  >
                    <option value="zhenzhen" style={{ background: '#18181b', color: '#ffffff' }}>LLM 独立 Key（默认）</option>
                    {llmAdvancedProviders.map((provider) => (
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
        </div>

        {/* 模型 */}
        {!isExternalSelected && <div>
          <label className="text-[10px] text-white/50 block mb-1">模型</label>
          <select
            value={model}
            onChange={(e) => update({ model: e.target.value })}
            className="w-full rounded bg-white/5 border border-white/10 px-2 py-1 text-xs text-white outline-none focus:border-white/30"
          >
            {llmModelOptions.length === 0 && <option value="">请先在 API 设置中填写 LLM 模型</option>}
            {llmModelOptions.map((m) => (
              <option key={m.id} value={m.id} className="bg-zinc-900">
                {m.label}
              </option>
            ))}
          </select>
        </div>}

        {/* 温度 / max_tokens / 流式 */}
        <div className="grid grid-cols-3 gap-1.5">
          <div>
            <label className="text-[9px] text-white/40 block mb-0.5">temp</label>
            <input
              type="number"
              min={0}
              max={2}
              step={0.1}
              value={temperature}
              onChange={(e) => update({ temperature: Math.max(0, Math.min(2, Number(e.target.value) || 0)) })}
              className="w-full rounded bg-white/5 border border-white/10 px-1.5 py-1 text-[11px] text-white outline-none focus:border-white/30"
            />
          </div>
          <div>
            <label className="text-[9px] text-white/40 block mb-0.5">maxTok</label>
            <input
              type="number"
              min={100}
              max={128000}
              step={100}
              value={maxTokens}
              onChange={(e) => update({ maxTokens: Math.max(100, Math.min(128000, Number(e.target.value) || 4096)) })}
              className="w-full rounded bg-white/5 border border-white/10 px-1.5 py-1 text-[11px] text-white outline-none focus:border-white/30"
            />
          </div>
          <div className="flex flex-col">
            <label className="text-[9px] text-white/40 block mb-0.5">流式</label>
            <label
              className={`flex items-center justify-center gap-1 rounded px-1.5 py-1 text-[10px] cursor-pointer ${
                useStream && !isImgOut && !isExternalSelected
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                  : 'bg-white/5 text-white/40 border border-white/10'
              } ${isImgOut || isExternalSelected ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              <input
                type="checkbox"
                disabled={isImgOut || isExternalSelected}
                checked={useStream && !isImgOut && !isExternalSelected}
                onChange={(e) => update({ stream: e.target.checked })}
                className="hidden"
              />
              {isExternalSelected ? '关(扩展)' : isImgOut ? '关(出图)' : useStream ? 'SSE' : '关'}
            </label>
          </div>
        </div>

        {/* 智能体预设与系统提示词独立显示，不影响用户 Prompt 输入 */}
        {!isPresetNode && (
          <div className="rounded-xl border border-[var(--t8-border)] bg-[var(--t8-bg-panel-muted)]/45 p-2">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div>
                <div className="text-[10px] font-semibold text-[var(--t8-text-muted)]">智能体预设</div>
                <div className="mt-0.5 text-[10px] text-[var(--t8-text-dim)]">保存或加载系统提示词，不会覆盖用户 Prompt</div>
              </div>
              <div className="flex items-center gap-1">
                <select
                  value=""
                  onChange={(e) => {
                    if (e.target.value) update({ system: presetMap[e.target.value] || '' });
                  }}
                  title="加载预设"
                  className="rounded bg-white/5 border border-white/10 px-1 py-0.5 text-[10px] text-white/70 outline-none"
                >
                  <option value="" className="bg-zinc-900">
                    — 预设 —
                  </option>
                  {Object.keys(presetMap).map((name) => (
                    <option key={name} value={name} className="bg-zinc-900">
                      {name}
                    </option>
                  ))}
                </select>
                <button
                  onClick={handleSavePreset}
                  title="保存当前为预设"
                  className="text-emerald-300 hover:text-emerald-200"
                >
                  <Save size={11} />
                </button>
                {Object.keys(presetMap).length > 0 && (
                  <button
                    onClick={() => {
                      const name = window.prompt('删除预设(输入名字):', '');
                      if (name && presetMap[name]) handleDeletePreset(name);
                    }}
                    title="删除预设"
                    className="text-rose-300 hover:text-rose-200"
                  >
                    <Trash2 size={11} />
                  </button>
                )}
              </div>
            </div>
            <PromptTextarea
              ref={sysRef}
              title="LLM 系统提示词"
              value={systemPrompt}
              onValueChange={(value) => update({ system: value })}
              placeholder="设定AI角色和行为..."
              className="w-full h-24 resize-none rounded-xl border border-[var(--t8-border)] bg-[var(--t8-bg-panel-muted)] px-3 py-2 text-xs text-[var(--t8-text-main)] outline-none placeholder:text-[var(--t8-text-dim)] focus:border-[var(--t8-border-strong)] overflow-y-auto"
              isDark={isDark}
              promptTemplateKind="image"
            />
          </div>
        )}

        <div className="hidden">
        {orderedVideos.length > 0 && (
          <div className="rounded border border-sky-400/20 bg-sky-500/[0.06] p-2 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[10px] text-sky-200/80">视频传入</label>
              <select
                value={llmVideoMode}
                onChange={(e) => {
                  const value = e.target.value;
                  update({ llmVideoMode: value === 'url' ? 'url' : value === 'native-base64' ? 'native-base64' : 'frames' });
                }}
                className="rounded bg-white/5 border border-white/10 px-1.5 py-0.5 text-[10px] text-white outline-none"
                title="LLM 视频传入方式"
              >
                <option value="frames" className="bg-zinc-900">关键帧优先</option>
                <option value="native-base64" className="bg-zinc-900">原视频 Base64</option>
                <option value="url" className="bg-zinc-900">URL</option>
              </select>
            </div>
            {llmVideoMode === 'frames' ? (
              <div className="space-y-1.5">
                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <label className="text-[9px] text-white/40 block mb-0.5">关键帧数量</label>
                    <input
                      type="number"
                      min={1}
                      max={60}
                      step={1}
                      value={videoFrameCount}
                      onChange={(e) => update({ videoFrameCount: Math.max(1, Math.min(60, Number(e.target.value) || 12)) })}
                      className="w-full rounded bg-white/5 border border-white/10 px-1.5 py-1 text-[11px] text-white outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[9px] text-white/40 block mb-0.5">关键帧边长</label>
                    <input
                      type="number"
                      min={256}
                      max={1600}
                      step={64}
                      value={videoMaxWidth}
                      onChange={(e) => {
                        const next = Math.max(256, Math.min(1600, Number(e.target.value) || 720));
                        update({ videoMaxWidth: next, videoMaxHeight: next });
                      }}
                      className="w-full rounded bg-white/5 border border-white/10 px-1.5 py-1 text-[11px] text-white outline-none"
                    />
                  </div>
                </div>
                <div className="text-[10px] text-white/45 leading-snug">
                  按整段视频均匀抽取关键帧发送给 LLM；长视频可调到 24/48/60 张。有视频时会自动使用非流式。
                </div>
              </div>
            ) : llmVideoMode === 'native-base64' ? (
              <div className="space-y-1.5">
                <div className="grid grid-cols-3 gap-1.5">
                  <div>
                    <label className="text-[9px] text-white/40 block mb-0.5">边长</label>
                    <input
                      type="number"
                      min={256}
                      max={1920}
                      step={64}
                      value={videoMaxWidth}
                      onChange={(e) => {
                        const next = Math.max(256, Math.min(1920, Number(e.target.value) || 720));
                        update({ videoMaxWidth: next, videoMaxHeight: next });
                      }}
                      className="w-full rounded bg-white/5 border border-white/10 px-1.5 py-1 text-[11px] text-white outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[9px] text-white/40 block mb-0.5">上限MB</label>
                    <input
                      type="number"
                      min={2}
                      max={64}
                      step={1}
                      value={videoMaxBase64Mb}
                      onChange={(e) => update({ videoMaxBase64Mb: Math.max(2, Math.min(64, Number(e.target.value) || 8)) })}
                      className="w-full rounded bg-white/5 border border-white/10 px-1.5 py-1 text-[11px] text-white outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[9px] text-white/40 block mb-0.5">CRF</label>
                    <input
                      type="number"
                      min={18}
                      max={40}
                      step={1}
                      value={videoCrf}
                      onChange={(e) => update({ videoCrf: Math.max(18, Math.min(40, Number(e.target.value) || 32)) })}
                      className="w-full rounded bg-white/5 border border-white/10 px-1.5 py-1 text-[11px] text-white outline-none"
                    />
                  </div>
                </div>
                <div className="text-[10px] text-white/45 leading-snug">
                  以原生 video_url Base64 发送，不会抽关键帧；若所选模型网关不支持原生视频，可切回关键帧模式。
                </div>
              </div>
            ) : (
              <div className="text-[10px] text-white/45 leading-snug">
                本地视频会转为后端绝对 URL；外网 URL 保持原样。
              </div>
            )}
          </div>
        )}

        {/* 上游素材聚合预览区 (与 ImageNode / VideoNode / SeedanceNode 使用同一个组件，保证双主题下尺寸/样式一致) */}
        <MaterialPreviewSection
          texts={orderedTexts}
          images={orderedImages}
          videos={orderedVideos}
          order={materialOrder}
          onReorder={setMaterialOrder}
          onRemoveLocal={handleRemoveLocalMaterial}
          onExcludeUpstream={handleExcludeUpstreamMaterial}
          excludedCount={excludedUpstreamCount}
          onRestoreExcluded={handleRestoreExcludedMaterials}
          selected={!!selected}
          isDark={isDark}
          groups={['text', 'image', 'video']}
          title="上游素材 + 本地图片/视频"
          showHeader={false}
          imageUploadAction={{
            onClick: () => fileInputRef.current?.click(),
            title: '上传本地图片(多模态)',
          }}
        />
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            handlePickImages(e.target.files);
            if (fileInputRef.current) fileInputRef.current.value = '';
          }}
        />
        </div>

      </div>

      {/* 用户 Prompt 独立于上方模型参数和智能体预设 */}
      <div className="hidden">
      <div className="shrink-0 border-t border-[var(--t8-border)] bg-[var(--t8-bg-node)]/95 p-2.5 backdrop-blur" onMouseDown={(e) => e.stopPropagation()}>
        <MentionPromptInput
          editorRef={userRef}
          title="LLM 用户输入"
          value={localPrompt}
          mentions={userPromptMentions}
          materials={[...orderedImages, ...orderedVideos]}
          onChange={(value, mentions) => update({ userPrompt: value, userPromptMentions: mentions })}
          placeholder="描述你希望 LLM 完成的任务；输入 @ 可引用图片或视频"
          isDark={isDark}
          autoLink
          promptTemplateKind="image"
          className="t8-image-v4-prompt h-[82px] w-full overflow-y-auto rounded-xl border border-[var(--t8-border)] bg-[var(--t8-bg-panel-muted)] px-4 py-3 text-sm text-[var(--t8-text-main)] outline-none placeholder:text-[var(--t8-text-dim)] focus:border-[var(--t8-border-strong)]"
        />
      </div>

      {/* 操作区固定在底部 */}
      <div className="shrink-0 space-y-1.5 border-t border-[var(--t8-border)] bg-[var(--t8-bg-node)]/95 px-2.5 pb-1.5 pt-2 backdrop-blur">
        <div className="flex gap-1.5">
          <button
            onClick={handleSend}
            disabled={status === 'generating'}
            className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 text-xs font-medium disabled:opacity-50 transition-colors"
          >
            {status === 'generating' ? (
              <>
                <Loader2 size={12} className="animate-spin" /> 思考中
                {thinkingElapsed > 0 && ` ${formatTime(thinkingElapsed)}`}
              </>
            ) : (
              <>
                <Send size={12} /> 发送
              </>
            )}
          </button>
          {status === 'generating' && useStream && !isImgOut && !isExternalSelected && (
            <button
              onClick={handleStop}
              className="px-2 py-1.5 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 text-xs"
              title="中止"
            >
              <Square size={11} />
            </button>
          )}
          {isScriptBreakdownNode && typeof d?.reply === 'string' && d.reply.trim() && (
            <button
              type="button"
              onClick={() => createScriptBreakdownNodes(d.reply)}
              className="px-2 py-1.5 rounded bg-fuchsia-500/20 hover:bg-fuchsia-500/30 text-fuchsia-200 text-xs"
              title="把回复拆成分镜文本节点 + 人设/场景/道具图像节点"
            >
              拆出节点
            </button>
          )}
        </div>

        {error && (
          <div className="flex items-start gap-1 text-[10px] text-red-300 bg-red-500/10 border border-red-500/20 rounded px-2 py-1">
            <AlertCircle size={11} className="mt-0.5 flex-shrink-0" />
            <span className="break-all">{error}</span>
          </div>
        )}
      </div>
      </div>

    </div>

    {selected && !hasMultipleSelection && editorPosition && typeof document !== 'undefined' && createPortal(
      <div
        data-canvas-floating-ui="llm-prompt-editor"
        className="t8-llm-prompt-editor-pop nodrag nopan nowheel fixed z-40 w-[760px] max-w-[calc(100vw-16px)] rounded-2xl border border-[var(--t8-border)] bg-[var(--t8-bg-node)] p-4 text-[var(--t8-text-main)] shadow-[var(--t8-node-shadow)]"
        style={{ left: editorPosition.left, top: editorPosition.top }}
        onMouseDown={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
        onWheel={(event) => event.stopPropagation()}
      >
        <div className="min-w-0">

        <MaterialPreviewSection
          texts={orderedTexts}
          images={orderedImages}
          videos={orderedVideos}
          order={materialOrder}
          onReorder={setMaterialOrder}
          onRemoveLocal={handleRemoveLocalMaterial}
          onExcludeUpstream={handleExcludeUpstreamMaterial}
          excludedCount={excludedUpstreamCount}
          onRestoreExcluded={handleRestoreExcludedMaterials}
          selected={!!selected}
          isDark={isDark}
          groups={['text', 'image', 'video']}
          title="上游素材 + 本地图片/视频"
          showHeader={false}
          imageUploadAction={{ onClick: () => fileInputRef.current?.click(), title: '上传本地图片(多模态)' }}
        />
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(event) => {
            handlePickImages(event.target.files);
            if (fileInputRef.current) fileInputRef.current.value = '';
          }}
        />

        {orderedVideos.length > 0 && (
          <div className="mt-3 rounded-xl border border-sky-400/20 bg-sky-500/[0.06] p-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[10px] text-sky-200/80">视频传入</label>
              <select
                value={llmVideoMode}
                onChange={(event) => update({ llmVideoMode: event.target.value === 'url' ? 'url' : event.target.value === 'native-base64' ? 'native-base64' : 'frames' })}
                className="rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[10px] text-white outline-none"
              >
                <option value="frames">关键帧优先</option>
                <option value="native-base64">原视频 Base64</option>
                <option value="url">URL</option>
              </select>
            </div>
            {llmVideoMode === 'frames' && (
              <div className="mt-2 grid grid-cols-2 gap-2">
                <label className="text-[9px] text-white/50">关键帧数量<input type="number" min={1} max={60} value={videoFrameCount} onChange={(event) => update({ videoFrameCount: Math.max(1, Math.min(60, Number(event.target.value) || 12)) })} className="mt-1 w-full rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-white" /></label>
                <label className="text-[9px] text-white/50">关键帧边长<input type="number" min={256} max={1600} value={videoMaxWidth} onChange={(event) => { const next = Math.max(256, Math.min(1600, Number(event.target.value) || 720)); update({ videoMaxWidth: next, videoMaxHeight: next }); }} className="mt-1 w-full rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-white" /></label>
              </div>
            )}
          </div>
        )}

        <MentionPromptInput
          editorRef={userRef}
          title="LLM 用户输入"
          value={localPrompt}
          mentions={userPromptMentions}
          materials={[...orderedImages, ...orderedVideos]}
          onChange={(value, mentions) => update({ userPrompt: value, userPromptMentions: mentions })}
          placeholder="描述你希望 LLM 完成的任务；输入 @ 可引用图片或视频"
          isDark={isDark}
          autoLink
          promptTemplateKind="image"
          className="mt-2 t8-image-v4-prompt h-[82px] w-full overflow-y-auto rounded-xl border border-[var(--t8-border)] bg-[var(--t8-bg-panel-muted)] px-4 py-3 text-sm text-[var(--t8-text-main)] outline-none placeholder:text-[var(--t8-text-dim)] focus:border-[var(--t8-border-strong)]"
        />

        <div className="mt-3 flex min-w-0 items-center gap-1.5 border-t border-[var(--t8-border)] pt-3">
            <select
              value={isExternalSelected ? providerSelection.providerId : 'zhenzhen'}
              onChange={(event) => {
                const nextId = event.target.value;
                if (nextId === 'zhenzhen') { update({ providerSource: 'zhenzhen', providerId: '', providerModel: '' }); return; }
                const provider = llmAdvancedProviders.find((item) => item.id === nextId);
                if (!provider) return;
                const nextModels = advancedProviderModelOptions(provider, 'llm');
                update({ providerSource: provider.protocol, providerId: provider.id, providerModel: nextModels[0] || '', stream: false });
              }}
              className="h-8 w-[118px] shrink-0 rounded-full border border-[var(--t8-border)] bg-[var(--t8-bg-panel)] px-3 text-xs font-semibold outline-none"
            >
              <option value="zhenzhen">通用 API</option>
              {llmAdvancedProviders.map((provider) => <option key={provider.id} value={provider.id}>{provider.label || provider.id}</option>)}
            </select>
            {isExternalSelected && providerSelection.provider && (
                <select value={externalProviderModel} onChange={(event) => update({ providerModel: event.target.value })} className="h-8 min-w-0 flex-1 rounded-full border border-[var(--t8-border)] bg-[var(--t8-bg-panel)] px-3 text-xs outline-none">
                  {externalModelOptions.map((option) => <option key={option} value={option}>{option}</option>)}
                </select>
            )}
            <button onClick={handleSend} disabled={status === 'generating'} className="ml-auto flex h-8 min-w-[88px] items-center justify-center gap-1 rounded-full bg-emerald-500/20 px-3 text-xs font-medium text-emerald-300 hover:bg-emerald-500/30 disabled:opacity-50">
              {status === 'generating' ? <><Loader2 size={12} className="animate-spin" /> 思考中</> : <><Send size={12} /> 发送</>}
            </button>
            {status === 'generating' && useStream && !isImgOut && !isExternalSelected && <button onClick={handleStop} className="flex h-8 w-8 items-center justify-center rounded-full bg-rose-500/20 text-rose-300" title="中止"><Square size={11} /></button>}
        </div>
        {error && <div className="mt-2 flex items-start gap-1 rounded-lg border border-red-500/20 bg-red-500/10 px-2 py-1 text-[10px] text-red-300"><AlertCircle size={11} className="mt-0.5 shrink-0" /><span className="break-all">{error}</span></div>}
          </div>
      </div>,
      document.body,
    )}

    {/* 右侧会话面板 */}
    {hasChat && (
      <div
        ref={chatRef}
        className={`t8-llm-chat-panel llm-chat-panel w-[260px] flex-none rounded-xl border-2 pl-2.5 pt-2.5 pb-2.5 pr-0 ${
          editingIdx !== null ? 'flex flex-col' : 'overflow-y-auto space-y-1.5'
        } ${
          selected ? 'border-emerald-400/60' : 'border-white/10'
        }`}
        style={{ background: 'rgba(20,20,22,.94)', height: mainH ? `${mainH}px` : undefined }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {editingIdx !== null ? (
          /* 编辑模式：textarea 擑满整个面板，高度严格等于左侧节点 */
          <textarea
            autoFocus
            value={editText}
            onChange={(e) => setEditText(e.target.value)}
            onBlur={handleEditBlur}
            onKeyDown={handleEditKeyDown}
            className="w-full flex-1 resize-none rounded bg-white/10 border border-emerald-400/50 px-2 py-1.5 text-[11px] text-white outline-none focus:border-emerald-400 overflow-y-auto"
          />
        ) : (
          /* 正常展示模式 */
          <>
        {history.map((t, i) => (
          <div key={i} className="text-[11px]">
            <div className={`text-[9px] mb-0.5 ${t.role === 'user' ? 'text-sky-300/60' : 'text-emerald-300/60'}`}>
              {t.role === 'user' ? '🧑 用户' : '🤖 助手'}
              {t.role === 'assistant' && <span className="text-white/30 ml-1">(双击编辑)</span>}
            </div>
            <div
              onDoubleClick={() => handleDoubleClickMsg(i)}
              className={`llm-chat-message relative whitespace-pre-wrap text-white/80 bg-white/[0.03] rounded p-1.5 ${
                t.role === 'assistant' ? 'cursor-pointer hover:bg-white/[0.06] transition-colors pr-20' : ''
              }`}
            >
              {t.role === 'assistant' && t.text.trim() && (
                <>
                  <button
                    type="button"
                    className="llm-chat-action-button llm-chat-action-button--single t8-mini-icon-button nodrag nopan"
                    style={{ right: 58 }}
                    title="完整生成一个文本节点"
                    aria-label="完整生成一个助手回复文本节点"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      scatterAssistantText(t.text, 'single');
                    }}
                    onDoubleClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                  >
                    <FileText size={13} />
                  </button>
                  <button
                    type="button"
                    className="llm-chat-action-button llm-chat-action-button--smart t8-mini-icon-button nodrag nopan"
                    style={{ right: 31 }}
                    title="智能打散为多个文本节点"
                    aria-label="智能打散助手回复为多个文本节点"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      scatterAssistantText(t.text, 'smart');
                    }}
                    onDoubleClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                  >
                    <Scissors size={13} />
                  </button>
                  <button
                    type="button"
                    className="llm-chat-action-button llm-chat-action-button--delete t8-mini-icon-button nodrag nopan"
                    style={{ right: 4 }}
                    title="删除本次对话"
                    aria-label="删除本次对话"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      handleDeleteConversationTurn(i);
                    }}
                    onDoubleClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </>
              )}
              {t.text || '[空]'}
            </div>
            {t.images && t.images.length > 0 && (
              <div className="flex gap-1 flex-wrap mt-1">
                {t.images.map((u, j) => (
                  <SmartImage
                    key={j}
                    src={u}
                    alt=""
                    data-drag-source
                    data-drag-kind="image"
                    data-drag-url={u}
                    data-drag-preview={u}
                    data-drag-node-id={id}
                    data-resource-title={u.split('/').pop() || '助手图像'}
                    data-prompt-template-kind="image"
                    data-prompt-template-category="image-reference-edit"
                    data-prompt-template-prompt={t.text || localPrompt}
                    onMouseDown={(e) => beginMaterialDrag(e, { kind: 'image', url: u, sourceNodeId: id, previewUrl: u })}
                    className="w-12 h-12 object-cover rounded border border-white/10 cursor-grab"
                    title="按住 Ctrl 拖拽到其他节点"
                    thumbSize={160}
                  />
                ))}
              </div>
            )}
            {t.videos && t.videos.length > 0 && (
              <div className="flex gap-1 flex-wrap mt-1">
                {t.videos.map((u, j) => (
                  <video
                    key={j}
                    src={u}
                    muted
                    controls
                    data-drag-source
                    data-drag-kind="video"
                    data-drag-url={u}
                    data-drag-preview={u}
                    data-drag-node-id={id}
                    data-resource-title={u.split('/').pop() || '助手视频'}
                    data-prompt-template-kind="video"
                    data-prompt-template-category="video-image-to-video"
                    data-prompt-template-prompt={t.text || localPrompt}
                    onMouseDown={(e) => beginMaterialDrag(e, { kind: 'video', url: u, sourceNodeId: id, previewUrl: u })}
                    className="w-20 h-12 object-cover rounded border border-white/10 cursor-grab"
                    title="按住 Ctrl 拖拽到其他节点"
                  />
                ))}
              </div>
            )}
          </div>
        ))}
        {streamingText && (
          <div className="text-[11px]">
            <div className="text-[9px] mb-0.5 text-emerald-300/60">🤖 助手 (流式中…)</div>
            <div className="whitespace-pre-wrap text-white/80 bg-emerald-500/[0.08] rounded p-1.5 border border-emerald-500/20">
              {streamingText}
            </div>
          </div>
        )}
          </>
        )}
      </div>
    )}
    </div>
  );
};

export default memo(LLMNode);
