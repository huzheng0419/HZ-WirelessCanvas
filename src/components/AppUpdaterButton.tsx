import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, Download, Loader2, RefreshCw, RotateCcw, X } from 'lucide-react';

interface AppUpdaterButtonProps {
  isDark: boolean;
}

const fallbackStatus: T8UpdaterStatus = {
  status: 'idle',
  currentVersion: '',
  availableVersion: null,
  message: '检查更新',
  progress: null,
  downloaded: false,
  error: null,
  packaged: false,
  updatedAt: null,
};

type T8DesktopInfo = Awaited<ReturnType<NonNullable<Window['t8pc']>['getInfo']>>;

const UPDATE_DISABLED_MESSAGE = '开发模式不会检查 GitHub Release 更新';
const UPDATER_ACTION_TIMEOUT_MS = {
  check: 20000,
  download: 10 * 60 * 1000,
  install: 10000,
} as const;
const UPDATER_BRIDGE_MISSING_MESSAGE =
  '当前桌面包缺少自动更新桥接，无法在应用内检查更新。请下载完整安装包覆盖安装，安装后此入口会恢复检查、下载和打开安装向导。';
const WEB_PREVIEW_UPDATE_MESSAGE =
  '当前在浏览器中打开画布。请在 HZ Local Web Service 小窗口里检查更新，也可以从下方下载安装包。';
const GITHUB_RELEASES_URL = 'https://github.com/huzheng0419/HZ-WirelessCanvas/releases/latest';

function isElectronUserAgent(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /\bElectron\//i.test(navigator.userAgent);
}

function bridgeUnavailableStatus(info?: Partial<T8DesktopInfo> | null): T8UpdaterStatus {
  const packaged = info?.packaged ?? isElectronUserAgent();
  const isPackagedDesktop = packaged !== false;
  return {
    ...fallbackStatus,
    status: isPackagedDesktop ? 'error' : 'disabled',
    currentVersion: info?.version || fallbackStatus.currentVersion,
    packaged: Boolean(packaged),
    message: isPackagedDesktop ? UPDATER_BRIDGE_MISSING_MESSAGE : UPDATE_DISABLED_MESSAGE,
    error: isPackagedDesktop ? '自动更新桥接不可用' : null,
    updatedAt: new Date().toISOString(),
  };
}

function webPreviewStatus(): T8UpdaterStatus {
  return {
    ...fallbackStatus,
    status: 'disabled',
    message: WEB_PREVIEW_UPDATE_MESSAGE,
    error: null,
    packaged: false,
    updatedAt: new Date().toISOString(),
  };
}

function statusTone(status: T8UpdaterStatusCode): 'idle' | 'busy' | 'good' | 'warn' | 'bad' {
  if (status === 'checking' || status === 'downloading' || status === 'installing') return 'busy';
  if (status === 'available' || status === 'downloaded') return 'warn';
  if (status === 'not-available') return 'good';
  if (status === 'error') return 'bad';
  return 'idle';
}

function statusLabel(status: T8UpdaterStatus): string {
  if (status.status === 'checking') return '检查中';
  if (status.status === 'available') return '可更新';
  if (status.status === 'downloading') {
    const percent = status.progress?.percent ?? 0;
    return `${Math.max(0, Math.min(100, percent)).toFixed(0)}%`;
  }
  if (status.status === 'downloaded') return '安装';
  if (status.status === 'installing') return '向导';
  if (status.status === 'error') return '重试检查';
  return '检查更新';
}

function actionTimeoutMessage(action: 'check' | 'download' | 'install'): string {
  if (action === 'check') return '检查更新超时，请检查网络后再试';
  if (action === 'download') return '下载更新超时，请检查网络后再试';
  return '打开安装向导超时，请重新点击安装';
}

function withUpdaterTimeout<T>(promise: Promise<T>, action: 'check' | 'download' | 'install'): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeoutId = window.setTimeout(() => reject(new Error(actionTimeoutMessage(action))), UPDATER_ACTION_TIMEOUT_MS[action]);
    promise
      .then((value) => resolve(value))
      .catch((error) => reject(error))
      .finally(() => window.clearTimeout(timeoutId));
  });
}

function primaryLabel(status: T8UpdaterStatus): string {
  if (status.status === 'available') return '下载';
  if (status.status === 'installing') return '打开向导中';
  if (status.status === 'downloaded' || status.downloaded) return '打开安装向导';
  if (status.status === 'checking') return '检查中';
  if (status.status === 'downloading') return '下载中';
  return '重新检查';
}

