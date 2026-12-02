import { useEffect } from 'react';
import { useReactFlow } from '@xyflow/react';
import { pruneExcludedMaterialIds, resolveMaterialExclusion } from '../../utils/materialExclusion';
import { useUpdateNodeData } from './useUpdateNodeData';
import type { Material } from './useUpstreamMaterials';

export function useExcludeUpstreamMaterial(
  nodeId: string,
  materials: readonly Material[],
  excludedIds: readonly string[],
) {
  const { getEdges, setEdges } = useReactFlow();
  const update = useUpdateNodeData(nodeId);
  useEffect(() => {
    if (excludedIds.length === 0) return;
    const connectedExcludedIds = pruneExcludedMaterialIds(excludedIds, materials);
    const result = resolveMaterialExclusion(getEdges(), nodeId, materials, connectedExcludedIds);
    if (result.disconnectedEdgeIds.length > 0) {
      const disconnected = new Set(result.disconnectedEdgeIds);
      setEdges((edges) => edges.filter((edge) => !disconnected.has(edge.id)));
    }
    if (result.excludedMaterialIds.length !== excludedIds.length
      || result.excludedMaterialIds.some((id, index) => id !== excludedIds[index])) {
      update({ excludedMaterialIds: result.excludedMaterialIds });
    }
  }, [nodeId, materials, excludedIds, getEdges, setEdges, update]);
  return (material: Material): string[] => {
    const result = resolveMaterialExclusion(getEdges(), nodeId, materials, excludedIds, material);
    if (result.disconnectedEdgeIds.length > 0) {
      const disconnected = new Set(result.disconnectedEdgeIds);
      setEdges((edges) => edges.filter((edge) => !disconnected.has(edge.id)));
    }
    return result.excludedMaterialIds;
  };
}
