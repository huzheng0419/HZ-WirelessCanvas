import type { Material } from '../components/nodes/useUpstreamMaterials';

export function mergeImageReferences(local: Material[], upstream: Material[]): Material[] {
  // Keep the first URL position, but prefer connected source metadata over a local copy.
  return [...new Map([...local, ...upstream].map((item) => [item.url, item])).values()];
}
