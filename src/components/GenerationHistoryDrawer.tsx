import { useCallback, useEffect, useMemo, useState } from 'react';
import { Clock3, Globe2, Image as ImageIcon, Library, Maximize2, Music, PlayCircle, Plus, RefreshCw, Search, Video, X } from 'lucide-react';
import { useThemeStore } from '../stores/theme';
import * as api from '../services/api';
import type { GenerationHistoryItem, GenerationHistoryKind } from '../services/api';
import { useVideoTheaterMode } from '../hooks/useVideoTheaterMode';
import LoopingVideo from './LoopingVideo';
import SmartImage from './SmartImage';
import FullscreenImageViewer from './FullscreenImageViewer';

const KIND_META: Record<GenerationHistoryKind, { label: string; icon: typeof ImageIcon; accent: string }> = {
  image: { label: '图像', icon: ImageIcon, accent: '#fbbf24' },
  video: { label: '视频', icon: Video, accent: '#fb7185' },
  audio: { label: '音频', icon: Music, accent: '#a78bfa' },
  panorama: { label: '全景', icon: Globe2, accent: '#38bdf8' },
};

interface GenerationHistoryDrawerProps {
  open: boolean;
  onClose: () => void;
  onInsertItem: (item: GenerationHistoryItem) => void | Promise<void>;
}

function resultData<T>(r: api.Result<T> | any): T | null {
  return r?.success ? (r.data as T) : null;
}

