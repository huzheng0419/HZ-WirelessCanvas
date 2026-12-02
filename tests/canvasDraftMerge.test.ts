import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeCanvasDrafts, type CanvasMergeGraph } from '../src/utils/canvasDraftMerge.ts';

test('concurrent automatic previews share one result, while a manually moved preview survives', () => {
  const source = { id: 'generator', type: 'seedance', data: {}, position: { x: 0, y: 0 } };
  const original: CanvasMergeGraph = { nodes: [source], edges: [], nextNodeSerialId: 2 };
  const withOutput = (id: string, userMoved = false): CanvasMergeGraph => ({
    ...original,
    nodes: [source, { id, type: 'output', position: { x: 100, y: 0 }, data: { pickKind: 'video', pickIndex: 0, userMoved } }],
    edges: [{ id: `e-auto-${id}`, source: source.id, target: id }],
  });
  const saved = withOutput('output-auto-saved');
  const draft = withOutput('output-auto-local');
  const merged = mergeCanvasDrafts(original, draft, saved);
  assert.deepEqual(merged.graph.nodes, saved.nodes);
  assert.deepEqual(merged.graph.edges, saved.edges);
  assert.deepEqual(merged.conflicts, []);
  assert.equal(mergeCanvasDrafts(original, withOutput('output-auto-local', true), saved).graph.nodes.length, 3);
});

function node(id: string, data: Record<string, unknown>, type = 'text-v2') {
  return { id, type, data, position: { x: 0, y: 0 } };
}

function graph(nodes: CanvasMergeGraph['nodes'], edges: CanvasMergeGraph['edges'] = []): CanvasMergeGraph {
  return { nodes, edges, nextNodeSerialId: 10 };
}

test('three-way merge keeps script edits, new Agent nodes and a submitted video task', () => {
  const script = node('script', { content: '开场\n办公室\n结尾' });
  const video = node('video', { prompt: '正式词', status: 'idle' }, 'seedance-2-5');
  const base = graph([script, video]);
  const local = graph([
    { ...script, data: { content: '修改开场\n办公室\n结尾' } },
    { ...video, data: { ...video.data, taskId: 'task-123', status: 'polling', progress: '15%' } },
  ]);
  const remote = graph([
    { ...script, data: { content: '开场\n办公室\n修改结尾' } }, video, node('agent-node', { text: '素材' }),
  ], [{ id: 'new-edge', source: 'agent-node', target: 'video' }]);
  const result = mergeCanvasDrafts(base, local, remote);
  assert.deepEqual(result.conflicts, []);
  assert.equal(result.graph.nodes[0].data.content, '修改开场\n办公室\n修改结尾');
  assert.equal(result.graph.nodes[1].data.taskId, 'task-123');
  assert.equal(result.graph.nodes[1].data.status, 'polling');
  assert.deepEqual(result.graph.nodes.map(({ id }) => id), ['script', 'video', 'agent-node']);
  assert.deepEqual(result.graph.edges, remote.edges);
});

test('script aliases stay aligned when Agent edits only the prompt alias', () => {
  const text = '第一段\n第二段\n第三段';
  const base = graph([node('script', { text, prompt: text, reply: text, outputText: text })]);
  const mine = '我的第一段\n第二段\n第三段';
  const local = graph([node('script', { text: mine, prompt: mine, reply: mine, outputText: mine })]);
  const remote = graph([node('script', { text, prompt: '第一段\n第二段\nAgent 第三段', reply: text, outputText: text })]);
  const result = mergeCanvasDrafts(base, local, remote);
  assert.deepEqual(result.conflicts, []);
  const combined = '我的第一段\n第二段\nAgent 第三段';
  for (const key of ['text', 'prompt', 'reply', 'outputText']) assert.equal(result.graph.nodes[0].data[key], combined);
});

test('choosing a version changes only conflicting script lines and preserves adjacent edits', () => {
  const base = graph([node('script', { content: '开场\n对白\n结尾', title: '原标题' })]);
  const local = graph([node('script', { content: '我的开场\n我的对白\n结尾', title: '原标题' })]);
  const remote = graph([node('script', { content: '开场\nAgent对白\nAgent结尾', title: 'Agent标题' })]);
  assert.deepEqual(mergeCanvasDrafts(base, local, remote).conflicts, [{ entity: '节点', id: 'script', field: 'data.content' }]);
  assert.deepEqual(mergeCanvasDrafts(base, local, remote, 'local').graph.nodes[0].data, {
    content: '我的开场\n我的对白\nAgent结尾', title: 'Agent标题',
  });
  assert.deepEqual(mergeCanvasDrafts(base, local, remote, 'remote').graph.nodes[0].data, {
    content: '我的开场\nAgent对白\nAgent结尾', title: 'Agent标题',
  });
});

test('a freshly submitted task remains intact when the other branch edits its prompt', () => {
  const baseNode = node('video', { taskId: 'old-task', status: 'polling', progress: '20%', prompt: '旧词' }, 'seedance-2-5');
  const localNode = { ...baseNode, data: { ...baseNode.data, taskId: 'new-task', progress: '15%' } };
  const remoteNode = { ...baseNode, data: { ...baseNode.data, status: 'success', videoUrl: '/old.mp4', prompt: 'Agent 改词' } };
  const result = mergeCanvasDrafts(graph([baseNode]), graph([localNode]), graph([remoteNode]));
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(result.graph.nodes[0].data, {
    taskId: 'new-task', status: 'polling', progress: '15%', prompt: 'Agent 改词',
  });
});

test('bound prompt text and material offsets stay together when both sides modify them', () => {
  const baseNode = node('video', { prompt: '开场\n@image1\n结尾', promptMentions: [{ token: '@image1', start: 3 }] }, 'seedance-2-5');
  const localNode = { ...baseNode, data: { prompt: '修改开场\n@image1\n结尾', promptMentions: [{ token: '@image1', start: 5 }] } };
  const remoteNode = { ...baseNode, data: { prompt: '开场\n@image1\n修改结尾', promptMentions: baseNode.data.promptMentions } };
  const base = graph([baseNode]), local = graph([localNode]), remote = graph([remoteNode]);
  assert.equal(mergeCanvasDrafts(base, local, remote).conflicts[0].field, 'data.提示词与素材绑定');
  assert.deepEqual(mergeCanvasDrafts(base, local, remote, 'remote').graph.nodes[0].data, remoteNode.data);
});

test('deleting a node while the other branch edits it requires a choice', () => {
  const original = node('script', { text: '旧稿' });
  const mine = node('script', { text: '新稿' });
  const base = graph([original]), local = graph([mine]), remote = graph([]);
  assert.equal(mergeCanvasDrafts(base, local, remote).conflicts[0].field, '新增或删除');
  assert.deepEqual(mergeCanvasDrafts(base, local, remote, 'local').graph.nodes, [mine]);
  assert.deepEqual(mergeCanvasDrafts(base, local, remote, 'remote').graph.nodes, []);
});
