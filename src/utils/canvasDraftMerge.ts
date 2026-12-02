import type { Edge, Node } from '@xyflow/react';

export type CanvasMergeGraph = { nodes: Node[]; edges: Edge[]; nextNodeSerialId: number };
export type CanvasMergeSide = 'local' | 'remote';
export type CanvasMergeConflict = { entity: '节点' | '连线'; id: string; field: string };

type RecordValue = Record<string, unknown>;
type TextEdit = { start: number; end: number; replacement: string[] };

const SCRIPT_FIELDS = new Set(['text', 'content', 'prompt', 'outputText', 'reply', 'script', 'scriptText']);
const TEXT_ALIASES = ['text', 'prompt', 'outputText', 'reply'];
const REFERENCE_FIELDS = ['prompt', 'promptTemplate', 'promptMentions', 'materialOrder', 'assetReferencePlan'];
const TASK_FIELDS = [
  'taskId', 'externalVideoSubmission', 'status', 'progress', 'error', 'taskStartedAt', 'taskFinishedAt', 'lastPrompt',
  'videoUrl', 'videoUrls', 'remoteVideoUrls', 'firstFrameUrl', 'lastFrameUrl',
];

function isRecord(value: unknown): value is RecordValue {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function equal(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((value, index) => equal(value, b[index]));
  }
  if (!isRecord(a) || !isRecord(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length
    && keys.every((key) => Object.hasOwn(b, key) && equal(a[key], b[key]));
}

function textEdits(base: string[], target: string[]): TextEdit[] {
  let prefix = 0;
  while (prefix < base.length && prefix < target.length && base[prefix] === target[prefix]) prefix += 1;
  let aEnd = base.length;
  let bEnd = target.length;
  while (aEnd > prefix && bEnd > prefix && base[aEnd - 1] === target[bEnd - 1]) {
    aEnd -= 1;
    bEnd -= 1;
  }
  if (aEnd === prefix && bEnd === prefix) return [];
  const a = base.slice(prefix, aEnd);
  const b = target.slice(prefix, bEnd);
  const splitReplacements = (edits: TextEdit[]) => edits.flatMap((edit) => {
    if (edit.end - edit.start !== edit.replacement.length || edit.replacement.length < 2) return [edit];
    return edit.replacement.flatMap((line, offset) => {
      const index = edit.start + offset;
      return line === base[index] ? [] : [{ start: index, end: index + 1, replacement: [line] }];
    });
  });
  if (!a.length || !b.length || a.length * b.length > 750_000) {
    return splitReplacements([{ start: prefix, end: aEnd, replacement: b }]);
  }

  const columns = b.length + 1;
  const lengths = new Uint32Array((a.length + 1) * columns);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lengths[i * columns + j] = a[i] === b[j]
        ? 1 + lengths[(i + 1) * columns + j + 1]
        : Math.max(lengths[(i + 1) * columns + j], lengths[i * columns + j + 1]);
    }
  }
  const edits: TextEdit[] = [];
  let pending: TextEdit | undefined;
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      if (pending) edits.push(pending);
      pending = undefined;
      i += 1;
      j += 1;
    } else {
      pending ??= { start: prefix + i, end: prefix + i, replacement: [] };
      if (j < b.length && (i === a.length || lengths[i * columns + j + 1] > lengths[(i + 1) * columns + j])) {
        pending.replacement.push(b[j++]);
      } else {
        i += 1;
        pending.end = prefix + i;
      }
    }
  }
  if (pending) edits.push(pending);
  return splitReplacements(edits);
}

function editsOverlap(a: TextEdit, b: TextEdit) {
  if (a.start === a.end) return b.start === b.end ? a.start === b.start : a.start > b.start && a.start < b.end;
  if (b.start === b.end) return b.start > a.start && b.start < a.end;
  return a.start < b.end && b.start < a.end;
}

function mergeText(base: string, local: string, remote: string, prefer?: CanvasMergeSide) {
  const lines = base.split('\n');
  const localEdits = textEdits(lines, local.split('\n'));
  const remoteEdits = textEdits(lines, remote.split('\n'));
  const conflicts = localEdits.flatMap((left) => remoteEdits.filter((right) => !equal(left, right) && editsOverlap(left, right))
    .map((right) => ({ left, right })));
  if (conflicts.length && !prefer) return undefined;

  const discarded = new Set(conflicts.map(({ left, right }) => (prefer === 'remote' ? left : right)));
  const edits = [...localEdits, ...remoteEdits.filter((edit) => !localEdits.some((left) => equal(left, edit)))]
    .filter((edit) => !discarded.has(edit))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  let cursor = 0;
  const result: string[][] = [];
  for (const edit of edits) {
    result.push(lines.slice(cursor, edit.start), edit.replacement);
    cursor = edit.end;
  }
  result.push(lines.slice(cursor));
  return result.flat().join('\n');
}

