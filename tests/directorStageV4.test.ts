import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

function read(rel: string) {
  return readFileSync(new URL(rel, import.meta.url), 'utf8');
}

test('director stage V4 is registered as a visible independent canvas node', () => {
  const registry = read('../src/config/nodeRegistry.ts');
  const canvas = read('../src/components/Canvas.tsx');
  const node = read('../src/components/nodes/DirectorStageV4Node.tsx');

  assert.match(registry, /type:\s*'director-stage-v4'/);
  assert.match(registry, /label:\s*'导演台V4'/);
  assert.match(canvas, /'director-stage-v4':\s*DirectorStageV4Node/);
  assert.match(node, /navigator\.userAgent\.includes\('Electron'\)/);
  assert.match(node, /createPortal\(<DirectorStageV4Workspace/);
  assert.match(node, /useUpstreamMaterials\(id\)/);
  assert.match(node, /upstream\.images\.map\(\(item\) => item\.url\)/);
  assert.doesNotMatch(node, /DirectorStageV[23]/);
});

test('director stage V4 ships recovered A3D resources and camera export controls', () => {
  const catalog = read('../src/features/directorStageV4/catalog.ts');
  const workspace = read('../src/features/directorStageV4/DirectorStageV4Workspace.tsx');

  for (const asset of ['Lily', 'Xbot', 'Mannequin', '摄影棚', '日落', '城市']) {
    assert.match(catalog, new RegExp(asset));
  }
  assert.match(workspace, /添加镜头/);
  assert.match(workspace, /添加关键帧/);
  assert.match(workspace, /截图到画布/);
  assert.match(workspace, /MediaRecorder/);
  assert.match(workspace, /canvasInputEnvironments/);
  assert.match(workspace, /画布输入环境/);
  assert.match(workspace, /project\.environment\.backgroundPath === environment\.backgroundPath/);
  assert.match(workspace, /uploadFileBlob/);
  assert.match(workspace, /\.glb,.gltf,.fbx/);
  assert.match(workspace, /drawImage\(canvas, sx, sy, sw, sh/);
  assert.ok(existsSync(new URL('../public/vendor/a3d', import.meta.url)));
});

test('Electron bridge opens a detached V4 window and supports MP4 transcode', () => {
  const main = read('../electron/main.cjs');
  const preload = read('../electron/preload.cjs');

  assert.match(main, /director-stage-v4:open/);
  assert.match(main, /directorStageV4=1/);
  assert.match(main, /director-stage-v4:transcode/);
  assert.match(main, /ffmpeg/);
  assert.match(preload, /directorStageV4/);
  assert.match(preload, /director-stage-v4:patch/);
});
