import type { Edge, Node } from '@xyflow/react';
import { isPlaceholderNodeLabel, repairPlaceholderNodeData } from './nodeLabels.ts';

export const REMOVED_NODE_TYPES = new Set([
  'portrait-master',
  'topaz-image-upscale',
  'topaz-video-upscale',
]);

export interface SanitizedCanvasGraph {
  nodes: Node[];
  edges: Edge[];
  changed: boolean;
  issues: string[];
}

function finiteNumber(value: unknown): number | null {
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

function repairPlaceholderNodeLabel(type: string, id: string, data: Record<string, any>, issues: string[]): Record<string, any> {
  if (!isPlaceholderNodeLabel(data.label)) return data;

  issues.push(`节点 ${id} 的占位标题已恢复为节点名称`);
  return repairPlaceholderNodeData(type, data);
}

export function sanitizeCanvasGraph(rawNodes: unknown, rawEdges: unknown): SanitizedCanvasGraph {
  const sourceNodes = Array.isArray(rawNodes) ? rawNodes : [];
  const sourceEdges = Array.isArray(rawEdges) ? rawEdges : [];
  const nodes: Node[] = [];
  const nodeIds = new Set<string>();
  const issues: string[] = [];

  sourceNodes.forEach((value, index) => {
    if (!value || typeof value !== 'object') {
      issues.push(`跳过无效节点 #${index + 1}`);
      return;
    }
    const raw = value as Record<string, any>;
    const type = typeof raw.type === 'string' && raw.type.trim() ? raw.type.trim() : 'output';
    if (REMOVED_NODE_TYPES.has(type)) {
      issues.push(`已移除停用节点：${type}`);
      return;
    }
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    if (!id || nodeIds.has(id) || id === '__bulk_phantom__' || id === '__sel_connector__') {
      issues.push(`跳过无效或重复节点 ID：${id || `#${index + 1}`}`);
      return;
    }

    const x = finiteNumber(raw.position?.x);
    const y = finiteNumber(raw.position?.y);
    const fallbackPosition = { x: (index % 4) * 360, y: Math.floor(index / 4) * 240 };
    const sourceData = raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data) ? raw.data : {};
    const data = repairPlaceholderNodeLabel(type, id, sourceData, issues);
    const next: Node = {
      ...raw,
      id,
      type,
      position: x === null || y === null ? fallbackPosition : { x, y },
      data,
    } as Node;

    if (x === null || y === null) issues.push(`节点 ${id} 的坐标无效，已自动重新定位`);
    if (sourceData !== raw.data) issues.push(`节点 ${id} 的数据格式无效，已重置为空对象`);

    nodeIds.add(id);
    nodes.push(next);
  });

  nodes.forEach((node) => {
    if (!node.parentId || nodeIds.has(node.parentId)) return;
    delete (node as any).parentId;
    delete (node as any).extent;
    issues.push(`节点 ${node.id} 的父节点不存在，已恢复为顶层节点`);
  });

  const edges: Edge[] = [];
  const edgeIds = new Set<string>();
  sourceEdges.forEach((value, index) => {
    if (!value || typeof value !== 'object') {
      issues.push(`跳过无效连线 #${index + 1}`);
      return;
    }
    const raw = value as Record<string, any>;
    const source = typeof raw.source === 'string' ? raw.source.trim() : '';
    const target = typeof raw.target === 'string' ? raw.target.trim() : '';
    if (!nodeIds.has(source) || !nodeIds.has(target)) {
      issues.push(`跳过无法关联节点的连线 #${index + 1}`);
      return;
    }
    const id = typeof raw.id === 'string' && raw.id.trim()
      ? raw.id.trim()
      : `edge-${source}-${target}-${index}`;
    if (edgeIds.has(id)) {
      issues.push(`跳过重复连线 ID：${id}`);
      return;
    }
    edgeIds.add(id);
    edges.push({ ...raw, id, source, target } as Edge);
  });

  if (!Array.isArray(rawNodes)) issues.push('节点列表格式无效，已使用空列表');
  if (!Array.isArray(rawEdges)) issues.push('连线列表格式无效，已使用空列表');
  return { nodes, edges, changed: issues.length > 0, issues };
}
