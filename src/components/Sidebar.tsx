// cache-bust 2026-07-04 21:25:26
import { useEffect, useMemo, useState } from 'react';
import type { CSSProperties, FocusEvent } from 'react';
import * as Icons from 'lucide-react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Edit2,
  FolderOpen,
  Loader2,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { NODE_GROUPS } from '../config/nodeRegistry';

import type { NodeMeta, NodeType } from '../types/canvas';
import { useThemeStore } from '../stores/theme';
import { useCanvasStore } from '../stores/canvas';
import { resolveThemeTemplate } from '../theme/defaultTemplates';
const COLOR_HEX: Record<string, string> = {
  sky: '#38bdf8',
  amber: '#fbbf24',
  rose: '#fb7185',
  fuchsia: '#e879f9',
  violet: '#a78bfa',
  emerald: '#34d399',
  cyan: '#22d3ee',
  indigo: '#818cf8',
  orange: '#fb923c',
  pink: '#f472b6',
  teal: '#2dd4bf',
  slate: '#94a3b8',
};

const FLUENT_ICON_OVERRIDES: Record<string, string> = {
  upload: 'CloudUpload',
  'material-set': 'PanelsTopLeft',
  output: 'PanelBottomOpen',
  text: 'TextCursorInput',
  image: 'Images',
  video: 'Clapperboard',
  seedance: 'Film',
  'seedance-2-5': 'Film',
  'cd-video': 'Film',
  'video-gen': 'Film',
  audio: 'AudioLines',
  llm: 'Sparkles',
  runninghub: 'Workflow',
  'runninghub-wallet': 'BadgeDollarSign',
  'rh-tools': 'Store',
  'rh-toolbox': 'Blocks',
  'drawing-board': 'PenTool',
  'image-compare': 'ScanSearch',
  'frame-pair': 'PanelTopBottom',
  loop: 'Repeat2',
  'pick-from-set': 'ListFilter',
  'text-split': 'TextSelect',
  resize: 'Maximize',
  combine: 'Layers3',
  'grid-crop': 'Grid2X2Check',
  'grid-editor': 'LayoutPanelTop',
  idea: 'Lightbulb',
  bp: 'Map',
  relay: 'Route',
  'remove-ai-watermark': 'ShieldX',
  cinematic: 'Clapperboard',
  'video-motion': 'Camera',
  'multi-angle-visual': 'Compass',
  'pose-master': 'PersonStanding',
  'aggregate-parser': 'Network',
  'panorama-3d': 'Orbit',
  'llm-director': 'Sparkles',
  'llm-script-breakdown': 'WandSparkles',
  'seedance-script-director-agent': 'Bot',
  'llm-storyboard-review': 'BadgeCheck',
  'llm-character-extract': 'UserSearch',
  'llm-scene-extract': 'MapPinned',
  'llm-prop-extract': 'PackageSearch',
};

const DO_U_LOVE_MI_ICON_OVERRIDES: Record<string, string> = {
  upload: 'PawPrint',
  'material-set': 'Flower2',
  output: 'Cat',
  text: 'MessageCircleHeart',
  image: 'Cat',
  'image-v4': 'Cat',
  video: 'PawPrint',
  seedance: 'Cat',
  'seedance-2-5': 'Cat',
  'cd-video': 'PawPrint',
  'video-gen': 'Cat',
  audio: 'Heart',
  llm: 'Sparkles',
  runninghub: 'Citrus',
  'runninghub-wallet': 'Coffee',
  'rh-tools': 'Cookie',
  'rh-toolbox': 'PawPrint',
  'drawing-board': 'Flower',
  'image-compare': 'ScanHeart',
  'frame-pair': 'BookHeart',
  loop: 'Cherry',
  'pick-from-set': 'Fish',
  'text-split': 'MessageSquareHeart',
  resize: 'Maximize',
  combine: 'Layers3',
  'grid-crop': 'Flower2',
  'grid-editor': 'PanelsTopLeft',
  idea: 'Heart',
  bp: 'Map',
  relay: 'Route',
  'remove-ai-watermark': 'ShieldX',
  cinematic: 'Cat',
  'video-motion': 'PawPrint',
  'multi-angle-visual': 'Compass',
  'pose-master': 'Cat',
  'aggregate-parser': 'Network',
  'panorama-3d': 'Orbit',
  'llm-director': 'Sparkles',
  'llm-script-breakdown': 'WandSparkles',
  'seedance-script-director-agent': 'Cat',
  'llm-storyboard-review': 'BadgeCheck',
  'llm-character-extract': 'Cat',
  'llm-scene-extract': 'MapPinned',
  'llm-prop-extract': 'PackageSearch',
};

