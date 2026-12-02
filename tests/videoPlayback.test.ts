import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  LOOPING_VIDEO_DEFAULT_PROPS,
  mergeLoopingVideoProps,
} from '../src/utils/videoPlayback.ts';

function read(path: string) {
  return readFileSync(new URL(path, import.meta.url), 'utf8');
}

test('LOOPING_VIDEO_DEFAULT_PROPS makes canvas video previews loop by default', () => {
  assert.equal(LOOPING_VIDEO_DEFAULT_PROPS.loop, true);
  assert.equal(LOOPING_VIDEO_DEFAULT_PROPS.playsInline, true);
  assert.equal(LOOPING_VIDEO_DEFAULT_PROPS.preload, 'metadata');
});

test('mergeLoopingVideoProps preserves caller props while keeping loop enabled', () => {
  assert.deepEqual(mergeLoopingVideoProps({ controls: true, muted: false, className: 'w-full' }), {
    loop: true,
    playsInline: true,
    preload: 'metadata',
    controls: true,
    muted: false,
    className: 'w-full',
  });
});

test('controlled video previews stay lazy until activated', () => {
  const loopingVideo = read('../src/components/LoopingVideo.tsx');
  const outputNode = read('../src/components/nodes/OutputNode.tsx');

  assert.match(loopingVideo, /isPlaybackActive = !lazy \|\| \(isNearViewport && \(activated \|\| Boolean\(merged\.autoPlay\)\)\)/);
  assert.match(loopingVideo, /loadMetadataOnVisible = false/);
  assert.doesNotMatch(loopingVideo, /hasNativeControls/);
  assert.doesNotMatch(outputNode, /crossOrigin="anonymous"/);
});

test('video output previews read native dimensions without starting playback', () => {
  const loopingVideo = read('../src/components/LoopingVideo.tsx');
  const outputNode = read('../src/components/nodes/OutputNode.tsx');
  const legacyOutputNode = read('../src/components/nodes/VideoOutputNode.tsx');

  assert.match(loopingVideo, /shouldMountVideo = isPlaybackActive \|\| \(isNearViewport && loadMetadataOnVisible\)/);
  assert.match(loopingVideo, /preload=\{isPlaybackActive \? playableProps\.preload : 'metadata'\}/);
  assert.match(loopingVideo, /\{!isPlaybackActive && \(/);
  assert.equal(outputNode.match(/loadMetadataOnVisible\s+onLoadedMetadata=/g)?.length, 2);
  assert.match(outputNode, /isVideoOnlyOutput \? videoSizes\[collected\.videos\[0\]\] : undefined/);
  assert.match(legacyOutputNode, /loadMetadataOnVisible\s+onLoadedMetadata=\{rememberAspectRatio\}/);
  assert.match(legacyOutputNode, /\$\{video\.videoWidth\} \/ \$\{video\.videoHeight\}/);
});
