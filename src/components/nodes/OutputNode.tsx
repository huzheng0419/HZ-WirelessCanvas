import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Handle,
  Position,
  useNodeConnections,
  useNodesData,
  useReactFlow,
  type NodeProps,
  type Node,
} from '@xyflow/react';
import { MonitorPlay, Type as TypeIcon, Image as ImageIcon, Video as VideoIcon, Music, Download, Pencil, Check, Edit3, GitCompare, Maximize2, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { useRunTrigger } from '../../hooks/useRunTrigger';
import { useVideoTheaterMode } from '../../hooks/useVideoTheaterMode';
import { useUpdateNodeData } from './useUpdateNodeData';
import { useThemeStore } from '../../stores/theme';
import { PORT_COLOR } from '../../config/portTypes';
import { resolveThemeTemplate } from '../../theme/defaultTemplates';
import ImageEditModal, { type ImageEditProduceMeta } from './ImageEditModal';
import ImageCompareModal from '../ImageCompareModal';
import FullscreenImageViewer from '../FullscreenImageViewer';
import CollectionSplitButton from '../CollectionSplitButton';
import ImageHoverPreview from '../ImageHoverPreview';
import LoopingVideo from '../LoopingVideo';
import SmartImage from '../SmartImage';
import VideoFrameCaptureButton, { type CapturedVideoFrame } from '../VideoFrameCaptureButton';
import { useMaterialDropTarget } from '../../hooks/useMaterialDropTarget';
import { useDragMaterialStore, type MaterialPayload } from '../../stores/dragMaterial';
import { saveAssetToDisk } from '../../services/api';
import { logBus } from '../../stores/logs';
import {
  createUploadDataFromItem,
  createOutputDataFromItem,
  fileNameFromUrl,
  type MediaItem,
  type MediaKind,
} from '../../utils/mediaCollection';
import {
  extractImagesFromData,
  extractInputCandidatesFromData,
  isImageLikeUrl,
  type ImageCompareCandidate,
} from '../../utils/imageCompare';
import { collectMaterialSetBucketsFromData, valueOfMaterialSetItem } from '../../utils/materialSet';
// v1.2.10.5: 节点落点防重叠 —— 双击编辑产出 N 节点 3 列宫格整组避让
import { placeBatchNodes, placeSingleNode, defaultSizeOf, type Rect as PlacementRect } from '../../utils/nodePlacement';
import { dedupeImageResultUrls } from '../../utils/imageResultDedupe';
import { normalizeCanvasMediaUrl } from '../../utils/mediaUrls';
import { useMediaCardSize } from './useMediaCardSize';

/**
 * OutputNode - 通用输出素材节点 (中继展示型)
 *
 * 设计:
 *   1. 输入: 接收上游任意 文本/图像/视频/音频 连入 (target handle, 左侧)
 *   2. 自动遍历上游节点的 data, 抽取所有可识别的:
 *      - 文本: prompt / reply / text / outputText
 *      - 图像: imageUrl / imageUrls[] / urls[] / generatedImages[]
 *      - 视频: videoUrl
 *      - 音频: audioUrl
 *   3. 分区显示, 图像/视频按原始宽高比 (object-contain + maxHeight) 不强制裁剪
 *   4. 文本双击进入可编辑状态, 编辑保存到 data.outputText (覆盖上游 live 文本)
 *      置空 outputText 时再次显示上游原文
 *   5. 输出: 收集到的 文本/图像/视频/音频 同时透传到本节点自身 data 的
 *      prompt / imageUrl / imageUrls / urls / videoUrl / audioUrl 字段上,
 *      下游节点能像读上游一样读到 (source handle, 右侧, any)
 *
 * 渲染联动机制(重要):
 *   - 上游订阅: useNodeConnections + useNodesData (xyflow 官方 hook)
 *   - 下游透传: useEffect 监听 collected + displayText 变化,
 *     写不同字段避免踩 outputText (后者是「用户编辑覆盖」标记),
 *     同时手式比较 cur/next, 一致时不调 update 以免产生循环。
 */

const isVideoUrl = (u: string) => /\.(mp4|webm|mov|m4v|mkv)(\?|$)/i.test(u);
const isAudioUrl = (u: string) => /\.(mp3|wav|ogg|m4a|flac)(\?|$)/i.test(u);

const NODE_INPUT_LABELS: Record<string, string> = {
  upload: '上传图',
  output: '上游输出图',
  image: '上游生成图',
  'frame-pair': '抽帧图',
  resize: '尺寸调整图',
  combine: '合成图',
  'grid-crop': '宫格切图',
  'grid-editor': '宫格拼图',
  'remove-bg': '抠图结果',
  upscale: '放大结果',
  relay: '中继图',
};

const VIDEO_ONLY_OUTPUT_NODE_TYPES = new Set(['seedance', 'seedance-2-5', 'cd-video', 'video-gen']);

interface Collected {
  texts: string[];
  images: string[];
  videos: string[];
  audios: string[];
}

const OutputNode = ({ id, data, selected }: NodeProps) => {
  const update = useUpdateNodeData(id);
  const { theme, templateId, customTemplates } = useThemeStore();
  const isDark = theme === 'dark';
  const d = (data as any) || {};
  const rf = useReactFlow();
  const videoRefs = useRef<Record<string, HTMLVideoElement | null>>({});
  const [videoSizes, setVideoSizes] = useState<Record<string, { width: number; height: number }>>({});
  const rememberVideoSize = (url: string, video: HTMLVideoElement) => {
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!(width > 0) || !(height > 0)) return;
    setVideoSizes((sizes) => {
      if (sizes[url]?.width === width && sizes[url]?.height === height) return sizes;
      return { ...sizes, [url]: { width, height } };
    });
  };
  const setVideoRef = (url: string, video: HTMLVideoElement | null) => {
    videoRefs.current[url] = video;
    // Cached/local media may have loaded metadata before the player is attached.
    if (video) rememberVideoSize(url, video);
  };
  const activeTemplate = useMemo(
    () => resolveThemeTemplate(templateId, customTemplates),
    [templateId, customTemplates],
  );
  const isRhDomVisual =
    typeof document !== 'undefined' && document.documentElement.dataset.themeVisual === 'rh';
  const isRhVisual = activeTemplate.visuals?.style === 'rh' || isRhDomVisual;
  const isRhDuckOutput = Boolean(isRhVisual && d.rhDuckDecoded);


  // === 接入运行总线 (供批量运行触发): 被触发时立即 markDone,
  // === 因为 OutputNode 是中继展示型, 上游数据一变化就已经通过 useNodesData 同步
  useRunTrigger(id, () => {}, 'output');

  // 订阅连入本节点 target handle 的连接变化
  const connections = useNodeConnections({ id, handleType: 'target' });
  const upstreamIds = useMemo(
    () => Array.from(new Set(connections.map((c) => c.source))),
    [connections]
  );
  // 订阅上游节点的 data, 任何上游 data 变化都会触发重渲染
  const upstreamNodes = useNodesData(upstreamIds);

  // v1.2.9.5: 检测上游是否含 LoopNode —— 用于「直接接 LoopNode 的 OutputNode」空状态下显示友好提示,
  //         代替误导性的「连入上游...」占位 (循环器不产出素材 → OutputNode 本身也不应表现得像「坏掉」)。
  const upstreamHasLoop = useMemo(() => {
    const list = Array.isArray(upstreamNodes) ? upstreamNodes : [];
    return list.some((n: any) => n?.type === 'loop');
  }, [upstreamNodes]);

  // v1.2.8.4: 收集每个上游 source 上被连接的 sourceHandle 集合,
  //           供 FramePair 等多端口节点按 handle 区分输出 (与 useUpstreamMaterials 对齐)
  const handleMap = useMemo(() => {
    const m = new Map<string, Set<string | null>>();
    for (const c of connections) {
      let set = m.get(c.source);
      if (!set) { set = new Set<string | null>(); m.set(c.source, set); }
      set.add((c as any).sourceHandle ?? null);
    }
    return m;
  }, [connections]);

  // 细粒度字段签名: 防止 xyflow useNodesData 返回引用稳定导致 useMemo 漏重算;
  // 纯字符串变化 React 可靠跟踪，上游任何一个被迫关心的字段变动均会重算 collected。
  const upstreamSig = useMemo(() => {
    const list = Array.isArray(upstreamNodes) ? upstreamNodes : [];
    return list
      .map((n: any) => {
        const ud = n?.data || {};
        const arr1 = Array.isArray(ud.imageUrls) ? ud.imageUrls.join(',') : '';
        const arr2 = Array.isArray(ud.urls) ? ud.urls.join(',') : '';
        const arr3 = Array.isArray(ud.generatedImages) ? ud.generatedImages.join(',') : '';
        const arr4 = Array.isArray(ud.consumedTexts) ? ud.consumedTexts.join('\u241F') : '';
        const arr5 = Array.isArray(ud.textSegments) ? ud.textSegments.join('\u241F') : '';
        const arr6 = Array.isArray(ud.segments) ? ud.segments.join('\u241F') : '';
        const arr7 = Array.isArray(ud.texts) ? ud.texts.join('\u241F') : '';
        const arr8 = Array.isArray(ud.materialSetItems)
          ? JSON.stringify(ud.materialSetItems.map((item: any) => [item?.kind, item?.url, item?.text, item?.name]))
          : '';
        const arr9 = Array.isArray(ud.videoUrls) ? ud.videoUrls.join(',') : '';
        return [
          n?.id || '',
          n?.type || '',
          ud.materialSetKind || '',
          ud.outputText || '',
          ud.reply || '',
          ud.prompt || '',
          ud.text || '',
          ud.imageUrl || '',
          ud.videoUrl || '',
          ud.audioUrl || '',
          ud.audioUrl_1 || '', // Suno 双轨副轨; 漏写会导致只显示第 1 首
          ud.firstFrameUrl || '', // v1.2.8.4: FramePair 双端口字段
          ud.lastFrameUrl || '',
          ud.__loopAccumulate ? `LA:${ud.__loopAccumulate}` : '', // v1.2.9.1: 循环累积标记 — 进入/退出循环时需重算 collected
          arr1,
          arr2,
          arr3,
          arr4,
          arr5,
          arr6,
          arr7,
          arr8,
          arr9,
        ].join('§');
      })
      .join('|');
  }, [upstreamNodes]);

  const collected = useMemo<Collected>(() => {
    const out: Collected = { texts: [], images: [], videos: [], audios: [] };
    let usedDisconnectedSelfFallback = false;

    // 「被 LLM 消化」文本跳过集: 与 useUpstreamMaterials 保持一致。
    // 场景: TextNode 同时连 LLM 和 OutputNode 时, 避免 原始 prompt + LLM reply 同现 2 条。
    const skipTextSet = new Set<string>();
    {
      const list0 = Array.isArray(upstreamNodes) ? upstreamNodes : [];
      for (const n of list0) {
        const ud: any = n?.data || {};
        const hasReply = typeof ud.reply === 'string' && ud.reply.trim().length > 0;
        if (!hasReply) continue;
        if (Array.isArray(ud.consumedTexts)) {
          for (const t of ud.consumedTexts) {
            if (typeof t === 'string') {
              const s = t.trim();
              if (s) skipTextSet.add(s);
            }
          }
        }
      }
    }

    const pushUnique = (arr: string[], v: any) => {
      if (typeof v !== 'string') return;
      const s = normalizeCanvasMediaUrl(v);
      if (!s) return;
      if (arr.indexOf(s) === -1) arr.push(s);
    };
    const pushUniqueText = (arr: string[], v: any) => {
      if (typeof v !== 'string') return;
      const s = v.trim();
      if (!s) return;
      if (skipTextSet.has(s)) return; // 已被 LLM 消化
      if (arr.indexOf(s) === -1) arr.push(s);
    };
    const pushTextSegment = (arr: string[], v: any) => {
      if (typeof v !== 'string') return;
      const s = v.trim();
      if (!s) return;
      if (skipTextSet.has(s)) return;
      arr.push(s);
    };

    const directOnlyOutput = Boolean(d.rhDuckDecoded);
    if (!directOnlyOutput) {
      const list = Array.isArray(upstreamNodes) ? upstreamNodes : [];
      for (const n of list) {
        const ud: any = n?.data || {};
        const sid = (n as any)?.id || '';
        const handles = handleMap.get(sid) || new Set<string | null>([null]);

        // 显式素材集: 按内部顺序透传；跳过旧字段读取，避免素材集同步字段造成重复。
        if ((n as any)?.type === 'material-set' && Array.isArray(ud.materialSetItems)) {
          const buckets = collectMaterialSetBucketsFromData(ud);
          buckets.text.forEach((item) => pushTextSegment(out.texts, valueOfMaterialSetItem(item)));
          buckets.image.forEach((item) => pushUnique(out.images, item.url));
          buckets.video.forEach((item) => pushUnique(out.videos, item.url));
          buckets.audio.forEach((item) => pushUnique(out.audios, item.url));
          continue;
        }

      // === v1.2.9.0: 循环累积模式 —— 上游节点被 LoopNode 标记 __loopAccumulate 时,
      //             跳过该上游的 fresh 字段收集 (让本节点 direct*Urls / directOutputText 的累积值独占显示)。
      //             这样跨轮产物不会被生成节点「本轮覆盖」的 fresh 担换, 循环结束后标记被 LoopNode 清除, 恢复正常透传。
        if (ud.__loopAccumulate) continue;

      // 文本: textSegments/texts 数组优先, 避免文本分割节点再把 joined prompt 当成第 N+1 项
        if ((n as any)?.type !== 'image-v4' && !VIDEO_ONLY_OUTPUT_NODE_TYPES.has(String((n as any)?.type || ''))) {
          const textArrayFields = ['textSegments', 'segments', 'texts'];
          const textArrayField = textArrayFields.find((f) => Array.isArray(ud[f]) && ud[f].length > 0);
          if (textArrayField) {
            ud[textArrayField].forEach((item: any) => pushTextSegment(out.texts, item));
          } else {
            pushUniqueText(out.texts, ud.outputText);
            pushUniqueText(out.texts, ud.reply);
            pushUniqueText(out.texts, ud.prompt);
            pushUniqueText(out.texts, ud.text);
          }
        }

      // === v1.2.8.4: FramePair 双端口语义 ===
      // 节点同时具备 firstFrameUrl + lastFrameUrl 字段时按 sourceHandle 过滤,
      //   - 'first' 端口 → 只输出首帧
      //   - 'last'  端口 → 只输出尾帧
      //   - null/默认  → 同时输出两帧 (autoOutput / 手动接默认 handle 的兼容)
      // 跳过通用 imageUrl/imageUrls 分支, 避免历史残留字段把双图都捞过来。
        const isFramePair =
          Object.prototype.hasOwnProperty.call(ud, 'firstFrameUrl') &&
          Object.prototype.hasOwnProperty.call(ud, 'lastFrameUrl');
        if (isFramePair) {
          const wantFirst = handles.has('first') || (handles.has(null) && !handles.has('last'));
          const wantLast = handles.has('last') || (handles.has(null) && !handles.has('first'));
          if (wantFirst) pushUnique(out.images, ud.firstFrameUrl);
          if (wantLast) pushUnique(out.images, ud.lastFrameUrl);
          // 视频/音频 此节点不会有, 跳过
          continue;
        }

      // 图像 - 单
        if ((n as any)?.type === 'image-v4') {
          const imageValues = [
            ud.imageUrl,
            ...(Array.isArray(ud.imageUrls) ? ud.imageUrls : []),
            ...(Array.isArray(ud.urls) ? ud.urls : []),
            ...(Array.isArray(ud.generatedImages) ? ud.generatedImages : []),
          ];
          // Image V4 exposes its current canvas result as one image.  Even if
          // an upstream gateway returns duplicate URLs, its downstream output
          // must remain the single primary image shown on the node.
          const primaryImageUrl = typeof ud.imageUrl === 'string' && ud.imageUrl.trim()
            ? ud.imageUrl
            : dedupeImageResultUrls(imageValues)[0];
          pushUnique(out.images, primaryImageUrl);
          continue;
        }
        pushUnique(out.images, ud.imageUrl);
        // 图像 - 多
        const arrFields = ['imageUrls', 'urls', 'generatedImages'];
        for (const f of arrFields) {
          const v = ud[f];
          if (Array.isArray(v)) v.forEach((u) => pushUnique(out.images, u));
        }

      // 视频
        pushUnique(out.videos, ud.videoUrl);
        if (Array.isArray(ud.videoUrls)) {
          ud.videoUrls.forEach((u: any) => pushUnique(out.videos, u));
        }

      // === v1.2.9.14: Suno 双端口语义 (与 FramePair 同模式) ===
      // AudioNode (Suno) 同时具备 audioUrl + audioUrl_1 字段时按 sourceHandle 过滤,
      //   - 'audio-0' → 主轨、 'audio-1' → 副轨、 null/默认 → 两轨
      // 跳过下面的通用 audioUrl/audioUrl_1 分支，避免重复加入。
        const isSuno =
          Object.prototype.hasOwnProperty.call(ud, 'audioUrl') &&
          Object.prototype.hasOwnProperty.call(ud, 'audioUrl_1');
        if (isSuno) {
          const wantA0 = handles.has('audio-0') || (handles.has(null) && !handles.has('audio-1'));
          const wantA1 = handles.has('audio-1') || (handles.has(null) && !handles.has('audio-0'));
          if (wantA0) pushUnique(out.audios, ud.audioUrl);
          if (wantA1) pushUnique(out.audios, ud.audioUrl_1);
          continue;
        }

        // 音频 (audioUrl 主轨, audioUrl_1 副轨——AudioNode/SunoNode 双输出口)
        pushUnique(out.audios, ud.audioUrl);
        pushUnique(out.audios, ud.audioUrl_1);
      }
    }

    // 独立模式 (双击编辑生成的产物 OutputNode):
    //   节点本身携带 directImageUrl/directImageUrls, 未连任何上游也能独立展示。
    //   这些产物不会被 pickKind/pickIndex 过滤干预, 在下面独立补补。
    //   v1.5: 新增 directVideoUrl / directAudioUrl / outputText 以支持跨节点拖拽投放。
    if (typeof d.directImageUrl === 'string' && d.directImageUrl) {
      pushUnique(out.images, d.directImageUrl);
    }
    if (Array.isArray(d.directImageUrls)) {
      d.directImageUrls.forEach((u: any) => pushUnique(out.images, u));
    }
    if (typeof d.directVideoUrl === 'string' && d.directVideoUrl) {
      pushUnique(out.videos, d.directVideoUrl);
    }
    // v1.2.8.3: 多产物数组 (LoopNode 串联 / 并联跨轮累积)
    if (Array.isArray(d.directVideoUrls)) {
      d.directVideoUrls.forEach((u: any) => pushUnique(out.videos, u));
    }
    if (typeof d.directAudioUrl === 'string' && d.directAudioUrl) {
      pushUnique(out.audios, d.directAudioUrl);
    }
    if (Array.isArray(d.directAudioUrls)) {
      d.directAudioUrls.forEach((u: any) => pushUnique(out.audios, u));
    }
    // v1.2.8.5: 循环器跨轮累积的文本联接作为独立一项加入 (已含 —— 分隔符)
    if (typeof d.directOutputText === 'string' && d.directOutputText) {
      pushUniqueText(out.texts, d.directOutputText);
    }
    if (Array.isArray(d.directTextSegments)) {
      d.directTextSegments.forEach((t: any) => pushUniqueText(out.texts, t));
    }

    // 断开上游后保留最后一次输出素材：
    // OutputNode 会把收到的素材透传写入自身 data。没有上游连接时，
    // 从这些已保存字段兜底读取，避免节点恢复成空白/原始样子。
    const hasCollectedNow =
      out.texts.length > 0 ||
      out.images.length > 0 ||
      out.videos.length > 0 ||
      out.audios.length > 0;
    if (connections.length === 0 && !hasCollectedNow) {
      const before =
        out.texts.length + out.images.length + out.videos.length + out.audios.length;
      const textArrayFields = ['textSegments', 'segments'];
      const textArrayField = textArrayFields.find((f) => Array.isArray(d[f]) && d[f].length > 0);
      if (textArrayField) {
        d[textArrayField].forEach((item: any) => pushTextSegment(out.texts, item));
      } else {
        pushUniqueText(out.texts, d.outputText);
        pushUniqueText(out.texts, d.prompt);
        pushUniqueText(out.texts, d.text);
        pushUniqueText(out.texts, d.reply);
      }
      pushUnique(out.images, d.imageUrl);
      const imageArrayFields = ['imageUrls', 'urls', 'generatedImages'];
      for (const f of imageArrayFields) {
        const v = d[f];
        if (Array.isArray(v)) v.forEach((u: any) => pushUnique(out.images, u));
      }
      pushUnique(out.videos, d.videoUrl);
      if (Array.isArray(d.videoUrls)) {
        d.videoUrls.forEach((u: any) => pushUnique(out.videos, u));
      }
      pushUnique(out.audios, d.audioUrl);
      pushUnique(out.audios, d.audioUrl_1);
      if (Array.isArray(d.audioUrls)) {
        d.audioUrls.forEach((u: any) => pushUnique(out.audios, u));
      }
      const after =
        out.texts.length + out.images.length + out.videos.length + out.audios.length;
      usedDisconnectedSelfFallback = after > before;
    }

    // 兜底: 一些节点把视频/音频塞在 imageUrl, 通过扩展名识别再纠正
    out.images = out.images.filter((u) => {
      if (isVideoUrl(u)) {
        if (out.videos.indexOf(u) === -1) out.videos.push(u);
        return false;
      }
      if (isAudioUrl(u)) {
        if (out.audios.indexOf(u) === -1) out.audios.push(u);
        return false;
      }
      return true;
    });

    // === pickKind / pickIndex 过滤 ===
    // Canvas 自动创建多个 OutputNode 映射上游多项输出时,
    // 会在 data 里标记 pickKind ('image'/'video'/'audio') + pickIndex,
    // 则本节点只保留对应 kind 的第 pickIndex 项, 避免多图场景下
    // 所有 OutputNode 都重复显示全部输出。
    // 手动连连的 OutputNode 不带 pickKind => 保留原语义 (显示上游全部).
    //
    // v1.2.9.10: 累积模式短路 ——
    //   场景: LoopNode 跑完后下游 OutputNode 的 directImageUrls/directVideoUrls/directAudioUrls
    //         里累积了 N 张, 但 Canvas autoOutput 早在第一轮就把它升级为 pickKind='image', pickIndex=0,
    //         finally 清除 __loopAccumulate 后 collected.images 顺序变成 [fresh_lastRound, direct_r1, direct_r2 dedup],
    //         pickIndex=0 把全集砍成 [fresh_lastRound] → 用户只看到最后一轮 (典型 ImageNode/VideoNode/AudioNode 覆盖症状)。
    //   修复: 若 OutputNode 自身已有 direct*Urls / directOutputText 累积值 (>0 项),
    //         说明它是 LoopNode 累积模式的 OutputNode, 跳过 pickKind 切割, 全量展示 fresh+direct 去重结果。
    //         与 FramePair 行为对齐 (FramePair 走 autoOutput 专属路径不带 pickKind, 不受此 BUG 影响)。
    const hasAnyDirectAccumulated =
      (Array.isArray(d.directImageUrls) && d.directImageUrls.length > 0) ||
      (Array.isArray(d.directVideoUrls) && d.directVideoUrls.length > 0) ||
      (Array.isArray(d.directAudioUrls) && d.directAudioUrls.length > 0) ||
      (typeof d.directOutputText === 'string' && d.directOutputText.length > 0);
    const pickKind: string | undefined =
      hasAnyDirectAccumulated || usedDisconnectedSelfFallback ? undefined : d.pickKind;
    const pickIndex: number | undefined =
      typeof d.pickIndex === 'number' ? d.pickIndex : undefined;
    if (pickKind && typeof pickIndex === 'number') {
      if (pickKind === 'image') {
        out.images = out.images[pickIndex] ? [out.images[pickIndex]] : [];
        out.videos = [];
        out.audios = [];
        // 图像项模式下还保留文本 (提示词) 以便下游可读
      } else if (pickKind === 'video') {
        out.videos = out.videos[pickIndex] ? [out.videos[pickIndex]] : [];
        out.images = [];
        out.audios = [];
      } else if (pickKind === 'audio') {
        out.audios = out.audios[pickIndex] ? [out.audios[pickIndex]] : [];
        out.images = [];
        out.videos = [];
      }
    }

    out.videos = out.videos[0] ? [out.videos[0]] : [];
    return out;
  }, [upstreamNodes, upstreamSig, handleMap, connections.length, d.pickKind, d.pickIndex, d.directImageUrl, d.directImageUrls, d.directVideoUrl, d.directVideoUrls, d.directAudioUrl, d.directAudioUrls, d.directOutputText, d.directTextSegments, d.rhDuckDecoded, d.outputText, d.prompt, d.text, d.reply, d.imageUrl, d.imageUrls, d.urls, d.generatedImages, d.videoUrl, d.videoUrls, d.audioUrl, d.audioUrl_1, d.audioUrls, d.textSegments, d.segments]);

  // 文本编辑
  const overrideText: string = typeof d.outputText === 'string' ? d.outputText : '';
  const liveText = collected.texts.join('\n\n──────\n\n');
  const displayText = overrideText !== '' ? overrideText : liveText;
  const mediaPromptByUrl = useMemo(() => {
    const map = new Map<string, { prompt: string; negative: string }>();
    const clean = (value: any) => (typeof value === 'string' ? value.trim() : '');
    const readPrompt = (ud: any) => clean(ud?.lastPrompt) || clean(ud?.prompt) || clean(ud?.outputText) || clean(ud?.text) || clean(ud?.reply);
    const readNegative = (ud: any) => clean(ud?.negativePrompt) || clean(ud?.negative) || clean(ud?.providerParams?.negativePrompt) || clean(ud?.providerParams?.negative);
    const add = (value: any, prompt: string, negative: string) => {
      const url = clean(value);
      if (!url || map.has(url)) return;
      map.set(url, { prompt, negative });
    };
    const addArray = (values: any, prompt: string, negative: string) => {
      if (Array.isArray(values)) values.forEach((url) => add(url, prompt, negative));
    };

    const list = Array.isArray(upstreamNodes) ? upstreamNodes : [];
    for (const node of list) {
      const ud: any = (node as any)?.data || {};
      const prompt = readPrompt(ud);
      const negative = readNegative(ud);
      if (!prompt) continue;
      add(ud.imageUrl, prompt, negative);
      addArray(ud.imageUrls, prompt, negative);
      addArray(ud.urls, prompt, negative);
      addArray(ud.generatedImages, prompt, negative);
      add(ud.firstFrameUrl, prompt, negative);
      add(ud.lastFrameUrl, prompt, negative);
      add(ud.videoUrl, prompt, negative);
      addArray(ud.videoUrls, prompt, negative);
      add(ud.audioUrl, prompt, negative);
      add(ud.audioUrl_1, prompt, negative);
      addArray(ud.audioUrls, prompt, negative);
    }

    const ownPrompt = clean(d.lastPrompt) || clean(d.prompt) || clean(d.directOutputText) || displayText.trim();
    const ownNegative = readNegative(d);
    if (ownPrompt) {
      add(d.directImageUrl, ownPrompt, ownNegative);
      addArray(d.directImageUrls, ownPrompt, ownNegative);
      add(d.directVideoUrl, ownPrompt, ownNegative);
      addArray(d.directVideoUrls, ownPrompt, ownNegative);
      add(d.directAudioUrl, ownPrompt, ownNegative);
      addArray(d.directAudioUrls, ownPrompt, ownNegative);
    }
    return map;
  }, [d.directAudioUrl, d.directAudioUrls, d.directImageUrl, d.directImageUrls, d.directOutputText, d.directVideoUrl, d.directVideoUrls, d.lastPrompt, d.negative, d.negativePrompt, d.prompt, d.providerParams, displayText, upstreamNodes, upstreamSig]);

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const taRef = useRef<HTMLTextAreaElement>(null);

  const enterEdit = () => {
    setDraft(displayText);
    setEditing(true);
    setTimeout(() => taRef.current?.focus(), 30);
  };
  const saveEdit = () => {
    update({ outputText: draft });
    setEditing(false);
  };
  const cancelEdit = () => {
    setEditing(false);
  };
  const restoreLive = () => {
    update({ outputText: '' });
    setEditing(false);
  };

  const isEdited = overrideText !== '' && overrideText !== liveText;
  const HANDLE = PORT_COLOR.any;
  const modeTokens = (activeTemplate.modes[theme] || activeTemplate.modes.light || activeTemplate.modes.dark).tokens;
  const effectiveAccent = isRhDuckOutput ? '#ff345f' : modeTokens.accent;
  const effectiveHandle = isRhDuckOutput ? '#ff345f' : (modeTokens.portText || HANDLE);
  const nodeBg = modeTokens.nodeBg;
  const panelElevatedBg = modeTokens.panelBgElevated;
  const textMain = modeTokens.textMain;
  const textDim = modeTokens.textDim;
  const shadowPanel = modeTokens.shadowPanel;

  const total = collected.texts.length + collected.images.length + collected.videos.length + collected.audios.length;

  // === 双击图片 → 裁剪/宫格弹窗 ===
  // 仅针对 collected.images 中的单张图生效; 产物“不”修改本节点, 而是
  // 以 directImageUrl 独立模式创建 N 个新 OutputNode (沉淀在本节点的右下区),
  // 取 id 前缀 'output-auto-edit-' 以与源 output-auto-* 区分 (不受重排接管).
  const [editingUrl, setEditingUrl] = useState<string | null>(null);
  const [fullscreenUrl, setFullscreenUrl] = useState<string | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [videoPreviewTitle, setVideoPreviewTitle] = useState<string>('');
  const [videoCaptureError, setVideoCaptureError] = useState<string | null>(null);
  const [titleEditing, setTitleEditing] = useState(false);
  const [titleDraft, setTitleDraft] = useState(String(d.label || '输出素材'));
  useVideoTheaterMode(Boolean(videoPreviewUrl));
  const [compareState, setCompareState] = useState<{
    resultUrl: string;
    candidates: ImageCompareCandidate[];
  } | null>(null);

  const buildCompareCandidates = (resultUrl: string): ImageCompareCandidate[] => {
    const nodes = rf.getNodes();
    const edges = rf.getEdges();
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const seen = new Set<string>([resultUrl]);
    const out: ImageCompareCandidate[] = [];

    const push = (url: any, label: string, sourceNodeId?: string, sourceType?: string) => {
      if (typeof url !== 'string') return;
      const s = url.trim();
      if (!s || !isImageLikeUrl(s) || seen.has(s)) return;
      seen.add(s);
      out.push({ url: s, label, sourceNodeId, sourceType });
    };

    const directSourceIds = Array.from(new Set(connections.map((c) => c.source)));
    for (const sourceId of directSourceIds) {
      const sourceNode = nodeMap.get(sourceId);
      if (!sourceNode) continue;
      const sourceType = String(sourceNode.type || '');
      out.push(...extractInputCandidatesFromData(sourceNode.data, sourceId, sourceType, seen));

      const incoming = edges.filter((e) => e.target === sourceId);
      for (const edge of incoming as any[]) {
        const inputNode = nodeMap.get(edge.source);
        if (!inputNode) continue;
        const inputType = String(inputNode.type || '');
        const labelBase = NODE_INPUT_LABELS[inputType] || '上游输入图';
        const imgs = extractImagesFromData(inputNode.data, edge.sourceHandle ?? null);
        imgs.forEach((u, i) => {
          const label = inputType === 'frame-pair'
            ? (edge.sourceHandle === 'last' ? '尾帧' : edge.sourceHandle === 'first' ? '首帧' : `抽帧图 ${i + 1}`)
            : `${labelBase} ${i + 1}`;
          push(u, label, inputNode.id, inputType);
        });
        out.push(...extractInputCandidatesFromData(inputNode.data, inputNode.id, inputType, seen));
      }
    }

    collected.images.forEach((u, i) => {
      push(u, `当前输出 ${i + 1}`, id, 'output');
    });

    return out;
  };

  const openImageCompare = (resultUrl: string) => {
    setCompareState({
      resultUrl,
      candidates: buildCompareCandidates(resultUrl),
    });
  };

  const openVideoPreview = (url: string) => {
    setVideoPreviewUrl(url);
    setVideoPreviewTitle(url.split('/').pop() || '??');
  };

  useEffect(() => {
    if (!titleEditing) setTitleDraft(String(d.label || '输出素材'));
  }, [d.label, titleEditing]);

  const saveNodeTitle = () => {
    const next = titleDraft.trim();
    update({ label: next || '输出素材' });
    setTitleEditing(false);
  };

  const saveVideoFrameToCanvas = async (frame: CapturedVideoFrame) => {
    setVideoCaptureError(null);
    try {
      const blob = await fetch(frame.dataUrl).then((response) => response.blob());
      const form = new FormData();
      form.append('file', blob, frame.filename);
      const response = await fetch('/api/files/upload', { method: 'POST', body: form });
      const json = await response.json().catch(() => ({}));
      if (!response.ok || !json?.success || !json?.data?.url) {
        throw new Error(json?.error || `截帧上传失败 HTTP ${response.status}`);
      }
      const me = rf.getNode(id);
      const baseX = (me?.position?.x ?? 0) + ((me as any)?.measured?.width || (me as any)?.width || 320) + 80;
      const baseY = me?.position?.y ?? 0;
      const position = placeSingleNode(baseX, baseY, 'upload', rf.getNodes(), { source: `placement:video-frame:${id}` });
      const item: MediaItem = {
        kind: 'image',
        url: String(json.data.url),
        name: frame.filename,
        size: blob.size,
        mime: 'image/png',
      };
      rf.addNodes([{
        id: `upload-frame-${id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        type: 'upload',
        position,
        data: createUploadDataFromItem(item),
        selected: false,
      } as Node]);
    } catch (error: any) {
      setVideoCaptureError(error?.message || '截帧到画布失败');
    }
  };

  const splitOutputCollection = (kind: MediaKind, urls: string[]) => {
    if (!urls || urls.length <= 1) return;
    const me = rf.getNode(id);
    const myW = (me as any)?.measured?.width || (me as any)?.width || 320;
    const myH = (me as any)?.measured?.height || (me as any)?.height || 360;
    const baseX = (me?.position?.x ?? 0) + myW + 80;
    const baseY = me?.position?.y ?? 0;
    const ts = Date.now();
    const COLS = 3;
    const COL_W = 350;
    const ROW_H = Math.max(300, myH);
    const _sz = defaultSizeOf('output');
    const items: MediaItem[] = urls.map((url) => ({ kind, url }));
    const _desired: PlacementRect[] = items.map((_, i) => ({
      x: baseX + (i % COLS) * COL_W,
      y: baseY + Math.floor(i / COLS) * ROW_H,
      w: _sz.w,
      h: _sz.h,
    }));
    const _off = placeBatchNodes(_desired, rf.getNodes(), { source: `placement:split-output:${id}` });
    const newNodes: Node[] = items.map((item, i) => ({
      id: `output-split-${id}-${ts}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      type: 'output',
      position: {
        x: baseX + (i % COLS) * COL_W + _off.dx,
        y: baseY + Math.floor(i / COLS) * ROW_H + _off.dy,
      },
      data: createOutputDataFromItem(item),
      selected: false,
    } as Node));
    rf.addNodes(newNodes);
  };

  const handleProduce = (urls: string[], _meta: ImageEditProduceMeta) => {
    if (!urls || urls.length === 0) return;
    const me = rf.getNode(id);
    const myW = (me as any)?.measured?.width || (me as any)?.width || 320;
    const myH = (me as any)?.measured?.height || (me as any)?.height || 360;
    const baseX = (me?.position?.x ?? 0) + myW + 80;
    const baseY = me?.position?.y ?? 0;
    const COLS = 3;
    const COL_W = 350;
    const ROW_H = Math.max(360, myH); // 以本节点高度为下限避免重叠
    const ts = Date.now();
    // v1.2.10.5: 整组防重叠 —— 先算期望 3 列宫格, 再求公共偏移
    const _sz = defaultSizeOf('output');
    const _desired: PlacementRect[] = urls.map((_, i) => ({
      x: baseX + (i % COLS) * COL_W,
      y: baseY + Math.floor(i / COLS) * ROW_H,
      w: _sz.w, h: _sz.h,
    }));
    const _off = placeBatchNodes(_desired, rf.getNodes(), { source: `placement:produce:${id}` });
    const newNodes: Node[] = urls.map((u, i) => {
      const newId = `output-auto-edit-${id}-${ts}-${i}-${Math.random()
        .toString(36)
        .slice(2, 6)}`;
      return {
        id: newId,
        type: 'output',
        position: {
          x: baseX + (i % COLS) * COL_W + _off.dx,
          y: baseY + Math.floor(i / COLS) * ROW_H + _off.dy,
        },
        data: {
          directImageUrl: u,
          // 便于下游节点从 data 读取 (与现有 effect 透传不冲突)
          imageUrl: u,
        },
      } as Node;
    });
    rf.addNodes(newNodes);
  };

  // === 跨节点拖拽: source (从 collected.* 拖出) ===
  // 独立函数避开 hooks-in-loop 限制
  const startDrag = useDragMaterialStore((s) => s.start);
  const beginMaterialDrag = (e: React.MouseEvent, payload: MaterialPayload) => {
    if (e.button !== 0) return;
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    e.stopPropagation();
    startDrag(payload, e.clientX, e.clientY);
  };

  // === 跨节点拖拽: target (接收后以 direct* 独立模式补充, 不依赖上游) ===
  const handleDrop = (payload: MaterialPayload) => {
    if (payload.kind === 'image' && payload.url) {
      const cur: string[] = Array.isArray(d.directImageUrls) ? d.directImageUrls : [];
      if (!d.directImageUrl) {
        update({ directImageUrl: payload.url });
      } else if (cur.indexOf(payload.url) === -1) {
        update({ directImageUrls: [...cur, payload.url] });
      }
    } else if (payload.kind === 'video' && payload.url) {
      update({ directVideoUrl: payload.url });
    } else if (payload.kind === 'audio' && payload.url) {
      update({ directAudioUrl: payload.url });
    } else if (payload.kind === 'text' && typeof payload.text === 'string') {
      update({ outputText: payload.text });
    }
  };
  const { dropProps, isAccepting } = useMaterialDropTarget({
    id,
    accepts: ['image', 'video', 'audio', 'text'],
    onDrop: handleDrop,
  });

  // === v1.2.9.8: 彻底删除「OutputNode useEffect 自动累积 fresh」机制 (v1.2.9.2/4/7 抩废)
  //   原因: FramePair 等节点每轮多次 update + StrictMode 双调 + 二级链路 OutputNode → OutputNode
  //         + finally 清除 __loopAccumulate 后残留一次 fresh 被重复 push, 跨 useEffect / setNodes 的 race 无法仅由前端隔离。
  //   新机制: 累积完全由 LoopNode 在每轮 awaitNode 后调 functional setNodes 一次性写入 direct*Urls。
  //   OutputNode 仅保留: 上游 __loopAccumulate truthy 时 collected useMemo 跳过 fresh (避免中间闪烁干扰 OUT 展示)。

  // === 下游透传: 将 collected + displayText 写到自身 data 供下游节点读取 ===
  // 仅在生成的输出实际变化时调用 update, 避免 setNode 风暴.
  // 不踩 outputText (保留 「用户编辑覆盖」 语义), 文本透传到 prompt/text/reply.
  //
  // ⚡ 过滤规则 (需求 #3):
  //   - 若 collected 同时含有非文本素材 (图/视/音任一), 下游只需要非文本部分,
  //     清空 prompt/text/reply (避免下游生成节点误将上下文提示词一起当参考文本)
  //   - 若只有文本 (纯文本输出), 仍将文本透传到 prompt/text/reply
  useEffect(() => {
    const hasAnyCollected =
      collected.texts.length > 0 ||
      collected.images.length > 0 ||
      collected.videos.length > 0 ||
      collected.audios.length > 0 ||
      Boolean(displayText);
    if (connections.length === 0 && !hasAnyCollected) return;
    const hasNonText =
      collected.images.length > 0 ||
      collected.videos.length > 0 ||
      collected.audios.length > 0;
    const passText = hasNonText ? '' : (displayText || '');
    const primaryVideoUrl = collected.videos[0] || '';
    const next: any = {
      prompt: passText,
      text: passText,
      reply: passText,
      imageUrl: collected.images[0] || '',
      imageUrls: collected.images.slice(),
      urls: collected.images.slice(),
      videoUrl: primaryVideoUrl,
      videoUrls: primaryVideoUrl ? [primaryVideoUrl] : [],
      audioUrl: collected.audios[0] || '',
      audioUrl_1: collected.audios[1] || '', // 透传 Suno 双轨副轨避免串联丢失
      textSegments: hasNonText ? [] : collected.texts.slice(),
      segments: hasNonText ? [] : collected.texts.slice(),
    };
    const cur: any = {
      prompt: d.prompt || '',
      text: d.text || '',
      reply: d.reply || '',
      imageUrl: d.imageUrl || '',
      imageUrls: Array.isArray(d.imageUrls) ? d.imageUrls : [],
      urls: Array.isArray(d.urls) ? d.urls : [],
      videoUrl: d.videoUrl || '',
      videoUrls: Array.isArray(d.videoUrls) ? d.videoUrls : [],
      audioUrl: d.audioUrl || '',
      audioUrl_1: d.audioUrl_1 || '',
      textSegments: Array.isArray(d.textSegments) ? d.textSegments : [],
      segments: Array.isArray(d.segments) ? d.segments : [],
    };
    const changed =
      cur.prompt !== next.prompt ||
      cur.text !== next.text ||
      cur.reply !== next.reply ||
      cur.imageUrl !== next.imageUrl ||
      cur.videoUrl !== next.videoUrl ||
      cur.audioUrl !== next.audioUrl ||
      cur.audioUrl_1 !== next.audioUrl_1 ||
      JSON.stringify(cur.imageUrls) !== JSON.stringify(next.imageUrls) ||
      JSON.stringify(cur.urls) !== JSON.stringify(next.urls) ||
      JSON.stringify(cur.videoUrls) !== JSON.stringify(next.videoUrls) ||
      JSON.stringify(cur.textSegments) !== JSON.stringify(next.textSegments) ||
      JSON.stringify(cur.segments) !== JSON.stringify(next.segments);
    if (changed) update(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayText, collected, connections.length]);

  // 分开记录保存中的素材和收到成功回执的素材，让临时失败可以重试。
  const savedUrlsRef = useRef<Set<string>>(new Set());
  const savingUrlsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const urls = new Set([
      ...collected.images,
      ...collected.videos,
      ...collected.audios,
    ]);
    for (const url of urls) {
      if (savedUrlsRef.current.has(url) || savingUrlsRef.current.has(url)) continue;
      savingUrlsRef.current.add(url);
      void (async () => {
        let result = await saveAssetToDisk(url);
        for (const delay of [500, 2000]) {
          if (result.ok || !result.retryable) break;
          await new Promise((resolve) => window.setTimeout(resolve, delay));
          result = await saveAssetToDisk(url);
        }
        if (result.ok) savedUrlsRef.current.add(url);
        else logBus.warn(`素材自动保存失败（${fileNameFromUrl(url)}）：${result.error || '未知错误'}`, '输出素材');
      })().finally(() => savingUrlsRef.current.delete(url));
    }
  }, [collected]);

  // === 选中节点上方浮动「Edit」按钮 ===
  // 仅当节点被选中且至少存在一张图像时出现，等价于双击图像触发
  // ImageEditModal（裁剪 / 宫格切分），多图时编辑第一张。
  const canEditImage = selected && collected.images.length > 0;
  const onClickEditTopBtn = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (collected.images.length > 0) setEditingUrl(collected.images[0]);
  };

  // 单张图像或单个视频按原始比例决定节点尺寸，混合素材使用默认卡片。
  const isSingleImageOutput = collected.images.length === 1
    && collected.videos.length === 0
    && collected.audios.length === 0
    && collected.texts.length === 0;
  // Video outputs can carry a stale poster/image field from older nodes. Treat
  // a single video with no audio/text as the LibTV video card even in that case.
  const isVideoOnlyOutput = collected.videos.length === 1
    && collected.audios.length === 0
    && collected.texts.length === 0;
  const cardSize = useMediaCardSize(
    d,
    isSingleImageOutput ? collected.images[0] : undefined,
    update,
    isVideoOnlyOutput ? videoSizes[collected.videos[0]] : undefined,
    isVideoOnlyOutput,
  );

  const videoPreview = videoPreviewUrl && typeof document !== 'undefined' && createPortal(
    <div
      className="nodrag nopan fixed inset-0 z-[20000] flex flex-col bg-black/92 text-white"
      data-canvas-floating-ui="fullscreen-video-viewer"
      role="dialog"
      aria-modal="true"
      aria-label="全屏播放视频"
      onMouseDown={(event) => event.stopPropagation()}
      onClick={() => setVideoPreviewUrl(null)}
    >
      <div className="flex h-12 flex-none items-center gap-2 border-b border-white/10 bg-black/55 px-3 backdrop-blur-sm" onClick={(event) => event.stopPropagation()}>
        <div className="min-w-0 flex-1 truncate text-sm font-semibold" title={videoPreviewTitle}>{videoPreviewTitle}</div>
        <a
          href={videoPreviewUrl}
          target="_blank"
          rel="noopener noreferrer"
          download
          className="t8-btn h-9 px-3 text-xs"
          title="下载视频"
        >
          下载
        </a>
        <button type="button" className="t8-btn t8-mini-icon-button h-9 w-9 p-0" title="关闭" aria-label="关闭" onClick={() => setVideoPreviewUrl(null)}>
          <X size={17} />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center bg-[radial-gradient(circle_at_center,rgba(255,255,255,.08),transparent_42%)] p-4" onClick={(event) => event.stopPropagation()}>
        <video
          src={videoPreviewUrl}
          data-video-theater-player
          controls
          autoPlay
          playsInline
          preload="auto"
          className="max-h-full max-w-full rounded-lg bg-black shadow-2xl"
        />
      </div>
    </div>,
    document.body,
  );

  if (isVideoOnlyOutput) {
    const outputVideoUrl = collected.videos[0];
    return (
      <div
        {...dropProps}
        data-rh-duck-output={isRhDuckOutput ? 'true' : undefined}
        className="relative overflow-visible"
        style={{ ...cardSize, color: textMain }}
      >
        <div className="t8-libtv-node-title cursor-grab active:cursor-grabbing">
          <MonitorPlay size={13} className="shrink-0" />
          {titleEditing ? (
            <input
              autoFocus
              value={titleDraft}
              onChange={(event) => setTitleDraft(event.target.value)}
              onBlur={saveNodeTitle}
              onKeyDown={(event) => {
                if (event.key === 'Enter') saveNodeTitle();
                if (event.key === 'Escape') {
                  setTitleDraft(String(d.label || '输出素材'));
                  setTitleEditing(false);
                }
              }}
              className="h-[18px] min-w-0 flex-1 rounded bg-black/70 px-1.5 text-[12px] text-white outline-none ring-1 ring-white/20"
            />
          ) : (
            <button
              type="button"
              className="min-w-0 truncate text-left text-[#919191] hover:text-white"
              onDoubleClick={(event) => {
                event.stopPropagation();
                setTitleDraft(String(d.label || '输出素材'));
                setTitleEditing(true);
              }}
              title="双击编辑标题"
            >
              {String(d.label || '输出素材')}
            </button>
          )}
        </div>
        <div
          className="t8-libtv-node-card t8-output-media-card relative overflow-visible"
          style={{ ...cardSize, background: '#000', color: textMain, border: 'none', overflow: 'hidden' }}
        >
          <Handle type="target" position={Position.Left} style={{ background: effectiveHandle, border: 0 }} />
          <Handle type="source" position={Position.Right} style={{ background: effectiveHandle, border: 0 }} />
          <LoopingVideo
            key={outputVideoUrl}
            ref={(el) => setVideoRef(outputVideoUrl, el)}
            src={outputVideoUrl}
            controls
            loadMetadataOnVisible
            onLoadedMetadata={(event) => rememberVideoSize(outputVideoUrl, event.currentTarget)}
            onResize={(event) => rememberVideoSize(outputVideoUrl, event.currentTarget)}
            showPausedFrame
            className="t8-output-video-player h-full w-full rounded-[inherit] object-contain"
            style={{ background: '#000' }}
            title={fileNameFromUrl(outputVideoUrl)}
            data-drag-source
            data-drag-kind="video"
            data-drag-url={outputVideoUrl}
            data-drag-preview={outputVideoUrl}
            data-drag-node-id={id}
            data-resource-title={outputVideoUrl.split('/').pop()}
            onMouseDown={(event) => beginMaterialDrag(event, { kind: 'video', url: outputVideoUrl, sourceNodeId: id, previewUrl: outputVideoUrl })}
          />
          <div
            aria-hidden="true"
            className="pointer-events-auto absolute inset-x-0 top-0 bottom-20 z-[3] cursor-grab active:cursor-grabbing"
          />
          <div className="nodrag nopan absolute bottom-2 right-2 z-20 flex items-center gap-1">
            <VideoFrameCaptureButton
              videoUrl={outputVideoUrl}
              getCurrentVideo={() => videoRefs.current[outputVideoUrl] || null}
              fallbackToFirstFrame
              isDark={isDark}
              showLabel={false}
              buttonClassName="nodrag nopan inline-flex h-7 w-7 items-center justify-center rounded text-white/90 drop-shadow-[0_1px_3px_rgba(0,0,0,.95)] hover:bg-black/35"
              onCaptured={(frame) => saveVideoFrameToCanvas(frame)}
              onError={setVideoCaptureError}
            />
            <a href={outputVideoUrl} target="_blank" rel="noopener noreferrer" download className="inline-flex h-7 w-7 items-center justify-center rounded text-white/90 drop-shadow-[0_1px_3px_rgba(0,0,0,.95)] hover:bg-black/35" title="下载"><Download size={12} /></a>
            <button type="button" className="inline-flex h-7 w-7 items-center justify-center rounded text-white/90 drop-shadow-[0_1px_3px_rgba(0,0,0,.95)] hover:bg-black/35" onClick={(event) => { event.stopPropagation(); openVideoPreview(outputVideoUrl); }} title="全屏播放"><Maximize2 size={12} /></button>
          </div>
          {videoCaptureError && <div className="pointer-events-none absolute left-2 top-2 z-30 max-w-[calc(100%-1rem)] rounded bg-red-500/80 px-2 py-1 text-[10px] text-white">{videoCaptureError}</div>}
        </div>
        {videoPreview}
      </div>
    );
  }

  return (
    <div
      data-rh-duck-output={isRhDuckOutput ? 'true' : undefined}
      className="t8-output-node relative overflow-visible"
      style={{ ...cardSize, color: textMain }}
      {...dropProps}
    >
      {/* 选中时浮动「Edit」按钮 — 仅图像类型可用，与双击预览图等价 */}
      {canEditImage && (
        <button
          type="button"
          className="nodrag nopan"
          onClick={onClickEditTopBtn}
          onMouseDown={(e) => e.stopPropagation()}
          title="编辑图像（裁剪 / 宫格切分），等同双击预览图"
          style={{
            position: 'absolute',
            top: -34,
            right: 0,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            padding: '4px 10px',
            height: 26,
            background: panelElevatedBg,
            color: effectiveAccent,
            border: `1px solid ${effectiveAccent}66`,
            borderRadius: 6,
            boxShadow: shadowPanel,
            cursor: 'pointer',
            fontSize: 12,
            fontWeight: 600,
            zIndex: 30,
          }}
        >
          <Edit3 size={12} />
          <span>Edit</span>
        </button>
      )}
      {/* target handle (左侧) - 上游任意类型可连入 */}
      <Handle
        type="target"
        position={Position.Left}
        className="!border-0"
        style={{
          background: effectiveHandle,
          width: 12,
          height: 12,
          minWidth: 12,
          minHeight: 12,
          top: '50%',
          left: -6,
          transform: 'translateY(-50%)',
          zIndex: 12,
          pointerEvents: 'all',
        }}
        title="文本 / 图像 / 视频 / 音频 任意类型可连入"
      />
      {/* source handle (右侧) - 作为中继节点可继续向下游透传 (any) */}
      <Handle
        type="source"
        position={Position.Right}
        className="!border-0"
        style={{
          background: effectiveHandle,
          width: 12,
          height: 12,
          minWidth: 12,
          minHeight: 12,
          top: '50%',
          right: -6,
          transform: 'translateY(-50%)',
          zIndex: 12,
          pointerEvents: 'all',
        }}
        title="透传 文本 / 图像 / 视频 / 音频 到下游"
      />

      <div className="t8-libtv-node-title">
        <MonitorPlay size={13} className="shrink-0" />
        {titleEditing ? (
          <input
            autoFocus
            value={titleDraft}
            onChange={(event) => setTitleDraft(event.target.value)}
            onBlur={saveNodeTitle}
            onKeyDown={(event) => {
              if (event.key === 'Enter') saveNodeTitle();
              if (event.key === 'Escape') {
                setTitleDraft(String(d.label || '输出素材'));
                setTitleEditing(false);
              }
            }}
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            className="h-[18px] min-w-0 flex-1 rounded bg-black/70 px-1.5 text-[12px] text-white outline-none ring-1 ring-white/20"
          />
        ) : (
          <button
            type="button"
            className="min-w-0 truncate text-left"
            onDoubleClick={(event) => {
              event.stopPropagation();
              setTitleDraft(String(d.label || '输出素材'));
              setTitleEditing(true);
            }}
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            title="双击编辑标题"
          >
            {String(d.label || '输出素材')}
          </button>
        )}
        {total > 0 && <span className="shrink-0" style={{ color: textDim }}>· {total} 项</span>}
      </div>

      <div
        data-rh-duck-output-frame={isRhDuckOutput ? 'true' : undefined}
        className={`t8-libtv-node-card relative flex flex-col ${isSingleImageOutput ? 't8-output-media-card' : ''}`}
        style={{
          ...cardSize,
          background: isSingleImageOutput ? '#000' : nodeBg,
          color: textMain,
          overflow: isSingleImageOutput ? 'hidden' : 'auto',
          border: isSingleImageOutput ? 'none' : undefined,
          borderColor: isAccepting ? effectiveAccent : undefined,
          boxShadow: isAccepting ? `0 0 0 3px ${effectiveAccent}40` : undefined,
        }}
      >

      {/* body */}
      {/* flex 纵向布局, 让文本区可以 flex-1 撑满剩余空间 */}
      <div
        className={`${isSingleImageOutput ? 'p-0 gap-0' : 'p-2.5 gap-3'} flex flex-col flex-1 min-h-0`}
        onMouseDown={(e) => {
          if (!(e.target instanceof Element) || !e.target.closest('[data-output-image-actions]')) e.stopPropagation();
        }}
      >
        {total === 0 && (
          <div
            className={`rounded flex items-center justify-center text-[11px] py-3 px-2 text-center flex-1 min-h-0 ${
              isDark ? 'text-white/40' : 'text-zinc-400'
            }`}
          >
            {upstreamHasLoop
              ? '循环器不输出素材 · 请在「循环器 → EXEC 节点 → OutputNode」链路中查看累积结果'
              : '连入上游 文本 / 图像 / 视频 / 音频 节点'}
          </div>
        )}

        {/* 文本区 */}
        {(collected.texts.length > 0 || isEdited) && (
          <div className="space-y-1 flex-1 min-h-0 flex flex-col">
            <div className={`flex items-center gap-1.5 text-[10px] ${isDark ? 'text-white/50' : 'text-zinc-500'}`}>
              <TypeIcon size={11} />
              <span className="flex-1">文本{isEdited ? ' · 已编辑' : ''}</span>
              {!editing && (
                <button
                  onClick={enterEdit}
                  className={`p-0.5 rounded ${isDark ? 'hover:bg-white/10' : 'hover:bg-black/10'}`}
                  title="双击文本或点此编辑"
                >
                  <Pencil size={10} />
                </button>
              )}
              {isEdited && !editing && (
                <button
                  onClick={restoreLive}
                  className={`text-[10px] px-1 rounded ${isDark ? 'hover:bg-white/10 text-white/60' : 'hover:bg-black/10 text-zinc-600'}`}
                  title="恢复为上游 live 文本"
                >
                  恢复
                </button>
              )}
            </div>
            {!editing ? (
              <div
                onDoubleClick={enterEdit}
                onWheelCapture={(e) => e.stopPropagation()}
                className={`nowheel whitespace-pre-wrap break-words text-[12px] leading-relaxed rounded px-2 py-1.5 cursor-text ${
                  isDark ? 'bg-white/5 text-white/85' : 'bg-black/5 text-zinc-800'
                }`}
                style={{ flex: 1, minHeight: 0, overflow: 'auto' }}
                title="双击编辑"
              >
                {displayText || <span className="opacity-50">(空)</span>}
              </div>
            ) : (
              <div className="space-y-1 flex-1 min-h-0 flex flex-col">
                <textarea
                  ref={taRef}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  spellCheck={false}
                  className={`w-full rounded px-2 py-1.5 text-[12px] outline-none nodrag nowheel ${
                    isDark
                      ? 'bg-black/40 text-white border border-teal-400/40'
                      : 'bg-white text-zinc-900 border border-teal-500/50'
                  }`}
                  style={{ flex: 1, minHeight: '80px', resize: 'none' }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') cancelEdit();
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) saveEdit();
                  }}
                />
                <div className="flex gap-1.5 justify-end">
                  <button
                    onClick={cancelEdit}
                    className={`text-[10px] px-2 py-0.5 rounded ${
                      isDark ? 'bg-white/5 hover:bg-white/10 text-white/70' : 'bg-black/5 hover:bg-black/10 text-zinc-700'
                    }`}
                  >
                    取消
                  </button>
                  <button
                    onClick={saveEdit}
                    className="t8-output-primary-action text-[10px] px-2 py-0.5 rounded flex items-center gap-1"
                    style={{ background: effectiveAccent }}
                  >
                    <Check size={10} /> 保存
                  </button>
                </div>
                <div className={`text-[10px] ${isDark ? 'text-white/30' : 'text-zinc-400'}`}>
                  Ctrl+Enter 保存 / Esc 取消
                </div>
              </div>
            )}
          </div>
        )}

        {/* 图像区 */}
        {collected.images.length > 0 && (
          <div className={`t8-output-media-content group/output-images ${isSingleImageOutput ? 'relative h-full' : 'space-y-1'}`}>
            <div className={`flex items-center gap-1.5 text-[10px] ${isSingleImageOutput ? 'absolute left-2 top-2 z-10 rounded bg-black/55 px-2 py-1 text-white' : isDark ? 'text-white/50' : 'text-zinc-500'}`}>
              <ImageIcon size={11} />
              <span className="flex-1">图像 ({collected.images.length})</span>
              <CollectionSplitButton
                count={collected.images.length}
                kindLabel="图像"
                onSplit={() => splitOutputCollection('image', collected.images)}
                className="opacity-100 transition sm:opacity-0 sm:group-hover/output-images:opacity-100 sm:focus-within:opacity-100"
              />
            </div>
            {/* 单张：全宽大图预览；多张：3 列网格（一行最多 3 张，超过自动换行） */}
            <div
              className={
                isSingleImageOutput
                  ? 'h-full'
                  : collected.images.length >= 2
                  ? 'grid grid-cols-3 gap-1.5'
                  : 'space-y-1'
              }
            >
              {collected.images.map((u, i) => (
                <div key={i} data-output-image-actions className={`t8-output-media-image relative group group/output-image-card ${isSingleImageOutput ? 'h-full' : 'space-y-0.5'}`}>
                  <div className={`t8-output-image-preview relative ${isSingleImageOutput ? 'h-full' : ''}`}>
                    <SmartImage
                      src={u}
                      draggable={false}
                      alt={`图像 ${i + 1}`}
                      className={`w-full block cursor-zoom-in ${isSingleImageOutput ? 'h-full rounded-none' : 'h-auto rounded'}`}
                      thumbSize={collected.images.length >= 2 ? 360 : 720}
                      style={{
                        background: '#000',
                        objectFit: isSingleImageOutput ? 'cover' : 'contain',
                        maxHeight: isSingleImageOutput ? 'none' : (collected.images.length >= 2 ? 140 : 480),
                      }}
                      data-drag-source
                      data-drag-kind="image"
                      data-drag-url={u}
                      data-drag-preview={u}
                      data-drag-node-id={id}
                      data-resource-title={u.split('/').pop()}
                      data-prompt-template-kind="image"
                      data-prompt-template-category="image-reference-edit"
                      data-prompt-template-prompt={mediaPromptByUrl.get(u)?.prompt || displayText}
                      data-prompt-template-negative={mediaPromptByUrl.get(u)?.negative || ''}
                      onMouseDown={(e) =>
                        beginMaterialDrag(e, { kind: 'image', url: u, sourceNodeId: id, previewUrl: u })
                      }
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        setEditingUrl(u);
                      }}
                      title="双击编辑 (裁剪 / 宫格切分) · Ctrl+拖拽可送到其他节点"                  />
                  <button
                    type="button"
                    className="nodrag nopan t8-btn t8-mini-icon-button absolute right-1.5 top-1.5 z-10 h-7 w-7 p-0 opacity-100 shadow-md transition sm:opacity-0 sm:group-hover/output-image-card:opacity-100 sm:focus:opacity-100"
                    title="全屏查看"
                    aria-label="全屏查看"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setFullscreenUrl(u);
                    }}
                  >
                    <Maximize2 size={13} />
                  </button>
                  <button
                    type="button"
                    className="nodrag nopan t8-btn t8-mini-icon-button t8-image-compare-button absolute right-1.5 top-10 z-10 h-7 w-7 p-0 opacity-100 shadow-md transition sm:opacity-0 sm:group-hover/output-image-card:opacity-100 sm:focus:opacity-100"
                      title="对比输入图与结果图"
                      aria-label="对比输入图与结果图"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        openImageCompare(u);
                      }}
                    >
                      <GitCompare size={13} />
                    </button>
                    <ImageHoverPreview
                      src={u}
                      alt={`图像 ${i + 1}`}
                      buttonClassName="absolute right-1.5 top-[4.5rem] z-10 h-7 w-7 p-0 opacity-0 shadow-md transition group-hover/output-image-card:opacity-100 focus:opacity-100"
                    />
                  </div>
                  <div className={`t8-output-image-download-bar nodrag nopan flex items-center gap-1 text-[10px] text-[var(--t8-text-muted)] ${isSingleImageOutput ? 'absolute inset-x-0 bottom-0 z-20 bg-[var(--t8-bg-panel)] px-2 py-1' : ''}`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className="truncate flex-1" title={u}>{u.split('/').pop()}</span>
                    <a
                      href={u}
                      rel="noopener noreferrer"
                      download={fileNameFromUrl(u)}
                      target="_blank"
                      title="下载原始图像"
                      aria-label="下载原始图像"
                      className="t8-btn gap-0.5 px-1.5 py-0.5"
                    >
                      <Download size={10} /> 下载
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 视频区 */}
        {collected.videos.length > 0 && (
          <div className="group/output-videos space-y-1">
            <div className={`flex items-center gap-1.5 text-[10px] ${isDark ? 'text-white/50' : 'text-zinc-500'}`}>
              <VideoIcon size={11} />
              <span className="flex-1">视频 ({collected.videos.length})</span>
              <CollectionSplitButton
                count={collected.videos.length}
                kindLabel="视频"
                onSplit={() => splitOutputCollection('video', collected.videos)}
                className="opacity-100 transition sm:opacity-0 sm:group-hover/output-videos:opacity-100 sm:focus-within:opacity-100"
              />
            </div>
            {collected.videos.map((u) => (
              <div key={u} className="space-y-0.5">
                <div
                  className="group/output-video-card relative mx-auto"
                  style={{ maxWidth: videoSizes[u] ? 480 * videoSizes[u].width / videoSizes[u].height : undefined }}
                >
                  <LoopingVideo
                    ref={(el) => setVideoRef(u, el)}
                    src={u}
                    controls
                    loadMetadataOnVisible
                    onLoadedMetadata={(event) => rememberVideoSize(u, event.currentTarget)}
                    onResize={(event) => rememberVideoSize(u, event.currentTarget)}
                    className="w-full h-auto rounded block"
                    style={{
                      aspectRatio: videoSizes[u] ? `${videoSizes[u].width} / ${videoSizes[u].height}` : '16 / 9',
                      objectFit: 'contain',
                      maxHeight: 480,
                    }}
                    data-drag-source
                    data-drag-kind="video"
                    data-drag-url={u}
                    data-drag-preview={u}
                    data-drag-node-id={id}
                    data-resource-title={u.split('/').pop()}
                    data-prompt-template-kind="video"
                    data-prompt-template-category="video-image-to-video"
                    data-prompt-template-prompt={mediaPromptByUrl.get(u)?.prompt || displayText}
                    data-prompt-template-negative={mediaPromptByUrl.get(u)?.negative || ''}
                    onMouseDown={(e) =>
                      beginMaterialDrag(e, { kind: 'video', url: u, sourceNodeId: id, previewUrl: u })
                    }
                  />
                  <button
                    type="button"
                    className="nodrag nopan t8-btn t8-mini-icon-button absolute right-1.5 top-1.5 z-10 h-7 w-7 p-0 opacity-100 shadow-md transition sm:opacity-0 sm:group-hover/output-video-card:opacity-100 sm:focus:opacity-100"
                    title="全屏播放"
                    aria-label="全屏播放"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      openVideoPreview(u);
                    }}
                  >
                    <Maximize2 size={13} />
                  </button>
                </div>
                <div className={`flex items-center gap-1 text-[10px] ${isDark ? 'text-white/40' : 'text-zinc-400'}`}>
                  <span className="truncate flex-1" title={u}>{u.split('/').pop()}</span>
                  <VideoFrameCaptureButton
                    videoUrl={u}
                    getCurrentVideo={() => videoRefs.current[u] || null}
                    isDark={isDark}
                  />
                  <a
                    href={u}
                    target="_blank"
                    rel="noopener noreferrer"
                    download
                    className={`flex items-center gap-0.5 px-1.5 py-0.5 rounded ${
                      isDark ? 'hover:bg-white/10 text-white/60' : 'hover:bg-black/10 text-zinc-600'
                    }`}
                  >
                    <Download size={10} /> 下载
                  </a>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 音频区 */}
        {collected.audios.length > 0 && (
          <div className="group/output-audios space-y-1">
            <div className={`flex items-center gap-1.5 text-[10px] ${isDark ? 'text-white/50' : 'text-zinc-500'}`}>
              <Music size={11} />
              <span className="flex-1">音频 ({collected.audios.length})</span>
              <CollectionSplitButton
                count={collected.audios.length}
                kindLabel="音频"
                onSplit={() => splitOutputCollection('audio', collected.audios)}
                className="opacity-100 transition sm:opacity-0 sm:group-hover/output-audios:opacity-100 sm:focus-within:opacity-100"
              />
            </div>
            {collected.audios.map((u, i) => (
              <div key={i} className="space-y-0.5">
                <audio
                  src={u}
                  controls
                  className="w-full"
                  data-drag-source
                  data-drag-kind="audio"
                  data-drag-url={u}
                  data-drag-node-id={id}
                  data-resource-title={u.split('/').pop()}
                  data-prompt-template-kind="video"
                  data-prompt-template-category="video-music-audio"
                  data-prompt-template-prompt={mediaPromptByUrl.get(u)?.prompt || displayText}
                  data-prompt-template-negative={mediaPromptByUrl.get(u)?.negative || ''}
                  onMouseDown={(e) =>
                    beginMaterialDrag(e, { kind: 'audio', url: u, sourceNodeId: id })
                  }
                />
                <div className={`flex items-center gap-1 text-[10px] ${isDark ? 'text-white/40' : 'text-zinc-400'}`}>
                  <span className="truncate flex-1" title={u}>{u.split('/').pop()}</span>
                  <a
                    href={u}
                    target="_blank"
                    rel="noopener noreferrer"
                    download
                    className={`flex items-center gap-0.5 px-1.5 py-0.5 rounded ${
                      isDark ? 'hover:bg-white/10 text-white/60' : 'hover:bg-black/10 text-zinc-600'
                    }`}
                  >
                    <Download size={10} /> 下载
                  </a>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      </div>
      {editingUrl && (
        <ImageEditModal
          srcUrl={editingUrl}
          onClose={() => setEditingUrl(null)}
          onProduce={handleProduce}
        />
      )}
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
      {videoPreview}
    </div>
  );
};

export default memo(OutputNode);