function formatSize(size: number) {
  if (!Number.isFinite(size) || size <= 0) return '';
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function formatTime(value: number) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export default function GenerationHistoryDrawer({ open, onClose, onInsertItem }: GenerationHistoryDrawerProps) {
  const { theme } = useThemeStore();
  const isDark = theme === 'dark';
  const [kind, setKind] = useState<GenerationHistoryKind>('image');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<GenerationHistoryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState('');
  const [fullscreenItem, setFullscreenItem] = useState<GenerationHistoryItem | null>(null);
  const [fullscreenVideoItem, setFullscreenVideoItem] = useState<GenerationHistoryItem | null>(null);
  const [activeVideoPreviewId, setActiveVideoPreviewId] = useState<string | null>(null);
  useVideoTheaterMode(Boolean(fullscreenVideoItem));

  const load = useCallback(async () => {
    if (!open) return;
    setLoading(true);
    const res = await api.getGenerationHistoryItems({ limit: 600 });
    const data = resultData<GenerationHistoryItem[]>(res);
    if (data) {
      setItems(data);
      setMsg('');
    } else {
      setMsg((res as any)?.error || '历史记录加载失败');
    }
    setLoading(false);
  }, [open]);

  useEffect(() => {
    load();
  }, [load]);

  const counts = useMemo(() => {
    return items.reduce<Record<GenerationHistoryKind, number>>((acc, item) => {
      acc[item.kind] += 1;
      return acc;
    }, { image: 0, video: 0, audio: 0, panorama: 0 });
  }, [items]);

  const filtered = useMemo(() => {
    const key = q.trim().toLowerCase();
    return items.filter((item) => {
      if (item.kind !== kind) return false;
      if (!key) return true;
      return item.title.toLowerCase().includes(key) || item.relPath.toLowerCase().includes(key);
    });
  }, [items, kind, q]);

  const activeMeta = KIND_META[kind];
  const ActiveIcon = activeMeta.icon;

  const insertItem = async (item: GenerationHistoryItem) => {
    try {
      await onInsertItem(item);
      setMsg('已插入画布');
    } catch (e: any) {
      setMsg(e?.message || '插入画布失败');
    }
  };

  const saveToResource = async (item: GenerationHistoryItem) => {
    const res = await api.addResourceItem({
      url: item.fileUrl,
      kind: item.kind,
      title: item.title,
      tags: ['history'],
    });
    if (res.success) {
      setMsg((res.data as any)?.duplicate ? '资源库已有相同素材' : '已加入资源库');
      window.dispatchEvent(new CustomEvent('penguin:resources-changed'));
    } else {
      setMsg(res.error || '加入资源库失败');
    }
  };

  if (!open) return null;

  const panelCls = isDark
    ? 'bg-zinc-950 text-zinc-100 border-l border-white/10'
    : 'bg-white text-zinc-900 border-l border-black/10';
  const subtle = isDark ? 'text-white/45' : 'text-zinc-500';
  const inputCls = `h-9 px-3 rounded-md border text-sm outline-none ${
    isDark ? 'bg-white/5 border-white/10 text-white placeholder:text-white/30' : 'bg-black/5 border-black/10 text-zinc-900 placeholder:text-zinc-400'
  }`;
  const actionStyle = {
    borderColor: isDark ? 'rgba(255,255,255,.16)' : 'rgba(0,0,0,.14)',
  };

  return (
    <div className={`generation-history-drawer fixed top-0 right-0 z-50 h-screen w-[440px] max-w-[calc(100vw-18px)] shadow-2xl flex flex-col ${panelCls}`}>
      <div className={`h-[52px] px-4 py-3 flex items-center justify-between shrink-0 ${isDark ? 'border-b border-white/10' : 'border-b border-black/10'}`}>
        <div className="flex items-center gap-2 min-w-0">
          <Clock3 size={18} style={{ color: activeMeta.accent }} />
          <div className="min-w-0">
            <div className="text-sm font-semibold leading-none">历史记录</div>
            <div className={`text-[11px] mt-1 ${subtle}`}>{filtered.length} 个结果</div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button onClick={() => void load()} className={`t8-mini-icon-button h-9 w-9 p-0 rounded-md ${isDark ? 'hover:bg-white/10' : 'hover:bg-black/5'}`} title="刷新">
            <RefreshCw size={15} />
          </button>
          <button onClick={onClose} className={`t8-mini-icon-button h-9 w-9 p-0 rounded-md ${isDark ? 'hover:bg-white/10' : 'hover:bg-black/5'}`} title="关闭">
            <X size={16} />
          </button>
        </div>
      </div>

      <div className={`px-3 py-2 flex items-center gap-1.5 shrink-0 ${isDark ? 'border-b border-white/10' : 'border-b border-black/10'}`}>
        {(Object.keys(KIND_META) as GenerationHistoryKind[]).map((k) => {
          const meta = KIND_META[k];
          const Icon = meta.icon;
          const active = kind === k;
          return (
            <button
              key={k}
              onClick={() => setKind(k)}
              className={`flex-1 h-8 rounded-md text-xs flex items-center justify-center gap-1.5 ${active ? 'text-zinc-950' : subtle}`}
              style={active ? { background: meta.accent } : undefined}
            >
              <Icon size={13} /> {meta.label}
              <span className="opacity-70">{counts[k]}</span>
            </button>
          );
        })}
      </div>

      <div className={`px-3 py-2 shrink-0 ${isDark ? 'border-b border-white/10' : 'border-b border-black/10'}`}>
        <div className="relative">
          <Search size={14} className={`absolute left-2.5 top-1/2 -translate-y-1/2 ${subtle}`} />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜索文件名"
            className={`${inputCls} w-full pl-8`}
          />
        </div>
      </div>

      <main className="flex-1 min-h-0 overflow-y-auto p-3">
        {msg && (
          <div className={`mb-2 text-[11px] px-2 py-1 rounded ${isDark ? 'bg-white/10 text-white/70' : 'bg-black/5 text-zinc-600'}`}>
            {msg}
          </div>
        )}
        {loading && <div className={`text-xs ${subtle}`}>加载中...</div>}
        {!loading && filtered.length === 0 && (
          <div className={`h-56 flex flex-col items-center justify-center text-xs ${subtle}`}>
            <ActiveIcon size={30} style={{ color: activeMeta.accent }} />
            <span className="mt-2">暂无历史记录</span>
          </div>
        )}
        <div className="grid grid-cols-2 gap-2">
          {filtered.map((item) => (
            <article
              key={item.id}
              className={`overflow-hidden transition-transform ${isDark ? 'rounded-lg border border-white/10 bg-white/[0.04]' : 'rounded-lg border border-black/10 bg-black/[0.03]'}`}
            >
              <div
                className="relative h-28 overflow-hidden bg-black/80"
                onMouseEnter={() => {
                  if (item.kind === 'video') setActiveVideoPreviewId(item.id);
                }}
                onMouseLeave={() => {
                  if (item.kind === 'video') setActiveVideoPreviewId((current) => (current === item.id ? null : current));
                }}
              >
                {(item.kind === 'image' || item.kind === 'panorama') && (
                  <>
                    <SmartImage src={item.thumbUrl || item.fileUrl} alt={item.title} className="h-full w-full object-cover object-top" draggable={false} thumbSize={320} />
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        setFullscreenItem(item);
                      }}
                      className="nodrag nopan t8-btn t8-mini-icon-button absolute right-1.5 top-1.5 z-10 h-7 w-7 rounded-full bg-black/60 p-0 text-white shadow-md hover:bg-black/75"
                      title="全屏查看"
                      aria-label="全屏查看"
                    >
                      <Maximize2 size={13} />
                    </button>
                  </>
                )}
                {item.kind === 'video' && (
                  <>
                    {activeVideoPreviewId === item.id ? (
                      <LoopingVideo
                        src={item.fileUrl}
                        muted
                        autoPlay
                        playsInline
                        preload="metadata"
                        className="h-full w-full object-cover"
                        onLoadedMetadata={(event) => {
                          event.currentTarget.play().catch(() => {});
                        }}
                      />
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[radial-gradient(circle_at_center,rgba(251,113,133,.24),rgba(0,0,0,.92)_62%)] text-white">
                        <PlayCircle size={32} className="drop-shadow" />
                        <span className="rounded-full bg-black/50 px-2 py-0.5 text-[10px] font-semibold text-white/80">
                          悬停预览
                        </span>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        setActiveVideoPreviewId(null);
                        setFullscreenVideoItem(item);
                      }}
                      className="nodrag nopan t8-btn t8-mini-icon-button absolute right-1.5 top-1.5 z-10 h-7 w-7 rounded-full bg-black/60 p-0 text-white shadow-md hover:bg-black/75"
                      title="查看视频"
                      aria-label="查看视频"
                    >
                      <Maximize2 size={13} />
                    </button>
                  </>
                )}
                {item.kind === 'audio' && (
                  <div className="flex h-full w-full items-center justify-center" style={{ background: 'linear-gradient(135deg,#312e81,#7c3aed,#db2777)' }}>
                    <Music size={34} className="text-white drop-shadow" />
                  </div>
                )}
                <div className="absolute left-1.5 top-1.5 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-semibold text-white">
                  {KIND_META[item.kind].label}
                </div>
              </div>
              <div className="p-2 space-y-1.5">
                <div className="text-xs font-medium truncate" title={item.title}>{item.title}</div>
                <div className={`text-[10px] truncate ${subtle}`}>
                  {formatTime(item.updatedAt)} · {formatSize(item.size) || item.mime || item.kind}
                </div>
                {item.kind === 'audio' && <audio src={item.fileUrl} controls className="w-full h-8" />}
                <div className="flex items-center justify-center gap-1.5 pt-0.5">
                  <button
                    onClick={() => void insertItem(item)}
                    className="nodrag nopan t8-mini-icon-button h-7 w-7 rounded-full border"
                    style={{ ...actionStyle, background: activeMeta.accent, color: '#08111f' }}
                    title="插入画布"
                  >
                    <Plus size={15} />
                  </button>
                  <button
                    onClick={() => void saveToResource(item)}
                    className="nodrag nopan t8-mini-icon-button h-7 w-7 rounded-full border"
                    style={actionStyle}
                    title="加入资源库"
                  >
                    <Library size={13} />
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      </main>
      {fullscreenItem && (
        <FullscreenImageViewer
          src={fullscreenItem.fileUrl}
          title={fullscreenItem.title}
          onClose={() => setFullscreenItem(null)}
        />
      )}
      {fullscreenVideoItem && (
        <div
          className="nodrag nopan fixed inset-0 z-[20000] flex flex-col bg-black/92 text-white"
          data-canvas-floating-ui="fullscreen-video-viewer"
          role="dialog"
          aria-modal="true"
          aria-label="查看视频"
          onMouseDown={(event) => event.stopPropagation()}
          onClick={() => setFullscreenVideoItem(null)}
        >
          <div className="flex h-12 flex-none items-center gap-2 border-b border-white/10 bg-black/55 px-3 backdrop-blur-sm" onClick={(event) => event.stopPropagation()}>
            <div className="min-w-0 flex-1 truncate text-sm font-semibold" title={fullscreenVideoItem.title}>
              {fullscreenVideoItem.title}
            </div>
            <a
              href={fullscreenVideoItem.fileUrl}
              target="_blank"
              rel="noopener noreferrer"
              download
              className="t8-btn h-9 px-3 text-xs"
              title="下载视频"
            >
              下载
            </a>
            <button
              type="button"
              className="t8-btn t8-mini-icon-button h-9 w-9 p-0"
              title="关闭"
              aria-label="关闭"
              onClick={() => setFullscreenVideoItem(null)}
            >
              <X size={17} />
            </button>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center bg-[radial-gradient(circle_at_center,rgba(255,255,255,.08),transparent_42%)] p-4" onClick={(event) => event.stopPropagation()}>
            <video
              src={fullscreenVideoItem.fileUrl}
              data-video-theater-player
              controls
              autoPlay
              playsInline
              preload="auto"
              className="max-h-full max-w-full rounded-lg bg-black shadow-2xl"
            />
          </div>
        </div>
      )}
    </div>
  );
}
