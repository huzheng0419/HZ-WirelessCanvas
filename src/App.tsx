import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Moon, Settings, Sun, Wifi, WifiOff, Sparkles, Cloud, ExternalLink, Copy, Check, Gift, Heart, PlayCircle, Bell, Wand2, Globe, MessageCircle, CalendarDays, Rocket, Library, Palette, History, Clapperboard, UsersRound, ServerCog } from 'lucide-react';
import { useThemeStore } from './stores/theme';
import { useApiKeysStore } from './stores/apiKeys';
import { useThemeUnlockUsageTracker } from './hooks/useThemeUnlockUsageTracker';
import { useShortcutStore } from './stores/shortcuts';
import { useCanvasStore } from './stores/canvas';
import Sidebar from './components/Sidebar';
import type { AddNodeFn, InsertWorkflowFn, SyncDirectorShotFn } from './components/Canvas';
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
import { readActiveCanvasId, readCanvasIdFromUrl, syncCanvasIdInUrl } from './utils/activeCanvasStorage';
import { LocalModalSlot, LocalTopbarSlot } from 'virtual:t8-local-extensions';
import type { CanvasLaunchContext } from './features/directorWorkbench/DirectorWorkbenchHost';
import type { CharacterProfile } from './components/CharacterStudioModal';
import {
  readDirectorCanvasRun,
  readLastDirectorCanvasRun,
  writeDirectorCanvasRun,
  type DirectorCanvasRun,
} from './features/directorWorkbench/directorCanvasBridge';

// 记住上次停留的工作区（导演台 / 制作画布），刷新或重启服务后回到原处。
const WORKSPACE_STORAGE_KEY = 't8.workspace.v1';
function readLastWorkspace(): 'director' | 'canvas' {
  try {
    const value = window.localStorage.getItem(WORKSPACE_STORAGE_KEY);
    return value === 'canvas' ? 'canvas' : 'director';
  } catch {
    return 'director';
  }
}
function writeLastWorkspace(value: 'director' | 'canvas'): void {
  try {
    window.localStorage.setItem(WORKSPACE_STORAGE_KEY, value);
  } catch {
    // localStorage 不可用时仅影响下次打开的落点，不阻断切换。
  }
}

