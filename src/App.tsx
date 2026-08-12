﻿﻿﻿﻿﻿﻿﻿﻿﻿import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Moon, Settings, Sun, Wifi, WifiOff, Sparkles, Cloud, ExternalLink, Copy, Check, Gift, Heart, PlayCircle, Bell, Wand2, Globe, MessageCircle, CalendarDays, Rocket, Library, Palette, History } from 'lucide-react';
import { useThemeStore } from './stores/theme';
import { useApiKeysStore } from './stores/apiKeys';
import { useShortcutStore } from './stores/shortcuts';
import { useCanvasStore } from './stores/canvas';
import Sidebar from './components/Sidebar';
import type { AddNodeFn, InsertWorkflowFn } from './components/Canvas';
import AppUpdaterButton from './components/AppUpdaterButton';
import MaterialContextMenu from './components/MaterialContextMenu';
import ErrorBoundary from './components/ErrorBoundary';
import { RHToolsProvider } from './providers/RHToolsProvider';
import * as api from './services/api';
import type { NodeType } from './types/canvas';
import type { GenerationHistoryItem, ResourceItem } from './services/api';
import { applyThemeTemplate } from './theme/applyTheme';
import { resolveThemeTemplate } from './theme/defaultTemplates';
import { materialSetItemsToData, type MaterialSetKind, type MaterialSetItem } from './utils/materialSet';
import { workflowManifestToFragment } from './utils/workflowResource';
import { matchesAnyShortcut } from './utils/keyboardShortcuts';
import { LocalModalSlot, LocalTopbarSlot } from 'virtual:t8-local-extensions';

const Canvas = lazy(() => import('./components/Canvas'));
const ApiSettingsModal = lazy(() => import('./components/ApiSettings'));
const ResourceLibraryDrawer = lazy(() => import('./components/ResourceLibraryDrawer'));
const GenerationHistoryDrawer = lazy(() => import('./components/GenerationHistoryDrawer'));
const ThemeTemplateManager = lazy(() => import('./components/ThemeTemplateManager'));

// vite.config 注入的编译期常量（与 package.json 同步），勿硬编码 v1.x.x
declare const __APP_VERSION__: string;

function isShortcutTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable ||
    Boolean(target.closest('[contenteditable="true"]'))
  );
}

function poseBackupToNodeData(value: unknown): Record<string, any> | null {
  const raw = value && typeof value === 'object' ? (value as Record<string, any>) : null;
  const backup = raw?.schema === 't8-pose-master-resource' ? raw.poseBackup : raw;
  if (!backup || typeof backup !== 'object' || (backup as any).schema !== 't8-pose-master') return null;
  const pose = backup as Record<string, any>;
  const people = Array.isArray(pose.people)
    ? pose.people
    : pose.hasPeople === false
      ? []
      : pose.points
        ? [pose.points]
        : [];
  const prompt = typeof pose.prompt === 'string' ? pose.prompt : '';
  return {
    kind: 'pose-master',
    posePoints: pose.points,
    posePointVersion: Number(pose.pointVersion) || 4,
    poseHasPeople: pose.hasPeople !== false,
    posePeople: people,
    poseActivePersonIndex: 0,
    poseHandControls: pose.handControls,
    posePresetId: typeof pose.presetId === 'string' ? pose.presetId : 'standing',
    poseViewId: typeof pose.viewId === 'string' ? pose.viewId : 'front',
    poseShotId: typeof pose.shotId === 'string' ? pose.shotId : 'full-body',
    poseIntensityId: typeof pose.intensityId === 'string' ? pose.intensityId : 'natural',
    poseLanguage: pose.language === 'zh' ? 'zh' : 'en',
    poseCustomText: typeof pose.custom === 'string' ? pose.custom : '',
    poseCanvasRatioId: typeof pose.canvasRatioId === 'string' ? pose.canvasRatioId : 'default',
    poseCanvasCustomWidth: Number(pose.canvasCustomWidth) || 620,
    poseCanvasCustomHeight: Number(pose.canvasCustomHeight) || 520,
    prompt,
    text: prompt,
    outputText: prompt,
    posePrompt: prompt,
    metadata: {
      schema: 't8-pose-master',
      resourceRestoredAt: Date.now(),
      sourceName: typeof pose.name === 'string' ? pose.name : '',
    },
  };
}

