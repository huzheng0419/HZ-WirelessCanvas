import test from 'node:test';
import assert from 'node:assert/strict';
import { tidyCanvasNodes, type CanvasTidyMove } from '../src/utils/canvasTidyLayout.ts';

type TestNode = {
  id: string;
  type: string;
  position: { x: number; y: number };
  width?: number;
  height?: number;
  selected?: boolean;
  data?: Record<string, any>;
};

const sizeOf: Record<string, { width: number; height: number }> = {
  upload: { width: 260, height: 360 },
  'material-set': { width: 320, height: 300 },
  'image-v4': { width: 390, height: 520 },
  output: { width: 320, height: 360 },
  text: { width: 280, height: 180 },
  groupBox: { width: 640, height: 420 },
};

function node(id: string, type: string, x: number, y: number, extra: Partial<TestNode> = {}): TestNode {
  return { id, type, position: { x, y }, ...(sizeOf[type] || {}), data: {}, ...extra };
}

function positionsOf(moves: CanvasTidyMove[]) {
  return new Map(moves.map((move) => [move.id, move.position]));
}

function moveOf(moves: CanvasTidyMove[], id: string) {
  return moves.find((move) => move.id === id);
}

/** 合并移动结果与原坐标：没被移动的节点保持原位。 */
function finalPositions(nodes: TestNode[], moves: CanvasTidyMove[]) {
  const moved = positionsOf(moves);
  const map = new Map<string, { x: number; y: number }>();
  for (const item of nodes) map.set(item.id, moved.get(item.id) || item.position);
  return map;
}

test('unconnected nodes fall back to material left, generation middle, output right', () => {
  const nodes = [
    node('gen', 'image-v4', 2000, 900),
    node('mat', 'upload', 40, 300),
    node('out', 'output', 4200, 1400),
  ];
  const result = tidyCanvasNodes(nodes as any, [], { scope: 'all' });
  assert.deepEqual(result.tiers, { material: ['mat'], generate: ['gen'], output: ['out'] });
  const pos = finalPositions(nodes, result.moves);
  assert.ok(pos.get('mat')!.x < pos.get('gen')!.x, '素材应在生成左侧');
  assert.ok(pos.get('gen')!.x < pos.get('out')!.x, '生成应在输出左侧');
});

test('text prompt nodes are material only when they have no upstream', () => {
  const nodes = [
    node('prompt', 'text', 0, 0),
    node('refined', 'text', 500, 0),
    node('gen', 'image-v4', 1000, 0),
  ];
  const result = tidyCanvasNodes(nodes as any, [{ source: 'gen', target: 'refined' }]);
  assert.deepEqual(result.tiers.material, ['prompt']);
  assert.deepEqual(result.tiers.generate.sort(), ['gen', 'refined']);
});

test('stacks nodes with the requested vertical gap and no overlap', () => {
  const nodes = [
    node('mat-1', 'upload', 0, 0),
    node('mat-2', 'upload', 10, 10),
    node('mat-3', 'upload', 20, 20),
  ];
  const result = tidyCanvasNodes(nodes as any, [], { gap: 48, scope: 'all' });
  const pos = finalPositions(nodes, result.moves);
  const ys = ['mat-1', 'mat-2', 'mat-3'].map((id) => pos.get(id)!.y).sort((a, b) => a - b);
  assert.ok(ys[1] - ys[0] >= 360 + 48, `纵向间距不足：${ys.join(',')}`);
  assert.ok(ys[2] - ys[1] >= 360 + 48, `纵向间距不足：${ys.join(',')}`);
  const xs = new Set(['mat-1', 'mat-2', 'mat-3'].map((id) => pos.get(id)!.x));
  assert.equal(xs.size, 1, '同一层节点应横向对齐');
});

test('orders a multi-level dependency chain left to right', () => {
  const nodes = [
    node('a', 'text', 900, 500),
    node('b', 'llm', 700, 400),
    node('c', 'seedance', 500, 300),
    node('d', 'output', 300, 200),
  ];
  const result = tidyCanvasNodes(nodes as any, [
    { source: 'a', target: 'b' },
    { source: 'b', target: 'c' },
    { source: 'c', target: 'd' },
  ], { scope: 'all' });
  const pos = finalPositions(nodes, result.moves);
  assert.ok(pos.get('a')!.x < pos.get('b')!.x, 'a 应在 b 左侧');
  assert.ok(pos.get('b')!.x < pos.get('c')!.x, 'b 应在 c 左侧');
  assert.ok(pos.get('c')!.x < pos.get('d')!.x, 'c 应在 d 左侧');
});

test('auto scope tidies only the selection, and leaves other nodes alone', () => {
  const nodes = [
    node('gen', 'image-v4', 0, 0, { selected: true }),
    node('out', 'output', 100, 100, { selected: true }),
    node('mat', 'upload', 50, 50),
  ];
  const result = tidyCanvasNodes(nodes as any, [], {});
  assert.equal(result.scope, 'selected');
  const pos = positionsOf(result.moves);
  assert.equal(result.moves.some((move) => move.id === 'mat'), false, '未选中的节点不应被移动');
  assert.equal(pos.has('gen'), false, '已在上游位置的上游节点不应被移动');
  const outPos = pos.get('out')!;
  assert.ok(outPos.x >= 390 + 140, `输出应在生成节点右侧：x=${outPos.x}`);
});