function duplicateAutoOutputs(base: CanvasMergeGraph, local: CanvasMergeGraph, remote: CanvasMergeGraph, nodes: Node[], edges: Edge[]) {
  const baseIds = new Set(base.nodes.map((node) => node.id));
  const localIds = new Set(local.nodes.map((node) => node.id));
  const remoteIds = new Set(remote.nodes.map((node) => node.id));
  const incidentCounts = new Map<string, number>();
  const automaticLinks = new Map<string, Edge>();
  for (const edge of edges) {
    incidentCounts.set(edge.source, (incidentCounts.get(edge.source) || 0) + 1);
    incidentCounts.set(edge.target, (incidentCounts.get(edge.target) || 0) + 1);
    if (edge.id === `e-auto-${edge.target}`) automaticLinks.set(edge.target, edge);
  }
  const slotOf = (node: Node) => {
    const { id, data } = node;
    const link = automaticLinks.get(id);
    if (node.type !== 'output' || !id.startsWith('output-auto-') || baseIds.has(id)
      || !link || incidentCounts.get(id) !== 1 || data?.userMoved || data?.label || data?.outputText
      || Object.keys(data || {}).some((key) => key.startsWith('direct'))) return undefined;
    return JSON.stringify([link.source, link.sourceHandle ?? null, data?.pickKind ?? null, data?.pickIndex ?? null]);
  };
  const remoteSlots = new Set(nodes.filter((node) => remoteIds.has(node.id) && !localIds.has(node.id)).map(slotOf));
  return new Set(nodes.filter((node) => {
    if (!localIds.has(node.id) || remoteIds.has(node.id)) return false;
    const slot = slotOf(node);
    return slot !== undefined && remoteSlots.has(slot);
  }).map((node) => node.id));
}

