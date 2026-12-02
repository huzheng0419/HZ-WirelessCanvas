import { useNodes, useViewport, useReactFlow } from '@xyflow/react';
import { Bot } from 'lucide-react';

export default function NodeActionBar({ onAddToAgent }: { onAddToAgent: (nodeId: string) => void }) {
  const nodes = useNodes();
  const { x, y, zoom } = useViewport();
  const { getInternalNode } = useReactFlow();
  const selectedNode = [...nodes].reverse().find((node) =>
    node.selected && !node.hidden && node.type !== 'groupBox' && node.type !== 'selectionConnector'
    && node.type !== 'image-v4' && node.type !== 'image');
  if (!selectedNode) return null;

  const width = selectedNode.measured?.width || selectedNode.width || 320;
  const hasTopTitle = !!document.querySelector(
    `.react-flow__node[data-id="${CSS.escape(selectedNode.id)}"] .t8-libtv-node-title`,
  );
  const position = getInternalNode(selectedNode.id)?.internals.positionAbsolute || selectedNode.position;

  return (
    <div
      data-node-action-bar
      className="nodrag nopan t8-node-action-bar"
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      style={{
        position: 'absolute',
        left: (position.x + width) * zoom + x,
        top: (position.y - 8 - (hasTopTitle ? 24 : 0)) * zoom + y,
        transform: 'translate(-100%, -100%)',
        zIndex: 50,
      }}
    >
      <button
        type="button"
        title="将此节点的素材添加到 Agent，不自动发送"
        aria-label="添加到 Agent"
        onClick={(event) => { event.stopPropagation(); onAddToAgent(selectedNode.id); }}
        className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--t8-border-strong)] bg-[var(--t8-bg-panel)] px-3 text-xs font-semibold text-[var(--t8-text-main)] shadow-lg hover:brightness-110"
      >
        <Bot size={14} />添加到 Agent
      </button>
    </div>
  );
}
