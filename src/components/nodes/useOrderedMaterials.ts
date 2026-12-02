import { useMemo } from 'react';
import { materialSourceKey, type MediaMention } from './mediaMentions.ts';
import type { Material } from './useUpstreamMaterials';

export function materialOrderKey(material: Material): string {
  const sourceKey = materialSourceKey(material);
  return sourceKey ? `slot:${material.kind}:${sourceKey}` : material.id;
}

export function orderMaterials<T extends Material>(
  materials: T[],
  order: readonly string[] | undefined,
  legacyMentions: readonly MediaMention[] = [],
): T[] {
  if (!order?.length) return materials.slice();

  const byKey = new Map<string, T>();
  const bySource = new Map<string, T[]>();
  const legacySlots = new Map<string, string>();
  const legacyCounts = new Map<string, number>();
  for (const material of materials) {
    byKey.set(material.id, material);
    byKey.set(materialOrderKey(material), material);
    const source = `${material.sourceNodeId}::${material.kind}`;
    const group = bySource.get(source) || [];
    group.push(material);
    bySource.set(source, group);
  }
  const legacySource = (key: string) => key.match(/^(.+?)::(image|video|audio):/)?.[0].slice(0, -1);
  for (const key of order) {
    const source = legacySource(key);
    if (source) legacyCounts.set(source, (legacyCounts.get(source) || 0) + 1);
  }
  for (const mention of legacyMentions) {
    const source = materialSourceKey(mention);
    if (source) {
      legacySlots.set(`${mention.sourceNodeId}::${mention.materialKey}`, `slot:${mention.kind}:${source}`);
    }
  }
  const used = new Set<T>();
  for (const key of order) {
    const source = legacySource(key);
    const remaining = source && legacyCounts.get(source) === 1 ? bySource.get(source) : undefined;
    const legacySlot = legacySlots.get(key);
    const material = byKey.get(key)
      || (legacySlot ? byKey.get(legacySlot) : undefined)
      || (remaining?.length === 1 ? remaining[0] : undefined);
    if (material) used.add(material);
  }
  return [...used, ...materials.filter((material) => !used.has(material))];
}

export function useOrderedMaterials<T extends Material>(
  materials: T[],
  order: readonly string[] | undefined,
  legacyMentions?: readonly MediaMention[],
): T[] {
  return useMemo(() => orderMaterials(materials, order, legacyMentions), [materials, order, legacyMentions]);
}
