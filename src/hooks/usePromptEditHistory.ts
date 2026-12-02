import { useMemo, useRef } from 'react';

const HISTORY_LIMIT = 100;

export function promptHistoryAction(event: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }) {
  if ((!event.ctrlKey && !event.metaKey) || event.altKey) return null;
  const key = event.key.toLowerCase();
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
  return key === 'y' && !event.shiftKey ? 'redo' : null;
}

export function usePromptEditHistory<T>() {
  const stacks = useRef<{ undo: T[]; redo: T[] }>({ undo: [], redo: [] });
  return useMemo(() => ({
    record(before: T) {
      const { undo, redo } = stacks.current;
      undo.push(before);
      if (undo.length > HISTORY_LIMIT) undo.shift();
      redo.length = 0;
    },
    move(action: 'undo' | 'redo', current: T) {
      const previous = stacks.current[action].pop();
      if (previous !== undefined) stacks.current[action === 'undo' ? 'redo' : 'undo'].push(current);
      return previous;
    },
    clear() {
      stacks.current.undo.length = 0;
      stacks.current.redo.length = 0;
    },
  }), []);
}

export interface PromptTextSnapshot {
  text: string;
  start: number;
  end: number;
}
