import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Image as ImageIcon, Library, Loader2, Search, X } from 'lucide-react';
import * as api from '../../services/api';
import type { ResourceCategory, ResourceItem } from '../../services/api';
import { useThemeStore } from '../../stores/theme';
import { normalizeCanvasMediaUrl } from '../../utils/mediaUrls';
import SmartImage from '../SmartImage';

export function ImageResourcePickerButton({ onClick, disabled = false }: { onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      className="nodrag nopan flex h-[48px] w-[48px] shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-[#6e5a22] bg-[#211b10] text-xs font-semibold text-[#d5ad50] hover:border-[#ffd400]/70 hover:text-[#ffd400] disabled:cursor-not-allowed disabled:opacity-45"
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      onPointerDown={(event) => event.stopPropagation()}
      title={disabled ? '参考图数量已达上限' : '资源库'}
      aria-label="资源库"
      disabled={disabled}
    >
      <Library size={16} />
      <span>资源库</span>
    </button>
  );
}

interface VideoImageResourcePickerProps {
  nodeId: string;
  existingUrls: string[];
  maxImages: number;
  addImages: (urls: string[]) => void;
}

export function VideoImageResourcePicker({ nodeId, existingUrls, maxImages, addImages }: VideoImageResourcePickerProps) {
  const [open, setOpen] = useState(false);
  const existing = new Set(existingUrls.map(normalizeCanvasMediaUrl).filter(Boolean));
  const remaining = Math.max(0, maxImages - existing.size);

  const addResources = (resources: ResourceItem[]) => {
    if (!remaining) throw new Error('参考图数量已达上限');
    const selected = resources.map((item) => normalizeCanvasMediaUrl(item.fileUrl || item.thumbUrl));
    const newUrls = [...new Set(selected.filter((url) => url && !existing.has(url)))].slice(0, remaining);
    if (!newUrls.length) throw new Error('所选图片已添加或缺少可用地址');
    addImages(newUrls);
  };

  return (
    <>
      <ImageResourcePickerButton onClick={() => setOpen(true)} disabled={remaining === 0} />
      <ImageResourcePickerModal
        promptOwnerId={nodeId}
        open={open}
        maxSelect={remaining}
        onClose={() => setOpen(false)}
        onAdd={addResources}
      />
    </>
  );
}

interface ImageResourcePickerModalProps {
  promptOwnerId?: string;
  open: boolean;
  maxSelect: number;
  onClose: () => void;
  onAdd: (items: ResourceItem[]) => void | Promise<void>;
}

