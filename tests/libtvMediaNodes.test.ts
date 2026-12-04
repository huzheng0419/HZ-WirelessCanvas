import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

function read(path: string) {
  return readFileSync(new URL(path, import.meta.url), 'utf8');
}

test('LibTV media node sizing includes uploaded media cards', () => {
  const nodeSize = read('../src/config/nodeSize.ts');
  const canvas = read('../src/components/Canvas.tsx');
  const styles = read('../src/styles/index.css');
  const uploadNode = read('../src/components/nodes/UploadNode.tsx');

  assert.match(nodeSize, /STANDARD_CANVAS_NODE_WIDTH = 436/);
  assert.match(nodeSize, /STANDARD_CANVAS_NODE_HEIGHT = 350/);
  assert.match(nodeSize, /'image-v4'/);
  assert.match(nodeSize, /'upload'/);
  assert.match(nodeSize, /'seedance'/);
  assert.match(nodeSize, /'seedance-2-5'/);
  assert.match(nodeSize, /'cd-video'/);
  assert.match(nodeSize, /'text-v2'/);
  assert.match(nodeSize, /'llm'/);

  assert.match(canvas, /t8-standard-node-frame/);
  assert.match(styles, /t8-libtv-node-card/);
  assert.match(styles, /react-flow__node-image-v4/);
  assert.match(styles, /react-flow__node-seedance-2-5/);
  assert.match(uploadNode, /background: 'var\(--t8-bg-node, #000\)'/);
  assert.doesNotMatch(uploadNode, /bg-black\/30/);
});

test('standardized upload cards render every uploaded audio item', () => {
  const uploadNode = read('../src/components/nodes/UploadNode.tsx');
  const audioBlockStart = uploadNode.indexOf("{uploadType === 'audio' && (");
  const audioBlock = uploadNode.slice(audioBlockStart, audioBlockStart + 1800);

  assert.ok(audioBlockStart >= 0);
  assert.match(audioBlock, /mediaItems\.map/);
  assert.match(audioBlock, /data-drag-kind="audio"/);
  assert.match(audioBlock, /absolute inset-0/);
  assert.match(audioBlock, /overflow-y-auto/);
  assert.match(audioBlock, /pb-12/);
});

test('LibTV video cards preserve lazy controlled playback', () => {
  const seedance = read('../src/components/nodes/SeedanceNode.tsx');
  const preview = read('../src/components/nodes/MaterialPreviewSection.tsx');
  const thumbnail = read('../src/components/nodes/MaterialThumbnail.tsx');
  const loopingVideo = read('../src/components/LoopingVideo.tsx');

  assert.match(seedance, /<MaterialPreviewSection[\s\S]*localVideoPlayable/);
  assert.match(preview, /videoPlayable=\{localVideoPlayable && m\.origin === 'local' && m\.kind === 'video'\}/);
  const localPlayer = thumbnail.match(/videoPlayable \? (<LoopingVideo[^>]+>)/)?.[1] ?? '';
  assert.match(localPlayer, /src=\{material\.url\}/);
  assert.doesNotMatch(localPlayer, /controls|lazy=\{false\}|autoPlay/);
  // 生成结果卡已改为「纯状态提示」，不再内嵌可播放控件（播放/截图统一归口「输出素材」节点）
  assert.doesNotMatch(seedance, /<LoopingVideo/);
  assert.match(seedance, /请在「输出素材节点」查看 \/ 播放 \/ 截图/);
  assert.match(loopingVideo, /isPlaybackActive = !lazy \|\| \(isNearViewport && \(activated \|\| Boolean\(merged\.autoPlay\)\)\)/);
  assert.doesNotMatch(loopingVideo, /hasNativeControls/);
});

test('LibTV media node titles can be renamed from the top-left label', () => {
  const imageV4 = read('../src/components/nodes/ImageV4Node.tsx');
  const seedance = read('../src/components/nodes/SeedanceNode.tsx');
  const styles = read('../src/styles/index.css');

  assert.match(imageV4, /titleEditing/);
  assert.match(imageV4, /onDoubleClick/);
  assert.match(seedance, /titleEditing/);
  assert.match(seedance, /saveTitle/);
  assert.match(seedance, /onDoubleClick/);
  assert.match(seedance, /update\(\{ label: nextTitle \|\| defaultTitle \}\)/);
  assert.match(styles, /\.t8-libtv-node-title input/);
});

test('a single-video output defers playback and supports capture before activation', () => {
  const output = read('../src/components/nodes/OutputNode.tsx').replaceAll('\r\n', '\n');
  const start = output.indexOf('  if (isVideoOnlyOutput) {');
  const end = output.indexOf('  return (\n    <div', start + 1);
  const card = output.slice(start, end);

  assert.ok(start >= 0 && end > start);
  assert.match(card, /<LoopingVideo/);
  assert.doesNotMatch(card, /lazy=\{false\}|autoPlay/);
  assert.match(card, /fallbackToFirstFrame/);
});

test('Output video cards expose capture, download, fullscreen, and canvas frame capture', () => {
  const output = read('../src/components/nodes/OutputNode.tsx');
  const capture = read('../src/components/VideoFrameCaptureButton.tsx');
  assert.doesNotMatch(output, /片段重拍/);
  assert.doesNotMatch(output, /智能续写/);
  assert.match(output, /title="下载"/);
  assert.match(output, /title="全屏播放"/);
  assert.match(output, /saveVideoFrameToCanvas/);
  assert.match(output, /onCaptured=\{\(frame\) => saveVideoFrameToCanvas\(frame\)\}/);
  assert.match(output, /onDoubleClick=\{\(event\) =>/);
  assert.match(capture, /截帧到画布/);
  assert.match(capture, /onCaptured/);
});

test('canvas frame capture does not download and adds an unselected upload node', () => {
  const capture = read('../src/components/VideoFrameCaptureButton.tsx');
  const output = read('../src/components/nodes/OutputNode.tsx');
  assert.match(capture, /capture\('current', 'canvas'\)/);
  assert.match(capture, /capture\(mode, 'download'\)/);
  assert.match(capture, /if \(destination === 'canvas'\) await onCaptured\?\.\(frame\);\s+else downloadFrame\(frame\);/);
  const saveFrame = output.slice(output.indexOf('const saveVideoFrameToCanvas'), output.indexOf('const splitOutputCollection'));
  assert.match(saveFrame, /type: 'upload',[\s\S]*?selected: false/);
});

test('LibTV segment remake exposes draggable range controls and Seedance edit metadata', () => {
  const editor = read('../src/components/nodes/VideoEditNode.tsx');
  const seedance = read('../src/components/nodes/SeedanceNode.tsx');
  const generation = read('../src/services/generation.ts');

  assert.match(editor, /data-segment-remake-track/);
  assert.match(editor, /data-segment-remake-handle="start"/);
  assert.match(editor, /data-segment-remake-handle="end"/);
  assert.match(editor, /data-segment-remake-playhead/);
  assert.match(editor, /segmentRanges/);
  assert.match(editor, /omniReferenceTaskType/);
  assert.match(seedance, /omni_reference_task_type/);
  assert.match(generation, /omni_reference_task_type/);
});