test('all scope moves every node including when nothing is selected', () => {
  const nodes = [
    node('gen', 'image-v4', 0, 0),
    node('mat', 'upload', 50, 50),
    node('out', 'output', 90, 90),
  ];
  const result = tidyCanvasNodes(nodes as any, [], { scope: 'all' });
  assert.equal(result.scope, 'all');
  assert.equal(result.moves.length, 3);
});

test('group members follow dependency and the group bounds follow the members', () => {
  const nodes = [
    node('gen', 'image-v4', 0, 0),
    node('group', 'groupBox', 1000, 300),
    node('member-mat', 'upload', 1020, 320),
    node('member-gen', 'image-v4', 1260, 320),
  ];
  const result = tidyCanvasNodes(nodes as any, [{ source: 'member-gen', target: 'gen' }], { scope: 'all' });
  const pos = finalPositions(nodes, result.moves);
  // 组内上游 member-gen 在下游 gen 左侧。
  assert.ok(pos.get('member-gen')!.x < pos.get('gen')!.x, '组内上游应在下游左侧');
  const groupMove = moveOf(result.moves, 'group');
  assert.ok(groupMove?.size, '组框应更新包围盒');
  assert.equal(groupMove.size!.width, 390);
  assert.equal(groupMove.size!.height, 920);
  // 组框位置 = 成员包围盒左上角。
  assert.equal(groupMove.position.x, Math.min(pos.get('member-gen')!.x, pos.get('member-mat')!.x));
  assert.equal(groupMove.position.y, Math.min(pos.get('member-gen')!.y, pos.get('member-mat')!.y));
});

test('cycle produces a warning and keeps the acyclic part ordered', () => {
  const nodes = [
    node('a', 'text', 0, 0),
    node('b', 'llm', 100, 0),
    node('c', 'output', 200, 0),
  ];
  const result = tidyCanvasNodes(nodes as any, [
    { source: 'a', target: 'b' },
    { source: 'b', target: 'a' },
    { source: 'b', target: 'c' },
  ], { scope: 'all' });
  assert.ok(result.warnings.some((warning) => warning.code === 'cycle'));
  assert.equal(result.backEdges.length, 1);
  const pos = finalPositions(nodes, result.moves);
  assert.ok(pos.get('a')!.x < pos.get('b')!.x);
  assert.ok(pos.get('b')!.x < pos.get('c')!.x);
});

test('selected scope reports a boundary conflict when fixed anchors are too close', () => {
  const nodes = [
    node('up', 'text', 0, 0),
    node('mid', 'image-v4', 2000, 0, { selected: true }),
    node('down', 'output', 400, 0),
  ];
  const result = tidyCanvasNodes(nodes as any, [
    { source: 'up', target: 'mid' },
    { source: 'mid', target: 'down' },
  ], {});
  assert.equal(result.scope, 'selected');
  assert.ok(result.warnings.some((warning) => warning.code === 'boundary-conflict'));
  assert.equal(result.moves.some((move) => move.id === 'mid'), false, '空间不足时选中节点应保持原位');
});

test('overlapping groups produce a warning and no moves', () => {
  const nodes = [
    node('g1', 'groupBox', 0, 0, { data: { memberIds: ['n'] } }),
    node('g2', 'groupBox', 0, 0, { data: { memberIds: ['n'] } }),
    node('n', 'image-v4', 100, 100),
  ];
  const result = tidyCanvasNodes(nodes as any, [], { scope: 'all' });
  assert.ok(result.warnings.some((warning) => warning.code === 'overlapping-groups'));
  assert.equal(result.moves.length, 0);
});

test('running tidy twice is idempotent', () => {
  const nodes = [
    node('gen', 'image-v4', 2000, 900),
    node('mat', 'upload', 40, 300),
    node('out', 'output', 4200, 1400),
  ];
  const first = tidyCanvasNodes(nodes as any, [], { scope: 'all' });
  assert.ok(first.moves.length > 0);
  const pos = positionsOf(first.moves);
  const next = nodes.map((item) => (pos.has(item.id) ? { ...item, position: pos.get(item.id)! } : item));
  const second = tidyCanvasNodes(next as any, [], { scope: 'all' });
  assert.deepEqual(second.moves, []);
});

test('internal connector nodes are never moved', () => {
  const nodes = [
    node('__sel_connector__', 'selection-connector', 0, 0),
    node('gen', 'image-v4', 100, 100),
    node('mat', 'upload', 200, 200),
  ];
  const result = tidyCanvasNodes(nodes as any, [], { scope: 'all' });
  assert.equal(result.moves.some((move) => move.id === '__sel_connector__'), false);
});