export default function ImageResourcePickerModal({
  open,
  maxSelect,
  onClose,
  onAdd,
  promptOwnerId,
}: ImageResourcePickerModalProps) {
  const theme = useThemeStore((state) => state.theme);
  const isDark = theme === 'dark';
  const [categories, setCategories] = useState<ResourceCategory[]>([]);
  const [items, setItems] = useState<ResourceItem[]>([]);
  const [categoryId, setCategoryId] = useState('all');
  const [query, setQuery] = useState('');
  const [selectedItems, setSelectedItems] = useState<ResourceItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    if (!open) return;
    setLoading(true);
    setMessage('');
    const [categoryResult, itemResult] = await Promise.all([
      api.getResourceCategories('image'),
      api.getResourceItems({ kind: 'image', categoryId, q: query.trim() }),
    ]);
    if (categoryResult.success) setCategories(categoryResult.data || []);
    if (itemResult.success) setItems(itemResult.data || []);
    if (!categoryResult.success || !itemResult.success) {
      setMessage((!categoryResult.success ? categoryResult.error : '') || (!itemResult.success ? itemResult.error : '') || '资源库加载失败');
    }
    setLoading(false);
  }, [categoryId, open, query]);

  useEffect(() => {
    if (!open) return;
    setCategoryId('all');
    setQuery('');
    setSelectedItems([]);
  }, [open]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, query ? 180 : 0);
    return () => window.clearTimeout(timer);
  }, [load, query]);

  const selectedIds = useMemo(() => selectedItems.map((item) => item.id), [selectedItems]);

  const toggle = (item: ResourceItem) => {
    setSelectedItems((current) => {
      if (current.some((selected) => selected.id === item.id)) return current.filter((selected) => selected.id !== item.id);
      if (current.length >= maxSelect) {
        setMessage(`当前节点最多可添加 ${maxSelect} 张参考图`);
        return current;
      }
      return [...current, item];
    });
  };

  const submit = async () => {
    if (!selectedItems.length || submitting) return;
    setSubmitting(true);
    try {
      await onAdd(selectedItems);
      await Promise.all(selectedItems.map((item) => api.updateResourceItem(item.id, { touch: true })));
      onClose();
    } catch (error: any) {
      setMessage(error?.message || '添加参考图失败');
    } finally {
      setSubmitting(false);
    }
  };

  if (!open || typeof document === 'undefined') return null;

  const panel = isDark ? 'border-white/12 bg-[#111827] text-slate-100' : 'border-slate-200 bg-white text-slate-800';
  const field = isDark
    ? 'border-white/12 bg-black/20 text-slate-100 placeholder:text-slate-500'
    : 'border-slate-200 bg-slate-50 text-slate-800 placeholder:text-slate-400';

  return createPortal(
    <div
      data-canvas-floating-ui="image-resource-picker"
      data-prompt-dismiss-backdrop
      className="fixed inset-0 z-[10030] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={onClose}
    >
      <section
        data-prompt-owner={promptOwnerId}
        className={`flex h-[min(680px,calc(100vh-32px))] w-[min(880px,calc(100vw-32px))] flex-col overflow-hidden rounded-2xl border shadow-2xl ${panel}`}
        role="dialog"
        aria-modal="true"
        aria-label="资源库参考图"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className={`flex shrink-0 items-center justify-between border-b px-5 py-4 ${isDark ? 'border-white/10' : 'border-slate-200'}`}>
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-400/15 text-amber-400"><Library size={18} /></span>
            <div>
              <h2 className="text-sm font-semibold">资源库</h2>
              <p className={`mt-0.5 text-[11px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>选择图像并添加为当前节点参考图</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className={`rounded-lg p-2 ${isDark ? 'hover:bg-white/10' : 'hover:bg-slate-100'}`} title="关闭"><X size={18} /></button>
        </header>

        <div className={`flex shrink-0 items-center gap-3 border-b px-5 py-3 ${isDark ? 'border-white/10' : 'border-slate-200'}`}>
          <div className="relative min-w-0 flex-1">
            <Search size={15} className={`pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 ${isDark ? 'text-slate-500' : 'text-slate-400'}`} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索资源名称或标签" className={`h-10 w-full rounded-xl border pl-9 pr-3 text-sm outline-none focus:border-amber-400 ${field}`} />
          </div>
          <span className={`shrink-0 text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>已选 {selectedItems.length} / {maxSelect}</span>
        </div>

        <div className="flex min-h-0 flex-1">
          <aside className={`w-36 shrink-0 overflow-y-auto border-r p-3 ${isDark ? 'border-white/10 bg-black/10' : 'border-slate-200 bg-slate-50'}`}>
            <button type="button" onClick={() => setCategoryId('all')} className={`mb-1 w-full rounded-lg px-2 py-2 text-left text-xs ${categoryId === 'all' ? 'bg-amber-400 text-slate-950' : isDark ? 'hover:bg-white/10' : 'hover:bg-slate-200/70'}`}>全部图像</button>
            {categories.map((category) => (
              <button key={category.id} type="button" onClick={() => setCategoryId(category.id)} className={`mb-1 w-full truncate rounded-lg px-2 py-2 text-left text-xs ${categoryId === category.id ? 'bg-amber-400 text-slate-950' : isDark ? 'hover:bg-white/10' : 'hover:bg-slate-200/70'}`} title={category.name}>
                {category.name}
              </button>
            ))}
          </aside>

          <main className="min-w-0 flex-1 overflow-y-auto p-4">
            {message && <div className={`mb-3 rounded-lg px-3 py-2 text-xs ${isDark ? 'bg-white/8 text-slate-300' : 'bg-slate-100 text-slate-600'}`}>{message}</div>}
            {loading ? (
              <div className="flex h-48 items-center justify-center gap-2 text-sm text-slate-400"><Loader2 size={17} className="animate-spin" />加载资源库…</div>
            ) : items.length === 0 ? (
              <div className="flex h-48 flex-col items-center justify-center gap-2 text-sm text-slate-400"><ImageIcon size={28} />暂无可用图像</div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {items.map((item) => {
                  const selected = selectedIds.includes(item.id);
                  const src = item.thumbUrl || item.fileUrl;
                  return (
                    <button key={item.id} type="button" onClick={() => toggle(item)} className={`group overflow-hidden rounded-xl border text-left transition ${selected ? 'border-amber-400 ring-2 ring-amber-400/40' : isDark ? 'border-white/10 hover:border-white/30' : 'border-slate-200 hover:border-slate-400'}`}>
                      <div className="relative aspect-square bg-black/15">
                        <SmartImage src={src} alt={item.title} className="h-full w-full object-cover" thumbSize={320} draggable={false} />
                        {selected && <span className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-amber-400 text-slate-950 shadow"><Check size={15} strokeWidth={3} /></span>}
                      </div>
                      <div className="truncate px-2.5 py-2 text-xs font-medium" title={item.title}>{item.title || '未命名图像'}</div>
                    </button>
                  );
                })}
              </div>
            )}
          </main>
        </div>

        <footer className={`flex shrink-0 items-center justify-between border-t px-5 py-3 ${isDark ? 'border-white/10' : 'border-slate-200'}`}>
          <span className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>资源库图像会作为当前节点的参考图，不会新建画布节点。</span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className={`rounded-lg px-3 py-2 text-xs ${isDark ? 'hover:bg-white/10' : 'hover:bg-slate-100'}`}>取消</button>
            <button type="button" onClick={() => void submit()} disabled={!selectedItems.length || submitting} className="flex items-center gap-1.5 rounded-lg bg-amber-400 px-3 py-2 text-xs font-semibold text-slate-950 disabled:cursor-not-allowed disabled:opacity-45">
              {submitting && <Loader2 size={14} className="animate-spin" />}添加到节点
            </button>
          </div>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
