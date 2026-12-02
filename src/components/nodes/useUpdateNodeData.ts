import { useReactFlow } from '@xyflow/react';
import { useCallback, useRef } from 'react';
import * as api from '../../services/api';
import { useCanvasStore } from '../../stores/canvas';
import { isCanvasNodeDeleted } from '../../utils/deletedNodeRegistry';

const offscreenPatchQueues = new Map<string, Promise<void>>();

function patchHasChanges(currentData: Record<string, any>, patch: Record<string, any>) {
  return Object.keys(patch).some((key) => !Object.is(currentData?.[key], patch[key]));
}

function enqueueOffscreenCanvasPatch(
  canvasId: string,
  nodeId: string,
  patch: Record<string, any>,
) {
  const key = `${canvasId}::${nodeId}`;
  const prev = offscreenPatchQueues.get(key) || Promise.resolve();
  const next = prev
    .catch(() => undefined)
    .then(async () => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (isCanvasNodeDeleted(canvasId, nodeId)) return;
        const data = await api.getCanvasData(canvasId);
        if (isCanvasNodeDeleted(canvasId, nodeId)) return;
        const current = data.nodes.find((node) => node?.id === nodeId);
        if (!current || !patchHasChanges(current.data || {}, patch)) return;
        const nodes = data.nodes.map((node) => node === current
          ? { ...node, data: { ...node.data, ...patch } }
          : node);
        try {
          const saved = await api.saveCanvasData(canvasId, { ...data, nodes }, { revision: data.revision });
          api.autoSaveCanvasData(canvasId, saved).catch((error) => {
            console.warn('离屏画布自动保存到本地路径失败', error);
          });
          return;
        } catch (error) {
          if (!(error instanceof api.CanvasSaveConflictError) || attempt === 2) throw error;
        }
      }
    });
  const queued = next.catch((error) => {
    console.error('离屏节点更新失败', error);
  }).finally(() => {
    if (offscreenPatchQueues.get(key) === queued) {
      offscreenPatchQueues.delete(key);
    }
  });
  offscreenPatchQueues.set(key, queued);
}

/**
 * 用于在节点内部更新自身 data 的 hook
 * 通过 reactflow 的 setNodes 接口更新指定 id 的节点
 * 如果节点运行期间用户切换到其他画布，则按节点挂载时的画布 id
 * 直接补写对应画布 JSON，避免异步生成结果丢到当前画布之外。
 */
export function useUpdateNodeData(nodeId: string) {
  const { setNodes } = useReactFlow();
  const originCanvasIdRef = useRef(useCanvasStore.getState().activeId);

  return useCallback(
    (patch: Record<string, any>) => {
      if (!patch || typeof patch !== 'object' || Object.keys(patch).length === 0) return;
      const originCanvasId = originCanvasIdRef.current;
      const activeCanvasId = useCanvasStore.getState().activeId;
      const queueKey = originCanvasId ? `${originCanvasId}::${nodeId}` : '';
      const hasPendingOffscreenPatch = queueKey ? offscreenPatchQueues.has(queueKey) : false;
      if (originCanvasId && (activeCanvasId !== originCanvasId || hasPendingOffscreenPatch)) {
        enqueueOffscreenCanvasPatch(originCanvasId, nodeId, patch);
        if (activeCanvasId !== originCanvasId) return;
      }
      setNodes((nds) => {
        let changed = false;
        const next = nds.map((n) => {
          if (n.id !== nodeId) return n;
          const currentData = ((n.data as any) || {}) as Record<string, any>;
          if (!patchHasChanges(currentData, patch)) return n;
          changed = true;
          return { ...n, data: { ...currentData, ...patch } };
        });
        return changed ? next : nds;
      });
    },
    [nodeId, setNodes]
  );
}
