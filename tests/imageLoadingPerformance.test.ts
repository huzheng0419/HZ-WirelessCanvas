import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

function read(path: string) {
  return readFileSync(new URL(path, import.meta.url), 'utf8');
}

test('local canvas image previews use cached backend thumbnails', () => {
  const smartImage = read('../src/components/SmartImage.tsx');
  const mediaPreview = read('../src/utils/mediaPreview.ts');
  const filesRoute = read('../backend/src/routes/files.js');

  assert.match(smartImage, /previewImageUrl\(src,\s*thumbSize\)/);
  assert.match(smartImage, /loading = 'lazy'/);
  assert.match(smartImage, /decoding = 'async'/);
  assert.match(smartImage, /data-full-src=\{src\}/);
  assert.match(smartImage, /IntersectionObserver/);
  assert.match(smartImage, /rootMargin:\s*'720px 720px'/);
  assert.match(smartImage, /setFallback\(true\)/);

  assert.match(mediaPreview, /\/api\/files\/thumbnail\?size=\$\{safeSize\}&url=/);
  assert.match(mediaPreview, /LOCAL_FILE_PREFIX_RE/);

  assert.match(filesRoute, /router\.get\('\/thumbnail'/);
  assert.match(filesRoute, /sharp\(sourcePath/);
  assert.match(filesRoute, /thumbnailInflight/);
  assert.match(filesRoute, /MAX_THUMBNAIL_JOBS/);
  assert.match(filesRoute, /Cache-Control', 'public, max-age=31536000, immutable'/);
  assert.match(filesRoute, /THUMBNAILS_DIR/);
});

test('local file uploads allow generated PNGs up to 20MB and report oversize as JSON', () => {
  const config = read('../backend/src/config.js');
  const filesRoute = read('../backend/src/routes/files.js');

  assert.match(config, /MAX_FILE_SIZE:\s*20\s*\*\s*1024\s*\*\s*1024/);
  assert.match(filesRoute, /const uploadSingleFile = upload\.single\('file'\)/);
  assert.match(filesRoute, /err instanceof multer\.MulterError/);
  assert.match(filesRoute, /err\.code === 'LIMIT_FILE_SIZE'/);
  assert.match(filesRoute, /res\.status\(413\)\.json/);
  assert.match(filesRoute, /code:\s*'file_too_large'/);
  assert.match(filesRoute, /formatUploadLimit\(config\.MAX_FILE_SIZE\)/);
});

test('initial canvas boot keeps heavy nodes behind lazy boundaries', () => {
  const index = read('../index.html');
  const app = read('../src/App.tsx');
  const canvas = read('../src/components/Canvas.tsx');

  assert.match(index, /<div class="t8-boot-screen"/);
  assert.match(index, /t8-boot-headline/);
  assert.match(index, /prefers-reduced-motion/);
  assert.match(app, /const Canvas = lazy\(\(\) => import\('\.\/components\/Canvas'\)\)/);
  assert.match(app, /function InfiniteCanvasBootLoading/);
  assert.match(app, /t8-boot-spinner/);
  assert.match(app, /<Suspense fallback=\{<InfiniteCanvasBootLoading \/>}/);
  assert.match(canvas, /function lazyCanvasNode/);
  assert.match(canvas, /const Panorama3DNode = lazyCanvasNode\(\(\) => import\('\.\/nodes\/Panorama3DNode'\)/);
  assert.match(canvas, /const ImageNode = lazyCanvasNode\(\(\) => import\('\.\/nodes\/ImageNode'\)/);
  assert.doesNotMatch(canvas, /import ImageNode from '\.\/nodes\/ImageNode'/);
});

test('high-traffic node previews render through SmartImage', () => {
  const expectedSmartImageNodes = [
    '../src/components/nodes/MaterialThumbnail.tsx',
    '../src/components/nodes/OutputNode.tsx',
    '../src/components/nodes/UploadNode.tsx',
    '../src/components/nodes/ImageNode.tsx',
    '../src/components/nodes/GridEditorNode.tsx',
    '../src/components/nodes/Panorama3DNode.tsx',
    '../src/components/nodes/LoopNode.tsx',
    '../src/components/nodes/MaterialSetNode.tsx',
    '../src/components/nodes/VideoNode.tsx',
    '../src/components/nodes/LLMNode.tsx',
  ];

  for (const file of expectedSmartImageNodes) {
    const source = read(file);
    assert.match(source, /import SmartImage from '\.\.\/SmartImage'/, `${file} imports SmartImage`);
    assert.match(source, /<SmartImage[\s\S]*thumbSize=/, `${file} uses bounded preview size`);
  }
  assert.match(read('../src/components/nodes/SeedanceNode.tsx'), /<MaterialPreviewSection[\s\S]*images=\{orderedImages\}/);
  assert.match(read('../src/components/nodes/MaterialPreviewSection.tsx'), /<MaterialThumbnail[\s\S]*material=\{m\}/);
});

test('canvas video previews defer playback and mount metadata only when requested near the viewport', () => {
  const loopingVideo = read('../src/components/LoopingVideo.tsx');
  const resourceLibrary = read('../src/components/ResourceLibraryDrawer.tsx');

  assert.match(loopingVideo, /IntersectionObserver/);
  assert.match(loopingVideo, /VIDEO_VIEWPORT_MARGIN\s*=\s*'640px 640px'/);
  assert.match(loopingVideo, /\\bh-\(\?!auto\\b\)/);
  assert.match(loopingVideo, /isPlaybackActive = !lazy \|\| \(isNearViewport && \(activated \|\| Boolean\(merged\.autoPlay\)\)\)/);
  assert.match(loopingVideo, /shouldMountVideo = isPlaybackActive \|\| \(isNearViewport && loadMetadataOnVisible\)/);
  assert.doesNotMatch(loopingVideo, /hasNativeControls/);
  assert.match(loopingVideo, /setActivated\(true\)/);
  assert.match(loopingVideo, /setPlayRequested\(true\)/);
  assert.match(loopingVideo, /onPointerDown=\{keepPlaceholderClickLocal\}/);
  assert.match(loopingVideo, /video\.play\(\)\.catch/);
  assert.match(loopingVideo, /video\.removeAttribute\('src'\)/);
  assert.match(loopingVideo, /<button[\s\S]*aria-label=\{placeholderLabel\}/);
  assert.doesNotMatch(loopingVideo, /return <video \{\.\.\.merged\} ref=\{ref\} \/>/);

  const videoCardBlock = resourceLibrary.slice(
    resourceLibrary.indexOf("{item.kind === 'video' && ("),
    resourceLibrary.indexOf("{item.kind === 'audio' && ("),
  );
  assert.match(videoCardBlock, /<LoopingVideo/);
  assert.doesNotMatch(videoCardBlock, /currentTarget\.play\(\)/);
  assert.doesNotMatch(videoCardBlock, /currentTime = 0/);
});

// 这条用例原先断言的是「按主题（slamdunk / soccer / dragonBall）决定边缘动效」的旧实现，
// 那三个主题连同 `isDecorativeEdgeVisual` 已经从源码里移除，测试却一直留着，
// 每次跑都因为读不到 theme-slamdunk.css 而报 ENOENT（看着像功能坏了，其实被测对象不存在）。
// 现在按当前实现重写：负载阈值 + 装饰动画预算上下文 + 交互期降级类。
test('decorative theme edge motion stays within budget on a busy canvas', () => {
  const canvas = read('../src/components/Canvas.tsx');
  const edge = read('../src/components/edges/DeletableEdge.tsx');
  const budget = read('../src/components/edges/edgeMotionContext.tsx');
  const css = read('../src/styles/index.css');

  // 重负载画布只渲染可视区域
  assert.match(canvas, /const EDGE_MOTION_HEAVY_EDGE_COUNT = \d+/);
  assert.match(canvas, /const heavyCanvasSurface = nodes\.length >= \d+ \|\| edges\.length >= EDGE_MOTION_HEAVY_EDGE_COUNT/);
  assert.match(canvas, /onlyRenderVisibleElements=\{heavyCanvasSurface\}/);

  // 装饰动画按「激活边数」发预算，边组件不再各自订阅 store（避免 N 条边 × O(N) 重算）
  assert.match(canvas, /DECORATIVE_EDGE_MOTION_LIMIT/);
  assert.match(canvas, /activeCount <= DECORATIVE_EDGE_MOTION_LIMIT/);
  assert.match(budget, /EdgeMotionBudgetProvider/);
  assert.match(budget, /useEdgeMotionBudget/);
  assert.match(budget, /createContext<boolean>/);

  // 平移 / 拖拽节点期间挂降级类，CSS 据此关掉装饰动效
  assert.match(canvas, /t8-edge-motion-reduced/);
  assert.match(canvas, /\(heavyCanvasSurface \|\| viewportMoving \|\| nodeDragging\)/);
  assert.match(css, /\.t8-canvas-shell\.t8-edge-motion-reduced \.react-flow__edge-path/);
  assert.match(css, /\.t8-canvas-shell\.t8-large-canvas \.react-flow__edge-path/);
  assert.match(css, /animation: none !important/);

  // 单条边仍按选中态决定是否画主题光效
  assert.match(edge, /isNodeSelectedFromStore/);
  assert.match(edge, /t8-edge-theme-active/);

  // 系统级「减少动效」偏好也要生效
  assert.match(css, /prefers-reduced-motion: reduce/);
});

test('canvas history and autosave avoid synchronous heavy snapshot churn', () => {
  const canvas = read('../src/components/Canvas.tsx');
  const history = read('../src/hooks/useCanvasHistory.ts');

  assert.match(history, /MAX_HISTORY_TOTAL_CHARS/);
  assert.match(history, /MAX_HISTORY_SNAPSHOT_CHARS/);
  assert.match(history, /estimateValueChars/);
  assert.match(history, /return null/);
  assert.match(history, /const MAX_HISTORY = 30/);
  assert.doesNotMatch(history, /return JSON\.stringify\(a\) === JSON\.stringify\(b\)/);

  const save = canvas.slice(canvas.indexOf('const persistCanvasDraft'), canvas.indexOf('const saveAgentCanvas'));
  const autosaveStart = save.indexOf('  useEffect(() => {');
  const autosave = save.slice(autosaveStart, save.indexOf('  useEffect(() => {', autosaveStart + 1));
  assert.match(save, /\.then\(async \(\) =>[\s\S]+const snapshot = JSON\.stringify/);
  assert.match(save, /snapshot === lastSavedByCanvasRef/);
  assert.match(autosave, /const runSave = \(\) =>[\s\S]+persistCanvasDraft\(activeId\)/);
  assert.match(autosave, /window\.setTimeout\(\(\) =>[\s\S]+runSave\(\);\s+\}, 800\)/);
  assert.match(autosave, /loadedCanvasId !== activeId \|\| isDraggingRef\.current/);
  assert.doesNotMatch(autosave, /JSON\.stringify/);
  assert.match(canvas, /function stripTransientCanvasNodeState/);
  assert.match(canvas, /selected:\s*_selected/);
  assert.match(canvas, /function toDurableCanvasNodes/);
  assert.match(canvas, /isDraggingRef\.current\) return;\s+scheduleCapture\(\{ nodes: toDurableCanvasNodes\(nodes\), edges \}\)/);
});

test('node data updates skip no-op patches', () => {
  const updateHook = read('../src/components/nodes/useUpdateNodeData.ts');

  assert.match(updateHook, /function patchHasChanges/);
  assert.match(updateHook, /Object\.is\(currentData\?\.\[key\], patch\[key\]\)/);
  assert.match(updateHook, /Object\.keys\(patch\)\.length === 0/);
  assert.match(updateHook, /return changed \? next : nds/);
  assert.match(updateHook, /if \(!current \|\| !patchHasChanges\(current\.data \|\| \{\}, patch\)\) return/);
});
