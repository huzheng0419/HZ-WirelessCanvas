import { useState } from 'react';
import { AGENT_RUNTIME_LABELS, type AgentCliStatus, type AgentRuntime } from '../services/agentCli';
import type { useAgentCliConnection } from '../hooks/useAgentCliConnection';

const runtimeOptions = Object.entries(AGENT_RUNTIME_LABELS) as [AgentRuntime, string][];
const actionClass = 't8-agent-panel__icon-button rounded-lg border border-white/15 px-2 py-1 text-xs hover:bg-white/10 disabled:opacity-40';

function statusLabel(runtime: AgentRuntime, status?: AgentCliStatus) {
  if (!status) return '未检测';
  if (status.signedIn === true) return '已登录';
  if (/EPERM|EACCES|拒绝启动/.test(status.message)) return '启动受限';
  if (!status.available && status.setupSupported) return '需要准备组件';
  if (status.signedIn === null) return '待确认';
  if (!status.available) return '未检测到组件';
  return runtime === 'doubao-cli' ? '待扫码' : '待授权';
}

function fallbackCommand(runtime: AgentRuntime, status?: AgentCliStatus) {
  if (runtime === 'codex-cli') {
    if (status?.signedIn === null) return 'codex login status';
    if (status?.available === false) return 'npm install -g @openai/codex\ncodex login';
    return 'codex login';
  }
  if (runtime === 'workbuddy-cli' && status?.available === false) return 'npm install -g @tencent-ai/codebuddy-code';
  if (runtime === 'antigravity-cli') return 'agy';
}

type Props = {
  runtime: AgentRuntime;
  connection: ReturnType<typeof useAgentCliConnection>;
  disabled: boolean;
  copyText: (content: string) => Promise<void>;
};

