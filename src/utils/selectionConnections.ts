import type { Connection, Node } from '@xyflow/react';
import { isConnectionValid } from '../config/portTypes.ts';

export function resolveSelectionConnections(
  nodes: Node[],
  sourceNodeIds: readonly string[],
  target: Node,
  targetHandle: string | null = null,
): Connection[] {
  const sources = new Set(sourceNodeIds);
  return nodes
    .filter((node) => sources.has(node.id)
      && node.type !== 'groupBox'
      && node.type !== 'selectionConnector'
      && node.type !== 'bulkPhantom'
      && isConnectionValid(node, target))
    .map((node) => ({
      source: node.id,
      sourceHandle: null,
      target: target.id,
      targetHandle,
    }));
}
