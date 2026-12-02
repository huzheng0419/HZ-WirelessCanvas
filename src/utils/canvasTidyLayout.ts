/** Dependency-first canvas layout shared by the agent and MCP command executor. */
import type { Node } from '@xyflow/react';
import { isLibtvSizedMediaNodeType, isStandardizedCanvasNodeType, resolveLibtvNodeSize, STANDARD_CANVAS_NODE_SIZE } from '../config/nodeSize.ts';

export type CanvasTidyTier = 'material' | 'generate' | 'output';
export interface CanvasTidyOptions {
  /** auto: selected nodes (including their groups), or the entire canvas when nothing is selected. */
  scope?: 'auto' | 'selected' | 'all';
  gap?: number;
  columnGap?: number;
  /** Only unconnected loose nodes wrap; dependency layers never wrap backwards. */
  maxRows?: number;
  origin?: { x: number; y: number };
}
export interface CanvasTidyMove {
  id: string;
  position: { x: number; y: number };
  /** Group bounds follow the arranged members. Media node sizes are never changed. */
  size?: { width: number; height: number };
}
export interface CanvasTidyWarning {
  code: 'cycle' | 'boundary-conflict' | 'overlapping-groups';
  nodeIds: string[];
  message: string;
}
interface Link { source: string; target: string }
export interface CanvasTidyResult {
  moves: CanvasTidyMove[];
  tiers: Record<CanvasTidyTier, string[]>;
  scope: 'selected' | 'all';
  layers: string[][];
  backEdges: Link[];
  warnings: CanvasTidyWarning[];
}
interface Rect { x: number; y: number; w: number; h: number }
const TIER_ORDER: CanvasTidyTier[] = ['material', 'generate', 'output'];
const MATERIAL_TYPES = new Set(['upload', 'material-set']);
const OUTPUT_TYPES = new Set(['output', 'video-output']);
const TEXT_SOURCE_TYPES = new Set(['text', 'text-v2', 'idea', 'bp']);
const INTERNAL_IDS = new Set(['__sel_connector__', '__bulk_phantom__']);
const isInternal = (node: Node) => INTERNAL_IDS.has(node.id) || Boolean(node.hidden)
  || node.type === 'selectionConnector' || node.type === 'selection-connector' || node.type === 'bulkPhantom';
const finite = (value: unknown, fallback: number) => typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const positive = (...values: unknown[]) => values.find((value) => typeof value === 'number' && Number.isFinite(value) && value > 0) as number;

function nodeRect(node: Node): Rect {
  const data = node.data || {};
  const fallback = node.type === 'groupBox' ? { width: 640, height: 420 }
    : isLibtvSizedMediaNodeType(node.type) ? resolveLibtvNodeSize(data)
      : isStandardizedCanvasNodeType(node.type) ? { width: STANDARD_CANVAS_NODE_SIZE.w, height: STANDARD_CANVAS_NODE_SIZE.h }
        : node.type === 'drawing-board' ? { width: 1120, height: 760 } : { width: 320, height: 260 };
  return {
    x: finite(node.position?.x, 0), y: finite(node.position?.y, 0),
    w: Math.ceil(positive(node.type === 'groupBox' ? data.width : undefined, node.measured?.width, node.width, node.style?.width, data.width, fallback.width, 320)),
    h: Math.ceil(positive(node.type === 'groupBox' ? data.height : undefined, node.measured?.height, node.height, node.style?.height, data.height, fallback.height, 260)),
  };
}

function bounds(rects: Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x)), y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}

function membersOf(group: Node, nodes: Node[], rects: Map<string, Rect>): string[] {
  const explicit = group.data?.memberIds;
  if (Array.isArray(explicit) && explicit.length) {
    const ids = new Set(explicit);
    return nodes.filter((node) => node.type !== 'groupBox' && ids.has(node.id)).map((node) => node.id);
  }
  const g = rects.get(group.id)!;
  return nodes.filter((node) => {
    if (node.type === 'groupBox') return false;
    const r = rects.get(node.id)!;
    return r.x + r.w / 2 >= g.x && r.x + r.w / 2 <= g.x + g.w
      && r.y + r.h / 2 >= g.y && r.y + r.h / 2 <= g.y + g.h;
  }).map((node) => node.id);
}

function classify(node: Node, incoming: Map<string, string[]>): CanvasTidyTier {
  if (OUTPUT_TYPES.has(node.type || '')) return 'output';
  if (MATERIAL_TYPES.has(node.type || '') || (TEXT_SOURCE_TYPES.has(node.type || '') && !incoming.get(node.id)?.length)) return 'material';
  return 'generate';
}