export default function AgentExecutionPicker({ runtime, connection, disabled, copyText }: Props) {
  const { target, statuses, status, progress, notice } = connection;
  const [copiedText, setCopiedText] = useState('');
  const activeStatus = runtime === 'api' ? undefined : statuses[runtime];
  const targetLabel = AGENT_RUNTIME_LABELS[target];
  const targetIsActive = target === runtime;
  const authorized = status?.signedIn === true;
  const checking = progress?.phase === 'checking';
  const switching = progress?.phase === 'switching';
  const authorizationLinkText = target === 'codex-cli' ? '打开 ChatGPT 授权页' : '打开 WorkBuddy 授权页';
  const showAction = !targetIsActive || target !== 'api' && !authorized;
  const actionLabel = authorized && !targetIsActive ? '重试切换'
    : target === 'api' ? '使用 API 模型'
    : target === 'antigravity-cli' ? '重新检测'
    : status?.setupSupported ? '准备并连接'
      : notice?.error || status?.signedIn === null ? '重试'
        : targetIsActive ? '重新连接'
          : status?.available && status.signedIn === false ? '登录并连接' : '连接';

  const command = fallbackCommand(target, status);
  const detailsText = [targetLabel, status?.message, notice?.message]
    .filter((message, index, messages) => message && messages.indexOf(message) === index).join('\n');
  const copy = async (text: string) => {
    try {
      await copyText(text);
      setCopiedText(text);
    } catch {
      window.prompt('复制连接信息', text);
    }
  };
  const switchAccount = () => {
    const message = target === 'doubao-cli'
      ? '切换豆包账号会退出本机当前账号。正在运行的豆包任务可能受影响，确认继续？'
      : `切换 ${targetLabel} 账号会退出本机当前账号。确认继续？`;
    if (window.confirm(message)) void connection.connect(true);
  };

  return (
    <div className="mb-2 space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <label htmlFor="t8-agent-runtime" className="t8-agent-panel__muted text-xs text-zinc-400">执行方式</label>
        <select
          id="t8-agent-runtime" value={target} disabled={disabled || !!progress}
          onFocus={connection.inspectChoices}
          onChange={(event) => { setCopiedText(''); connection.choose(event.target.value as AgentRuntime); }}
          className="t8-agent-panel__select min-w-0 max-w-full rounded-lg border border-white/10 bg-white/10 px-2 py-1 text-xs text-zinc-100 outline-none"
        >
          {runtimeOptions.map(([id, label]) => {
            const detail = id === 'api' ? id === runtime ? '当前使用' : ''
              : id === runtime && statuses[id]?.signedIn ? '已连接' : statusLabel(id, statuses[id]);
            return <option key={id} value={id} className="t8-agent-panel__select-option bg-zinc-900">{detail ? `${label} · ${detail}` : label}</option>;
          })}
        </select>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
        <span role="status" className="t8-agent-panel__muted text-zinc-400">
          当前使用 {AGENT_RUNTIME_LABELS[runtime]}
          {runtime !== 'api' && ` · ${activeStatus?.signedIn === true ? '已连接' : activeStatus ? statusLabel(runtime, activeStatus) : '正在检查'}`}
        </span>
        {!targetIsActive && runtime !== 'api' && activeStatus?.signedIn !== true && !progress && (
          <button type="button" disabled={disabled} className="underline disabled:opacity-40" onClick={() => connection.choose(runtime)}>重新连接当前助手</button>
        )}
      </div>
      {progress ? (
        <div className="space-y-2 rounded-lg border border-white/10 p-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span role="status">
              {switching ? `正在切换到 ${targetLabel}…`
                : progress.qr ? '等待手机确认'
                  : progress.url ? '请在浏览器完成授权'
                    : progress.message || (checking ? `正在检测 ${targetLabel} 的本机登录…` : '正在准备授权…')}
            </span>
            {!switching && <button type="button" className="underline" onClick={connection.cancel}>取消</button>}
          </div>
          {progress.qr && (
            <div className="flex flex-col items-center gap-1.5 text-center">
              <img src={progress.qr} alt="豆包 CLI 登录二维码" className="h-36 w-36 rounded bg-white p-1" />
              <span>用豆包手机 App 扫码并确认</span>
            </div>
          )}
          {progress.url && <a href={progress.url} target="_blank" rel="noopener noreferrer" className="inline-block underline">{authorizationLinkText}</a>}
        </div>
      ) : (
        <>
          {showAction && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button type="button" disabled={disabled} className={actionClass} onClick={() => void connection.connect()}>
                {actionLabel}
              </button>
              {status?.setupSupported && <span className="t8-agent-panel__muted text-zinc-400">需要下载并校验官方组件</span>}
              {target === 'antigravity-cli' && status?.available && status.signedIn === false && (
                <span className="t8-agent-panel__muted text-zinc-400">请先在本机终端运行 agy 并完成 Google 登录</span>
              )}
              {status && !status.setupSupported && !status.available && status.signedIn === false && (
                target === 'antigravity-cli'
                  ? <a className="underline" href="https://antigravity.google/download" target="_blank" rel="noopener noreferrer">打开官方安装说明</a>
                  : <span className="t8-agent-panel__muted text-zinc-400">请查看安装说明</span>
              )}
            </div>
          )}
          {notice && <p role={notice.error ? 'alert' : 'status'} className="break-words text-xs text-amber-300">{notice.message}</p>}
          {target !== 'api' && (status || notice) && (
            <details key={target} className="text-[11px]">
              <summary className="t8-agent-panel__muted w-fit cursor-pointer text-zinc-400">查看详情</summary>
              <p className="t8-agent-panel__muted my-1 whitespace-pre-line break-words text-zinc-400">{detailsText}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="underline" onClick={() => void copy(detailsText)}>{copiedText === detailsText ? '已复制诊断' : '复制诊断'}</button>
                {command && !authorized && <button type="button" className="underline" onClick={() => void copy(command)}>{copiedText === command ? '已复制命令' : '复制终端命令'}</button>}
                {authorized && target !== 'antigravity-cli' && <button type="button" disabled={disabled} className="underline disabled:opacity-40" onClick={switchAccount}>切换账号</button>}
              </div>
            </details>
          )}
        </>
      )}
    </div>
  );
}
