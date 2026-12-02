import { memo, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  Undo2,
  Redo2,
  Copy,
  ClipboardPaste,
  Trash2,
  Download,
  Upload,
  Sparkles,
  HelpCircle,
  X,
  Play,
  Square,
  Magnet,
  Bell,
  BellOff,
  Search,
  Terminal as TerminalIcon,
  LayoutGrid,
  AlignStartVertical,
  AlignCenterVertical,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignCenterHorizontal,
  AlignEndHorizontal,
  AlignHorizontalSpaceBetween,
  AlignVerticalSpaceBetween,
  Grid3x3,
  Workflow,
  Eye,
  EyeOff,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { useThemeStore } from '../stores/theme';
import { useLogStore } from '../stores/logs';
import { useTaskCompletionSoundStore } from '../stores/taskCompletionSound';
import { useShortcutStore } from '../stores/shortcuts';
import { CANVAS_TEMPLATES, type CanvasTemplate } from '../config/canvasTemplates';
import {
  DEFAULT_SHORTCUTS,
  formatShortcutCombo,
  formatShortcutList,
  keyboardEventToShortcutCombo,
  validateShortcutCombo,
  type ShortcutAction,
  type ShortcutCombo,
} from '../utils/keyboardShortcuts';
import type { NodeAlignAction } from '../utils/nodeAlign';
import type { EdgePathMode } from './edges/edgePathModeContext';

interface CanvasToolbarProps {
  canUndo: boolean;
  canRedo: boolean;
  selectedCount: number;
  clipboardCount: number;
  onUndo: () => void;
  onRedo: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onDelete: () => void;
  onExport: () => void;
  onImport: () => void;
  onApplyTemplate: (tpl: CanvasTemplate) => void;
  onFindNodeBySearch: () => void;
  // 批量运行
  onRunAll: () => void;
  onCancelRun: () => void;
  isRunning: boolean;
  batchTotal: number;
  batchDone: number;
  // 吸附开关
  snapEnabled: boolean;
  onToggleSnap: () => void;
  onAlignSelection: (action: NodeAlignAction) => void;
  edgePathMode: EdgePathMode;
  onToggleEdgePathMode: () => void;
  edgesHidden: boolean;
  onToggleEdgesHidden: () => void;
  children?: ReactNode;
}

const CanvasToolbar = memo(function CanvasToolbar({
  canUndo,
  canRedo,
  selectedCount,
  clipboardCount,
  onUndo,
  onRedo,
  onCopy,
  onPaste,
  onDelete,
  onExport,
  onImport,
  onApplyTemplate,
  onFindNodeBySearch,
  onRunAll,
  onCancelRun,
  isRunning,
  batchTotal,
  batchDone,
  snapEnabled,
  onToggleSnap,
  onAlignSelection,
  edgePathMode,
  onToggleEdgePathMode,
  edgesHidden,
  onToggleEdgesHidden,
  children,
}: CanvasToolbarProps) {
  const { theme } = useThemeStore();
  const isDark = theme === 'dark';
  const termOpen = useLogStore((s) => s.open);
  const termUnread = useLogStore((s) => s.unread);
  const toggleTerm = useLogStore((s) => s.toggleOpen);
  const completionSoundEnabled = useTaskCompletionSoundStore((s) => s.enabled);
  const toggleCompletionSound = useTaskCompletionSoundStore((s) => s.toggleEnabled);
  const shortcuts = useShortcutStore((s) => s.shortcuts);
  const setActionShortcuts = useShortcutStore((s) => s.setActionShortcuts);
  const clearActionShortcuts = useShortcutStore((s) => s.clearActionShortcuts);
  const resetShortcutAction = useShortcutStore((s) => s.resetAction);
  const resetAllShortcuts = useShortcutStore((s) => s.resetAll);
  const [tplOpen, setTplOpen] = useState(false);
  const [alignOpen, setAlignOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [toolbarCollapsed, setToolbarCollapsed] = useState(false);
  const [recordingActionId, setRecordingActionId] = useState<string | null>(null);
  const [shortcutMessage, setShortcutMessage] = useState<string>('');
  const tplRef = useRef<HTMLDivElement>(null);
  const alignRef = useRef<HTMLDivElement>(null);
  const groupedShortcutActions = useMemo(() => {
    const groups = new Map<string, ShortcutAction[]>();
    for (const action of DEFAULT_SHORTCUTS) {
      groups.set(action.group, [...(groups.get(action.group) || []), action]);
    }
    return Array.from(groups.entries());
  }, []);

  const shortcutText = (actionId: string) => formatShortcutList(shortcuts[actionId]);

  useEffect(() => {
    if (!tplOpen) return;
    const onClick = (e: MouseEvent) => {
      if (tplRef.current && !tplRef.current.contains(e.target as Node)) {
        setTplOpen(false);
      }
    };
    window.addEventListener('mousedown', onClick);
    return () => window.removeEventListener('mousedown', onClick);
  }, [tplOpen]);

  useEffect(() => {
    if (!alignOpen) return;
    const onClick = (e: MouseEvent) => {
      if (alignRef.current && !alignRef.current.contains(e.target as Node)) {
        setAlignOpen(false);
      }
    };
    window.addEventListener('mousedown', onClick);
    return () => window.removeEventListener('mousedown', onClick);
  }, [alignOpen]);

  useEffect(() => {
    if (selectedCount === 0) setAlignOpen(false);
  }, [selectedCount]);

  useEffect(() => {
    if (!recordingActionId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
        setRecordingActionId(null);
        setShortcutMessage('');
        return;
      }
      const combo = keyboardEventToShortcutCombo(event);
      const validation = validateShortcutCombo(combo);
      if (!validation.ok || !combo) {
        const reason = validation.reason === 'reserved'
          ? '这个快捷键会和浏览器或系统冲突，换一个吧。'
          : '请按一个包含普通按键的快捷键。';
        setShortcutMessage(reason);
        return;
      }
      const result = setActionShortcuts(recordingActionId, [combo]);
      if (!result.ok) {
        const conflictText = result.conflicts?.map((item) => item.label).join('、') || '其他动作';
        setShortcutMessage(`快捷键已被「${conflictText}」占用。`);
        return;
      }
      setRecordingActionId(null);
      setShortcutMessage(`已设置为 ${formatShortcutCombo(combo)}。`);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [recordingActionId, setActionShortcuts]);

  const baseBtn = `t8-toolbar-button relative flex items-center justify-center w-8 h-8 rounded-md transition-colors ${
        isDark ? 'text-zinc-200 hover:bg-white/10' : 'text-zinc-700 hover:bg-black/5'
      }`;
  const disabledCls = 'opacity-30 cursor-not-allowed pointer-events-none';
  const sep = `w-px self-stretch mx-1 ${isDark ? 'bg-white/10' : 'bg-black/10'}`;

  const containerCls = `t8-toolbar-panel flex items-center gap-0.5 px-1.5 py-1 rounded-lg backdrop-blur shadow-lg border ${
        isDark ? 'bg-zinc-900/90 border-white/10' : 'bg-white/95 border-black/10'
      }`;

  const kbdCls = isDark
      ? 'bg-white/10 text-white'
      : 'bg-white border border-black/10 text-zinc-900';
  const compactBtnCls = `rounded px-2 py-1 text-[10px] font-semibold transition-colors ${
        isDark ? 'bg-white/10 text-white hover:bg-white/15' : 'bg-black/5 text-zinc-700 hover:bg-black/10'
      }`;
  const dangerBtnCls = `rounded px-2 py-1 text-[10px] font-semibold transition-colors ${
        isDark ? 'bg-rose-500/15 text-rose-100 hover:bg-rose-500/25' : 'bg-rose-500/10 text-rose-700 hover:bg-rose-500/20'
      }`;
  const renderShortcutChips = (combos: ShortcutCombo[]) => {
    if (!combos.length) {
      return (
        <span className={`text-[11px] ${isDark ? 'text-white/45' : 'text-zinc-500'}`}>
          未设置
        </span>
      );
    }
    return combos.map((combo) => (
      <kbd key={formatShortcutCombo(combo)} className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${kbdCls}`}>
        {formatShortcutCombo(combo)}
      </kbd>
    ));
  };
  const readonlyMouseShortcuts = [
    ['鼠标拖拽连线', '连接节点'],
    [`按住 ${shortcutText('connection.pan-mode')} 并拖拽`, '开启/关闭连线导航模式'],
    ['左键拖动画布', '平移画布'],
    ['Ctrl + 左键拖动', '框选多个节点'],
    ['右键点击节点 / 区域', '弹出菜单'],
    ['滚轮 / 触控板', '缩放画布'],
    [`${shortcutText('connection.pan-mode')} + 拖拽`, '平移画布(备用)'],
  ];
  const closeShortcutPanel = () => {
    setHelpOpen(false);
    setRecordingActionId(null);
    setShortcutMessage('');
  };
  const runAlignAction = (action: NodeAlignAction) => {
    onAlignSelection(action);
    setAlignOpen(false);
  };

  const alignPanelButton = (
    action: NodeAlignAction,
    label: string,
    Icon: typeof AlignStartVertical,
    minCount = 2,
  ) => {
    const disabled = selectedCount < minCount;
    return (
      <button
        type="button"
        className={`${compactBtnCls} flex items-center justify-center gap-1 ${disabled ? disabledCls : ''}`}
        onClick={() => runAlignAction(action)}
        title={disabled ? `至少选择 ${minCount} 个节点` : label}
      >
        <Icon size={13} />
        <span>{label}</span>
      </button>
    );
  };

  return (
    <div className="t8-canvas-toolbar absolute top-3 right-3 z-20 flex items-start gap-2 select-none">
    <div className={containerCls}>
      {toolbarCollapsed ? (
        <button
          className={baseBtn}
          onClick={() => setToolbarCollapsed(false)}
          title="展开画布工具条"
          aria-label="展开画布工具条"
        >
          <ChevronLeft size={16} />
        </button>
      ) : <>
      <button className={baseBtn} onClick={onUndo} title="撤销" aria-label="撤销"><Undo2 size={15} /></button>
      <button className={baseBtn} onClick={onRedo} title="重做" aria-label="重做"><Redo2 size={15} /></button>
      <div className={sep} />
      <button className={baseBtn} onClick={onCopy} title="复制" aria-label="复制"><Copy size={15} /></button>
      <button className={baseBtn} onClick={onPaste} title="粘贴" aria-label="粘贴"><ClipboardPaste size={15} /></button>
      <button className={baseBtn} onClick={onDelete} title="删除" aria-label="删除"><Trash2 size={15} /></button>
      <div className={sep} />
      <button className={baseBtn} onClick={onImport} title="导入" aria-label="导入"><Upload size={15} /></button>
      <button className={baseBtn} onClick={onExport} title="导出" aria-label="导出"><Download size={15} /></button>
      <button className={baseBtn} onClick={onFindNodeBySearch} title="搜索节点" aria-label="搜索节点"><Search size={15} /></button>
      <div className={sep} />
      <button className={baseBtn} onClick={() => setTplOpen((v) => !v)} title="模板" aria-label="模板"><Sparkles size={15} /></button>
      <button className={baseBtn} onClick={() => setAlignOpen((v) => !v)} title="对齐" aria-label="对齐"><LayoutGrid size={15} /></button>
      <button className={`${baseBtn} ${!snapEnabled ? '' : ''}`} onClick={onToggleSnap} title="吸附" aria-label="吸附"><Magnet size={15} /></button>
      <button className={baseBtn} onClick={onToggleEdgePathMode} title="连线模式" aria-label="连线模式"><Workflow size={15} /></button>
      <button
        type="button"
        className={`${baseBtn}${edgesHidden ? (isDark ? ' bg-white/15' : ' bg-black/10') : ''}`}
        onClick={onToggleEdgesHidden}
        title={edgesHidden ? '显示连线' : '隐藏连线'}
        aria-label="隐藏连线"
        aria-pressed={edgesHidden}
      >
        {edgesHidden ? <EyeOff size={15} /> : <Eye size={15} />}
      </button>
      <button className={baseBtn} onClick={() => setHelpOpen((v) => !v)} title="快捷键" aria-label="快捷键"><HelpCircle size={15} /></button>
      <button
        className={`${baseBtn} ${
          termOpen
            ? isDark
              ? 'text-emerald-300 bg-emerald-500/15'
              : 'text-emerald-600 bg-emerald-500/10'
            : ''
        }`}
        onClick={toggleTerm}
        title={termOpen ? '关闭终端' : `打开终端${termUnread > 0 ? ` (${termUnread} 未读)` : ''}`}
        aria-label={termOpen ? '关闭终端' : '打开终端'}
        aria-pressed={termOpen}
      >
        <TerminalIcon size={15} />
        {!termOpen && termUnread > 0 && (
          <span className="absolute -top-1 -right-1 rounded bg-rose-500 px-1 py-0.5 text-[9px] leading-none text-white">
            {termUnread}
          </span>
        )}
      </button>
      {children}
      <div className={sep} />
      <button
        className={baseBtn}
        onClick={() => setToolbarCollapsed(true)}
        title="收起画布工具条"
        aria-label="收起画布工具条"
      >
        <ChevronRight size={16} />
      </button>
      {tplOpen && (
        <div ref={tplRef} className={`absolute right-0 top-full mt-2 z-50 w-64 rounded-lg border shadow-xl ${isDark ? 'border-white/10 bg-zinc-950 text-zinc-100' : 'border-black/10 bg-white text-zinc-900'}`}>
          <div className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wider">插入模板</div>
          <div className="max-h-72 overflow-y-auto">
            {CANVAS_TEMPLATES.map((tpl) => (
              <button key={tpl.id} type="button" className={`w-full text-left px-3 py-2 ${isDark ? 'hover:bg-white/10' : 'hover:bg-black/5'}`} onClick={() => { onApplyTemplate(tpl); setTplOpen(false); }}>
                {tpl.name}
              </button>
            ))}
          </div>
        </div>
      )}
      {alignOpen && (
        <div ref={alignRef} className={`absolute right-0 top-full mt-2 z-50 w-72 rounded-lg border p-2 shadow-xl ${isDark ? 'border-white/10 bg-zinc-950 text-zinc-100' : 'border-black/10 bg-white text-zinc-900'}`}>
          <div className={`mb-2 px-1 text-[11px] font-bold ${isDark ? 'text-white/70' : 'text-zinc-600'}`}>对齐选区</div>
          <div className="grid grid-cols-3 gap-1.5">
            {alignPanelButton('align-left', '左', AlignStartVertical)}
            {alignPanelButton('align-center-x', '水平中', AlignCenterVertical)}
            {alignPanelButton('align-right', '右', AlignEndVertical)}
            {alignPanelButton('align-top', '上', AlignStartHorizontal)}
            {alignPanelButton('align-center-y', '垂直中', AlignCenterHorizontal)}
            {alignPanelButton('align-bottom', '下', AlignEndHorizontal)}
          </div>
          <div className={`my-2 h-px ${isDark ? 'bg-white/10' : 'bg-black/10'}`} />
          <div className="grid grid-cols-2 gap-1.5">
            {alignPanelButton('distribute-x', '水平等距', AlignHorizontalSpaceBetween, 3)}
            {alignPanelButton('distribute-y', '垂直等距', AlignVerticalSpaceBetween, 3)}
            {alignPanelButton('snap-grid', '吸附网格', Magnet, 1)}
            {alignPanelButton('arrange-grid', '整理网格', Grid3x3, 2)}
          </div>
        </div>
      )}
      {helpOpen && (
        <div className={`absolute right-0 top-full mt-2 z-50 w-[30rem] rounded-lg border p-3 shadow-xl ${isDark ? 'border-white/10 bg-zinc-950 text-zinc-100' : 'border-black/10 bg-white text-zinc-900'}`}>
          <div className="flex items-center justify-between mb-3">
            <div className="text-sm font-semibold">快捷键</div>
            <button type="button" className={compactBtnCls} onClick={closeShortcutPanel}><X size={13} /></button>
          </div>
          <div className="space-y-2 max-h-[32rem] overflow-y-auto pr-1">
            {groupedShortcutActions.map(([group, actions]) => (
              <section key={group} className="space-y-2">
                <div className={`text-[11px] font-semibold uppercase tracking-wide ${isDark ? 'text-white/55' : 'text-zinc-500'}`}>{group}</div>
                <div className="space-y-2">
                  {actions.map((action) => {
                    const combos = shortcuts[action.id] || [];
                    const isRecording = recordingActionId === action.id;
                    return (
                      <div key={action.id} className={`grid grid-cols-1 sm:grid-cols-[minmax(130px,1fr)_minmax(150px,1.1fr)_auto] items-center gap-3 px-3 py-2 rounded-md border ${isDark ? 'bg-white/5 border-white/10' : 'bg-white border-black/10'}`}>
                        <div className="min-w-0">
                          <div className="font-semibold truncate">{action.label}</div>
                          <div className={`text-[11px] ${isDark ? 'text-white/45' : 'text-zinc-500'}`}>{action.description}</div>
                        </div>
                        <div className="flex flex-wrap gap-1.5">{renderShortcutChips(combos)}</div>
                        <div className="flex gap-1.5 justify-end">
                          <button type="button" className={isRecording ? dangerBtnCls : compactBtnCls} onClick={() => setRecordingActionId(action.id)}>{isRecording ? '按键中' : '录制'}</button>
                          <button type="button" className={dangerBtnCls} onClick={() => { clearActionShortcuts(action.id); setRecordingActionId(null); }}>清空</button>
                          <button type="button" className={compactBtnCls} onClick={() => { resetShortcutAction(action.id); setRecordingActionId(null); }}>默认</button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </div>
      )}
      </>}
    </div>
    </div>
  );
});

export default CanvasToolbar;
