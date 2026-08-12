import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('multi-node selection computes connector coordinates before updating nodes', () => {
  const source = fs.readFileSync(path.join(root, 'src/components/Canvas.tsx'), 'utf8');
  const effectStart = source.indexOf('const selConnectorEnsureRef = useRef(false)');
  const updateStart = source.indexOf('setNodes((ns) => {', effectStart);

  assert.notEqual(effectStart, -1);
  assert.notEqual(updateStart, -1);

  const setup = source.slice(effectStart, updateStart);
  assert.match(setup, /const centerY = \(minY \+ maxY\) \/ 2;/);
  assert.match(setup, /const posX = minX - 24;/);
  assert.match(setup, /const posY = centerY;/);
});

test('selection connector is registered as an internal React Flow node type', () => {
  const source = fs.readFileSync(path.join(root, 'src/components/Canvas.tsx'), 'utf8');

  assert.match(source, /import SelectionConnectorNode, \{ SEL_CONNECTOR_ID \}/);
  assert.match(source, /nodeTypes\.selectionConnector = SelectionConnectorNode;/);
});
