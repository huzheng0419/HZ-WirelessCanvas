import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const html = readFileSync(new URL('../public/liquid-orb.html', import.meta.url), 'utf8');
const script = html.slice(html.indexOf('<script type="module">') + '<script type="module">'.length, html.indexOf('</script>'));

function createOrbRuntime() {
  let finishPipeline!: (value: unknown) => void;
  const compilation = new Promise((resolve) => { finishPipeline = resolve; });
  const frames: Array<(time: number) => void> = [];
  const events = new Map<string, () => void>();
  const errors: unknown[] = [];
  let buffers = 0;
  let destroyed = false;
  const device = {
    createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [] }) }),
    createRenderPipelineAsync: () => compilation,
    createBuffer: () => { buffers += 1; return {}; },
    createBindGroup: () => ({}),
    lost: new Promise(() => {}),
    addEventListener: () => {},
    destroy: () => { destroyed = true; },
  };
  const status = { hidden: true, textContent: '' };
  const canvas = { getContext: () => ({ configure: () => {} }) };
  runInNewContext(script, {
    window: { location: { search: '' }, addEventListener: (name: string, callback: () => void) => events.set(name, callback) },
    document: { querySelector: (selector: string) => selector === '#orb' ? canvas : status },
    navigator: { gpu: { requestAdapter: async () => ({ requestDevice: async () => device }), getPreferredCanvasFormat: () => 'bgra8unorm' } },
    URLSearchParams,
    GPUBufferUsage: { UNIFORM: 1, COPY_DST: 2 },
    requestAnimationFrame: (callback: (time: number) => void) => { frames.push(callback); return frames.length; },
    cancelAnimationFrame: () => {},
    performance,
    console: { error: (error: unknown) => errors.push(error) },
  });
  return { frames, events, errors, finishPipeline: () => finishPipeline({ getBindGroupLayout: () => ({}) }), get buffers() { return buffers; }, get destroyed() { return destroyed; } };
}

test('video animation waits asynchronously for GPU preparation before scheduling its first frame', async () => {
  const runtime = createOrbRuntime();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(runtime.errors, []);
  assert.equal(runtime.frames.length, 0);
  assert.equal(runtime.buffers, 0);
  runtime.finishPipeline();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(runtime.frames.length, 1);
  assert.equal(runtime.buffers, 1);
});

test('canceling a video task during GPU preparation releases its device and does not start animation later', async () => {
  const runtime = createOrbRuntime();
  await new Promise((resolve) => setImmediate(resolve));
  runtime.events.get('pagehide')!();
  runtime.finishPipeline();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(runtime.destroyed, true);
  assert.equal(runtime.buffers, 0);
  assert.equal(runtime.frames.length, 0);
  assert.deepEqual(runtime.errors, []);
});