function adjacency(ids: string[], links: Link[]) {
  const next = new Map(ids.map((id) => [id, [] as string[]]));
  const prev = new Map(ids.map((id) => [id, [] as string[]]));
  for (const { source, target } of links) { next.get(source)!.push(target); prev.get(target)!.push(source); }
  return { next, prev };
}

/** Iterative DFS: remove only feedback constraints, never the actual canvas edges. */
function acyclicLinks(ids: string[], links: Link[]): { links: Link[]; backEdges: Link[] } {
  const { next } = adjacency(ids, links);
  for (const list of next.values()) list.sort();
  const visited = new Map<string, number>();
  const feedback = new Map<string, Set<string>>();
  for (const root of [...ids].sort()) {
    if (visited.has(root)) continue;
    visited.set(root, 1);
    const stack = [{ id: root, index: 0 }];
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const targets = next.get(frame.id)!;
      if (frame.index === targets.length) { visited.set(frame.id, 2); stack.pop(); continue; }
      const target = targets[frame.index++];
      if (visited.get(target) === 1) {
        if (!feedback.has(frame.id)) feedback.set(frame.id, new Set());
        feedback.get(frame.id)!.add(target);
      } else if (!visited.has(target)) {
        visited.set(target, 1); stack.push({ id: target, index: 0 });
      }
    }
  }
  return {
    links: links.filter((e) => !feedback.get(e.source)?.has(e.target)),
    backEdges: links.filter((e) => feedback.get(e.source)?.has(e.target)),
  };
}

