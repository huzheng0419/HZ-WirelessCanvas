/**
 * Wheel event helper.
 * Stops wheel events from bubbling out of scrollable node controls into ReactFlow,
 * so scrolling inside inputs, text areas, selects, and `.nowheel` panels does not
 * zoom the canvas. It does not call preventDefault, preserving native scrolling.
 */

const WHEEL_FLAG = '__wheelBlocked';

export function attachWheelBlock(el: HTMLElement | null) {
  if (!el) return;
  if ((el as any)[WHEEL_FLAG]) return;
  (el as any)[WHEEL_FLAG] = true;
  const handler = (e: WheelEvent) => {
    e.stopPropagation();
  };
  el.addEventListener('wheel', handler, { passive: false, capture: false });
  el.addEventListener('wheel', handler, { passive: false, capture: true });
}

const TARGET_SELECTOR = '.nowheel, input, textarea, select, [contenteditable="true"], [contenteditable=""]';

function attachExisting(root: ParentNode) {
  const list = root.querySelectorAll<HTMLElement>(TARGET_SELECTOR);
  list.forEach(attachWheelBlock);
}

export function installGlobalWheelBlockObserver(root: HTMLElement | Document = document): () => void {
  attachExisting(root);

  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      m.addedNodes.forEach((n) => {
        if (!(n instanceof HTMLElement)) return;
        if (n.matches?.(TARGET_SELECTOR)) attachWheelBlock(n);
        attachExisting(n);
      });
    }
  });

  const target: Node = root instanceof Document ? root.body : root;
  observer.observe(target, { childList: true, subtree: true });

  return () => observer.disconnect();
}
