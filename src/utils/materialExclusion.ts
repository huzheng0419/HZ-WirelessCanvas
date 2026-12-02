export interface MaterialLike {
  id: string;
}

export function normalizeExcludedMaterialIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const id = typeof item === 'string' ? item.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function excludeMaterialId(excludedIds: readonly string[] | undefined, materialId: string): string[] {
  const current = normalizeExcludedMaterialIds(excludedIds);
  const id = String(materialId || '').trim();
  if (!id || current.includes(id)) return current;
  return [...current, id];
}

export function filterExcludedMaterials<T extends MaterialLike>(
  materials: readonly T[] | undefined,
  excludedIds: readonly string[] | undefined,
): T[] {
  const arr = Array.isArray(materials) ? materials : [];
  const excluded = new Set(normalizeExcludedMaterialIds(excludedIds));
  if (excluded.size === 0) return arr.slice();
  return arr.filter((material) => !excluded.has(material.id));
}

export function pruneExcludedMaterialIds<T extends MaterialLike>(
  excludedIds: readonly string[] | undefined,
  materials: readonly T[] | undefined,
): string[] {
  const valid = new Set((Array.isArray(materials) ? materials : []).map((material) => material.id));
  return normalizeExcludedMaterialIds(excludedIds).filter((id) => valid.has(id));
}

export function countExcludedMaterials<T extends MaterialLike>(
  excludedIds: readonly string[] | undefined,
  materials: readonly T[] | undefined,
): number {
  return pruneExcludedMaterialIds(excludedIds, materials).length;
}

interface ConnectedMaterial extends MaterialLike {
  sourceNodeId: string;
  sourceHandle?: string;
}

interface MaterialEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
}

export function resolveMaterialExclusion(
  edges: readonly MaterialEdge[],
  targetNodeId: string,
  materials: readonly ConnectedMaterial[],
  excludedIds: readonly string[],
  material?: ConnectedMaterial,
): { excludedMaterialIds: string[]; disconnectedEdgeIds: string[] } {
  const nextExcludedIds = material ? excludeMaterialId(excludedIds, material.id) : normalizeExcludedMaterialIds(excludedIds);
  const excluded = new Set(nextExcludedIds);
  const sourceMaterials = material ? materials.filter((item) => item.sourceNodeId === material.sourceNodeId) : materials;
  const sourceEdges = edges.filter((edge) => edge.target === targetNodeId && (!material || edge.source === material.sourceNodeId));
  const carries = (edge: MaterialEdge, item: ConnectedMaterial) => (
    edge.source === item.sourceNodeId && (!edge.sourceHandle || !item.sourceHandle || edge.sourceHandle === item.sourceHandle)
  );
  const disconnectedEdgeIds = sourceEdges.filter((edge) => {
    const carried = sourceMaterials.filter((item) => carries(edge, item));
    return carried.length > 0 && (!material || carried.some((item) => item.id === material.id))
      && carried.every((item) => excluded.has(item.id));
  }).map((edge) => edge.id);
  if (disconnectedEdgeIds.length === 0) {
    return { excludedMaterialIds: nextExcludedIds, disconnectedEdgeIds };
  }
  const disconnected = new Set(disconnectedEdgeIds);
  const remainingEdges = sourceEdges.filter((edge) => !disconnected.has(edge.id));
  return {
    // 断开的素材不保留排除标记，重新连入时应能再次使用。
    excludedMaterialIds: nextExcludedIds.filter((id) => {
      const item = sourceMaterials.find((candidate) => candidate.id === id);
      return !item || remainingEdges.some((edge) => carries(edge, item));
    }),
    disconnectedEdgeIds,
  };
}
