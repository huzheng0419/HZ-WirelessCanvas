import { useEffect, useRef, type MouseEvent as ReactMouseEvent } from 'react';

export function useDismissPromptOutside(nodeId: string, open: boolean, onDismiss: () => void) {
  const interactions = useRef(new WeakSet<Event>());
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;

  useEffect(() => {
    if (!open) return;
    let closeTimer: number | undefined;
    const onOutsidePress = (event: MouseEvent) => {
      if (event.type === 'pointerdown' && event.button !== 0 && event.button !== 2) return;
      const target = event.target instanceof Element ? event.target : null;
      const isBackdrop = target?.matches('[data-prompt-dismiss-backdrop], [data-image-editor-backdrop]');
      if (!isBackdrop && target?.closest('[data-prompt-owner]')?.getAttribute('data-prompt-owner') === nodeId) return;

      window.clearTimeout(closeTimer);
      // Descendant portals can mark the native event after window capture.
      closeTimer = window.setTimeout(() => {
        if (isBackdrop || !interactions.current.has(event)) dismiss.current();
      }, 0);
    };
    window.addEventListener('pointerdown', onOutsidePress, true);
    window.addEventListener('contextmenu', onOutsidePress, true);
    return () => {
      window.clearTimeout(closeTimer);
      window.removeEventListener('pointerdown', onOutsidePress, true);
      window.removeEventListener('contextmenu', onOutsidePress, true);
    };
  }, [nodeId, open]);

  return (event: ReactMouseEvent) => interactions.current.add(event.nativeEvent);
}