const Canvas = lazy(() => import('./components/Canvas'));
const DirectorWorkbenchHost = lazy(() => import('./features/directorWorkbench/DirectorWorkbenchHost'));
const ApiSettingsModal = lazy(() => import('./components/ApiSettings'));
const ResourceLibraryDrawer = lazy(() => import('./components/ResourceLibraryDrawer'));
const GenerationHistoryDrawer = lazy(() => import('./components/GenerationHistoryDrawer'));
const CharacterStudioModal = lazy(() => import('./components/CharacterStudioModal'));
const ThemeTemplateManager = lazy(() => import('./components/ThemeTemplateManager'));
const McpSettingsModal = lazy(() => import('./components/McpSettingsModal'));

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
      <span className="t8-boot-spinner" aria-hidden="true" />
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
  // 应用运行时长统计, 驱动内置主题定时解锁 (DO U LOVE 咪 10 分钟)
  useThemeUnlockUsageTracker();
  const shortcuts = useShortcutStore((s) => s.shortcuts);
  const activeCanvasId = useCanvasStore((s) => s.activeId);
  const canvasLoading = useCanvasStore((s) => s.loading);
  const loadCanvases = useCanvasStore((s) => s.loadCanvases);
  const setActiveCanvas = useCanvasStore((s) => s.setActive);
  const currentTemplate = useMemo(
    () => resolveThemeTemplate(templateId, customTemplates),
    [templateId, customTemplates],
  );
  const [backendStatus, setBackendStatus] = useState<'checking' | 'ok' | 'error'>('checking');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mcpOpen, setMcpOpen] = useState(false);
  const [resourceOpen, setResourceOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [characterStudioOpen, setCharacterStudioOpen] = useState(false);
  const [themeManagerOpen, setThemeManagerOpen] = useState(false);
  const [workspace, setWorkspaceState] = useState<'director' | 'canvas'>(() =>
    readCanvasIdFromUrl() ? 'canvas' : readLastWorkspace()
  );
  const setWorkspace = useCallback((next: 'director' | 'canvas') => {
    writeLastWorkspace(next);
    setWorkspaceState(next);
  }, []);
  useEffect(() => {
    if (workspace === 'director') syncCanvasIdInUrl(null);
    else if (activeCanvasId) syncCanvasIdInUrl(activeCanvasId);
  }, [activeCanvasId, workspace]);
  const [pendingCanvasLaunch, setPendingCanvasLaunch] = useState<CanvasLaunchContext | null>(null);
  const [canvasLaunchState, setCanvasLaunchState] = useState<{
    status: 'idle' | 'preparing' | 'error';
    message: string;
  }>({ status: 'idle', message: '' });
  // 「最新应用」推广浮层开关
  const [appOpen, setAppOpen] = useState(false);
  const appWrapRef = useRef<HTMLDivElement>(null);
  // 画布接收节点添加的 ref(从 Sidebar -> Canvas)
  const addNodeRef = useRef<AddNodeFn | null>(null);
  const insertWorkflowRef = useRef<InsertWorkflowFn | null>(null);
  const readyCanvasIdRef = useRef<string | null>(null);
  const syncDirectorShotRef = useRef<SyncDirectorShotFn | null>(null);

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

  const handleUseCharacters = (characters: CharacterProfile[]) => {
    characters.forEach((character) => {
      if (character.avatarUrl) {
        addNodeRef.current?.('upload', {
          data: {
            uploadType: 'image',
            imageUrl: character.avatarUrl,
            fileName: `${character.name}-角色参考图`,
            characterProfile: character,
          },
        });
      }
      addNodeRef.current?.('text', {
        data: {
          text: `角色：${character.name}\n${character.prompt}`,
          prompt: character.prompt,
          characterProfile: character,
        },
      });
    });
  };

  const openCanvasFromDirector = (context: CanvasLaunchContext) => {
    setPendingCanvasLaunch(context);
    setCanvasLaunchState({ status: 'preparing', message: `正在准备镜头 ${context.shotCode} 的项目画布…` });
    setWorkspace('canvas');
  };

  /**
   * 直接进入当前项目上一次绑定的画布。
   */
  const enterLastCanvas = async (projectId: string) => {
    try {
      // This path is intentionally read-only with regard to canvas creation.
      // listCanvases() never creates the default canvas used by loadCanvases().
      const canvases = [...await api.listCanvases()].sort((a, b) => b.updatedAt - a.updatedAt);
      if (!canvases.length) {
        return { ok: false, message: '暂无历史画布，请先导入一个镜头到画布。' };
      }

      const lastRun = readLastDirectorCanvasRun(projectId);
      const preferredIds = [lastRun?.canvasId, readCanvasIdFromUrl() || readActiveCanvasId()].filter(Boolean);
      const target = preferredIds
        .map((id) => canvases.find((canvas) => canvas.id === id))
        .find(Boolean) || canvases[0];

      useCanvasStore.setState({ canvases, loading: false, error: null });
      setPendingCanvasLaunch(null);
      setCanvasLaunchState({ status: 'idle', message: '' });
      setActiveCanvas(target.id);
      setWorkspace('canvas');
      return { ok: true, message: `已进入画布：${target.name}` };
    } catch (error: any) {
      return { ok: false, message: error?.message || '读取历史画布失败，请检查后端连接。' };
    }
  };

  // S07 导入当前项目画布；项目首次导入可创建项目画布，已有项目优先复用绑定画布。
  useEffect(() => {
    if (workspace !== 'canvas' || !pendingCanvasLaunch) return;
    let cancelled = false;
    const context = pendingCanvasLaunch;

    const waitForCanvasReady = (canvasId: string) => new Promise<void>((resolve, reject) => {
      let attempts = 0;
      const timer = window.setInterval(() => {
        if (cancelled) {
          window.clearInterval(timer);
          reject(new Error('已取消进入制作画布'));
          return;
        }
        if (readyCanvasIdRef.current === canvasId && addNodeRef.current && syncDirectorShotRef.current) {
          window.clearInterval(timer);
          resolve();
          return;
        }
        attempts += 1;
        if (attempts >= 100) {
          window.clearInterval(timer);
          reject(new Error('制作画布加载超时，请检查后端连接后重试'));
        }
      }, 100);
    });

    const launch = async () => {
      let run = readDirectorCanvasRun(context.projectId, context.shotId);
      try {
        setCanvasLaunchState({ status: 'preparing', message: `正在导入镜头 ${context.shotCode} 到项目画布…` });
        let canvases = [...await api.listCanvases()].sort((a, b) => b.updatedAt - a.updatedAt);
        let target = context.targetCanvasId
          ? canvases.find((canvas) => canvas.id === context.targetCanvasId)
          : null;
        if (!target && context.createCanvasMode) {
          const canvasName = context.createCanvasMode === 'new'
            ? `${context.projectTitle || '导演项目'} · 新画布`
            : `${context.projectTitle || '导演项目'} · 项目画布`;
          target = await api.createCanvas(canvasName);
          canvases = [target, ...canvases.filter((canvas) => canvas.id !== target?.id)]
            .sort((a, b) => b.updatedAt - a.updatedAt);
        }
        if (!target) throw new Error('所选画布不存在或已被删除，请刷新画布列表后重试。');
        useCanvasStore.setState({ canvases, loading: false, error: null });
        setActiveCanvas(target.id);
        const now = new Date().toISOString();
        run = {
          projectId: context.projectId,
          shotId: context.shotId,
          shotCode: context.shotCode,
          canvasId: target.id,
          canvasName: target.name,
          status: 'preparing',
          initialized: false,
          error: null,
          createdAt: run?.createdAt || now,
          updatedAt: now,
        };
        writeDirectorCanvasRun(run);

        await waitForCanvasReady(target.id);
        const syncDirectorShot = syncDirectorShotRef.current;
        if (!syncDirectorShot) throw new Error('制作画布尚未就绪');
        syncDirectorShot({
          projectId: context.projectId,
          shotId: context.shotId,
          shotCode: context.shotCode,
          shotTitle: context.shotTitle,
          prompt: context.prompt,
          model: context.model,
          aspectRatio: context.aspectRatio,
          resolution: context.resolution,
          duration: context.duration,
          assetRefs: context.assetRefs || [],
        });
        const readyRun: DirectorCanvasRun = {
          ...run,
          projectId: context.projectId,
          shotId: context.shotId,
          shotCode: context.shotCode,
          canvasId: target.id,
          canvasName: target.name,
          status: 'ready',
          initialized: true,
          error: null,
          createdAt: run?.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        writeDirectorCanvasRun(readyRun);
        if (!cancelled) {
          setPendingCanvasLaunch(null);
          setCanvasLaunchState({ status: 'idle', message: '' });
        }
      } catch (error) {
        if (cancelled) return;
        const message = error instanceof Error ? error.message : '进入制作画布失败';
        if (run?.canvasId) {
          writeDirectorCanvasRun({
            ...run,
            status: 'error',
            error: message,
            updatedAt: new Date().toISOString(),
          });
        }
        setCanvasLaunchState({ status: 'error', message });
      }
    };

    void launch();
    return () => {
      cancelled = true;
    };
  }, [pendingCanvasLaunch, setActiveCanvas, workspace]);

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

  if (workspace === 'director') {
    return (
      <Suspense fallback={<InfiniteCanvasBootLoading />}>
        <DirectorWorkbenchHost onOpenCanvas={openCanvasFromDirector} onEnterLastCanvas={enterLastCanvas} />
      </Suspense>
    );
  }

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
          <button
            type="button"
            onClick={() => setWorkspace('director')}
            className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors border ${
              isDark ? 'bg-cyan-500/10 border-cyan-500/30 text-cyan-300 hover:bg-cyan-500/20' : 'bg-cyan-50 border-cyan-300 text-cyan-700 hover:bg-cyan-100'
            }`}
            title="返回 AI 导演工作台"
          >
            <Clapperboard size={14} />
            <span className="text-[11px]">返回导演台</span>
          </button>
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
              setResourceOpen(false);
              setHistoryOpen(false);
              setCharacterStudioOpen(true);
            }}
            className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors border ${
              isDark
                ? 'bg-violet-500/10 border-violet-500/30 text-violet-300 hover:bg-violet-500/20'
                : 'bg-violet-50 border-violet-300 text-violet-700 hover:bg-violet-100'
            }`}
            title="角色造型室"
          >
            <UsersRound size={14} />
            <span className="text-[11px]">角色造型室</span>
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
            onClick={() => setMcpOpen(true)}
            className={`flex items-center gap-1.5 rounded-md px-2 py-1.5 ${isDark ? 'text-cyan-200 hover:bg-white/10' : 'text-cyan-700 hover:bg-black/5'}`}
            title="MCP 配置"
            aria-label="MCP 配置"
          >
            <ServerCog size={16} />
            <span className="text-[11px] font-semibold">MCP</span>
          </button>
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
            <Canvas
              onAddNodeRef={addNodeRef}
              onInsertWorkflowRef={insertWorkflowRef}
              readyCanvasIdRef={readyCanvasIdRef}
              syncDirectorShotRef={syncDirectorShotRef}
            />
          </Suspense>
        </ErrorBoundary>
        {canvasLaunchState.status !== 'idle' && (
          <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/55 backdrop-blur-sm">
            <div className="w-[420px] rounded-xl border border-cyan-400/25 bg-zinc-950 p-5 text-white shadow-2xl">
              <div className="flex items-center gap-3">
                {canvasLaunchState.status === 'preparing' ? (
                  <span className="h-5 w-5 animate-spin rounded-full border-2 border-cyan-300 border-t-transparent" />
                ) : (
                  <WifiOff size={20} className="text-red-400" />
                )}
                <div>
                  <div className="text-sm font-semibold">
                    {canvasLaunchState.status === 'preparing' ? '正在进入制作画布' : '制作画布启动失败'}
                  </div>
                  <div className="mt-1 text-xs text-zinc-400">{canvasLaunchState.message}</div>
                </div>
              </div>
              {canvasLaunchState.status === 'error' && (
                <div className="mt-4 flex justify-end gap-2">
                  <button
                    type="button"
                    className="rounded-md border border-white/15 px-3 py-1.5 text-xs hover:bg-white/10"
                    onClick={() => {
                      setPendingCanvasLaunch(null);
                      setCanvasLaunchState({ status: 'idle', message: '' });
                      setWorkspace('director');
                    }}
                  >
                    返回导演台
                  </button>
                  <button
                    type="button"
                    className="rounded-md bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-black hover:bg-cyan-400"
                    onClick={() => {
                      const context = pendingCanvasLaunch;
                      setPendingCanvasLaunch(null);
                      window.setTimeout(() => context && setPendingCanvasLaunch(context), 0);
                      setCanvasLaunchState({ status: 'preparing', message: '正在重新连接制作画布…' });
                    }}
                  >
                    重试
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* API 设置弹窗 */}
      <Suspense fallback={null}>
        {settingsOpen && <ApiSettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />}
        {mcpOpen && <McpSettingsModal open={mcpOpen} onClose={() => setMcpOpen(false)} />}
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
        <CharacterStudioModal
          open={characterStudioOpen}
          isDark={isDark}
          onClose={() => setCharacterStudioOpen(false)}
          onUseCharacters={handleUseCharacters}
        />
      </Suspense>
      <MaterialContextMenu />
    </div>
    </RHToolsProvider>
  );
}

export default App;
