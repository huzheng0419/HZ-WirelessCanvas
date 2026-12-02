import assert from 'node:assert/strict';
import test from 'node:test';
import { selectedCanvasNodeIds } from '../src/utils/canvasSelection.ts';

test('selection is shared across subscribers and recomputed only for a new graph array', () => {
  const nodes = [{ id: 'a', selected: true }, { id: 'b', selected: false }];
  const selected = selectedCanvasNodeIds(nodes);
  assert.deepEqual([...selected], ['a']);
  assert.equal(selectedCanvasNodeIds(nodes), selected);

  const updated = [nodes[0], { ...nodes[1], selected: true }];
  assert.deepEqual([...selectedCanvasNodeIds(updated)], ['a', 'b']);
  assert.deepEqual([...selectedCanvasNodeIds(nodes)], ['a']);
});
