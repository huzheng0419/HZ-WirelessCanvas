import type { Edge, Node } from '@xyflow/react';

const OUTPUT_FIELDS = [
  'imageUrl', 'imageUrls', 'urls', 'generatedImages', 'videoUrl', 'videoUrls',
  'audioUrl', 'audioUrl_1', 'audioUrls', 'firstFrameUrl', 'lastFrameUrl',
  '__loopAccumulate', 'pickKind', 'pickIndex', 'userMoved',
];

export function sameAutoOutputInputs(previous: { nodes: Node[]; edges: Edge[] }, next: { nodes: Node[]; edges: Edge[] }): boolean {
  return previous.nodes.length === next.nodes.length
    && previous.edges.length === next.edges.length
    && (previous.nodes === next.nodes || next.nodes.every((node, index) => {
      const before = previous.nodes[index];
      if (before === node) return true;
      return before.id === node.id && before.type === node.type
        && Boolean(before.measured?.width) === Boolean(node.measured?.width)
        && (before.data === node.data || OUTPUT_FIELDS.every((key) => {
          const a = before.data?.[key];
          const b = node.data?.[key];
          return Object.is(a, b) || (Array.isArray(a) && Array.isArray(b)
            && a.length === b.length && a.every((value, i) => Object.is(value, b[i])));
        }));
    }))
    && (previous.edges === next.edges || next.edges.every((edge, index) => {
      const before = previous.edges[index];
      return before === edge || (before.id === edge.id && before.source === edge.source
        && before.target === edge.target && before.sourceHandle === edge.sourceHandle);
    }));
}
