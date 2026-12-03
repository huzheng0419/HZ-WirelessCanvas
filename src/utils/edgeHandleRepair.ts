import type { Edge, Node } from '@xyflow/react';
import { getNodeInputHandleIds, getNodeOutputHandleIds } from '../config/nodeHandleIds.ts';

/**
 * 边句柄自愈（渲染前置处理器）。
 *
 * 背景：
 *   @xyflow/react 在绘制边时，会用边上的 `sourceHandle` / `targetHandle` 到节点句柄里
 *   按 id 精确查找；只有当句柄 id 不存在时，它不会“退而求其次”，而是直接**不绘制这条边**
 *   （表现为“连线突然消失”）。null（空 id）才会退化到取第一个句柄。
 *
 *   早期版本 / 某些代码路径可能创建了携带“不存在句柄 id”的边（例如 grid-crop 曾被写成
 *   targetHandle:"image"，而它实际是 null；或某节点句柄 id 发生过变更）。一旦句柄对不上，
 *   边就会隐形。
 *
 * 策略：
 *   渲染前把“在当前节点上确实不存在的句柄 id”回退为该节点该方向上的第一个句柄（无则 null）。
 *   只有句柄确实不存在时才改写；有效句柄与 null 一律保持原样，因此不会改变用户的连接语义，
 *   也不会把本来正确的边改错。
 */
export function normalizeEdgeHandles(edges: Edge[], nodes: Node[]): Edge[] {
  const byId = new Map<string, Node>();
  for (const node of nodes) byId.set(node.id, node);

  return edges.map((edge) => {
    const src = byId.get(edge.source);
    const tgt = byId.get(edge.target);
    let sourceHandle = edge.sourceHandle;
    let targetHandle = edge.targetHandle;

    if (src && typeof sourceHandle === 'string') {
      const ids = getNodeOutputHandleIds(src.type);
      if (!ids.includes(sourceHandle)) {
        // 这个 sourceHandle 在源节点上不存在 → 退回到该方向第一个句柄
        sourceHandle = ids[0] ?? null;
      }
    }
    if (tgt && typeof targetHandle === 'string') {
      const ids = getNodeInputHandleIds(tgt.type);
      if (!ids.includes(targetHandle)) {
        // 这个 targetHandle 在目标节点上不存在 → 退回到该方向第一个句柄
        targetHandle = ids[0] ?? null;
      }
    }

    if (sourceHandle === edge.sourceHandle && targetHandle === edge.targetHandle) {
      return edge;
    }
    return { ...edge, sourceHandle, targetHandle };
  });
}

function sameNodeHandleLayout(previous: Node[], current: Node[]): boolean {
  if (previous === current) return true;
  if (previous.length !== current.length) return false;
  for (let index = 0; index < current.length; index += 1) {
    if (previous[index].id !== current[index].id || previous[index].type !== current[index].type) return false;
  }
  return true;
}

export function createRenderEdgeNormalizer() {
  let previousNodes: Node[] = [];
  let previousEdges: Edge[] | undefined;
  let renderedEdges: Edge[] = [];

  return (edges: Edge[], nodes: Node[]): Edge[] => {
    // Node position, size, selection and data do not change the registered handles.
    if (edges !== previousEdges || !sameNodeHandleLayout(previousNodes, nodes)) {
      renderedEdges = normalizeEdgeHandles(edges, nodes);
      previousEdges = edges;
    }
    previousNodes = nodes;
    return renderedEdges;
  };
}
