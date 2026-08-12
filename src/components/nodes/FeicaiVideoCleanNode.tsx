import { memo, useMemo, useRef, useState } from 'react';
import { Handle, Position, useReactFlow, type NodeProps } from '@xyflow/react';
import { AlertCircle, CheckCircle2, Eraser, Loader2, Play, ScanLine, Upload, Video as VideoIcon } from 'lucide-react';
import { queryVideo, submitVideo, uploadFile } from '../../services/generation';
import { useRunTrigger } from '../../hooks/useRunTrigger';
import { useThemeStore } from '../../stores/theme';
import LoopingVideo from '../LoopingVideo';
import { useOrderedMaterials } from './useOrderedMaterials';
import { useUpdateNodeData } from './useUpdateNodeData';
import { useUpstreamMaterials, type Material } from './useUpstreamMaterials';

export type FeicaiVideoCleanKind = 'subtitles' | 'watermark';

export interface VideoRegion {
  lang: 'zh' | 'en';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const CONFIG = {
  subtitles: {
    label: '去字幕(VTR)',
    title: '去字幕结果',
    model: 'vtr-feicai',
    badge: 'VTR',
    color: '#F59E0B',
    accent: 'amber',
    description: '飞彩 VTR · 已有视频 → 去除内嵌字幕',
    runningText: '正在去字幕',
    doneText: '已去字幕',
    emptyText: '连接视频 → 框选字幕区域 → 开始去字幕',
    resultPrefix: 'video-remove-subtitles-result',
  },
  watermark: {
    label: '去水印(VWR)',
    title: '去水印结果',
    model: 'vwr-feicai',
    badge: 'VWR',
    color: '#A78BFA',
    accent: 'violet',
    description: '飞彩 VWR · 已有视频 → 去除水印',
    runningText: '正在去水印',
    doneText: '已去水印',
    emptyText: '连接视频 → 框选水印区域 → 开始去水印',
    resultPrefix: 'video-remove-watermark-result',
  },
} as const;

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function clamp(value: number, min = 0, max = 1) {
  return Math.max(min, Math.min(max, value));
}

function isVideoUrl(url: string) {
  return /^data:video/i.test(url) || /\.(mp4|webm|mov|m4v|m3u8)(\?|$)/i.test(url) || url.includes('/files/');
}

function fileName(url: string) {
  try {
    return decodeURIComponent((url.split('?')[0].split('/').pop() || url).slice(0, 34));
  } catch {
    return (url.split('?')[0].split('/').pop() || url).slice(0, 34);
  }
}

async function videoMeta(url: string): Promise<{ duration: number; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    const cleanup = () => {
      video.removeAttribute('src');
      video.load();
    };
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error('探测视频时长超时'));
    }, 15000);
    video.preload = 'metadata';
    video.muted = true;
    video.onloadedmetadata = () => {
      window.clearTimeout(timer);
      const duration = video.duration;
      const width = video.videoWidth;
      const height = video.videoHeight;
      cleanup();
      if (!Number.isFinite(duration) || duration <= 0) reject(new Error('视频元数据缺少有效时长'));
      else resolve({ duration, width, height });
    };
    video.onerror = () => {
      window.clearTimeout(timer);
      cleanup();
      reject(new Error('视频加载失败，可能是链接失效或跨域'));
    };
    video.src = url;
    video.load();
  });
}

async function refToDataUrl(url: string) {
  if (url.startsWith('data:')) return url;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`视频读取失败 HTTP ${response.status}`);
  const blob = await response.blob();
  if (blob.size > 30 * 1024 * 1024) {
    throw new Error('视频不得超过 30MB，请压缩或裁剪后重试');
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('视频读取失败'));
    reader.readAsDataURL(blob);
  });
}

function normalizeRegion(region: VideoRegion, kind: FeicaiVideoCleanKind): VideoRegion {
  const x1 = clamp(Math.min(region.x1, region.x2));
  const x2 = clamp(Math.max(region.x1, region.x2));
  const y1 = clamp(Math.min(region.y1, region.y2));
  const y2 = clamp(Math.max(region.y1, region.y2));
  return {
    lang: region.lang === 'zh' ? 'zh' : 'en',
    x1: kind === 'subtitles' ? 0 : x1,
    x2: kind === 'subtitles' ? 1 : x2,
    y1,
    y2,
  };
}