async function poseResourceToNodeData(item: ResourceItem): Promise<Record<string, any> | null> {
  if (item.kind !== 'pose' || !item.fileUrl) return null;
  const res = await fetch(item.fileUrl);
  if (!res.ok) throw new Error(`读取姿势资源失败: HTTP ${res.status}`);
  return poseBackupToNodeData(await res.json());
}

async function workflowResourceToFragment(item: ResourceItem) {
  if (item.kind !== 'workflow' || !item.fileUrl) return null;
  const res = await fetch(item.fileUrl);
  if (!res.ok) throw new Error(`读取工作流资源失败: HTTP ${res.status}`);
  return workflowManifestToFragment(await res.json());
}


function InfiniteCanvasBootLoading() {
  return (
    <div className="t8-boot-screen" role="status" aria-label="正在打开 睿江数字">
      <img className="t8-boot-art" src="/infinite-canvas-loading.png" alt="" aria-hidden="true" />
      <div className="t8-boot-progress-shell" aria-hidden="true">
        <span className="t8-boot-progress-label">正在启动 睿江数字...</span>
        <div className="t8-boot-progress-track">
          <span className="t8-boot-progress-fill" />
          <span className="t8-boot-progress-spark" />
        </div>
        <span className="t8-boot-progress-percent">Loading</span>
      </div>
    </div>
  );
}

/**
 * T8-penguin-canvas 应用根组件 (Phase 1)
 * 布局: [侧边栏(画布管理 + 节点列表)] [画布主体] + 头部状态栏
 */