export function mergeCanvasDrafts(
  base: CanvasMergeGraph, local: CanvasMergeGraph, remote: CanvasMergeGraph, prefer?: CanvasMergeSide,
): { graph: CanvasMergeGraph; conflicts: CanvasMergeConflict[] } {
  const conflicts: CanvasMergeConflict[] = [];

  function resolveValue(a: unknown, b: unknown, c: unknown, context: Omit<CanvasMergeConflict, 'field'>, path: string[]): unknown {
    if (equal(b, a)) return c;
    if (equal(c, a) || equal(b, c)) return b;
    if (isRecord(a) && isRecord(b) && isRecord(c)) return resolveObject(a, b, c, context, path);
    if (path[0] === 'data' && SCRIPT_FIELDS.has(path[path.length - 1])
      && typeof a === 'string' && typeof b === 'string' && typeof c === 'string') {
      const automatic = mergeText(a, b, c);
      if (automatic !== undefined) return automatic;
      conflicts.push({ ...context, field: path.join('.') });
      return prefer ? mergeText(a, b, c, prefer) : b;
    }
    conflicts.push({ ...context, field: path.join('.') || '新增或删除' });
    return prefer === 'remote' ? c : b;
  }

  function resolveObject(a: RecordValue, b: RecordValue, c: RecordValue, context: Omit<CanvasMergeConflict, 'field'>, path: string[]) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b), ...Object.keys(c)]);
    const entries: [string, unknown][] = [];
    const put = (key: string, value: unknown) => {
      keys.delete(key);
      if (value !== undefined) entries.push([key, value]);
    };
    const isNodeData = context.entity === '节点' && path.length === 1 && path[0] === 'data';

    if (isNodeData) {
      const hasReferences = [a, b, c].some((data) => (
        Array.isArray(data.promptMentions) && data.promptMentions.length > 0
      ));
      if (hasReferences) {
        const group = (data: RecordValue) => Object.fromEntries(REFERENCE_FIELDS.map((key) => [key, data[key]]));
        const original = group(a), mine = group(b), latest = group(c);
        const compatible = equal(original, mine) || equal(original, latest) || equal(mine, latest);
        if (!compatible) conflicts.push({ ...context, field: 'data.提示词与素材绑定' });
        const result = equal(original, mine) || (!compatible && prefer === 'remote') ? latest : mine;
        for (const key of REFERENCE_FIELDS) put(key, result[key]);
      } else {
        // Text nodes sometimes store the same script under several keys. Merge only aliases
        // that started equal and received a single, unambiguous edit on each side.
        const shared = TEXT_ALIASES.filter((key) => typeof a.text === 'string' && a[key] === a.text);
        const edited = (data: RecordValue) => new Set(shared.map((key) => data[key]).filter((value) => value !== a.text));
        const mine = edited(b), latest = edited(c);
        if (shared.length > 1 && mine.size === 1 && latest.size === 1) {
          const value = resolveValue(a.text, [...mine][0], [...latest][0], context, [...path, 'text']);
          for (const key of shared) put(key, value);
        }
      }

      if (b.taskId !== c.taskId && (a.taskId || b.taskId || c.taskId)) {
        let task = b;
        if (b.taskId === a.taskId) task = c;
        else if (c.taskId !== a.taskId && !b.taskId) task = c;
        else if (c.taskId !== a.taskId && c.taskId) {
          conflicts.push({ ...context, field: 'data.视频任务' });
          if (prefer === 'remote') task = c;
        }
        for (const key of TASK_FIELDS) put(key, task[key]);
      }
    }
    for (const key of keys) put(key, resolveValue(a[key], b[key], c[key], context, [...path, key]));
    return Object.fromEntries(entries);
  }

  function mergeEntities<T extends { id: string }>(a: T[], b: T[], c: T[], entity: CanvasMergeConflict['entity']) {
    const originals = new Map(a.map((item) => [item.id, item]));
    const mine = new Map(b.map((item) => [item.id, item]));
    const latest = new Map(c.map((item) => [item.id, item]));
    const sharedOrder = (items: T[]) => items.map((item) => item.id).filter((id) => originals.has(id) && mine.has(id) && latest.has(id));
    const originalOrder = sharedOrder(a), myOrder = sharedOrder(b), latestOrder = sharedOrder(c);
    const myReorder = !equal(originalOrder, myOrder), latestReorder = !equal(originalOrder, latestOrder);
    const differentReorder = myReorder && latestReorder && !equal(myOrder, latestOrder);
    if (differentReorder) conflicts.push({ entity, id: '', field: '顺序' });
    const localFirst = myReorder && (!latestReorder || (differentReorder && prefer !== 'remote'));
    const orderedIds = new Set((localFirst ? [...b, ...c, ...a] : [...c, ...b, ...a]).map((item) => item.id));
    const result: T[] = [];
    for (const id of orderedIds) {
      const value = resolveValue(originals.get(id), mine.get(id), latest.get(id), { entity, id }, []);
      if (value !== undefined) result.push(value as T);
    }
    return result;
  }

  const mergedNodes = mergeEntities(base.nodes, local.nodes, remote.nodes, '节点');
  const mergedEdges = mergeEntities(base.edges, local.edges, remote.edges, '连线');
  const duplicateOutputs = duplicateAutoOutputs(base, local, remote, mergedNodes, mergedEdges);
  const nodes = mergedNodes.filter((node) => !duplicateOutputs.has(node.id));
  const edges = mergedEdges.filter((edge) => !duplicateOutputs.has(edge.target));
  const nodeIds = new Set(nodes.map((node) => node.id));
  const favoredNodes = new Map((prefer === 'remote' ? remote.nodes : local.nodes).map((node) => [node.id, node]));
  const validEdges = edges.filter((edge) => {
    const missing = [edge.source, edge.target].filter((id) => !nodeIds.has(id));
    if (!missing.length) return true;
    conflicts.push({ entity: '连线', id: edge.id, field: '关联节点已删除' });
    if (!prefer) return false;
    if (!missing.every((id) => favoredNodes.has(id))) return false;
    for (const id of new Set(missing)) {
      nodes.push(favoredNodes.get(id)!);
      nodeIds.add(id);
    }
    return true;
  });
  return {
    graph: { nodes, edges: validEdges, nextNodeSerialId: Math.max(base.nextNodeSerialId, local.nextNodeSerialId, remote.nextNodeSerialId) },
    conflicts,
  };
}
