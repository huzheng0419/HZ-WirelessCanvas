import { Handle, Position } from '@xyflow/react';

const HANDLE_SIZE = 11;
const HANDLE_COLOR = '#fcd34d';

const SelectionConnectorNode = () => {
  return (
    <div
      className="nodrag nopan"
      style={{
        width: HANDLE_SIZE,
        height: HANDLE_SIZE,
        position: 'relative',
        overflow: 'visible',
        pointerEvents: 'all',
      }}
    >
      <Handle
        type="source"
        position={Position.Right}
        id="selection-out"
        isConnectableStart={true}
        isConnectableEnd={false}
        className="!border-0"
        style={{
          background: HANDLE_COLOR,
          width: HANDLE_SIZE,
          height: HANDLE_SIZE,
          minWidth: HANDLE_SIZE,
          minHeight: HANDLE_SIZE,
          right: 0,
          top: 0,
          transform: 'none',
          border: 0,
          cursor: 'crosshair',
          pointerEvents: 'all',
        }}
        title="连接框选节点到下游节点"
      />
    </div>
  );
};

export default SelectionConnectorNode;

export const SEL_CONNECTOR_ID = '__sel_connector__';
