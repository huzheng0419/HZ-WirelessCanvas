import { memo, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { Handle, Position, useReactFlow, type Node, type Edge, type NodeProps } from '@xyflow/react';
import {
  AlertCircle,
  Edit3,
  FileImage,
  FileVideo,
  Music,
  RotateCcw,
  Trash2,
  Upload as UploadIcon,
  X,
} from 'lucide-react';
import { useUpdateNodeData } from './useUpdateNodeData';
import { useThemeStore } from '../../stores/theme';
import { useHiddenFeatureStore, isRhDuckUploadEnabled } from '../../stores/hiddenFeatures';
import { PORT_COLOR } from '../../config/portTypes';
import { useRunTrigger } from '../../hooks/useRunTrigger';
import { useDragMaterialStore, type MaterialPayload } from '../../stores/dragMaterial';
import ImageEditModal, { type ImageEditProduceMeta } from './ImageEditModal';
import ResizableCorners from './ResizableCorners';
import CollectionSplitButton from '../CollectionSplitButton';
import ImageHoverPreview from '../ImageHoverPreview';
import LoopingVideo from '../LoopingVideo';
import SmartImage from '../SmartImage';
import VideoFrameCaptureButton from '../VideoFrameCaptureButton';
import { decodeDuckFiles, type DuckDecodeFileItem } from '../../services/api';
import { resolveThemeTemplate } from '../../theme/defaultTemplates';
import {
  createOutputDataFromItems,
  createUploadDataFromItem,
  createUploadDataFromItems,
  formatMediaSize,
  getMediaItemsFromData,
  sameMediaUrls,
  type MediaItem,
  type MediaKind,
} from '../../utils/mediaCollection';
import { placeSingleNode, placeBatchNodes, defaultSizeOf, type Rect as PlacementRect } from '../../utils/nodePlacement';
import { isStandardizedCanvasNodeType } from '../../config/nodeSize';
import { useMediaCardSize } from './useMediaCardSize';

/**
 * UploadNode - 閫氱敤涓婁紶绱犳潗鑺傜偣
 *
 * 璁捐(v2 閲嶆瀯: 鍗犻櫎浜?鍏堥€夌被鍨?姝ラ):
 *   1. 鑺傜偣鍒涘缓鍚庨粯璁ゅ氨鏄?鐐瑰嚮/鎷栨嫿涓婁紶"鐘舵€? accept = image/video/audio 涓夊悎涓€
 *   2. 閫変腑/鎷栧叆鏂囦欢 鈫?鎸?MIME 鑷姩璇嗗埆 kind (鍥惧儚/瑙嗛/闊抽)
 *   3. 涓婁紶瀹屾垚:淇濆瓨 url 鍒板搴斿瓧娈?imageUrl / videoUrl / audioUrl)
 *      鍚屾椂鎸夌被鍨嬮€夋嫨姝ｇ‘鐨勭鍙ｉ鑹? *   4. Handle 棰滆壊闅?uploadType 鍙樺寲(image=榛?video=绮?audio=绱?;
 *      鏈笂浼犳椂 Handle 涓轰腑鎬?any 鑹? *   5. 宸蹭笂浼犲悗鍙充笂瑙掑彲閲嶇疆/鎹㈡枃浠? *
 * 涓庝笅娓歌仈鍔?
 *   - 涓婃父 nothing(鏃?target Handle)
 *   - 杈撳嚭 鈫?閫氳繃 data.imageUrl/videoUrl/audioUrl 鏆撮湶缁欎笅娓? */
type UploadKind = MediaKind;

const KIND_META: Record<
  UploadKind,
  {
    label: string;
    accept: string;
    icon: typeof FileImage;
    color: string;
    dataField: 'imageUrl' | 'videoUrl' | 'audioUrl';
    port: 'image' | 'video' | 'audio';
  }
> = {
  image: {
    label: '图像',
    accept: 'image/*',
    icon: FileImage,
    color: PORT_COLOR.image,
    dataField: 'imageUrl',
    port: 'image',
  },
  video: {
    label: '视频',
    accept: 'video/*',
    icon: FileVideo,
    color: PORT_COLOR.video,
    dataField: 'videoUrl',
    port: 'video',
  },
  audio: {
    label: '音频',
    accept: 'audio/*',
    icon: Music,
    color: PORT_COLOR.audio,
    dataField: 'audioUrl',
    port: 'audio',
  },
};

/** 閫氳繃鏂囦欢 MIME 鎺ㄦ柇涓婁紶绫诲瀷(鏀寔鎷栨嫿鏃惰嚜鍔ㄩ€夊畾绫诲瀷) */
function inferKindFromFile(file: File): UploadKind | null {
  const m = file.type;
  if (!m) return null;
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  return null;
}

const UploadNode = ({ id, data, selected }: NodeProps) => {
  const update = useUpdateNodeData(id);
  const { theme, templateId, customTemplates } = useThemeStore();
  const isDark = theme === 'dark';
  const activeTemplate = useMemo(
    () => resolveThemeTemplate(templateId, customTemplates),
    [templateId, customTemplates],
  );
  const isRhDomVisual =
    typeof document !== 'undefined' && document.documentElement.dataset.themeVisual === 'rh';
  const isRhVisual = activeTemplate.visuals?.style === 'rh' || isRhDomVisual;
  const rhDuckUploadIds = useHiddenFeatureStore((s) => s.rhDuckUploadIds);
  const clearRhDuckUpload = useHiddenFeatureStore((s) => s.clearRhDuckUpload);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const replaceImageInputRef = useRef<HTMLInputElement>(null);
  const replaceImageIndexRef = useRef(0);
  const videoRefs = useRef<Record<string, HTMLVideoElement | null>>({});
  const rf = useReactFlow();

  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [activeVideoUrl, setActiveVideoUrl] = useState('');
  // 鍥惧儚缂栬緫寮圭獥 src URL锛堜笌 OutputNode 鍙屽嚮閫昏緫淇濇寔涓€鑷达級
  const [editingUrl, setEditingUrl] = useState<string | null>(null);
  const [titleEditing, setTitleEditing] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');

  const d = data as any;
  const uploadType: UploadKind | null = d?.uploadType ?? null;
  const meta = uploadType ? KIND_META[uploadType] : null;
  const mediaItems = uploadType ? getMediaItemsFromData(d, uploadType) : [];
  const hasMultipleItems = mediaItems.length > 1;
  const url: string | undefined = mediaItems[0]?.url;
  const rhDuckMode = Boolean(
    isRhVisual &&
      uploadType === 'image' &&
      mediaItems.length > 0 &&
      isRhDuckUploadEnabled(rhDuckUploadIds, id),
  );

  // 鑺傜偣鏈湴灏哄 state: 榛樿 (260, 楂樺害鐢卞唴瀹规拺寮€ 鈥斺€婁笂浼犲悗鍥?瑙嗛浼氭拺楂?root)
  // 鎷栬鍚庣敱 ResizableCorners onResize 鍚屾鍏蜂綋 px (淇濊瘉 measured 鍑嗙‘ + keepAspectRatio 鐢熸晥 + handleBounds 鍑嗙‘)
  const [size, setSize] = useState<{ w: number; h?: number }>({ w: 260 });

  // === 杩愯鎬荤嚎: 鐐瑰嚮 RUN 鍚庢牴鎹凡涓婁紶绱犳潗鐢熸垚涓嬫父 OutputNode ===
  // 璁捐瑕佺偣:
  //   1. 鍙湁 url 宸插氨缁墠浼氬垱寤? 鏈笂浼犱細鎶ラ敊
  //   2. 闃查噸澶? 妫€鏌ユ槸鍚﹀凡瀛樺湪 source=id, target.type='output' 涓?data.directXxxUrl=褰撳墠 url 鐨勪笅娓?  //      鑻ュ凡瀛樺湪鍒欎粎鎻愮ず涓嶉噸澶嶅垱寤?  //   3. 鍒涘缓鍚庤妭鐐?id 浠?'output-auto-up-' 寮€澶? 閬垮紑 'output-auto-' 缃戞牸閲嶆帓鎺ョ
  const handleRun = async () => {
    setError(null);
    if (!uploadType || !meta || mediaItems.length === 0) {
      const msg = '请先上传素材';
      setError(msg);
      throw new Error(msg);
    }
    const edges = rf.getEdges();
    const nodes = rf.getNodes();

    const toDecodedMediaItem = (source: MediaItem, decoded?: DuckDecodeFileItem): MediaItem | null => {
      if (!decoded?.decoded || !decoded.url) return null;
      if (decoded.kind !== 'image' && decoded.kind !== 'video' && decoded.kind !== 'audio') return null;
      return {
        kind: decoded.kind,
        url: decoded.url,
        name: decoded.filename || source.name,
        size: decoded.size,
        mime: decoded.mime || source.mime,
      };
    };

    let outputGroups: Array<{ kind: MediaKind; items: MediaItem[] }> = [{ kind: uploadType, items: mediaItems }];
    let outputFromRhDuckDecode = false;
    if (rhDuckMode && uploadType === 'image') {
      try {
        const decoded = await decodeDuckFiles(mediaItems.map((item) => item.url));
        if (decoded.decodedCount > 0) {
          const decodedBySource = new Map(decoded.items.map((item) => [item.sourceUrl, item]));
          const grouped = new Map<MediaKind, MediaItem[]>();
          const push = (item: MediaItem) => {
            const list = grouped.get(item.kind) || [];
            list.push(item);
            grouped.set(item.kind, list);
          };
          mediaItems.forEach((item) => {
            const decodedItem = toDecodedMediaItem(item, decodedBySource.get(item.url));
            if (decodedItem) push(decodedItem);
          });
          const decodedGroups = Array.from(grouped.entries()).map(([kind, items]) => ({ kind, items }));
          if (decodedGroups.length > 0) {
            outputGroups = decodedGroups;
            outputFromRhDuckDecode = true;
          }
        }
      } catch (e) {
        console.warn('[UploadNode] RH duck decode failed, fallback to normal upload output', e);
      }
    }

    const groupsToCreate = outputGroups.filter(({ kind, items }) => {
      if (items.length === 0) return false;
      return !edges.some((e) => {
        if (e.source !== id) return false;
        const t = nodes.find((n) => n.id === e.target);
        if (!t || t.type !== 'output') return false;
        const td = (t.data as any) || {};
        return sameMediaUrls(getMediaItemsFromData(td, kind), items);
      });
    });
    if (groupsToCreate.length === 0) return;

    const me = rf.getNode(id);
    const myW = (me as any)?.measured?.width || (me as any)?.width || 320;
    const baseX = (me?.position?.x ?? 0) + myW + 80;
    const baseY = me?.position?.y ?? 0;
    const ts = Date.now();
    const _sz = defaultSizeOf('output');
    const _singlePos = groupsToCreate.length === 1
      ? placeSingleNode(baseX, baseY, 'output', nodes, { source: `placement:upload-auto:${id}` })
      : null;
    const _desired: PlacementRect[] = groupsToCreate.map((_, i) => ({
      x: _singlePos?.x ?? baseX,
      y: _singlePos?.y ?? baseY + i * Math.max(280, _sz.h + 40),
      w: _sz.w,
      h: _sz.h,
    }));
    const _off = groupsToCreate.length === 1
      ? { dx: 0, dy: 0 }
      : placeBatchNodes(_desired, nodes, { source: `placement:upload-auto:${id}` });
    const newNodes: Node[] = groupsToCreate.map(({ kind, items }, i) => {
      const newId = `output-auto-up-${id}-${ts}-${kind}-${i}-${Math.random().toString(36).slice(2, 6)}`;
      return {
        id: newId,
        type: 'output',
        position: {
          x: _desired[i].x + _off.dx,
          y: _desired[i].y + _off.dy,
        },
        data: {
          ...createOutputDataFromItems(kind, items),
          ...(outputFromRhDuckDecode ? { rhDuckDecoded: true, rhDuckSourceNodeId: id } : {}),
        },
        selected: false,
      } as Node;
    });
    const newEdges: Edge[] = newNodes.map((node) => ({
      id: `e-auto-up-${node.id}`,
      source: id,
      target: node.id,
      type: 'deletable',
      ...(outputFromRhDuckDecode
        ? { className: 'rh-duck-edge', data: { rhDuckEdge: true } }
        : {}),
    } as Edge));
    rf.addNodes(newNodes);
    rf.setEdges((eds) => [...eds, ...newEdges]);
  };

  // 鎺ュ叆杩愯鎬荤嚎, 渚?NodeActionBar / 鎵归噺杩愯 璋冭捣
  useRunTrigger(id, handleRun);

  // === 璺ㄨ妭鐐规嫋鎷? source (浠庡凡涓婁紶缂╃暐鍥?Ctrl+鎷栧嚭) ===
  const startDrag = useDragMaterialStore((s) => s.start);
  const beginMaterialDrag = (e: React.MouseEvent, payload: MaterialPayload) => {
    if (e.button !== 0) return;
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    e.stopPropagation();
    startDrag(payload, e.clientX, e.clientY);
  };

  /** 閲嶇疆:娓呯┖鎵€鏈夊瓧娈?鍥炲埌榛樿鎷栨嫿涓婁紶鐘舵€?*/
  const handleReset = () => {
    clearRhDuckUpload(id);
    update({
      uploadType: null,
      imageUrl: undefined,
      imageUrls: undefined,
      videoUrl: undefined,
      videoUrls: undefined,
      audioUrl: undefined,
      audioUrls: undefined,
      fileName: '',
      fileNames: [],
      fileSize: 0,
      fileSizes: [],
      mime: '',
      mimes: [],
    });
    setError(null);
  };

  const uploadSingleFile = async (file: File, kind: UploadKind): Promise<MediaItem> => {
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch('/api/files/upload', { method: 'POST', body: fd });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `上传失败 HTTP ${res.status}`);
    }
    const json = await res.json();
    if (!json.success || !json.data?.url) {
      throw new Error(json.error || '上传失败：未返回 URL');
    }
    return {
      kind,
      url: json.data.url,
      name: file.name,
      size: file.size,
      mime: file.type,
    };
  };

  /** 鐪熸鎵ц涓婁紶(鍦ㄥ凡纭畾 kind 鍚?; 鍚岀被鍨嬪鏂囦欢浼氳拷鍔犲埌褰撳墠鍚堥泦 */
  const uploadFiles = async (files: File[], kind: UploadKind, skipped = 0) => {
    if (files.length === 0) return;
    setError(null);
    setUploading(true);
    try {
      const uploaded: MediaItem[] = [];
      for (const file of files) {
        uploaded.push(await uploadSingleFile(file, kind));
      }
      const base = uploadType === kind ? mediaItems : [];
      update(createUploadDataFromItems(kind, [...base, ...uploaded]));
      if (skipped > 0) {
        setError(`已上传 ${uploaded.length} 个 ${KIND_META[kind].label}，跳过 ${skipped} 个非同类型文件`);
      }
    } catch (e: any) {
      setError(e?.message || '上传失败');
    } finally {
      setUploading(false);
    }
  };

  const prepareFiles = (rawFiles: File[]) => {
    const files = rawFiles.filter(Boolean);
    if (files.length === 0) return;
    const inferred = uploadType ?? files.map(inferKindFromFile).find(Boolean) ?? null;
    if (!inferred) {
      setError('无法识别文件类型，请选择图像 / 视频 / 音频');
      return;
    }
    const accepted = files.filter((file) => inferKindFromFile(file) === inferred);
    const skipped = files.length - accepted.length;
    if (accepted.length === 0) {
      const km = KIND_META[inferred];
      setError(`文件类型不匹配，期望 ${km.label}`);
      return;
    }
    void uploadFiles(accepted, inferred, skipped);
  };

  /** 鏂囦欢閫夋嫨:鑷姩鎸?MIME 鎺ㄦ柇 kind 鍚庝笂浼?*/
  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = ''; // 鍏佽閲嶅閫夊悓涓€鏂囦欢
    prepareFiles(files);
  };

  /** 鎷栨嫿涓婁紶:鑻?kind 鏈€夊垯鎸夋枃浠?MIME 鑷姩鎺ㄦ柇 */
  const handleReplaceImageChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = Array.from(e.target.files || []).find((item) => inferKindFromFile(item) === 'image');
    e.target.value = '';
    if (!file || uploadType !== 'image') {
      setError('请选择图像文件');
      return;
    }
    const replaceIndex = Math.max(0, Math.min(replaceImageIndexRef.current, mediaItems.length - 1));
    setError(null);
    setUploading(true);
    try {
      const uploaded = await uploadSingleFile(file, 'image');
      const nextItems = mediaItems.map((item, index) => (index === replaceIndex ? uploaded : item));
      update(createUploadDataFromItems('image', nextItems));
    } catch (err: any) {
      setError(err?.message || '替换图像失败');
    } finally {
      setUploading(false);
    }
  };

  const triggerReplaceImage = (index: number, e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    replaceImageIndexRef.current = index;
    replaceImageInputRef.current?.click();
  };

  const removeImageAtIndex = (index: number, e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (uploadType !== 'image') return;
    const nextItems = mediaItems.filter((_, itemIndex) => itemIndex !== index);
    if (nextItems.length === 0) {
      handleReset();
      return;
    }
    update(createUploadDataFromItems('image', nextItems));
    setError(null);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    prepareFiles(Array.from(e.dataTransfer?.files || []));
  };

  const triggerPick = () => fileInputRef.current?.click();

  // === 鍙屽嚮 / 涓婃柟銆孍dit銆?鈫?鍚姩鍥惧儚缂栬緫寮圭獥锛堜粎 image 绫诲瀷鐢熸晥锛?===
  // 閫昏緫瀵归綈 OutputNode锛氱紪杈戜骇鐗╀互鐙珛 OutputNode 澶栨寕鍒板彸渚э紝
  const canEditImage = !!url && uploadType === 'image';
  const openEdit = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (canEditImage && url) setEditingUrl(url);
  };
  const handleProduce = (urls: string[], _meta: ImageEditProduceMeta) => {
    if (!urls || urls.length === 0) return;
    const me = rf.getNode(id);
    const myW = (me as any)?.measured?.width || (me as any)?.width || 260;
    const myH = (me as any)?.measured?.height || (me as any)?.height || 360;
    const baseX = (me?.position?.x ?? 0) + myW + 80;
    const baseY = me?.position?.y ?? 0;
    const COLS = 3;
    const COL_W = 350;
    const ROW_H = Math.max(360, myH);
    const ts = Date.now();
    // v1.2.10.5: 鏁寸粍闃查噸鍙?鈥斺€?鍏堢畻 3 鍒楀鏍? 鍐嶆眰鍏叡鍋忕Щ
    const _sz = defaultSizeOf('output');
    const _desired: PlacementRect[] = urls.map((_, i) => ({
      x: baseX + (i % COLS) * COL_W,
      y: baseY + Math.floor(i / COLS) * ROW_H,
      w: _sz.w, h: _sz.h,
    }));
    const _off = placeBatchNodes(_desired, rf.getNodes(), { source: `placement:upload-produce:${id}` });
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
          imageUrl: u,
        },
      } as Node;
    });
    rf.addNodes(newNodes);
  };

  const splitUploadCollection = () => {
    if (!uploadType || mediaItems.length <= 1) return;
    const me = rf.getNode(id);
    const myW = (me as any)?.measured?.width || (me as any)?.width || 260;
    const myH = (me as any)?.measured?.height || (me as any)?.height || 240;
    const baseX = (me?.position?.x ?? 0) + myW + 80;
    const baseY = me?.position?.y ?? 0;
    const ts = Date.now();
    const _sz = defaultSizeOf('upload');
    const COLS = 3;
    const COL_W = _sz.w + 40;
    const ROW_H = Math.max(_sz.h, myH) + 40;
    const _desired: PlacementRect[] = mediaItems.map((_, i) => ({
      x: baseX + (i % COLS) * COL_W,
      y: baseY + Math.floor(i / COLS) * ROW_H,
      w: _sz.w,
      h: _sz.h,
    }));
    const _off = placeBatchNodes(_desired, rf.getNodes(), { source: `placement:split-upload:${id}` });
    const newNodes: Node[] = mediaItems.map((item, i) => ({
      id: `upload-split-${id}-${ts}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      type: 'upload',
      position: {
        x: baseX + (i % COLS) * COL_W + _off.dx,
        y: baseY + Math.floor(i / COLS) * ROW_H + _off.dy,
      },
      data: createUploadDataFromItem(item),
      selected: false,
    } as Node));
    rf.addNodes(newNodes);
  };

  // ==================== 娓叉煋 ====================
  const handleColor = meta?.color || PORT_COLOR.any;
  const effectiveHandleColor = rhDuckMode ? '#ff345f' : handleColor;
  const defaultTitle = meta ? `上传${meta.label}` : '上传素材';
  const primaryFileName = mediaItems[0] && (
    (typeof d.fileName === 'string' && d.fileName) || mediaItems[0].name
  );
  const automaticTitle = primaryFileName || defaultTitle;
  const customTitle = typeof d.label === 'string' ? d.label.trim() : '';
  const title = customTitle && customTitle !== '上传素材' && customTitle !== defaultTitle
    ? customTitle
    : automaticTitle;
  const totalSize = mediaItems.reduce((sum, item) => sum + (item.size || 0), 0);

  const saveTitle = () => {
    const nextTitle = titleDraft.trim();
    if (nextTitle !== title) {
      update({ label: nextTitle === automaticTitle ? '' : nextTitle });
    }
    setTitleEditing(false);
  };

  // 单张图像按原始比例决定节点尺寸；多图/视频/音频使用默认 16:9 卡片。
  const cardSize = useMediaCardSize(d, uploadType === 'image' && mediaItems.length === 1 ? url : undefined, update);
  // 卡片为横向 16:9，列数按宽高比加权，让每格尽量接近方形。
  const imageGridColumns = Math.max(1, Math.min(mediaItems.length, Math.ceil(Math.sqrt((mediaItems.length * 16) / 9))));
  const imageGridRows = Math.max(1, Math.ceil(mediaItems.length / imageGridColumns));

  // LibTV media nodes use a fixed 16:9 card with the title floating above it.
  // Keep the upload interactions, but render the same visual contract so an
  // uploaded image does not switch back to the legacy tall canvas card.
  if (isStandardizedCanvasNodeType('upload')) {
    return (
      <div
        data-upload-node-id={id}
        data-rh-duck-mode={rhDuckMode ? 'true' : undefined}
        className="relative overflow-visible"
        style={cardSize}
      >
        <div className="t8-libtv-node-title nodrag nopan">
          {meta ? <meta.icon size={13} className="shrink-0" /> : <UploadIcon size={13} className="shrink-0" />}
          {titleEditing ? (
            <input autoFocus value={titleDraft} onChange={(event) => setTitleDraft(event.target.value)} onBlur={saveTitle} onKeyDown={(event) => { if (event.key === 'Enter') saveTitle(); if (event.key === 'Escape') setTitleEditing(false); }} onMouseDown={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()} className="h-[18px] w-[180px] rounded bg-black/70 px-1.5 text-[12px] text-white outline-none ring-1 ring-white/20" />
          ) : (
            <button
              type="button"
              className="truncate text-left"
              title={title}
              onDoubleClick={(event) => {
                event.stopPropagation();
                setTitleDraft(title);
                setTitleEditing(true);
              }}
              onMouseDown={(event) => event.stopPropagation()}
              onPointerDown={(event) => event.stopPropagation()}
            >
              {title}
            </button>
          )}
        </div>

        <div
          className="t8-libtv-node-card relative"
          style={{ ...cardSize, background: 'var(--t8-bg-node, #000)' }}
          onClick={() => {
            if (!mediaItems.length) triggerPick();
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept={meta ? meta.accept : 'image/*,video/*,audio/*'}
            multiple
            className="hidden"
            onChange={handleFileChange}
          />
          <input ref={replaceImageInputRef} type="file" accept="image/*" className="hidden" onChange={handleReplaceImageChange} />

          <Handle
            type="source"
            position={Position.Right}
            className="!border-0"
            style={{ background: effectiveHandleColor, width: 10, height: 10 }}
            title={meta ? `输出 ${meta.label}` : '请先选择类型'}
          />

          {mediaItems.length === 0 ? (
            <div
              className="flex h-full w-full flex-col items-center justify-center gap-2 rounded-[inherit] px-4 text-center"
              style={dragActive ? { boxShadow: `inset 0 0 0 2px ${effectiveHandleColor}` } : undefined}
            >
              <UploadIcon size={22} style={{ color: effectiveHandleColor }} />
              <span className="text-[12px] font-semibold" style={{ color: 'var(--t8-text-main, #f7f7f7)' }}>
                {uploading ? '上传中…' : dragActive ? '松开以上传' : '点击或拖拽上传'}
              </span>
              <span className="text-[10px]" style={{ color: 'var(--t8-text-muted, #919191)' }}>图像 / 视频 / 音频</span>
            </div>
          ) : (
            <>
              {uploadType === 'image' && (
                <div
                  className={`grid h-full w-full gap-1 overflow-hidden rounded-[inherit] ${mediaItems.length > 1 ? 'p-1' : ''}`}
                  style={{
                    gridTemplateColumns: `repeat(${imageGridColumns}, minmax(0, 1fr))`,
                    gridTemplateRows: `repeat(${imageGridRows}, minmax(0, 1fr))`,
                    background: 'var(--t8-bg-node, #000)',
                  }}
                >
                  {mediaItems.map((item, i) => (
                    <div key={`${item.url}-${i}`} className="group/upload-image relative min-h-0 min-w-0 [container-type:size]">
                      <SmartImage
                        src={item.url}
                        alt={item.name || `图像 ${i + 1}`}
                        className="h-full w-full cursor-zoom-in object-contain"
                        thumbSize={720}
                        draggable={false}
                        data-drag-source
                        data-drag-kind="image"
                        data-drag-url={item.url}
                        data-drag-preview={item.url}
                        data-drag-node-id={id}
                        data-resource-title={item.name}
                        onMouseDown={(e) => beginMaterialDrag(e, { kind: 'image', url: item.url, sourceNodeId: id, previewUrl: item.url })}
                        onDoubleClick={(e) => { e.stopPropagation(); setEditingUrl(item.url); }}
                        title={`${hasMultipleItems && item.name ? `${item.name}\n` : ''}双击编辑（裁剪 / 宫格切分），Ctrl+拖拽可发送到其他节点`}
                        onLoad={(event) => {
                          const { naturalWidth, naturalHeight, parentElement } = event.currentTarget;
                          if (naturalWidth > 0 && naturalHeight > 0) {
                            parentElement?.style.setProperty('--upload-image-ratio', String(naturalWidth / naturalHeight));
                          }
                        }}
                      />
                      {hasMultipleItems && (
                        <span className="t8-upload-image-filename pointer-events-none absolute z-[1] truncate rounded bg-black/75 px-1.5 py-0.5 text-[11px] leading-tight text-white">
                          {item.name}
                        </span>
                      )}
                      <ImageHoverPreview
                        src={item.url}
                        alt={item.name || `图像 ${i + 1}`}
                        buttonClassName="absolute right-1 top-1 z-10 h-6 w-6 p-0 opacity-0 shadow-md transition group-hover/upload-image:opacity-100 focus:opacity-100"
                      />
                      <button type="button" onClick={(e) => triggerReplaceImage(i, e)} onMouseDown={(e) => e.stopPropagation()} title="替换这张图像" className="nodrag nopan absolute right-1 top-8 z-10 h-6 w-6 rounded bg-black/65 p-0 text-white opacity-0 transition group-hover/upload-image:opacity-100 focus:opacity-100">
                        <RotateCcw size={12} className="mx-auto" />
                      </button>
                      <button type="button" onClick={(e) => removeImageAtIndex(i, e)} onMouseDown={(e) => e.stopPropagation()} title="删除这张图像" className="nodrag nopan absolute right-1 top-[60px] z-10 h-6 w-6 rounded bg-black/65 p-0 text-white opacity-0 transition group-hover/upload-image:opacity-100 focus:opacity-100">
                        <Trash2 size={12} className="mx-auto" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {uploadType === 'video' && (
                <div className={hasMultipleItems ? 'nowheel grid h-full grid-cols-2 content-start gap-2 overflow-y-auto p-2 pb-10' : 'h-full'}>
                  {mediaItems.map((item, i) => (
                    <div key={`${item.url}-${i}`} className={hasMultipleItems ? 'min-w-0 overflow-hidden rounded bg-black/20' : 'h-full'}>
                      {hasMultipleItems && (
                        <div className="truncate px-2 py-1 text-[11px] text-[var(--t8-text-main)]" title={item.name}>
                          {item.name}
                        </div>
                      )}
                      <LoopingVideo
                        ref={(el) => { videoRefs.current[item.url] = el; }}
                        src={item.url}
                        lazy={hasMultipleItems}
                        crossOrigin="anonymous"
                        controls
                        className={`${hasMultipleItems ? 'aspect-video [&_.t8-looping-video-label]:hidden' : 'h-full rounded-[inherit]'} w-full object-contain`}
                        data-drag-source
                        data-drag-kind="video"
                        data-drag-url={item.url}
                        data-drag-preview={item.url}
                        data-drag-node-id={id}
                        data-resource-title={item.name}
                        onMouseEnter={() => setActiveVideoUrl(item.url)}
                        onPlay={() => setActiveVideoUrl(item.url)}
                        onMouseDown={(e) => beginMaterialDrag(e, { kind: 'video', url: item.url, sourceNodeId: id, previewUrl: item.url })}
                      />
                    </div>
                  ))}
                  {!hasMultipleItems && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-auto absolute inset-x-0 top-0 bottom-20 z-[3] cursor-grab active:cursor-grabbing"
                    />
                  )}
                </div>
              )}
              {uploadType === 'audio' && (
                <div className="absolute inset-0 flex min-h-0 w-full flex-col gap-2 overflow-y-auto p-3 pb-12" style={{ color: 'var(--t8-text-main, #f7f7f7)' }}>
                  {mediaItems.map((item, i) => (
                    <div key={`${item.url}-${i}`} className="flex min-w-0 flex-col gap-1 rounded-lg bg-black/20 p-2">
                      <div className="flex items-center gap-1.5 text-[10px] text-white/70">
                        <Music size={13} style={{ color: effectiveHandleColor }} />
                        <span className="min-w-0 flex-1 truncate" title={item.name}>{item.name || `音频 ${i + 1}`}</span>
                      </div>
                      <audio
                        src={item.url}
                        controls
                        className="w-full"
                        data-drag-source
                        data-drag-kind="audio"
                        data-drag-url={item.url}
                        data-drag-node-id={id}
                        data-resource-title={item.name}
                        onMouseDown={(e) => beginMaterialDrag(e, { kind: 'audio', url: item.url, sourceNodeId: id })}
                      />
                    </div>
                  ))}
                </div>
              )}
              <div className="nodrag nopan absolute bottom-1 right-1 z-20 flex items-center gap-0.5">
                {uploadType === 'image' && <button type="button" onClick={(e) => triggerReplaceImage(0, e)} title="替换图像" className="rounded p-1 text-white/80 hover:bg-white/15"><RotateCcw size={11} /></button>}
                {meta && <CollectionSplitButton count={mediaItems.length} kindLabel={meta.label} onSplit={splitUploadCollection} />}
                <button type="button" onClick={(e) => { e.stopPropagation(); triggerPick(); }} title="继续添加同类型文件" className="rounded p-1 text-white/80 hover:bg-white/15"><UploadIcon size={11} /></button>
                <button type="button" onClick={(e) => { e.stopPropagation(); handleReset(); }} title="清空文件" className="rounded p-1 text-white/80 hover:bg-red-500/25"><X size={11} /></button>
              </div>
            </>
          )}

          {error && <div className="pointer-events-none absolute inset-x-2 top-2 z-30 flex items-start gap-1 rounded bg-red-500/80 px-2 py-1 text-[10px] text-white"><AlertCircle size={11} className="mt-0.5 shrink-0" /><span className="min-w-0 break-all">{error}</span></div>}
        </div>

        {selected && canEditImage && <button type="button" className="nodrag nopan absolute -top-9 right-0 z-30 rounded border border-[var(--t8-border-strong)] bg-[var(--t8-bg-panel)] px-2 py-1 text-[11px] text-[var(--t8-text-main)] shadow-lg" onClick={openEdit} onMouseDown={(e) => e.stopPropagation()}><Edit3 size={11} className="mr-1 inline" />编辑</button>}
        {editingUrl && <ImageEditModal srcUrl={editingUrl} onClose={() => setEditingUrl(null)} onProduce={handleProduce} />}
      </div>
    );
  }

  return (
    <div
      data-upload-node-id={id}
      data-rh-duck-mode={rhDuckMode ? 'true' : undefined}
      className="relative rounded-xl border-2 transition-colors flex flex-col"
      style={{
        background: isDark ? 'rgba(20,20,22,.92)' : 'rgba(255,255,255,.96)',
        backdropFilter: 'blur(8px)',
        borderColor: selected || rhDuckMode ? effectiveHandleColor : isDark ? 'rgba(255,255,255,.15)' : 'rgba(0,0,0,.1)',
        width: size.w,
        height: size.h, // undefined 鈫?auto, 涓婁紶鍚庤鍥?瑙嗛鑷劧鎾戦珮; 鎷栬鍚庡叿浣?px
        minWidth: 220,
        // 涓嶈 overflow 閬垮厤瑁佹帀 ResizableCorners 鐨?4 瑙?handle (涓績鐐瑰湪鑺傜偣杈圭紭涓?
      }}
    >
      {/* 鍥涜鑷敱缂╂斁 (浠呴€変腑鏃跺嚭鐜? 鈥?涓婚鑹茶窡闅忎笂浼犵被鍨嬬殑绔彛鑹? keepAspectRatio=false 鍏佽瀹藉害鍜岄珮搴︾嫭绔嬭皟鏁?*/}
      <ResizableCorners
        selected={selected}
        minWidth={220}
        minHeight={180}
        accent={effectiveHandleColor}
        keepAspectRatio={false}
        onResize={(_e, p) => setSize({ w: p.width, h: p.height })}
      />
      {/* 閫変腑鏃舵诞鍔ㄣ€孍dit銆嶆寜閽?鈥?浠呭浘鍍忕被鍨嬪彲鐢紝涓庡弻鍑婚瑙堝浘绛変环 */}
      {selected && canEditImage && (
        <button
          type="button"
          className="nodrag nopan"
          onClick={openEdit}
          onMouseDown={(e) => e.stopPropagation()}
          title="编辑图像"
          style={{
            position: 'absolute',
            top: -34,
            left: 0,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            padding: '4px 10px',
            height: 26,
            background: isDark ? 'rgba(28,28,32,0.92)' : 'rgba(255,255,255,0.95)',
            color: effectiveHandleColor,
            border: `1px solid ${effectiveHandleColor}66`,
            borderRadius: 6,
            boxShadow: isDark
              ? '0 6px 24px rgba(0,0,0,0.4)'
              : '0 6px 24px rgba(0,0,0,0.12)',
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
      {/* 浠呮湁 source handle(涓婁紶鑺傜偣涓嶆帴鏀惰緭鍏? */}
      <Handle
        type="source"
        position={Position.Right}
        className="!border-0"
        style={{ background: effectiveHandleColor, width: 10, height: 10 }}
        title={meta ? `输出 ${meta.label}` : '请先选择类型'}
      />

      {/* 澶撮儴 */}
      <div
        className={`flex items-center gap-2 px-3 py-2 border-b ${
          isDark ? 'border-white/10' : 'border-black/10'
        }`}
      >
        <div
          className="w-6 h-6 rounded flex items-center justify-center"
          style={{
            background: effectiveHandleColor + '33',
            color: effectiveHandleColor,
            boxShadow: `inset 0 0 0 1px ${effectiveHandleColor}66`,
          }}
        >
          {meta ? <meta.icon size={13} /> : <UploadIcon size={13} />}
        </div>
        <div className={`min-w-0 flex-1 truncate text-sm font-semibold ${isDark ? 'text-white' : 'text-zinc-900'}`} title={title}>
          {title}
        </div>
        {meta && (
          <button
            onClick={handleReset}
            title="重置类型"
            className={`p-1 rounded ${
              isDark ? 'hover:bg-white/10 text-white/60' : 'hover:bg-black/10 text-zinc-600'
            }`}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <RotateCcw size={11} />
          </button>
        )}
      </div>

      {/* body 楂樺害閫昏緫: root 榛樿 height=auto 鏃?body 涔?auto 璺熼殢鍐呭 (鍥?瑙嗛) 鑷劧楂?
          root 鎷栬鍚庢湁鍏蜂綋 px 鏃? body flex-1 鎾戞弧鍓╀綑 + min-h-0 鍏佽鍐呭 overflow */}
      <div className={`p-2.5 space-y-2 ${size.h ? 'flex-1 min-h-0 overflow-auto' : ''}`} onMouseDown={(e) => e.stopPropagation()}>
        {/* 闅愯棌鐨勬枃浠惰緭鍏? accept 涓夊悎涓€, 涓婁紶鍚庤嚜鍔ㄦ寜 MIME 璇嗗埆 kind */}
        <input
          ref={fileInputRef}
          type="file"
          accept={meta ? meta.accept : 'image/*,video/*,audio/*'}
          multiple
          className="hidden"
          onChange={handleFileChange}
        />

        {/* 鏈笂浼犵姸鎬? 涓€涓ぇ鐐瑰嚮/鎷栨嫿鍖哄煙, 鑷姩璇嗗埆绫诲瀷 */}
        <input
          ref={replaceImageInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={handleReplaceImageChange}
        />

        {mediaItems.length === 0 && (
          <div
            onClick={triggerPick}
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            className={`cursor-pointer rounded border-2 border-dashed flex flex-col items-center justify-center text-[11px] transition-colors py-6 px-3 ${
              dragActive
                ? 'bg-white/10'
                : isDark
                  ? 'border-white/15 hover:border-white/30 text-white/60'
                  : 'border-black/15 hover:border-black/30 text-zinc-500'
            }`}
            style={dragActive ? { borderColor: effectiveHandleColor } : undefined}
          >
            <UploadIcon size={22} className="mb-1.5" style={{ color: effectiveHandleColor }} />
            <span className="font-medium">
              {uploading ? '上传中...' : dragActive ? '松开以上传' : '点击或拖拽文件'}
            </span>
            <span
              className={`text-[10px] mt-0.5 ${
                isDark ? 'text-white/30' : 'text-zinc-400'
              }`}
            >
              自动识别图像 / 视频 / 音频，支持同类型批量
            </span>
          </div>
        )}

        {/* 宸蹭笂浼?灞曠ず棰勮 + 鏂囦欢淇℃伅 */}
        {mediaItems.length > 0 && uploadType && meta && (
          <div className="group/upload-section space-y-1.5">
            <div className={`flex items-center gap-1.5 text-[10px] ${isDark ? 'text-white/50' : 'text-zinc-500'}`}>
              <meta.icon size={11} />
              <span className="flex-1">{meta.label} ({mediaItems.length})</span>
              <CollectionSplitButton
                count={mediaItems.length}
                kindLabel={meta.label}
                onSplit={splitUploadCollection}
                className="opacity-100 transition sm:opacity-0 sm:group-hover/upload-section:opacity-100 sm:focus-within:opacity-100"
              />
            </div>

            {uploadType === 'image' && (
              <div className={mediaItems.length >= 2 ? 'grid grid-cols-2 gap-1.5' : 'space-y-1'}>
                {mediaItems.map((item, i) => (
                  <div key={`${item.url}-${i}`} className="group/upload-image space-y-0.5">
                    <div className="relative">
                      <SmartImage
                        src={item.url}
                        alt={item.name || `图像 ${i + 1}`}
                        className="w-full h-auto rounded block cursor-zoom-in"
                        thumbSize={mediaItems.length >= 2 ? 320 : 720}
                        style={{ background: '#0008', objectFit: 'contain', maxHeight: mediaItems.length >= 2 ? 120 : 480 }}
                        data-drag-source
                        data-drag-kind="image"
                        data-drag-url={item.url}
                        data-drag-preview={item.url}
                        data-drag-node-id={id}
                        data-resource-title={item.name}
                        onMouseDown={(e) =>
                          beginMaterialDrag(e, { kind: 'image', url: item.url, sourceNodeId: id, previewUrl: item.url })
                        }
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          setEditingUrl(item.url);
                        }}
                        title="双击编辑（裁剪 / 宫格切分）；Ctrl+拖拽可发送到其他节点"
                      />
                      <ImageHoverPreview
                        src={item.url}
                        alt={item.name || `图像 ${i + 1}`}
                        buttonClassName="absolute right-1.5 top-1.5 z-10 h-7 w-7 p-0 opacity-0 shadow-md transition group-hover/upload-image:opacity-100 focus:opacity-100"
                      />
                      <button
                        type="button"
                        onClick={(e) => triggerReplaceImage(i, e)}
                        onMouseDown={(e) => e.stopPropagation()}
                        title="替换这张图像"
                        className={`nodrag nopan absolute right-1.5 top-10 z-10 inline-flex h-7 w-7 items-center justify-center rounded-md p-0 opacity-0 shadow-md transition group-hover/upload-image:opacity-100 focus:opacity-100 ${
                          isDark
                            ? 'bg-zinc-900/75 text-sky-200 hover:bg-sky-500/25 hover:text-sky-100'
                            : 'bg-white/90 text-sky-700 hover:bg-sky-50 hover:text-sky-800'
                        }`}
                      >
                        <RotateCcw size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => removeImageAtIndex(i, e)}
                        onMouseDown={(e) => e.stopPropagation()}
                        title="删除这张图像"
                        className={`nodrag nopan absolute right-1.5 top-[74px] z-10 inline-flex h-7 w-7 items-center justify-center rounded-md p-0 opacity-0 shadow-md transition group-hover/upload-image:opacity-100 focus:opacity-100 ${
                          isDark
                            ? 'bg-zinc-900/75 text-red-300 hover:bg-red-500/25 hover:text-red-100'
                            : 'bg-white/90 text-red-600 hover:bg-red-50 hover:text-red-700'
                        }`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                    <div className={`flex items-center gap-1 text-[10px] ${isDark ? 'text-white/45' : 'text-zinc-500'}`}>
                      <span className="truncate flex-1" title={item.name}>{item.name || `图像 ${i + 1}`}</span>
                      {item.size ? <span className="opacity-70">{formatMediaSize(item.size)}</span> : null}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {uploadType === 'video' && (
              <div className="space-y-1.5">
                {mediaItems.map((item, i) => (
                  <div key={`${item.url}-${i}`} className="space-y-0.5">
                    <LoopingVideo
                      ref={(el) => { videoRefs.current[item.url] = el; }}
                      src={item.url}
                      crossOrigin="anonymous"
                      controls
                      className="w-full h-auto rounded block"
                      style={{ objectFit: 'contain', maxHeight: mediaItems.length >= 2 ? 180 : 480 }}
                      data-drag-source
                      data-drag-kind="video"
                      data-drag-url={item.url}
                      data-drag-preview={item.url}
                      data-drag-node-id={id}
                      data-resource-title={item.name}
                      onMouseEnter={() => setActiveVideoUrl(item.url)}
                      onFocus={() => setActiveVideoUrl(item.url)}
                      onPlay={() => setActiveVideoUrl(item.url)}
                      onMouseDown={(e) =>
                        beginMaterialDrag(e, { kind: 'video', url: item.url, sourceNodeId: id, previewUrl: item.url })
                      }
                    />
                    <div className={`flex items-center gap-1 text-[10px] ${isDark ? 'text-white/45' : 'text-zinc-500'}`}>
                      <span className="truncate flex-1" title={item.name}>{item.name || `视频 ${i + 1}`}</span>
                      {item.size ? <span className="opacity-70">{formatMediaSize(item.size)}</span> : null}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {uploadType === 'audio' && (
              <div className="space-y-1.5">
                {mediaItems.map((item, i) => (
                  <div key={`${item.url}-${i}`} className="space-y-0.5">
                    <audio
                      src={item.url}
                      controls
                      className="w-full"
                      data-drag-source
                      data-drag-kind="audio"
                      data-drag-url={item.url}
                      data-drag-node-id={id}
                      data-resource-title={item.name}
                      onMouseDown={(e) =>
                        beginMaterialDrag(e, { kind: 'audio', url: item.url, sourceNodeId: id })
                      }
                    />
                    <div className={`flex items-center gap-1 text-[10px] ${isDark ? 'text-white/45' : 'text-zinc-500'}`}>
                      <span className="truncate flex-1" title={item.name}>{item.name || `音频 ${i + 1}`}</span>
                      {item.size ? <span className="opacity-70">{formatMediaSize(item.size)}</span> : null}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div
              className={`flex items-center gap-1 text-[10px] ${
                isDark ? 'text-white/50' : 'text-zinc-500'
              }`}
            >
              <span className="truncate flex-1">
                {mediaItems.length} 项{totalSize > 0 ? ` · ${formatMediaSize(totalSize)}` : ''}
              </span>
              {uploadType === 'image' && (
                <button
                  type="button"
                  onClick={(e) => triggerReplaceImage(0, e)}
                  title="替换图像"
                  className={`nodrag nopan p-0.5 rounded ${
                    isDark ? 'hover:bg-white/10' : 'hover:bg-black/10'
                  }`}
                  onMouseDown={(e) => e.stopPropagation()}
                >
                  <RotateCcw size={11} />
                </button>
              )}
              {uploadType === 'video' && mediaItems[0]?.url && (
                <VideoFrameCaptureButton
                  videoUrl={activeVideoUrl || mediaItems[0].url}
                  getCurrentVideo={() => videoRefs.current[activeVideoUrl || mediaItems[0].url] || null}
                  isDark={isDark}
                  buttonClassName={`nodrag nopan inline-flex items-center gap-0.5 rounded p-0.5 ${
                    isDark ? 'hover:bg-white/10' : 'hover:bg-black/10'
                  }`}
                  onError={setError}
                />
              )}
              <button
                onClick={triggerPick}
                title="继续添加同类型文件"
                className={`nodrag nopan p-0.5 rounded ${
                  isDark ? 'hover:bg-white/10' : 'hover:bg-black/10'
                }`}
                onMouseDown={(e) => e.stopPropagation()}
              >
                <UploadIcon size={11} />
              </button>
              <button
                onClick={handleReset}
                title="清空文件"
                className={`nodrag nopan p-0.5 rounded ${
                  isDark ? 'hover:bg-red-500/20 text-red-400' : 'hover:bg-red-100 text-red-600'
                }`}
                onMouseDown={(e) => e.stopPropagation()}
              >
                <X size={11} />
              </button>
            </div>
          </div>
        )}

        {/* 閿欒鎻愮ず */}
        {error && (
          <div className="flex items-start gap-1 text-[10px] text-red-300 bg-red-500/10 border border-red-500/20 rounded px-2 py-1">
            <AlertCircle size={11} className="mt-0.5 flex-shrink-0" />
            <span className="break-all">{error}</span>
          </div>
        )}

        {/* 杈撳嚭璇存槑 */}
        {meta && (
          <div
            className={`text-[10px] text-right ${
              isDark ? 'text-white/30' : 'text-zinc-400'
            }`}
          >
            输出 {meta.label}
          </div>
        )}
      </div>
      {/* 鍥惧儚缂栬緫寮圭獥锛氫骇鐗╀互鐙珛 OutputNode 澶栨寕鍒板彸渚?*/}
      {editingUrl && (
        <ImageEditModal
          srcUrl={editingUrl}
          onClose={() => setEditingUrl(null)}
          onProduce={handleProduce}
        />
      )}
    </div>
  );
};

export default memo(UploadNode);
