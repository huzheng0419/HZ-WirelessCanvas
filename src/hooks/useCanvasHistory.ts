import { useCallback, useRef, useState } from 'react';
import type { Edge, Node } from '@xyflow/react';

/**
 * 画布撤销/重做历史栈
 * - 不直接接管 nodes/edges 的 useState,而是提供 capture / undo / redo 接口
 * - 由 Canvas.tsx 在合适时机调用 capture(防抖、拖拽结束等)
 * - 容量上限 30 步,超出后丢弃最旧
 * - 超大画布跳过历史入栈,避免完整节点数据被深拷贝几十份导致页面崩溃
 */

export interface CanvasSnapshot {
  nodes: Node[];
  edges: Edge[];
}

const MAX_HISTORY = 30;
const MAX_HISTORY_TOTAL_CHARS = 8 * 1024 * 1024;
const MAX_HISTORY_SNAPSHOT_CHARS = 1024 * 1024;

interface HistoryRecord {
  snapshot: CanvasSnapshot;
  key: string;
  size: number;
}

function estimateValueChars(value: unknown, max: number) {
  const seen = new WeakSet<object>();
  let total = 0;
  let tooLarge = false;
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (typeof cur === 'string') {
      total += cur.length;
    } else if (typeof cur === 'number' || typeof cur === 'boolean' || typeof cur === 'bigint') {
      total += 12;
    } else if (Array.isArray(cur)) {
      total += cur.length * 2;
      for (const item of cur) stack.push(item);
    } else if (cur && typeof cur === 'object') {
      if (seen.has(cur)) continue;
      seen.add(cur);
      for (const [key, item] of Object.entries(cur as Record<string, unknown>)) {
        total += key.length;
        stack.push(item);
      }
    }
    if (total > max) {
      tooLarge = true;
      break;
    }
  }
  return { total, tooLarge };
}

function clone(s: CanvasSnapshot): CanvasSnapshot {
  // structuredClone 可用于复杂对象(包含 data 的任意结构)
  if (typeof structuredClone === 'function') {
    return structuredClone(s);
  }
  return JSON.parse(JSON.stringify(s));
}

function createRecord(snap: CanvasSnapshot): HistoryRecord | null {
  const estimate = estimateValueChars(snap, MAX_HISTORY_SNAPSHOT_CHARS);
  if (estimate.tooLarge) return null;
  try {
    const key = JSON.stringify(snap);
    if (key.length > MAX_HISTORY_SNAPSHOT_CHARS) return null;
    return {
      snapshot: clone(snap),
      key,
      size: key.length,
    };
  } catch {
    return null;
  }
}

function historySize(records: HistoryRecord[]) {
  return records.reduce((total, item) => total + item.size, 0);
}

function trimHistory(records: HistoryRecord[]) {
  while (records.length > MAX_HISTORY || historySize(records) > MAX_HISTORY_TOTAL_CHARS) {
    records.shift();
  }
}

export function useCanvasHistory(
  applySnapshot: (snap: CanvasSnapshot) => void
) {
  const pastRef = useRef<HistoryRecord[]>([]);
  const futureRef = useRef<HistoryRecord[]>([]);
  const lastRef = useRef<HistoryRecord | null>(null);
  // 是否正在执行 undo/redo,防止 capture 二次入栈
  const restoringRef = useRef(false);
  const [, setVersion] = useState(0);

  const reset = useCallback((init?: CanvasSnapshot) => {
    pastRef.current = [];
    futureRef.current = [];
    lastRef.current = init ? createRecord(init) : null;
    setVersion((v) => v + 1);
  }, []);

  /**
   * 主动捕获一帧历史。
   * 内部会与 lastRef 比对,变化才入栈;一次 capture 同时会清空 future 栈。
   */
  const capture = useCallback((snap: CanvasSnapshot) => {
    if (restoringRef.current) return;
    const record = createRecord(snap);
    if (!record) {
      pastRef.current = [];
      futureRef.current = [];
      lastRef.current = null;
      setVersion((v) => v + 1);
      return;
    }
    if (lastRef.current?.key === record.key) return;
    if (lastRef.current) {
      pastRef.current.push(lastRef.current);
      trimHistory(pastRef.current);
    }
    lastRef.current = record;
    futureRef.current = [];
    setVersion((v) => v + 1);
  }, []);

  const undo = useCallback(() => {
    if (pastRef.current.length === 0) return;
    const prev = pastRef.current.pop()!;
    if (lastRef.current) {
      futureRef.current.push(lastRef.current);
      trimHistory(futureRef.current);
    }
    lastRef.current = prev;
    restoringRef.current = true;
    try {
      applySnapshot(clone(prev.snapshot));
    } finally {
      // 等下一帧再放开,避免因 setNodes 同步触发的 capture
      requestAnimationFrame(() => {
        restoringRef.current = false;
      });
    }
    setVersion((v) => v + 1);
  }, [applySnapshot]);

  const redo = useCallback(() => {
    if (futureRef.current.length === 0) return;
    const next = futureRef.current.pop()!;
    if (lastRef.current) {
      pastRef.current.push(lastRef.current);
      trimHistory(pastRef.current);
    }
    lastRef.current = next;
    restoringRef.current = true;
    try {
      applySnapshot(clone(next.snapshot));
    } finally {
      requestAnimationFrame(() => {
        restoringRef.current = false;
      });
    }
    setVersion((v) => v + 1);
  }, [applySnapshot]);

  return {
    capture,
    undo,
    redo,
    reset,
    canUndo: pastRef.current.length > 0,
    canRedo: futureRef.current.length > 0,
  };
}
