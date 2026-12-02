import { Component, type ReactNode } from 'react';

const CHUNK_RELOAD_KEY = 't8:chunk-reload-at';
const CHUNK_RELOAD_COOLDOWN_MS = 60_000;
let chunkReloadInProgress = false;

/**
 * ErrorBoundary - 防御性错误边界
 *
 * 用途:
 *   1. 包裹 Canvas / 节点子树，捕获渲染期抛出的运行时异常
 *   2. 避免单个节点（如 OutputNode 在多源连接下）抛错把整页拖白屏
 *   3. 给用户一个可视的错误反馈 + 重置按钮，仍可继续操作其他画布
 */
interface Props {
  children: ReactNode;
  fallbackTitle?: string;
  compact?: boolean;
  resetKey?: string | number | null;
}

interface State {
  hasError: boolean;
  error?: Error | null;
  info?: string;
}

export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error || '');
  return /failed to fetch dynamically imported module|loading chunk [\d-]+ failed|chunkloaderror|importing a module script failed|error loading dynamically imported module/i.test(message);
}

function reloadForStaleChunk(): boolean {
  if (chunkReloadInProgress || typeof window === 'undefined') return false;

  try {
    const now = Date.now();
    const lastReloadAt = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0);
    if (now - lastReloadAt < CHUNK_RELOAD_COOLDOWN_MS) return false;

    chunkReloadInProgress = true;
    window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
    window.location.reload();
    return true;
  } catch {
    return false;
  }
}

class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: { componentStack?: string }) {
    // 控制台留痕方便排查
    // eslint-disable-next-line no-console
    console.error('[ErrorBoundary] caught:', error, info?.componentStack);
    this.setState({ info: info?.componentStack || '' });
    const chunkLoadError = isChunkLoadError(error);
    if (chunkLoadError && reloadForStaleChunk()) return;
    if (chunkLoadError) {
      // eslint-disable-next-line no-console
      console.warn('[ErrorBoundary] 检测到 chunk 加载失败，请刷新页面加载新资源。');
    }
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.reset();
    }
  }

  reset = () => {
    this.setState({ hasError: false, error: null, info: '' });
  };

  reload = () => {
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) return this.props.children;
    const title = this.props.fallbackTitle || '画布渲染出错了';
    if (this.props.compact) {
      return (
        <div
          data-node-render-error
          style={{
            minWidth: 220,
            maxWidth: 320,
            padding: 12,
            border: '1px solid rgba(248,113,113,.55)',
            borderRadius: 8,
            color: '#fecaca',
            background: 'rgba(39,15,18,.96)',
            fontFamily: 'system-ui, sans-serif',
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 600 }}>{title}</div>
          <div style={{ marginTop: 6, fontSize: 10, opacity: 0.8, overflowWrap: 'anywhere' }}>
            {this.state.error?.message || '未知错误'}
          </div>
          <button
            type="button"
            onClick={this.reset}
            style={{
              marginTop: 8,
              padding: '4px 9px',
              borderRadius: 5,
              border: '1px solid rgba(252,165,165,.65)',
              color: '#fecaca',
              background: 'transparent',
              cursor: 'pointer',
              fontSize: 10,
            }}
          >
            重试节点
          </button>
        </div>
      );
    }
    return (
      <div
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 32,
          gap: 12,
          color: '#fca5a5',
          background: 'rgba(20,20,22,.92)',
          fontFamily: 'system-ui, sans-serif',
        }}
      >
        <div style={{ fontSize: 18, fontWeight: 600 }}>🐧 {title}</div>
        <div style={{ fontSize: 13, opacity: 0.8, maxWidth: 720, textAlign: 'center' }}>
          {this.state.error?.message || '未知错误'}
        </div>
        {this.state.info && (
          <pre
            style={{
              fontSize: 11,
              maxWidth: 880,
              maxHeight: 240,
              overflow: 'auto',
              padding: 12,
              background: '#0008',
              borderRadius: 8,
              color: '#fda4af',
            }}
          >
            {this.state.info}
          </pre>
        )}
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            onClick={this.reset}
            style={{
              padding: '6px 14px',
              borderRadius: 6,
              border: '1px solid #fca5a5',
              color: '#fca5a5',
              background: 'transparent',
              cursor: 'pointer',
            }}
          >
            重试渲染
          </button>
          <button
            onClick={this.reload}
            style={{
              padding: '6px 14px',
              borderRadius: 6,
              border: '1px solid #5eead4',
              color: '#5eead4',
              background: 'transparent',
              cursor: 'pointer',
            }}
          >
            刷新页面
          </button>
        </div>
        <div style={{ fontSize: 11, opacity: 0.5, marginTop: 8 }}>
          如果反复出现，请截图浏览器 F12 控制台报错反馈给开发者
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
