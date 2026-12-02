import { useEffect, useState } from 'react';
import { Check, Copy, Loader2, ServerCog, X } from 'lucide-react';
import { useThemeStore } from '../stores/theme';

interface McpInfo {
  available: boolean;
  packaged: boolean;
  apiBaseUrl: string;
  serverPath: string;
  command: string;
  configText: string;
  tools: string[];
}

interface McpSettingsModalProps {
  open: boolean;
  onClose: () => void;
}

async function copyText(value: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = value;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand('copy');
  textarea.remove();
}

export default function McpSettingsModal({ open, onClose }: McpSettingsModalProps) {
  const { theme } = useThemeStore();
  const isDark = theme === 'dark';
  const [info, setInfo] = useState<McpInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState<'command' | 'config' | null>(null);

  const loadInfo = async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/mcp/info', { cache: 'no-store' });
      const raw = await response.text();
      let payload: any;
      try {
        payload = raw ? JSON.parse(raw) : null;
      } catch {
        throw new Error('当前画布后端未加载 MCP 接口，请完全退出并重新启动画布。');
      }
      if (!response.ok || !payload?.success) throw new Error(payload?.error || '读取 MCP 配置失败');
      setInfo(payload as McpInfo);
    } catch (e: any) {
      setError(e?.message || '读取 MCP 配置失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) void loadInfo();
  }, [open]);

  if (!open) return null;

  const copy = async (kind: 'command' | 'config', value: string) => {
    try {
      await copyText(value);
      setCopied(kind);
      window.setTimeout(() => setCopied((current) => (current === kind ? null : current)), 1600);
    } catch (e: any) {
      setError(e?.message || '复制失败，请手动选择文本复制');
    }
  };

  const panel = isDark ? 'border-white/10 bg-zinc-950 text-zinc-100' : 'border-black/10 bg-white text-zinc-900';
  const muted = isDark ? 'text-zinc-400' : 'text-zinc-500';
  const code = isDark ? 'border-white/10 bg-black/30 text-emerald-200' : 'border-black/10 bg-zinc-50 text-zinc-800';
  const button = isDark ? 'border-white/10 bg-white/5 hover:bg-white/10' : 'border-black/10 bg-black/[0.03] hover:bg-black/[0.07]';

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className={`w-full max-w-2xl rounded-xl border shadow-2xl ${panel}`} role="dialog" aria-modal="true" aria-label="MCP 配置">
        <header className="flex items-center justify-between border-b border-inherit px-5 py-4">
          <div className="flex items-center gap-2">
            <ServerCog size={18} className="text-cyan-400" />
            <div>
              <h2 className="text-base font-semibold">MCP 配置</h2>
              <p className={`mt-0.5 text-[11px] ${muted}`}>让 Codex / Workbuddy 读取和操作当前画布</p>
            </div>
          </div>
          <button type="button" className={`rounded-md p-1.5 ${button}`} onClick={onClose} title="关闭"><X size={16} /></button>
        </header>

        <div className="max-h-[min(76vh,680px)] space-y-4 overflow-y-auto p-5">
          {loading && !info && <div className={`flex items-center gap-2 text-xs ${muted}`}><Loader2 size={14} className="animate-spin" />正在读取 MCP 配置…</div>}
          {error && <div className="rounded-md border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">{error}</div>}
          {info && (
            <>
              <div className={`flex items-center justify-between rounded-lg border px-3 py-2 ${info.available ? 'border-emerald-400/30 bg-emerald-500/10' : 'border-amber-400/30 bg-amber-500/10'}`}>
                <div>
                  <div className="text-xs font-semibold">{info.available ? 'MCP 服务文件已就绪' : 'MCP 服务文件未找到'}</div>
                  <div className={`mt-1 text-[11px] ${muted}`}>画布后端：{info.apiBaseUrl}</div>
                </div>
                <span className={`text-[11px] font-semibold ${info.available ? 'text-emerald-300' : 'text-amber-300'}`}>{info.packaged ? '安装包' : '开发模式'}</span>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between"><label className="text-xs font-semibold">启动命令</label><button type="button" className={`flex items-center gap-1 rounded px-2 py-1 text-[11px] ${button}`} onClick={() => void copy('command', info.command)}>{copied === 'command' ? <Check size={12} /> : <Copy size={12} />}{copied === 'command' ? '已复制' : '复制'}</button></div>
                <pre className={`overflow-x-auto rounded-md border p-3 text-[11px] leading-relaxed ${code}`}>{info.command}</pre>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between"><label className="text-xs font-semibold">MCP 客户端配置</label><button type="button" className={`flex items-center gap-1 rounded px-2 py-1 text-[11px] ${button}`} onClick={() => void copy('config', info.configText)}>{copied === 'config' ? <Check size={12} /> : <Copy size={12} />}{copied === 'config' ? '已复制' : '复制 JSON'}</button></div>
                <pre className={`max-h-52 overflow-auto rounded-md border p-3 text-[11px] leading-relaxed ${code}`}>{info.configText}</pre>
              </div>

              <div className={`rounded-md border border-inherit px-3 py-2 text-[11px] leading-relaxed ${muted}`}>
                可用工具：{info.tools.join('、')}。将上面的 JSON 添加到 Codex 或 Workbuddy 的 MCP 配置后，重启客户端即可看到 `hz-wireless-canvas`。
              </div>
            </>
          )}
        </div>

        <footer className="flex justify-end gap-2 border-t border-inherit px-5 py-3">
          <button type="button" className={`rounded-md border px-3 py-1.5 text-xs ${button}`} onClick={() => void loadInfo()} disabled={loading}>{loading ? '读取中…' : '刷新配置'}</button>
          <button type="button" className="rounded-md bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-black hover:bg-cyan-400" onClick={onClose}>关闭</button>
        </footer>
      </section>
    </div>
  );
}

