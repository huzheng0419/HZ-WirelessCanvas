import { useEffect, useRef } from 'react';
import { useThemeUnlockStore } from '../stores/themeUnlock';

/**
 * 累计应用运行时长,并在达到阈值后由后端永久解锁内置主题。
 * 口径: 只要软件启动(App 挂载)就持续计时, 与用户切换其它窗口/软件、最小化、失焦无关;
 * 仅在软件关闭/刷新时把已累计秒数结算并落盘。前端卸载即代表软件关闭, 计时自然停止。
 */
const FLUSH_INTERVAL_MS = 30 * 1000;
const MIN_REPORT_SECONDS = 1;

export function useThemeUnlockUsageTracker() {
  const loadUnlockState = useThemeUnlockStore((s) => s.loadUnlockState);
  const reportUsage = useThemeUnlockStore((s) => s.reportUsage);
  const accRef = useRef(0);
  const lastTickRef = useRef(Date.now());

  useEffect(() => {
    // 启动时读取一次后端解锁状态(决定门控主题是否已解锁)
    loadUnlockState();

    const flush = () => {
      const seconds = Math.floor(accRef.current / 1000);
      if (seconds >= MIN_REPORT_SECONDS) {
        accRef.current -= seconds * 1000;
        reportUsage(seconds);
      }
    };

    const tick = () => {
      const now = Date.now();
      const elapsed = now - lastTickRef.current;
      lastTickRef.current = now;
      // 只要 App 还运行就一直累计, 不判断前台/可见性
      accRef.current += elapsed;
    };

    // 心跳: 每秒累计运行时长
    const timer = setInterval(tick, 1000);

    const onPageHide = () => {
      flush();
    };

    window.addEventListener('pagehide', onPageHide);

    // 定期把累计秒数汇报到后端(中途落盘, 防崩溃/断电丢失)
    const flushTimer = setInterval(flush, FLUSH_INTERVAL_MS);

    return () => {
      if (timer) clearInterval(timer);
      clearInterval(flushTimer);
      tick();
      flush();
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [loadUnlockState, reportUsage]);
}