function RegionDialog({
  src,
  kind,
  initial,
  onClose,
  onSave,
}: {
  src: string;
  kind: FeicaiVideoCleanKind;
  initial?: VideoRegion;
  onClose: () => void;
  onSave: (region: VideoRegion) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<VideoRegion>(initial || { lang: 'zh', x1: 0.08, y1: kind === 'subtitles' ? 0.72 : 0.08, x2: 0.92, y2: kind === 'subtitles' ? 0.92 : 0.25 });
  const [dragging, setDragging] = useState(false);

  const point = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = boxRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: clamp((event.clientX - rect.left) / rect.width),
      y: clamp((event.clientY - rect.top) / rect.height),
    };
  };

  const start = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const p = point(event);
    setDraft((cur) => ({ ...cur, x1: kind === 'subtitles' ? 0 : p.x, y1: p.y, x2: kind === 'subtitles' ? 1 : p.x, y2: p.y }));
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const move = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const p = point(event);
    setDraft((cur) => ({ ...cur, x2: kind === 'subtitles' ? 1 : p.x, y2: p.y }));
  };

  const region = normalizeRegion(draft, kind);
  const left = `${region.x1 * 100}%`;
  const top = `${region.y1 * 100}%`;
  const width = `${(region.x2 - region.x1) * 100}%`;
  const height = `${(region.y2 - region.y1) * 100}%`;

  return (
    <div className="nodrag nopan fixed inset-0 z-[10000] flex items-center justify-center bg-black/80 p-6" onMouseDown={(event) => event.stopPropagation()}>
      <div className="w-[860px] max-w-[94vw] overflow-hidden rounded-2xl border border-white/15 bg-[#111] text-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div>
            <div className="text-sm font-semibold">框选要去除的区域</div>
            <div className="text-[11px] text-white/45">{kind === 'subtitles' ? 'VTR 会强制使用整行宽度，仅 y1/y2 生效' : 'VWR 使用完整矩形区域'}</div>
          </div>
          <select
            value={draft.lang}
            onChange={(event) => setDraft((cur) => ({ ...cur, lang: event.target.value === 'zh' ? 'zh' : 'en' }))}
            className="rounded-lg border border-white/15 bg-black px-3 py-2 text-xs"
          >
            <option value="zh">中文</option>
            <option value="en">英文</option>
          </select>
        </div>
        <div ref={boxRef} className="relative bg-black" onPointerDown={start} onPointerMove={move} onPointerUp={() => setDragging(false)}>
          <video src={src} muted controls className="max-h-[62vh] w-full object-contain" />
          <div className="pointer-events-none absolute border-2 border-white bg-white/10 shadow-[0_0_0_9999px_rgba(0,0,0,.35)]" style={{ left, top, width, height }} />
        </div>
        <div className="flex items-center justify-between border-t border-white/10 px-4 py-3 text-[11px] text-white/55">
          <span>x {region.x1.toFixed(3)} - {region.x2.toFixed(3)} · y {region.y1.toFixed(3)} - {region.y2.toFixed(3)}</span>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="rounded-lg border border-white/15 px-3 py-2 text-white/70 hover:bg-white/10">取消</button>
            <button type="button" onClick={() => onSave(region)} className="rounded-lg bg-white px-4 py-2 font-semibold text-black">保存区域</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function FeicaiVideoCleanNode({ id, data, selected, kind }: NodeProps & { kind: FeicaiVideoCleanKind }) {
  const cfg = CONFIG[kind];
  const d = data as any;
  const update = useUpdateNodeData(id);
  const rf = useReactFlow();
  const isDark = useThemeStore((state) => state.theme === 'dark');
  const fileRef = useRef<HTMLInputElement>(null);
  const [regionOpen, setRegionOpen] = useState(false);
  const [error, setError] = useState('');
  const [meta, setMeta] = useState<{ duration: number; width: number; height: number } | null>(null);

  const status = String(d.status || 'idle');
  const isRunning = status === 'running' || status === 'polling' || status === 'submitting';
  const region = d.region as VideoRegion | undefined;
  const localVideos: string[] = Array.isArray(d.localVideos) ? d.localVideos : [];
  const materialOrder: string[] = Array.isArray(d.materialOrder) ? d.materialOrder : [];
  const resultUrl = String(d.videoUrl || d.imageUrl || '');
  const upstream = useUpstreamMaterials(id);
  const localMaterials = useMemo<Material[]>(
    () => localVideos.map((url, index) => ({
      id: `${cfg.model}-local:${url}`,
      kind: 'video',
      url,
      sourceNodeId: id,
      origin: 'local',
      label: `视频 ${index + 1}`,
    })),
    [cfg.model, id, localVideos],
  );
  const videos = useOrderedMaterials([...localMaterials, ...upstream.videos], materialOrder);
  const sourceVideo = videos.find((item) => isVideoUrl(item.url))?.url || '';

  const accentText = cfg.accent === 'amber' ? 'text-amber-300' : 'text-violet-300';
  const accentBg = cfg.accent === 'amber' ? 'bg-amber-400/10 ring-amber-400/25' : 'bg-violet-400/10 ring-violet-400/25';
  const accentButton = cfg.accent === 'amber' ? 'bg-amber-500 text-slate-950' : 'bg-violet-500 text-white';
  const gradient = cfg.accent === 'amber' ? 'from-amber-400 to-orange-500' : 'from-violet-400 to-purple-500';
  const border = selected ? `border-[${cfg.color}] shadow-2xl` : 'border-slate-700/70';
  const panel = isDark ? 'bg-[#1A1A1A] text-slate-100' : 'bg-white text-slate-900';

  const refreshMeta = async (url: string) => {
    setMeta(null);
    try {
      setMeta(await videoMeta(url));
    } catch {
      setMeta(null);
    }
  };

  const handleUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      const result = await uploadFile(file);
      update({ localVideos: [result.url] });
      await refreshMeta(result.url);
    } catch (cause: any) {
      setError(cause?.message || '上传视频失败');
    } finally {
      event.target.value = '';
    }
  };

  const poll = async (taskId: string) => {
    for (let i = 0; i < 360; i += 1) {
      await sleep(5000);
      const result = await queryVideo(taskId, cfg.model);
      const url = result.videoUrl || result.url || (result as any)?.raw?.video_url || (result as any)?.raw?.videoUrl;
      const st = String(result.status || '').toUpperCase();
      update({ status: 'polling', progress: `${Math.min(99, Math.round(((i + 1) / 360) * 100))}%` });
      if ((st === 'SUCCESS' || st === 'SUCCEEDED' || st === 'COMPLETED') && url) return url;
      if (st === 'FAILURE' || st === 'FAILED' || st === 'ERROR') {
        throw new Error(result.failReason || '视频处理失败');
      }
    }
    throw new Error('视频处理超时');
  };

  const createResultNode = (url: string) => {
    const node = rf.getNode(id);
    if (!node) return;
    const childId = `${cfg.resultPrefix}-${Date.now()}`;
    rf.addNodes({
      id: childId,
      type: 'video-output',
      position: { x: node.position.x + 620, y: node.position.y + 50 },
      data: {
        label: cfg.title,
      },
    });
    rf.addEdges({
      id: `edge-${id}-${childId}`,
      source: id,
      target: childId,
      sourceHandle: 'video',
      style: { stroke: cfg.color, strokeWidth: 1.5 },
    });
  };

  const run = async () => {
    if (isRunning) return;
    if (!sourceVideo) {
      setError('请先连接上游视频或上传视频');
      return;
    }
    if (!region) {
      setError('请先框选要去除的区域');
      return;
    }
    setError('');
    update({ status: 'running', progress: '0%', error: '' });
    try {
      const m = meta && sourceVideo ? meta : await videoMeta(sourceVideo);
      const payloadVideo = await refToDataUrl(sourceVideo);
      const normalized = normalizeRegion(region, kind);
      const submitted = await submitVideo({
        model: cfg.model,
        prompt: JSON.stringify(normalized),
        inputVideoUrl: payloadVideo,
        inputVideoDuration: Math.max(1, Math.round(m.duration)),
        mode: 'single',
      });
      update({ status: 'polling', taskId: submitted.taskId, progress: '0%' });
      const url = await poll(submitted.taskId);
      update({ status: 'success', progress: '100%', videoUrl: url, imageUrl: url, urls: [url], error: '' });
      createResultNode(url);
    } catch (cause: any) {
      const message = cause?.message || `${cfg.label}失败`;
      setError(message);
      update({ status: 'error', error: message });
    }
  };

  useRunTrigger(id, run, 'video');

  return (
    <div className={`relative w-[360px] overflow-hidden rounded-2xl border-2 ${border} ${panel}`}>
      <Handle type="target" id="video" position={Position.Left} style={{ top: 92, background: cfg.color }} />
      <Handle type="source" id="video" position={Position.Right} style={{ top: 92, background: cfg.color }} />
      <div className={`mx-3 mt-2.5 h-[3px] rounded-full bg-gradient-to-r ${gradient}`} />
      <div className="flex items-center gap-3 px-4 py-3">
        <div className={`flex h-9 w-9 items-center justify-center rounded-xl ${accentBg} ${accentText} ring-1`}>
          <Eraser size={18} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold">{String(d.label || cfg.label)}</div>
          <div className="text-[10px] text-slate-500">{cfg.description}</div>
        </div>
        <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${accentBg} ${accentText} ring-1`}>{cfg.badge}</span>
      </div>

      <div className="border-t border-[#222] px-4 py-3">
        <div className="mb-2 text-[10px] font-medium text-slate-500">① 输入视频</div>
        <div className="flex items-center gap-3">
          {sourceVideo ? (
            <LoopingVideo
              src={sourceVideo}
              muted
              controls
              className="h-16 w-[104px] shrink-0 rounded-lg bg-black object-cover ring-1 ring-[#2A2A2A]"
              onLoadedMetadata={(event: any) => {
                const v = event.currentTarget as HTMLVideoElement;
                if (Number.isFinite(v.duration) && v.duration > 0) setMeta({ duration: v.duration, width: v.videoWidth, height: v.videoHeight });
              }}
            />
          ) : (
            <button type="button" onClick={() => fileRef.current?.click()} className="flex h-16 w-[104px] shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-slate-700 text-[9px] text-slate-500">
              <VideoIcon size={16} />
              连接/上传视频
            </button>
          )}
          <div className="min-w-0 flex-1 space-y-1">
            <div className="text-[11px] text-slate-300">时长 <span className={accentText}>{meta ? `${Math.round(meta.duration)}s` : sourceVideo ? '读取中' : '-'}</span></div>
            <div className="truncate text-[10px] text-slate-500">{meta ? `${meta.width}x${meta.height}` : sourceVideo ? fileName(sourceVideo) : '上游 video 端口或本地上传'}</div>
            <div className="text-[10px] text-slate-500">按秒计费 · 约 <span className={accentText}>{meta ? `¥${(0.006 * Math.round(meta.duration)).toFixed(3)}` : '¥0.006/秒'}</span></div>
          </div>
        </div>
        <button type="button" onClick={() => fileRef.current?.click()} className={`mt-2 flex h-8 w-full items-center justify-center gap-1.5 rounded-lg text-[11px] ${accentBg} ${accentText} ring-1 hover:bg-white/10`}>
          <Upload size={13} />
          上传视频
        </button>
        <input ref={fileRef} type="file" accept="video/*" hidden onChange={handleUpload} />
      </div>

      <div className="border-t border-[#222] px-4 py-3">
        <div className="mb-2 text-[10px] font-medium text-slate-500">② 设置</div>
        <div className="mb-2 rounded-lg border border-slate-700 bg-slate-900 px-2 py-2 text-[11px] text-slate-300">
          视频模型：<span className={accentText}>{cfg.model}</span>
        </div>
        <button type="button" disabled={!sourceVideo} onClick={() => setRegionOpen(true)} className={`flex h-8 w-full items-center justify-center gap-1.5 rounded-lg text-[11px] ${sourceVideo ? `${accentBg} ${accentText} ring-1 hover:bg-white/10` : 'bg-slate-800 text-slate-500'}`}>
          <ScanLine size={14} />
          {region ? '区域已框选' : '框选区域'}
        </button>
        <div className="pt-1.5 text-[9px] text-slate-500">
          {region ? <>已框选 · {region.lang === 'zh' ? '中文' : '英文'} · x {region.x1.toFixed(2)}-{region.x2.toFixed(2)} y {region.y1.toFixed(2)}-{region.y2.toFixed(2)}</> : '请先框选要去除的区域并选择语言'}
        </div>
      </div>

      <div className="border-t border-[#222] px-4 py-3">
        {isRunning && (
          <div className={`mb-2 flex items-center gap-1.5 text-[10px] ${accentText}`}>
            <Loader2 size={13} className="animate-spin" />
            {cfg.runningText} {d.progress || ''}
          </div>
        )}
        {(error || d.error) && (
          <div className="mb-2 flex items-start gap-1.5 text-[10px] text-red-400">
            <AlertCircle size={13} className="mt-0.5 shrink-0" />
            <span>{error || d.error}</span>
          </div>
        )}
        {status === 'success' && resultUrl && (
          <div className={`mb-2 flex items-center gap-1.5 text-[11px] ${accentText}`}>
            <CheckCircle2 size={14} />
            {cfg.doneText}，右侧已生成结果节点
          </div>
        )}
        {!isRunning && !error && status !== 'success' && <div className="mb-2 text-[10px] text-slate-500">{cfg.emptyText}</div>}
        {resultUrl && <LoopingVideo src={resultUrl} controls className="mb-2 w-full rounded-lg bg-black" />}
        <button type="button" onClick={run} disabled={!sourceVideo || !region || isRunning} className={`flex h-9 w-full items-center justify-center gap-2 rounded-lg text-xs font-semibold ${accentButton} disabled:cursor-not-allowed disabled:opacity-50`}>
          {isRunning ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
          开始{kind === 'subtitles' ? '去字幕' : '去水印'}
        </button>
      </div>

      {regionOpen && sourceVideo && (
        <RegionDialog
          src={sourceVideo}
          kind={kind}
          initial={region}
          onClose={() => setRegionOpen(false)}
          onSave={(next) => {
            update({ region: normalizeRegion(next, kind) });
            setRegionOpen(false);
          }}
        />
      )}
    </div>
  );
}

export const VideoRemoveSubtitlesNode = memo((props: NodeProps) => <FeicaiVideoCleanNode {...props} kind="subtitles" />);
export const VideoRemoveWatermarkNode = memo((props: NodeProps) => <FeicaiVideoCleanNode {...props} kind="watermark" />);