const getSidebarNodeTooltip = (description: string) =>
  description
    .replace(/^复刻\s+FEICAI\s+RunningHub\s*/i, '')
    .replace(/^复刻\s+(?:FEICAI|RunningHub)\s*/i, '')
    .trim();

interface SidebarProps {
  onAddNode: (type: NodeType) => void;
}

export default function Sidebar({ onAddNode }: SidebarProps) {
  const theme = useThemeStore(s => s.theme);
  const style = useThemeStore(s => s.style);
  const templateId = useThemeStore(s => s.templateId);
  const customTemplates = useThemeStore(s => s.customTemplates);
  const currentTemplate = useMemo(
    () => resolveThemeTemplate(templateId, customTemplates),
    [templateId, customTemplates],
  );
  const isDark = theme === 'dark';
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [keyword, setKeyword] = useState('');
  const [isHovered, setIsHovered] = useState(false);
  const [isFocusWithin, setIsFocusWithin] = useState(false);

  // 画布管理(整合到节点侧边栏顶部)
  const canvases = useCanvasStore(s => s.canvases);
  const activeId = useCanvasStore(s => s.activeId);
  const canvasLoading = useCanvasStore(s => s.loading);
  const loadCanvases = useCanvasStore(s => s.loadCanvases);
  const createCanvas = useCanvasStore(s => s.createCanvas);
  const deleteCanvas = useCanvasStore(s => s.deleteCanvas);
  const renameCanvas = useCanvasStore(s => s.renameCanvas);
  const setActive = useCanvasStore(s => s.setActive);
  const [canvasPanelOpen, setCanvasPanelOpen] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const sidebarExpanded = isHovered || editingId !== null || isFocusWithin;
  const isDoULoveMi = currentTemplate.visuals?.style === 'do-u-love-mi';

  const handleSidebarBlur = (event: FocusEvent<HTMLDivElement>) => {
    const nextTarget = event.relatedTarget as Node | null;
    if (!nextTarget || !event.currentTarget.contains(nextTarget)) {
      setIsFocusWithin(false);
      if (!editingId) setIsHovered(false);
    }
  };

  useEffect(() => {
    loadCanvases();
  }, [loadCanvases]);

  const handleCreateCanvas = async () => {
    const name = `画布 ${canvases.length + 1}`;
    await createCanvas(name);
  };

  const startEdit = (id: string, name: string) => {
    setIsHovered(true);
    setCanvasPanelOpen(true);
    setEditingId(id);
    setEditingName(name);
  };

  const submitEdit = async () => {
    if (editingId && editingName.trim()) {
      await renameCanvas(editingId, editingName.trim());
    }
    setEditingId(null);
  };

  const handleDeleteCanvas = async (id: string) => {
    await deleteCanvas(id);
    setConfirmDelete(null);
  };

  const toggle = (key: string) => setCollapsed((s) => ({ ...s, [key]: !s[key] }));

  const renderNode = (n: NodeMeta) => {
    const iconName = isDoULoveMi
      ? DO_U_LOVE_MI_ICON_OVERRIDES[n.type] || 'PawPrint'
      : currentTemplate.visuals?.iconPack === 'fluent'
        ? FLUENT_ICON_OVERRIDES[n.type] || n.icon
        : n.icon;
    const Icon = (Icons as any)[iconName] || (Icons as any)[n.icon] || Icons.Box;
    const fixedThemeAccent =
      n.type === 'runninghub-wallet'
        ? 'var(--t8-secondary)'
        : n.type === 'runninghub' || n.type === 'rh-tools'
          ? 'var(--t8-accent)'
          : '';
    const colorHex = COLOR_HEX[n.color] || COLOR_HEX.slate;
    const nodeAccent = fixedThemeAccent || colorHex;
    const nodeStyle = { '--node-accent': nodeAccent } as CSSProperties;
    const iconStyle = {
      '--node-accent': nodeAccent,
      background: `color-mix(in srgb, ${nodeAccent} 24%, transparent)`,
      color: nodeAccent,
      boxShadow: `0 0 0 1px color-mix(in srgb, ${nodeAccent} 34%, transparent) inset, 0 0 14px color-mix(in srgb, ${nodeAccent} 26%, transparent)`,
    } as CSSProperties;
    return (
      <button
        key={n.type}
        onClick={() => onAddNode(n.type)}
        title={getSidebarNodeTooltip(n.description)}
        style={nodeStyle}
        data-theme-node-type={n.type}
        className={`t8-sidebar-node w-full text-left flex items-center gap-2 px-2 py-1.5 text-xs transition-all duration-300 ease-out rounded-lg backdrop-blur-xl border border-white/10 origin-left will-change-transform ${
          isDark
            ? 'bg-zinc-900/30 hover:bg-zinc-800/50 text-zinc-200 hover:-translate-y-2 hover:scale-[1.02] hover:shadow-xl hover:shadow-black/40 hover:border-white/20'
            : 'bg-white/20 hover:bg-white/40 text-zinc-800 hover:-translate-y-2 hover:scale-[1.02] hover:shadow-xl hover:shadow-black/20 hover:border-white/30'
        }`}
      >
        <span
          className={`t8-sidebar-node-icon w-7 h-7 flex items-center justify-center flex-shrink-0 rounded-lg transition-all duration-300`}
          style={iconStyle}
        >
          <Icon size={15} className="transition-transform duration-300" />
        </span>
        <span className="flex-1 min-w-0 truncate font-medium">{n.label}</span>
      </button>
    );
  };

  // 搜索过滤
  const filterNodes = (nodes: NodeMeta[]) => {
    if (!keyword.trim()) return nodes;
    const k = keyword.toLowerCase();
    return nodes.filter(
      (n) =>
        n.label.toLowerCase().includes(k) ||
        n.type.toLowerCase().includes(k) ||
        n.description.toLowerCase().includes(k)
    );
  };

  return (
    <div
      className={`t8-sidebar flex flex-col border-r overflow-hidden transition-all duration-300 ease-out ${
        isDark
          ? 'bg-zinc-900/95 border-white/10'
          : 'bg-white/95 border-black/10'
      } ${
        sidebarExpanded ? 'w-64' : 'w-10'
      }`}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => {
        if (!editingId && !isFocusWithin) setIsHovered(false);
      }}
      onFocus={() => {
        setIsFocusWithin(true);
        setIsHovered(true);
      }}
      onBlur={handleSidebarBlur}
    >
      {/* 画布管理(可折叠) */}
      <div
        className={`border-b ${isDark ? 'border-white/10' : 'border-black/10'}`}
      >
        <div
          className={`flex items-center gap-1 px-2 py-2 ${
            isDark ? 'text-white/70' : 'text-zinc-700'
          }`}
        >
          <button
            onClick={() => !sidebarExpanded || setCanvasPanelOpen((v) => !v)}
            className={`flex items-center gap-1 flex-1 text-left text-[11px] font-semibold uppercase tracking-wider ${
              isDark
                ? 'hover:text-white'
                : 'hover:text-zinc-900'
            }`}
          >
            {sidebarExpanded ? (canvasPanelOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />) : null}
            <FolderOpen size={12} />
            {sidebarExpanded && <>
              <span>画布</span>
              <span className="opacity-60 ml-1 normal-case">{canvases.length}</span>
            </>}
          </button>
          {sidebarExpanded && (
            <button
              onClick={handleCreateCanvas}
              className={`p-1 rounded-md ${
                isDark
                  ? 'hover:bg-white/10 text-white/70 hover:text-white'
                  : 'hover:bg-black/10 text-zinc-700'
              }`}
              title="新建画布"
            >
              <Plus size={13} />
            </button>
          )}
        </div>
        {sidebarExpanded && canvasPanelOpen && (
          <div className="px-2 pb-2 max-h-56 overflow-y-auto space-y-0.5 scrollbar-hide">
            {canvasLoading && (
              <div
                className={`flex items-center gap-2 px-2 py-2 text-[11px] ${
                  isDark ? 'text-white/40' : 'text-zinc-500'
                }`}
              >
                <Loader2 size={12} className="animate-spin" /> 加载中...
              </div>
            )}
            {!canvasLoading && canvases.length === 0 && (
              <div
                className={`text-center py-3 text-[11px] ${
                  isDark ? 'text-white/40' : 'text-zinc-500'
                }`}
              >
                <p>还没有画布</p>
                <button
                  onClick={handleCreateCanvas}
                  className="mt-1.5 px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 text-[10px] hover:bg-emerald-500/30"
                >
                  + 新建第一个画布
                </button>
              </div>
            )}
            {canvases.map((c) => {
              const isActive = c.id === activeId;
              const isEditing = editingId === c.id;
              const needConfirm = confirmDelete === c.id;
              return (
                <div
                  key={c.id}
                  onClick={() => !isEditing && setActive(c.id)}
                  className={`group px-2 py-1 cursor-pointer text-[11px] transition-colors rounded-md ${
                    isActive
                      ? isDark
                        ? 'bg-white/10 text-white'
                        : 'bg-black/10 text-zinc-900'
                      : isDark
                        ? 'text-white/70 hover:bg-white/5'
                        : 'text-zinc-700 hover:bg-black/5'
                  }`}
                >
                  {isEditing ? (
                    <input
                      autoFocus
                      value={editingName}
                      onChange={(e) => setEditingName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') submitEdit();
                        if (e.key === 'Escape') setEditingId(null);
                      }}
                      onBlur={submitEdit}
                      className={`w-full px-1.5 py-0.5 rounded text-[11px] outline-none border ${
                        isDark
                          ? 'bg-zinc-800 border-white/20 text-white'
                          : 'bg-white border-black/20'
                      }`}
                    />
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <div className="flex-1 min-w-0">
                        <div className="truncate font-medium">{c.name}</div>
                        <div
                          className={`text-[10px] ${
                            isDark ? 'text-white/30' : 'text-zinc-400'
                          }`}
                        >
                          {c.nodeCount} 个节点
                        </div>
                      </div>
                      <div className="opacity-0 group-hover:opacity-100 flex items-center gap-0.5 transition-opacity">
                        {needConfirm ? (
                          <>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteCanvas(c.id);
                              }}
                              className="p-0.5 rounded hover:bg-red-500/20 text-red-400"
                              title="确认删除"
                            >
                              <Check size={11} />
                            </button>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirmDelete(null);
                              }}
                              className={`p-0.5 rounded ${
                                isDark ? 'hover:bg-white/10' : 'hover:bg-black/10'
                              }`}
                            >
                              <X size={11} />
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                startEdit(c.id, c.name);
                              }}
                              className={`p-0.5 rounded ${
                                isDark ? 'hover:bg-white/10' : 'hover:bg-black/10'
                              }`}
                              title="重命名"
                            >
                              <Edit2 size={10} />
                            </button>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirmDelete(c.id);
                              }}
                              className={`p-0.5 rounded ${
                                isDark
                                  ? 'hover:bg-red-500/20 text-red-400'
                                  : 'hover:bg-red-100 text-red-600'
                              }`}
                              title="删除"
                            >
                              <Trash2 size={10} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 搜索框 */}
      {sidebarExpanded && (
        <div
          className={`t8-sidebar-search-row p-2 border-b ${
            isDark ? 'border-white/10' : 'border-black/10'
          }`}
        >
          <div
            className={`t8-sidebar-search-box flex items-center gap-2 px-2 py-1.5 rounded-md ${isDark ? 'bg-white/5' : 'bg-black/5'}`}
          >
            <Search size={14} className="opacity-60" />
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              onCompositionStart={(e) => e.stopPropagation()}
              onCompositionEnd={(e) => e.stopPropagation()}
              onKeyDown={(e) => e.stopPropagation()}
              onKeyUp={(e) => e.stopPropagation()}
              placeholder="搜索节点..."
              className={`flex-1 bg-transparent outline-none text-xs ${
                isDark
                  ? 'text-white placeholder:text-white/30'
                  : 'text-zinc-900 placeholder:text-zinc-400'
              }`}
            />
          </div>
        </div>
      )}

      {/* 节点分组列表 */}
      <div className={`flex-1 overflow-y-auto p-2 space-y-1 scrollbar-hide ${!sidebarExpanded ? 'justify-center items-center flex' : ''}`}>
        {sidebarExpanded ? (
          Object.entries(NODE_GROUPS).map(([key, group]) => {
            const visible = filterNodes(group.nodes);
            if (visible.length === 0) return null;
            const isCollapsed = collapsed[key];
            return (
              <div key={key} className="mb-1">
                <button
                  onClick={() => toggle(key)}
                  className={`w-full flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wider ${
                    isDark
                      ? 'text-white/50 hover:text-white/80'
                      : 'text-zinc-500 hover:text-zinc-800'
                  }`}
                >
                  {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                  <span className="flex-1 text-left">{group.label}</span>
                  <span className="opacity-60">{visible.length}</span>
                </button>
                {!isCollapsed && <div className="space-y-0.5 mt-0.5">{visible.map(renderNode)}</div>}
              </div>
            );
          })
        ) : (
          <div className="flex flex-col items-center gap-2 opacity-50">
            <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${isDark ? 'bg-white/10' : 'bg-black/10'}`}>
              <FolderOpen size={16} className={isDark ? 'text-white/50' : 'text-zinc-500'} />
            </div>
            <span className={`text-[8px] ${isDark ? 'text-white/50' : 'text-zinc-500'}`}>侧边栏</span>
          </div>
        )}
      </div>
    </div>
  );
}