/** Pure calculation. No media, edges, prompts, or execution state are modified. */
export function tidyCanvasNodes(
  nodes: Node[],
  edges: Array<{ source?: string | null; target?: string | null }> = [],
  options: CanvasTidyOptions = {},
): CanvasTidyResult {
  const visible = nodes.filter((n) => !isInternal(n));
  const scope = options.scope === 'all' ? 'all' : options.scope === 'selected' || visible.some((n) => n.selected) ? 'selected' : 'all';
  const result: CanvasTidyResult = { moves: [], tiers: { material: [], generate: [], output: [] }, scope, layers: [], backEdges: [], warnings: [] };
  const gap = Math.max(8, Math.round(finite(options.gap, 40)));
  const columnGap = Math.max(24, Math.round(finite(options.columnGap, 140)));
  const maxRows = Math.max(2, Math.round(finite(options.maxRows, 10)));
  const byId = new Map(visible.map((n) => [n.id, n]));
  const rects = new Map(visible.map((n) => [n.id, nodeRect(n)]));
  // Stable identifiers, rather than the previous layout, make repeated runs idempotent.
  const compare = (a: string, b: string) => finite(byId.get(a)?.data?.nodeSerialId, 0) - finite(byId.get(b)?.data?.nodeSerialId, 0) || a.localeCompare(b);
  const groups = new Map(visible.filter((n) => n.type === 'groupBox').map((n) => [n.id, membersOf(n, visible, rects)]));
  const included = new Set(visible.filter((n) => scope === 'all' || n.selected).map((n) => n.id));
  if (!included.size) return result;
  // Selecting a group member includes the whole group, so its membership remains intact.
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const [id, members] of groups) {
      if (!included.has(id) && !members.some((m) => included.has(m))) continue;
      for (const member of [id, ...members]) if (!included.has(member)) { included.add(member); expanded = true; }
    }
  }
  const owner = new Map<string, string>();
  for (const [id, members] of groups) {
    for (const member of members) {
      if (owner.has(member) && included.has(member)) {
        result.warnings.push({ code: 'overlapping-groups', nodeIds: [owner.get(member)!, id, member], message: '同一节点属于多个重叠分组，请先调整分组后再整理。' });
      }
      owner.set(member, id);
    }
  }
  if (result.warnings.length) return result;

  const atoms = visible.filter((n) => !groups.get(n.id)?.length);
  const ids = atoms.map((n) => n.id).sort(compare);
  const selected = new Set(ids.filter((id) => included.has(id)));
  const expandEndpoint = (id: string) => groups.get(id)?.length ? groups.get(id)! : byId.has(id) ? [id] : [];
  const deduped = new Map<string, Link>();
  for (const edge of edges) {
    for (const source of expandEndpoint(String(edge.source || ''))) {
      for (const target of expandEndpoint(String(edge.target || ''))) {
        deduped.set(JSON.stringify([source, target]), { source, target });
      }
    }
  }
  const allLinks = [...deduped.values()];
  const rawGraph = adjacency(ids, allLinks);
  for (const id of selected) result.tiers[classify(byId.get(id)!, rawGraph.prev)].push(id);
  const dag = acyclicLinks(ids, allLinks);
  result.backEdges = dag.backEdges.filter((e) => selected.has(e.source) || selected.has(e.target));
  if (result.backEdges.length) result.warnings.push({
    code: 'cycle', nodeIds: [...new Set(result.backEdges.flatMap((e) => [e.source, e.target]))],
    message: `检测到 ${result.backEdges.length} 条循环回连；其余依赖按从左到右排列，回连和所有原始连线均保留。`,
  });
  const graph = adjacency(ids, dag.links);
  const indegree = new Map(ids.map((id) => [id, graph.prev.get(id)!.length]));
  const order = ids.filter((id) => !indegree.get(id));
  for (let i = 0; i < order.length; i++) {
    for (const target of graph.next.get(order[i])!) {
      indegree.set(target, indegree.get(target)! - 1);
      if (!indegree.get(target)) order.push(target);
    }
  }

  // Independent workflows occupy separate horizontal bands; groups occupy separate lanes.
  const neighbors = new Map([...selected].map((id) => [id, new Set<string>()]));
  const join = (a: string, b: string) => { if (selected.has(a) && selected.has(b)) { neighbors.get(a)!.add(b); neighbors.get(b)!.add(a); } };
  for (const edge of allLinks) join(edge.source, edge.target);
  for (const members of groups.values()) for (const id of members.slice(1)) join(members[0], id);
  const components: string[][] = [], loose: string[] = [], visited = new Set<string>();
  for (const id of [...selected].sort(compare)) {
    if (visited.has(id)) continue;
    visited.add(id);
    if (!owner.has(id) && !rawGraph.next.get(id)!.length && !rawGraph.prev.get(id)!.length && !groups.has(id)) { loose.push(id); continue; }
    const component = [id];
    for (let i = 0; i < component.length; i++) for (const neighbor of neighbors.get(component[i])!) {
      if (!visited.has(neighbor)) { visited.add(neighbor); component.push(neighbor); }
    }
    components.push(component.sort(compare));
  }
  if (loose.length) components.push(loose);
  const originalBounds = bounds([...included].map((id) => rects.get(id)!));
  const origin = { x: finite(options.origin?.x, originalBounds.x), y: finite(options.origin?.y, originalBounds.y) };
  const plans: Array<{ ids: string[]; positions: Map<string, { x: number; y: number }>; layers: string[][] }> = [];

  for (const component of components) {
    const set = new Set(component);
    const sequence = order.filter((id) => set.has(id));
    const linked = component.some((id) => graph.prev.get(id)!.some((p) => set.has(p)));
    const rank = new Map<string, number>();
    for (const id of sequence) rank.set(id, linked
      ? graph.prev.get(id)!.reduce((level, p) => set.has(p) ? Math.max(level, rank.get(p)! + 1) : level, 0)
      : TIER_ORDER.indexOf(classify(byId.get(id)!, rawGraph.prev)));
    const layers = [...new Set(rank.values())].sort((a, b) => a - b).map((level) => component.filter((id) => rank.get(id) === level).sort(compare));
    const laneKeys = [...new Set(component.map((id) => owner.get(id) || ''))].sort((a, b) => a.localeCompare(b));
    const laneIndex = new Map(laneKeys.map((id, index) => [id, index]));
    const lane = (id: string) => laneIndex.get(owner.get(id) || '')!;
    // Barycenter sweeps reduce crossed branches without changing dependency ranks or group lanes.
    for (let sweep = 0; sweep < 4; sweep++) {
      const positions = new Map<string, number>();
      layers.forEach((layer) => layer.forEach((id, index) => positions.set(id, index)));
      const traversal = sweep % 2 ? [...layers].reverse() : layers;
      for (const layer of traversal) {
        const center = (id: string) => {
          const peers = (sweep % 2 ? graph.next : graph.prev).get(id)!.filter((p) => set.has(p));
          return peers.length ? peers.reduce((sum, p) => sum + positions.get(p)!, 0) / peers.length : positions.get(id)!;
        };
        layer.sort((a, b) => lane(a) - lane(b) || center(a) - center(b) || compare(a, b));
        layer.forEach((id, index) => positions.set(id, index));
      }
    }
    const columns = component === loose ? layers.flatMap((layer) => {
      const slices: string[][] = [];
      for (let i = 0; i < layer.length; i += maxRows) slices.push(layer.slice(i, i + maxRows));
      return slices;
    }) : layers;
    const positions = new Map<string, { x: number; y: number }>();
    let x = scope === 'selected' ? finite(options.origin?.x, Math.min(...component.map((id) => rects.get(id)!.x))) : origin.x;
    for (const column of columns) {
      for (const id of column) positions.set(id, { x, y: 0 });
      x += Math.max(...column.map((id) => rects.get(id)!.w)) + columnGap;
    }
    let laneY = 0;
    for (const key of laneKeys) {
      const laneColumns = columns.map((column) => column.filter((id) => (owner.get(id) || '') === key));
      const heights = laneColumns.map((column) => column.reduce((sum, id) => sum + rects.get(id)!.h, 0) + Math.max(0, column.length - 1) * gap);
      const height = Math.max(...heights);
      laneColumns.forEach((column, index) => {
        let y = laneY + Math.round((height - heights[index]) / 2);
        for (const id of column) { positions.get(id)!.y = y; y += rects.get(id)!.h + gap; }
      });
      laneY += height + gap + 40;
    }

    // Unselected neighbors are fixed anchors. Fit the selected chain between them when feasible.
    const upper = new Map<string, number>();
    for (const id of [...sequence].reverse()) {
      upper.set(id, graph.next.get(id)!.reduce((limit, target) => Math.min(limit,
        (set.has(target) ? upper.get(target)! : rects.get(target)!.x) - rects.get(id)!.w - columnGap), Infinity));
    }
    let conflict = false;
    for (const id of sequence) {
      const lower = graph.prev.get(id)!.reduce((limit, source) => Math.max(limit,
        (set.has(source) ? positions.get(source)!.x : rects.get(source)!.x) + rects.get(source)!.w + columnGap), -Infinity);
      if (lower > upper.get(id)!) { conflict = true; break; }
      positions.get(id)!.x = Math.round(Math.max(lower, Math.min(positions.get(id)!.x, upper.get(id)!)));
    }
    if (conflict) {
      result.warnings.push({ code: 'boundary-conflict', nodeIds: component, message: '未选中的上下游节点之间空间不足，此链路保持原位；请使用 scope="all" 整理整张画布。' });
    } else plans.push({ ids: component, positions, layers });
  }

  const movedIds = new Set(plans.flatMap((plan) => plan.ids));
  const activeGroups = new Map([...groups].filter(([, members]) => members.length && members.some((id) => movedIds.has(id))));
  const finalPositions = new Map<string, { x: number; y: number }>();
  let nextY = origin.y;
  for (const plan of plans) {
    const envelopes = () => {
      const nodeRects = new Map(plan.ids.map((id) => [id, { ...rects.get(id)!, ...plan.positions.get(id)! }]));
      const grouped = new Set<string>();
      const boxes: Rect[] = [];
      for (const members of activeGroups.values()) if (members.some((id) => nodeRects.has(id))) {
        members.forEach((id) => grouped.add(id));
        boxes.push(bounds(members.map((id) => nodeRects.get(id)!)));
      }
      for (const [id, r] of nodeRects) if (!grouped.has(id)) boxes.push(r);
      return boxes;
    };
    for (const position of plan.positions.values()) position.y += nextY;
    const boxes = envelopes();
    nextY = Math.max(...boxes.map((r) => r.y + r.h)) + gap + 40;
    for (const [id, position] of plan.positions) finalPositions.set(id, { x: Math.round(position.x), y: Math.round(position.y) });
    result.layers.push(...plan.layers);
  }
  for (const [id, position] of finalPositions) {
    const r = rects.get(id)!;
    if (r.x !== position.x || r.y !== position.y) result.moves.push({ id, position });
  }
  for (const [id, members] of activeGroups) {
    const r = bounds(members.map((member) => ({ ...rects.get(member)!, ...finalPositions.get(member)! })));
    const old = rects.get(id)!;
    if (old.x !== r.x || old.y !== r.y || old.w !== r.w || old.h !== r.h || byId.get(id)!.data?.boundsMode !== 'tight-v2') {
      result.moves.push({ id, position: { x: r.x, y: r.y }, size: { width: r.w, height: r.h } });
    }
  }
  return result;
}

/** Commit coordinates and group bounds together, preserving every other node field. */
export function applyCanvasTidyLayout(nodes: Node[], result: CanvasTidyResult): Node[] {
  if (!result.moves.length) return nodes;
  const moves = new Map(result.moves.map((move) => [move.id, move]));
  return nodes.map((node) => {
    const move = moves.get(node.id);
    if (!move) return node;
    if (!move.size) return { ...node, position: move.position };
    return { ...node, position: move.position,
      data: { ...node.data, width: move.size.width, height: move.size.height, boundsMode: 'tight-v2' } };
  });
}