function App() {
  const { theme, style, templateId, customTemplates, toggleTheme, loadCustomTemplates } = useThemeStore();
  const { load: loadSettings } = useApiKeysStore();
  const shortcuts = useShortcutStore((s) => s.shortcuts);
  const activeCanvasId = useCanvasStore((s) => s.activeId);
  const canvasLoading = useCanvasStore((s) => s.loading);
  const loadCanvases = useCanvasStore((s) => s.loadCanvases);
  const currentTemplate = useMemo(
    () => resolveThemeTemplate(templateId, customTemplates),
    [templateId, customTemplates],
  );
  const [backendStatus, setBackendStatus] = useState<'checking' | 'ok' | 'error'>('checking');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [resourceOpen, setResourceOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [themeManagerOpen, setThemeManagerOpen] = useState(false);
  // 「最新应用」推广浮层开关
  const [appOpen, setAppOpen] = useState(false);
  const appWrapRef = useRef<HTMLDivElement>(null);
  // 画布接收节点添加的 ref(从 Sidebar -> Canvas)
  const addNodeRef = useRef<AddNodeFn | null>(null);
  const insertWorkflowRef = useRef<InsertWorkflowFn | null>(null);

  // 「最新应用」浮层: 点击容器外部 / 按 ESC 自动关闭
  useEffect(() => {
    if (!appOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (!appWrapRef.current) return;
      if (!appWrapRef.current.contains(e.target as Node)) setAppOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAppOpen(false);
    };
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [appOpen]);

  useEffect(() => {
    const hasOpenTopSurface = appOpen || resourceOpen || historyOpen;
    if (!hasOpenTopSurface) return;

    const onDocPointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;
      if (
        target.closest('.t8-topbar') ||
        target.closest('.resource-library-drawer') ||
        target.closest('.generation-history-drawer') ||
        target.closest('[data-canvas-floating-ui]') ||
        target.closest('.react-flow__node') ||
        target.closest('.react-flow__edge') ||
        target.closest('.react-flow__controls') ||
        target.closest('.react-flow__minimap') ||
        target.closest('.t8-control-rail')
      ) {
        return;
      }

      setAppOpen(false);
      setResourceOpen(false);
      setHistoryOpen(false);
    };

    document.addEventListener('pointerdown', onDocPointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', onDocPointerDown, true);
    };
  }, [appOpen, resourceOpen, historyOpen]);

  // 将主题状态注入 <html> 供 CSS 选择器使用
  useEffect(() => {
    const root = document.documentElement;
    applyThemeTemplate(currentTemplate, theme);
    // 全局禁用拼写检查(节点提示词为中文/@变量语法,不需红色波浪线干扰)
    // spellcheck 属性 HTML 标准上是可继承的 → 根上设一次,所有后代 textarea/input 都生效
    root.setAttribute('spellcheck', 'false');
    document.body.setAttribute('spellcheck', 'false');
  }, [currentTemplate, theme]);

  // 全局 MutationObserver: 为动态挂载的 textarea / input 自动设置 spellcheck=false
  // (Chromium 对 textarea 默认 spellcheck=true,不会从祖先继承 → 需逐个设置)
  //
  // 同时：全局为所有 textarea / input / select 添加 `nodrag` + `nowheel` className
  // — xyflow v12 识别 `nodrag` 后不触发节点拖动，避免「框选文字时整个节点跟着鼠标走」
  // — `nowheel` 让 textarea 内部可独立滚轮滚动，不被 xyflow 接管为画布缩放
  // — 不覆盖节点原有 className(classList.add 只追加)，零侵入
  useEffect(() => {
    const apply = (el: Element) => {
      const tag = el.tagName;
      if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT') {
        if (tag !== 'SELECT') {
          el.setAttribute('spellcheck', 'false');
          el.setAttribute('autocorrect', 'off');
          el.setAttribute('autocapitalize', 'off');
        }
        // xyflow noDragClassName / noWheelClassName 默认 'nodrag' / 'nowheel'
        // 加上后该元素上的 pointerdown 不会被 xyflow 当作节点拖拽启动
        el.classList.add('nodrag', 'nowheel');
      }
    };
    // 初始扫描
    document.querySelectorAll('textarea, input, select').forEach(apply);
    // 增量监听
    const mo = new MutationObserver((muts) => {
      for (const m of muts) {
        m.addedNodes.forEach((n) => {
          if (n.nodeType !== 1) return;
          const el = n as Element;
          apply(el);
          el.querySelectorAll?.('textarea, input, select').forEach(apply);
        });
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);

  // 启动探测后端
  useEffect(() => {
    const check = async () => {
      const ok = await api.checkBackendStatus();
      setBackendStatus(ok ? 'ok' : 'error');
    };
    check();
    const t = window.setInterval(check, 15_000);
    return () => window.clearInterval(t);
  }, []);

  // 预加载 settings
  useEffect(() => {
    loadSettings();
    loadCustomTemplates();
  }, [loadSettings, loadCustomTemplates]);

  useEffect(() => {
    if (backendStatus !== 'ok' || activeCanvasId || canvasLoading) return;
    void loadCanvases();
  }, [activeCanvasId, backendStatus, canvasLoading, loadCanvases]);

  // 资源库快捷键：未选中任何节点时打开 / 关闭资源库。输入框内不拦截，避免打断提示词编辑。
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!matchesAnyShortcut(shortcuts['global.resource-library'], e)) return;
      if (e.repeat) return;
      if (isShortcutTypingTarget(e.target)) return;
      if (document.querySelector('.react-flow__node.selected')) return;
      e.preventDefault();
      setHistoryOpen(false);
      setResourceOpen((open) => !open);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shortcuts]);

  const isDark = theme === 'dark';
  const isRh = currentTemplate.visuals?.style === 'rh';

  const handleAddNode = (type: NodeType) => {
    addNodeRef.current?.(type);
  };

  const handleInsertResource = async (item: ResourceItem) => {
    if (item.kind === 'pose') {
      const poseData = await poseResourceToNodeData(item);
      if (!poseData) throw new Error('姿势资源格式无效');
      addNodeRef.current?.('pose-master', { data: poseData });
      void api.updateResourceItem(item.id, { touch: true });
      return;
    }
    if (item.kind === 'workflow') {
      const fragment = await workflowResourceToFragment(item);
      if (!fragment) throw new Error('工作流资源格式无效');
      insertWorkflowRef.current?.(fragment, { title: item.title || '工作流' });
      void api.updateResourceItem(item.id, { touch: true });
      return;
    }
    if (item.kind === 'set' && item.materialSetKind && item.materialSetItems?.length) {
      addNodeRef.current?.('material-set', {
        data: materialSetItemsToData(
          item.materialSetKind as MaterialSetKind,
          item.materialSetItems as MaterialSetItem[],
        ),
      });
      return;
    }
    const mediaKind = item.kind === 'panorama' ? 'image' : item.kind;
    const data: Record<string, any> = {
      uploadType: mediaKind,
      fileName: item.title || item.originalName || '资源库素材',
      fileSize: item.size || 0,
      mime: item.mime || '',
    };
    if (mediaKind === 'image') {
      data.imageUrl = item.fileUrl;
    } else if (mediaKind === 'video') {
      data.videoUrl = item.fileUrl;
    } else if (mediaKind === 'audio') {
      data.audioUrl = item.fileUrl;
    }
    addNodeRef.current?.('upload', { data });
  };

  const handleInsertHistoryItem = async (item: GenerationHistoryItem) => {
    await handleInsertResource({
      id: `history-${item.id}`,
      kind: item.kind,
      categoryId: '',
      title: item.title,
      originalName: item.originalName || item.title,
      fileUrl: item.fileUrl,
      thumbUrl: item.thumbUrl,
      mime: item.mime,
      size: item.size,
      tags: ['history'],
      favorite: false,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    });
  };

  const openLatestAppUrl = (url: string) => {
    setAppOpen(false);
    const openExternal = window.t8pc?.openExternal;
    if (openExternal) {
      void openExternal(url).catch(() => {});
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <RHToolsProvider>
    <div
      className={`t8-app-shell h-screen flex flex-col overflow-hidden ${
        isDark ? 'bg-zinc-950 text-white' : 'bg-zinc-50 text-zinc-900'
      } ${isRh ? 't8-app-shell--rh' : ''}`}
      style={{ background: 'var(--t8-bg-app)', color: 'var(--t8-text-main)' }}
    >
      {/* 头部状态栏 */}
      <header
        className={`t8-topbar flex items-center justify-between px-4 py-2 border-b ${
          isDark ? 'bg-zinc-900 border-white/10' : 'bg-white border-black/10'
        }`}
      >
        <div className="flex items-center gap-3">
          {isRh ? (
            <div className="t8-rh-brand flex items-center gap-2">
              <span className="t8-rh-brand__mark">
                <Cloud size={16} />
              </span>
              <div className="min-w-0">
                <h1 className="t8-rh-brand__title text-[14px] font-black leading-none">
                  RH · 睿江数字
                </h1>
                <div className="t8-rh-brand__sub text-[9px] font-bold tracking-wide leading-none mt-0.5">
                  RUNNINGHUB WORKSPACE
                </div>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <img className="h-6 w-6 rounded-md" src="/hz-logo.png" alt="" aria-hidden="true" />
              <h1 className="text-sm font-semibold">睿江数字</h1>
            </div>
          )}
          <span
            className={`t8-topbar-status-chip text-[10px] px-1.5 py-0.5 rounded ${
              isDark ? 'bg-white/10 text-white/60' : 'bg-black/5 text-zinc-500'
            }`}
          >
            v{__APP_VERSION__}
          </span>
          <div
            className={`t8-topbar-status-chip flex items-center gap-1.5 text-[11px] ${
              backendStatus === 'ok'
                ? 'text-emerald-400'
                : backendStatus === 'error'
                  ? 'text-red-400'
                  : 'text-yellow-400'
            }`}
          >
            {backendStatus === 'ok' ? <Wifi size={12} /> : <WifiOff size={12} />}
            {backendStatus === 'ok' && '后端已连接'}
            {backendStatus === 'error' && '后端未连接'}
            {backendStatus === 'checking' && '检测中...'}
          </div>
        </div>
        <div className="flex items-center gap-1">
          <div ref={appWrapRef} className="relative" data-canvas-floating-ui onPointerDown={(e) => e.stopPropagation()}>
            <button
              type="button"
              aria-haspopup="dialog"
              aria-expanded={appOpen}
              onClick={(e) => {
                e.stopPropagation();
                setAppOpen((v) => !v);
              }}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium transition-all border ${
                isDark
                  ? appOpen
                    ? 'bg-orange-500/20 border-orange-400/50 text-orange-200 shadow-[0_0_12px_rgba(249,115,22,0.35)]'
                    : 'bg-orange-500/10 border-orange-500/30 text-orange-300 hover:bg-orange-500/20'
                  : appOpen
                    ? 'bg-orange-100 border-orange-400 text-orange-800'
                    : 'bg-orange-50 border-orange-300 text-orange-700 hover:bg-orange-100'
              }`}
              title="最新应用 · RunningHub 工作流 / API"
            >
              <Rocket size={14} />
              <span className="text-[11px]">最新应用</span>
            </button>

            {appOpen && (
              <div
                data-canvas-floating-ui
                role="dialog"
                aria-label="最新应用"
                className={`absolute right-0 top-full mt-2 z-[60] w-[360px] rounded-xl p-3 border shadow-2xl backdrop-blur-md animate-[fadeIn_.18s_ease-out] ${
                  isDark
                    ? 'bg-zinc-900/95 border-orange-400/20 shadow-orange-500/10'
                    : 'bg-white/95 border-orange-200 shadow-orange-500/10'
                }`}
                style={{ zoom: 1.5 }}
                onMouseDown={(e) => e.stopPropagation()}
              >
                <div className={`flex items-center gap-2 ${isDark ? 'text-orange-300' : 'text-orange-700'}`}>
                  <Rocket size={16} className="shrink-0" />
                  <span className="text-sm font-bold">最新应用 · RunningHub</span>
                </div>

                <button
                  type="button"
                  onClick={() => openLatestAppUrl('https://www.runninghub.cn/user-center/1819214514410942465/webapp?inviteCode=1c987d40')}
                  className={`mt-3 flex items-center justify-center gap-1.5 w-full py-2 rounded-lg text-xs font-semibold transition-all border ${
                    isDark
                      ? 'bg-gradient-to-r from-orange-500/20 to-amber-500/20 border-orange-400/40 text-orange-200 hover:from-orange-500/30 hover:to-amber-500/30 hover:border-orange-400/60 hover:shadow-[0_0_16px_rgba(249,115,22,0.35)]'
                      : 'bg-gradient-to-r from-orange-500 to-amber-500 border-amber-600 text-white hover:from-orange-600 hover:to-amber-600 hover:shadow-lg'
                  }`}
                >
                  <Globe size={14} className="shrink-0" />
                  <span>国内站 RunningHub.cn</span>
                  <ExternalLink size={11} className="opacity-70" />
                </button>

                <button
                  type="button"
                  onClick={() => openLatestAppUrl('https://www.runninghub.ai/user-center/1907375370302308353/webapp?inviteCode=1c987d40')}
                  className={`mt-2 flex items-center justify-center gap-1.5 w-full py-2 rounded-lg text-xs font-semibold transition-all border ${
                    isDark
                      ? 'bg-gradient-to-r from-amber-500/20 to-yellow-500/20 border-amber-400/40 text-amber-200 hover:from-amber-500/30 hover:to-yellow-500/30 hover:border-amber-400/60 hover:shadow-[0_0_16px_rgba(245,158,11,0.35)]'
                      : 'bg-gradient-to-r from-amber-400 to-yellow-400 border-amber-500 text-amber-900 hover:from-amber-500 hover:to-yellow-500 hover:shadow-lg'
                  }`}
                >
                  <Globe size={14} className="shrink-0" />
                  <span>海外站 RunningHub.ai</span>
                  <ExternalLink size={11} className="opacity-70" />
                </button>

                <div
                  className={`mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed ${
                    isDark
                      ? 'text-emerald-200/90 bg-emerald-500/10 border border-emerald-500/30 rounded-md px-2 py-1.5'
                      : 'text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-md px-2 py-1.5'
                  }`}
                >
                  <Sparkles
                    size={12}
                    className={`mt-0.5 shrink-0 ${isDark ? 'text-emerald-300' : 'text-emerald-600'}`}
                  />
                  <span>
                    使用邀请码
                    <span className={`font-semibold ${isDark ? 'text-emerald-200' : 'text-emerald-900'}`}> 1c987d40 </span>
                    注册，免费领取1000积分！
                  </span>
                </div>
              </div>
            )}
          </div>








          <button
            onClick={() => setThemeManagerOpen(true)}
            className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors border ${
              isDark
                ? 'bg-sky-500/10 border-sky-500/30 text-sky-300 hover:bg-sky-500/20'
                : 'bg-sky-50 border-sky-300 text-sky-700 hover:bg-sky-100'
            }`}
            title="主题模板"
          >
            <Palette size={14} />
            <span className="text-[11px] truncate">{currentTemplate.name}</span>
          </button>
          <LocalTopbarSlot isDark={isDark} />
          <button
            onClick={() => {
              setResourceOpen(false);
              setHistoryOpen(true);
            }}
            className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors border ${
              isDark
                ? 'bg-cyan-500/10 border-cyan-500/30 text-cyan-300 hover:bg-cyan-500/20'
                : 'bg-cyan-50 border-cyan-300 text-cyan-700 hover:bg-cyan-100'
            }`}
            title="历史记录"
          >
            <History size={14} />
            <span className="text-[11px]">历史记录</span>
          </button>
          <button
            onClick={() => {
              setHistoryOpen(false);
              setResourceOpen(true);
            }}
            className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors border ${
              isDark
                ? 'bg-fuchsia-500/10 border-fuchsia-500/30 text-fuchsia-300 hover:bg-fuchsia-500/20'
                : 'bg-fuchsia-50 border-fuchsia-300 text-fuchsia-700 hover:bg-fuchsia-100'
            }`}
            title="资源库"
          >
            <Library size={14} />
            <span className="text-[11px]">资源库</span>
          </button>
          <AppUpdaterButton isDark={isDark} />
          <button
            onClick={() => setSettingsOpen(true)}
            className={`p-2 rounded-md ${isDark ? 'hover:bg-white/10' : 'hover:bg-black/5'}`}
            title="API 设置"
          >
            <Settings size={16} />
          </button>
          <button
            onClick={toggleTheme}
            className={`p-2 rounded-md ${isDark ? 'hover:bg-white/10' : 'hover:bg-black/5'}`}
            title={`切换到${isDark ? '浅色' : '深色'}主题`}
          >
            {isDark ? <Sun size={16} /> : <Moon size={16} />}
          </button>
        </div>
      </header>

      {/* 主体两栏布局 */}
      <div className="flex-1 flex overflow-hidden">
        <Sidebar onAddNode={handleAddNode} />
        <ErrorBoundary
          fallbackTitle="画布渲染出错了，已被错误边界捕获"
          resetKey={activeCanvasId}
        >
          <Suspense fallback={<InfiniteCanvasBootLoading />}>
            <Canvas onAddNodeRef={addNodeRef} onInsertWorkflowRef={insertWorkflowRef} />
          </Suspense>
        </ErrorBoundary>
      </div>

      {/* API 设置弹窗 */}
      <Suspense fallback={null}>
        {settingsOpen && <ApiSettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />}
        <LocalModalSlot />
        {themeManagerOpen && (
          <ThemeTemplateManager open={themeManagerOpen} onClose={() => setThemeManagerOpen(false)} />
        )}
        {resourceOpen && (
          <ResourceLibraryDrawer
            open={resourceOpen}
            onClose={() => setResourceOpen(false)}
            onInsertMaterial={handleInsertResource}
          />
        )}
        {historyOpen && (
          <GenerationHistoryDrawer
            open={historyOpen}
            onClose={() => setHistoryOpen(false)}
            onInsertItem={handleInsertHistoryItem}
          />
        )}
      </Suspense>
      <MaterialContextMenu />
    </div>
    </RHToolsProvider>
  );
}

export default App;
