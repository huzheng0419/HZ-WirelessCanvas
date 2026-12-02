type SelectableCanvasNode = { id: string; selected?: boolean };

const selectionByNodes = new WeakMap<readonly SelectableCanvasNode[], ReadonlySet<string>>();

export function selectedCanvasNodeIds(nodes: readonly SelectableCanvasNode[]): ReadonlySet<string> {
  const cached = selectionByNodes.get(nodes);
  if (cached) return cached;

  const ids = new Set<string>();
  for (const node of nodes) {
    if (node.selected) ids.add(node.id);
  }
  selectionByNodes.set(nodes, ids);
  return ids;
}
