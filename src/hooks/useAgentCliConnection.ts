import { useCallback, useEffect, useRef, useState } from 'react';
import {
  detectAndConnectCodex, readAgentCliStatus, requestCodexLogin, requestDoubaoLogin, requestWorkbuddyLogin,
  type AgentCliStatus, type AgentRuntime, type CliAgentRuntime,
} from '../services/agentCli';

export const CLI_RUNTIMES = ['codex-cli', 'doubao-cli', 'workbuddy-cli', 'antigravity-cli'] as const;

type ConnectionProgress = {
  runtime: AgentRuntime;
  phase: 'checking' | 'authorizing' | 'switching';
  message?: string;
  url?: string;
  qr?: string;
};

type ConnectionOptions = {
  isOpen: boolean;
  runtime: AgentRuntime;
  canSwitch: () => boolean;
  onSwitch: (runtime: AgentRuntime) => Promise<boolean>;
};

function problemStatus(message: string): AgentCliStatus {
  return { available: false, signedIn: null, message };
}

export function useAgentCliConnection({ isOpen, runtime, canSwitch, onSwitch }: ConnectionOptions) {
  const [selection, setSelection] = useState<AgentRuntime | null>(null);
  const [statuses, setStatuses] = useState<Partial<Record<CliAgentRuntime, AgentCliStatus>>>({});
  const [progress, setProgress] = useState<ConnectionProgress | null>(null);
  const [notice, setNotice] = useState<{ runtime: AgentRuntime; message: string; error?: boolean } | null>(null);
  const probes = useRef(new Map<CliAgentRuntime, AbortController>());
  const action = useRef<{ runtime: AgentRuntime; controller: AbortController; switching: boolean } | null>(null);
  const callbacks = useRef({ canSwitch, onSwitch });
  callbacks.current = { canSwitch, onSwitch };

  const updateStatus = useCallback((provider: CliAgentRuntime, status: AgentCliStatus) => {
    setStatuses((previous) => ({ ...previous, [provider]: status }));
  }, []);

  const stopProbe = (provider: CliAgentRuntime) => {
    probes.current.get(provider)?.abort();
    probes.current.delete(provider);
  };

  const probe = useCallback(async (provider: CliAgentRuntime) => {
    if (probes.current.has(provider) || action.current?.runtime === provider) return;
    const controller = new AbortController();
    probes.current.set(provider, controller);
    try {
      const status = await readAgentCliStatus(provider, controller.signal);
      if (!controller.signal.aborted) updateStatus(provider, status);
    } catch (error) {
      if (!controller.signal.aborted) updateStatus(provider, problemStatus(String(error instanceof Error ? error.message : error)));
    } finally {
      if (probes.current.get(provider) === controller) probes.current.delete(provider);
    }
  }, [updateStatus]);

  useEffect(() => {
    if (!isOpen) {
      setSelection(null);
      setStatuses({});
      setProgress(null);
      setNotice(null);
    }
    return () => {
      for (const controller of probes.current.values()) controller.abort();
      probes.current.clear();
      action.current?.controller.abort();
      action.current = null;
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && runtime !== 'api') void probe(runtime);
  }, [isOpen, runtime, probe]);

  const target = selection ?? runtime;
  const status = target === 'api' ? undefined : statuses[target];
  const choose = (next: AgentRuntime) => {
    if (action.current) return;
    setSelection(next === runtime ? null : next);
    setNotice(null);
    if (next !== 'api' && !statuses[next]) void probe(next);
  };
  const inspectChoices = () => {
    for (const provider of CLI_RUNTIMES) {
      if (!statuses[provider]) void probe(provider);
    }
  };

  const connect = async (switchAccount = false) => {
    if (action.current || !callbacks.current.canSwitch()) return;
    const provider = target;
    const controller = new AbortController();
    const operation = { runtime: provider, controller, switching: false };
    action.current = operation;
    setProgress({ runtime: provider, phase: 'checking' });
    setNotice(null);
    const { signal } = controller;
    const report = (update: Partial<ConnectionProgress>) => {
      if (!signal.aborted) setProgress((previous) => previous && { ...previous, ...update });
    };
    let refreshAccount = false;
    try {
      if (provider !== 'api') {
        stopProbe(provider);
        let checked = await readAgentCliStatus(provider, signal);
        signal.throwIfAborted();
        updateStatus(provider, checked);
        if (switchAccount && checked.signedIn !== true) return;

        const allowSetup = status?.setupSupported === true;
        if (!switchAccount && checked.setupSupported && !allowSetup) return;
        if (!switchAccount && provider === 'codex-cli' && checked.available && checked.signedIn === null && checked.setupSupported) {
          report({ message: '正在准备官方 Codex 连接组件…' });
          checked = await detectAndConnectCodex(signal);
          signal.throwIfAborted();
          updateStatus(provider, checked);
        }
        if (provider !== 'antigravity-cli' && (switchAccount || checked.signedIn === false && (checked.available || checked.setupSupported && allowSetup))) {
          refreshAccount = switchAccount;
          report({ phase: 'authorizing', message: switchAccount ? '正在切换账号…' : '正在准备授权…' });
          const setup = {
            installIfMissing: !switchAccount && allowSetup && checked.setupSupported === true,
            switchAccount,
            onSetup: (message: string) => report({ message }),
          };
          const onUrl = (url: string) => report({ url });
          if (provider === 'codex-cli') {
            checked = await requestCodexLogin(signal, switchAccount, { ...setup, onUrl });
          } else if (provider === 'workbuddy-cli') {
            checked = await requestWorkbuddyLogin(signal, onUrl, setup);
          } else {
            await requestDoubaoLogin(signal, (qr) => report({ qr }), setup);
            checked = await readAgentCliStatus(provider, signal);
          }
          signal.throwIfAborted();
          updateStatus(provider, checked);
          refreshAccount = false;
        }
        if (checked.signedIn !== true) return;
      }

      if (!callbacks.current.canSwitch()) {
        setNotice({ runtime: provider, message: '请等当前消息或上传完成后再连接。' });
        return;
      }
      operation.switching = true;
      report({ phase: 'switching', message: undefined, url: undefined, qr: undefined });
      if (await callbacks.current.onSwitch(provider)) {
        if (!signal.aborted) setSelection(null);
      } else if (!signal.aborted) {
        setNotice({ runtime: provider, message: '暂时无法切换，请重试。', error: true });
      }
    } catch (error) {
      if (!signal.aborted) setNotice({ runtime: provider, message: error instanceof Error ? error.message : String(error), error: true });
    } finally {
      if (action.current === operation) {
        action.current = null;
        setProgress(null);
        if (refreshAccount && provider !== 'api') {
          updateStatus(provider, problemStatus('正在重新检查登录状态…'));
          void probe(provider);
        }
      }
    }
  };

  const invalidate = (provider: CliAgentRuntime) => {
    stopProbe(provider);
    updateStatus(provider, { available: true, signedIn: false, message: '本机登录已失效，请重新连接。' });
  };

  const blockSend = () => action.current?.runtime === runtime || action.current?.switching === true
    || runtime !== 'api' && statuses[runtime]?.signedIn !== true;

  return {
    target, statuses, status, progress, notice: notice?.runtime === target ? notice : null,
    choose, inspectChoices, connect, invalidate, blockSend,
    cancel: () => { if (!action.current?.switching) action.current?.controller.abort(); },
  };
}
