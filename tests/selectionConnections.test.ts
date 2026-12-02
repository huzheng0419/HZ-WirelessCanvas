import test from 'node:test';
import assert from 'node:assert/strict';
import type { Node } from '@xyflow/react';
import { resolveSelectionConnections } from '../src/utils/selectionConnections.ts';

const node = (id: string, type: string, data = {}): Node => ({ id, type, data, position: { x: 0, y: 0 } });

test('batch connections point to compatible real sources rather than the temporary connector', () => {
  const nodes = [
    node('image', 'upload', { uploadType: 'image' }),
    node('text', 'text'),
    node('audio', 'upload', { uploadType: 'audio' }),
    node('group', 'groupBox'),
    node('__sel_connector__', 'selectionConnector'),
  ];
  const connections = resolveSelectionConnections(nodes, nodes.map((item) => item.id), node('target', 'image-v4'), 'image');

  assert.deepEqual(connections, [
    { source: 'image', sourceHandle: null, target: 'target', targetHandle: 'image' },
    { source: 'text', sourceHandle: null, target: 'target', targetHandle: 'image' },
  ]);
});

test('drag sources survive deselection while newly selected nodes stay outside the batch', () => {
  const nodes = [
    { ...node('first', 'output'), selected: false },
    { ...node('second', 'output'), selected: false },
    { ...node('other', 'output'), selected: true },
  ];
  const connections = resolveSelectionConnections(nodes, ['first', 'second'], node('target', 'output'));

  assert.deepEqual(connections.map((connection) => connection.source), ['first', 'second']);
});

test('a newly picked downstream node can receive the batch before joining the current node list', () => {
  const nodes = [node('first', 'output'), node('second', 'output')];
  const target = node('new-target', 'output');
  const connections = resolveSelectionConnections(nodes, ['first', 'second'], target);

  assert.equal(nodes.some((item) => item.id === target.id), false);
  assert.deepEqual(connections.map((connection) => [connection.source, connection.target]), [
    ['first', 'new-target'], ['second', 'new-target'],
  ]);
});

test('deleted sources, duplicate source IDs and self connections cannot produce extra edges', () => {
  const target = node('target', 'output');
  const nodes = [node('first', 'output'), target];
  const connections = resolveSelectionConnections(nodes, ['gone', 'first', 'first', 'target'], target);

  assert.deepEqual(connections, [{ source: 'first', sourceHandle: null, target: 'target', targetHandle: null }]);
  assert.deepEqual(resolveSelectionConnections(nodes, [], target), []);
});
