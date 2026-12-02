import assert from 'node:assert/strict';
import test from 'node:test';
import { initializeNodePreferences, rememberNodeRatio, rememberNodeSource } from '../src/utils/nodeSourceMemory.ts';

test('new image and video nodes keep independent, compatible ratio defaults', (t) => {
  const values = new Map<string, string>();
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
      },
    },
  });
  t.after(() => {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  });

  rememberNodeRatio('image', '9:16');
  rememberNodeRatio('video', '4:3');
  rememberNodeSource('seedance-2-5', { providerSource: 'zhenzhen', ratio: 'adaptive' });
  for (const type of ['image', 'image-v4', 'jimeng-image']) {
    assert.equal(initializeNodePreferences(type, { aspectRatio: 'Auto' }).aspectRatio, '9:16');
  }
  for (const type of ['seedance', 'seedance-2-5', 'video-gen', 'cd-video']) {
    assert.equal(initializeNodePreferences(type, { ratio: '16:9' }).ratio, '4:3');
  }
  assert.equal(initializeNodePreferences('seedance-2-5', {}).providerSource, 'zhenzhen');
  assert.equal(initializeNodePreferences('image-v4', {}, { aspectRatio: '1:1' }).aspectRatio, '1:1');
  assert.equal(initializeNodePreferences('seedance-2-5', {}, { ratio: '16:9' }).ratio, '16:9');
  assert.equal(initializeNodePreferences('video', { model: 'veo', ratio: '16:9' }).ratio, '16:9');

  rememberNodeRatio('video', '9:21');
  assert.equal(initializeNodePreferences('seedance-2-5', { ratio: 'adaptive' }).ratio, 'adaptive');
  assert.equal(initializeNodePreferences('seedance', { ratio: '16:9' }).ratio, '9:21');
});