function PrimaryIcon({ status, size }: { status: T8UpdaterStatusCode; size: number }) {
  if (status === 'checking' || status === 'downloading' || status === 'installing') {
    return <Loader2 size={size} className="animate-spin" />;
  }
  if (status === 'available') return <Download size={size} />;
  if (status === 'downloaded') return <RotateCcw size={size} />;
  if (status === 'not-available') return <CheckCircle2 size={size} />;
  if (status === 'error') return <AlertTriangle size={size} />;
  return <RefreshCw size={size} />;
}

export default function AppUpdaterButton({ isDark }: AppUpdaterButtonProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<T8UpdaterStatus>(fallbackStatus);
  const hasUpdater = typeof window !== 'undefined' && Boolean(window.t8pc?.updater);
  const desktopShellDetected =
    hasUpdater ||
    (typeof window !== 'undefined' && Boolean(window.t8pc?.getInfo || window.t8pc?.openExternal)) ||
    isElectronUserAgent();
  const canCallUpdater = hasUpdater && Boolean(window.t8pc?.updater);

  useEffect(() => {
    if (!hasUpdater || !window.t8pc?.updater) return;
    let mounted = true;
    window.t8pc.updater.getStatus()
      .then((next) => {
        if (mounted && next) setStatus(next);
      })
      .catch(() => {});
    const unsubscribe = window.t8pc.updater.onStatus((next) => {
      setStatus((prev) => ({ ...prev, ...next }));
    });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [hasUpdater]);

  useEffect(() => {
    if (desktopShellDetected || hasUpdater) return;
    setStatus(webPreviewStatus());
  }, [desktopShellDetected, hasUpdater]);

  useEffect(() => {
    if (!desktopShellDetected || hasUpdater) return;
    let mounted = true;
    const getInfo = window.t8pc?.getInfo;
    if (!getInfo) {
      setStatus(bridgeUnavailableStatus());
      return () => {
        mounted = false;
      };
    }
    getInfo()
      .then((info) => {
        if (mounted) setStatus(bridgeUnavailableStatus(info));
      })
      .catch(() => {
        if (mounted) setStatus(bridgeUnavailableStatus());
      });
    return () => {
      mounted = false;
    };
  }, [desktopShellDetected, hasUpdater]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [open]);

  const tone = statusTone(status.status);
  const progressPercent = Math.max(0, Math.min(100, status.progress?.percent ?? 0));
  const nextVersion = status.availableVersion ? `v${status.availableVersion}` : null;
  const detailText =
    status.error === '自动更新桥接不可用'
      ? status.message || status.error
      : status.error || status.message || '等待检查更新';
  const disabled =
    busy ||
    status.status === 'checking' ||
    status.status === 'downloading' ||
    status.status === 'installing';

  const buttonClass = useMemo(() => {
    const base = 'flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors border';
    if (tone === 'warn') {
      return `${base} ${
        isDark
          ? 'bg-sky-500/10 border-sky-500/35 text-sky-200 hover:bg-sky-500/20'
          : 'bg-sky-50 border-sky-300 text-sky-700 hover:bg-sky-100'
      }`;
    }
    if (tone === 'bad') {
      return `${base} ${
        isDark
          ? 'bg-rose-500/10 border-rose-500/35 text-rose-300 hover:bg-rose-500/20'
          : 'bg-rose-50 border-rose-300 text-rose-700 hover:bg-rose-100'
      }`;
    }
    if (tone === 'good') {
      return `${base} ${
        isDark
          ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/20'
          : 'bg-emerald-50 border-emerald-300 text-emerald-700 hover:bg-emerald-100'
      }`;
    }
    return `${base} ${isDark ? 'border-white/10 text-white/70 hover:bg-white/10' : 'border-black/10 text-zinc-600 hover:bg-black/5'}`;
  }, [isDark, tone]);

  const callUpdater = async (action: 'check' | 'download' | 'install') => {
    const api = window.t8pc?.updater;
    if (!api) {
      setStatus((prev) => {
        const next = bridgeUnavailableStatus({
          packaged: prev.packaged ?? true,
          version: prev.currentVersion,
        });
        return {
          ...next,
          status: prev.status === 'disabled' ? 'disabled' : next.status,
          message: prev.status === 'disabled' ? prev.message : next.message,
        };
      });
      setOpen(true);
      return;
    }
    setBusy(true);
    if (action === 'check') {
      setStatus((prev) => ({
        ...prev,
        status: 'checking',
        availableVersion: null,
        message: '正在检查更新',
        progress: null,
        downloaded: false,
        error: null,
      }));
    }
    try {
      const result = await withUpdaterTimeout(api[action](), action);
      if (result?.status) setStatus((prev) => ({ ...prev, ...result.status }));
    } catch (error: any) {
      const message = error?.message || String(error || '更新操作失败');
      setStatus((prev) => ({
        ...prev,
        status: 'error',
        message: action === 'check' ? '更新检查失败' : action === 'download' ? '更新下载失败' : '打开安装向导失败',
        error: message,
        progress: null,
        updatedAt: new Date().toISOString(),
      }));
    } finally {
      setBusy(false);
    }
  };

  const onToolbarAction = () => {
    if (
      canCallUpdater && !disabled &&
      (status.status === 'idle' || status.status === 'not-available' || status.status === 'error')
    ) {
      setOpen(true);
      void callUpdater('check');
      return;
    }
    setOpen((value) => !value);
  };

  const onPrimaryAction = () => {
    if (status.status === 'available') {
      void callUpdater('download');
      return;
    }
    if (status.status === 'downloaded' || status.downloaded) {
      void callUpdater('install');
      return;
    }
    void callUpdater('check');
  };

  return (
    <>
      <button
        type="button"
        onClick={onToolbarAction}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? 't8-desktop-update-dialog' : undefined}
        className={buttonClass}
        title={status.message || '自动更新'}
      >
        <PrimaryIcon status={status.status} size={14} />
        <span className="text-[11px]">{statusLabel(status)}</span>
      </button>

      {open && createPortal(
        <dialog
          ref={dialogRef}
          id="t8-desktop-update-dialog"
          aria-labelledby="t8-desktop-update-title"
          data-canvas-floating-ui="desktop-update"
          className={`m-auto w-[420px] max-w-[calc(100vw-2rem)] rounded-xl border p-4 shadow-2xl backdrop:bg-black/45 ${
            isDark
              ? 'border-white/15 bg-zinc-950 text-white shadow-black/50'
              : 'border-zinc-200 bg-white text-zinc-900 shadow-zinc-300/60'
          }`}
          onCancel={(event) => {
            event.preventDefault();
            setOpen(false);
          }}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 id="t8-desktop-update-title" className="text-sm font-semibold">桌面更新</h2>
              <div className={`mt-1 text-[11px] ${isDark ? 'text-white/60' : 'text-zinc-500'}`}>
                当前 v{status.currentVersion || '...'}{nextVersion ? ` / ${nextVersion}` : ''}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className={`rounded-md p-1 ${isDark ? 'hover:bg-white/10' : 'hover:bg-black/5'}`}
              aria-label="关闭桌面更新"
            >
              <X size={14} />
            </button>
          </div>

          <div role="status" className={`mt-3 break-words text-xs leading-relaxed ${isDark ? 'text-white/75' : 'text-zinc-700'}`}>
            {detailText}
          </div>

          {status.status === 'downloading' && (
            <div className={`mt-3 h-2 overflow-hidden rounded-full ${isDark ? 'bg-white/10' : 'bg-zinc-100'}`}>
              <div
                className='h-full bg-sky-500 transition-[width]'
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          )}

          <div className="mt-3 flex items-center justify-end gap-2">
            {canCallUpdater && status.status !== 'disabled' ? (
              <button
                type="button"
                onClick={onPrimaryAction}
                disabled={disabled}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-[11px] font-semibold ${
                  isDark
                    ? 'bg-sky-500/20 text-sky-100 hover:bg-sky-500/30 disabled:opacity-50'
                    : 'bg-sky-600 text-white hover:bg-sky-700 disabled:opacity-50'
                }`}
              >
                <PrimaryIcon status={status.status} size={12} />
                {primaryLabel(status)}
              </button>
            ) : (
              <a
                href={GITHUB_RELEASES_URL}
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-[11px] font-semibold ${
                  isDark ? 'bg-sky-500/20 text-sky-100 hover:bg-sky-500/30' : 'bg-sky-600 text-white hover:bg-sky-700'
                }`}
              >
                <Download size={12} />
                打开安装包下载页
              </a>
            )}
          </div>
        </dialog>,
        document.body,
      )}
    </>
  );
}
