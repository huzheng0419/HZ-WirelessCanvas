import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { AGENT_FILE_SIZE_LIMIT, buildAgentUserContent, collectAgentNodeMedia, prepareAgentCanvasMedia, limitAgentMediaHistory, selectAgentAttachments, validateAgentFile, type AgentAttachment } from '../src/services/agentAttachments.ts';
import { runAgentToolLoop } from '../src/services/agentMcp.ts';
import { uploadFile } from '../src/services/generation.ts';

const require = createRequire(import.meta.url);
const { normalizeAgentMessageMedia } = require('../backend/src/providers/agentMedia.js');
const { resolveBundledFfmpeg } = require('../backend/src/providers/llmMedia.js');
const config = require('../backend/src/config.js');
const sharp = require('sharp');
const fixtures: AgentAttachment[] = ['image', 'video', 'audio'].map((kind) => ({
  id: kind, token: `@${kind}1`, kind: kind as AgentAttachment['kind'], name: `${kind}.test`,
  url: `/files/input/${kind}.test`, size: 123, mime: `${kind}/test`,
}));

test('agent attachment validation accepts supported media and rejects empty/oversized files', () => {
  assert.equal(validateAgentFile({ name: 'PHOTO.PNG', size: 100 }), 'image');
  assert.equal(validateAgentFile({ name: 'clip.mp4', size: 100 }), 'video');
  assert.equal(validateAgentFile({ name: 'speech.m4a', size: 100 }), 'audio');
  assert.throws(() => validateAgentFile({ name: 'notes.pdf', size: 100 }), /不是支持/);
  assert.throws(() => validateAgentFile({ name: 'empty.png', size: 0 }), /空文件/);
  assert.throws(() => validateAgentFile({ name: 'large.mp4', size: AGENT_FILE_SIZE_LIMIT + 1 }), /20MB/);
});

test('stable material mentions select the original media without partial token matches', () => {
  const library = [...fixtures, { ...fixtures[0], id: 'image10', token: '@image10', url: '/files/input/ten.png' }];
  const selected = selectAgentAttachments('使用 @image10 和 @audio1', ['video'], library);
  assert.deepEqual(selected.map((item) => item.id), ['video', 'audio', 'image10']);
  assert.equal(selectAgentAttachments('继续使用 @image1', [], library)[0].url, fixtures[0].url);
  const many = Array.from({ length: 16 }, (_, index) => ({ ...fixtures[0], id: String(index), token: `@image${index + 1}` }));
  assert.equal(selectAgentAttachments('', many.slice(0, 15).map((item) => item.id), many).length, 15);
  assert.throws(() => selectAgentAttachments('', many.map((item) => item.id), many), /最多引用 15/);
});

test('messages contain original URLs for tool references and actual multimodal parts', () => {
  const parts = buildAgentUserContent('识别这些素材', fixtures);
  assert.ok(Array.isArray(parts));
  assert.deepEqual(parts.filter((part) => part.type !== 'text').map((part) => part.type), ['image_url', 'video_url', 'audio_url']);
  for (const item of fixtures) {
    assert.ok(parts.some((part) => part.type === 'text' && part.text.includes(item.token) && part.text.includes(item.url)));
  }
  assert.equal(buildAgentUserContent('普通消息', []), '普通消息');
});

test('Agent captures the current canvas before resolving attachments for a message', () => {
  const panel = fs.readFileSync(new URL('../src/components/AgentPanel.tsx', import.meta.url), 'utf8');
  const sendStart = panel.indexOf('const sendMessage = async () => {');
  const canvasId = panel.indexOf('const canvasId = snapshot.canvasId;', sendStart);
  const sourceResolution = panel.indexOf('attachment.sourceCanvasId === canvasId', sendStart);
  assert.ok(sendStart >= 0 && canvasId > sendStart && sourceResolution > canvasId);
});

test('canvas material mentions travel as urls only and skip material already sent as attachment', () => {
  const canvasMaterials = [
    { token: '@image9', kind: 'image' as const, url: '/files/output/board.png', name: '画板', sourceNodeId: 'node-7', sourceLabel: '画板节点' },
    { token: '@video2', kind: 'video' as const, url: '/files/output/clip.mp4', name: '片段', sourceNodeId: 'node-8', sourceLabel: '视频节点' },
  ];
  const parts = buildAgentUserContent('用 @image9 生成海报', [], canvasMaterials);
  assert.ok(Array.isArray(parts));
  // 画布素材只给地址，不上传像素内容。
  assert.deepEqual(parts.map((part) => part.type), ['text', 'text', 'text']);
  const metadata = parts.filter((part) => part.type === 'text').map((part: any) => part.text).join('\n');
  assert.match(metadata, /画布素材引用/);
  assert.match(metadata, /@image9/);
  assert.match(metadata, /files\/output\/board\.png/);
  assert.match(metadata, /node-7/);
  assert.match(metadata, /@video2/);

  const attachments = [{ ...fixtures[0], token: '@image1', url: '/files/input/board.png' }];
  const deduped = buildAgentUserContent('引用', attachments, [
    { token: '@image1', kind: 'image' as const, url: '/files/input/board.png' },
    { token: '@image2', kind: 'image' as const, url: '/files/output/other.png' },
  ]);
  const text = (deduped as any[]).filter((part) => part.type === 'text').map((part) => part.text).join('\n');
  assert.equal((text.match(/画布素材引用/g) || []).length, 1);
  assert.match(text, /files\/output\/other\.png/);
});

test('history sends only the latest fifteen unique media while retaining reference metadata', () => {
  const messages = Array.from({ length: 17 }, (_, index) => ({ role: 'user', content: buildAgentUserContent('分析', [{
    ...fixtures[0], token: `@image${index + 1}`, url: `/files/input/${index}.png`,
  }]) }));
  messages.push(messages[16]);
  const result = limitAgentMediaHistory(messages);
  const parts = result.flatMap((item) => Array.isArray(item.content) ? item.content : []);
  assert.equal(parts.filter((part) => part.type === 'image_url').length, 15);
  assert.ok(parts.some((part) => part.type === 'text' && part.text.includes('@image1')));
  assert.ok(parts.some((part) => part.type === 'text' && part.text.includes('未重新传输')));
  assert.ok(Array.isArray(messages[0].content) && messages[0].content.some((part) => part.type === 'image_url'));
});

test('multimodal user messages survive tool rounds', async () => {
  const original = buildAgentUserContent('识别后导入', fixtures);
  let rounds = 0;
  await runAgentToolLoop({
    messages: [{ role: 'user', content: original }], signal: new AbortController().signal,
    request: async (messages) => {
      assert.deepEqual(messages[0].content, original);
      return ++rounds === 1 ? '{"tools":[{"name":"canvas_get","arguments":{}}]}' : '{"reply":"完成","tools":[]}';
    },
    execute: async () => ({ ok: true }), onReply: () => {}, onToolResult: () => {},
  });
  assert.equal(rounds, 2);
});

test('attachment uploads use existing file endpoint and propagate cancellation', async (t) => {
  const controller = new AbortController();
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, '/api/files/upload');
    assert.equal(init.signal, controller.signal);
    assert.equal((init.body as FormData).get('file') instanceof File, true);
    return new Response(JSON.stringify({ success: true, data: { url: '/files/input/example.png', filename: 'example.png' } }), { status: 200 });
  });
  const result = await uploadFile(new File(['image'], 'example.png', { type: 'image/png' }), controller.signal);
  assert.equal(result.url, '/files/input/example.png');
});

test('agent media preparation reads actual bytes and never forwards local links as recognition input', async (t) => {
  const parent = path.resolve(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(parent, 'canvas-agent-media-'));
  const previousInput = config.INPUT_DIR;
  config.INPUT_DIR = dir;
  t.after(() => {
    config.INPUT_DIR = previousInput;
    const resolved = path.resolve(dir);
    assert.ok(resolved.startsWith(parent + path.sep));
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  await sharp({ create: { width: 24, height: 16, channels: 3, background: '#ff8800' } }).png().toFile(path.join(dir, 'image.png'));
  const ffmpeg = resolveBundledFfmpeg();
  for (const [name, source] of [['video.mp4', 'testsrc=size=96x64:duration=1'], ['audio.wav', 'sine=frequency=440:duration=1'], ['audio.m4a', 'sine=frequency=440:duration=1']]) {
    const result = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', source,
      ...(name.endsWith('.mp4') ? ['-c:v', 'libx264', '-pix_fmt', 'yuv420p'] : []), path.join(dir, name)], { encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, result.stderr);
  }
  const uploaded = fixtures.map((item) => ({ ...item, url: `/files/input/${item.kind}.${item.kind === 'image' ? 'png' : item.kind === 'video' ? 'mp4' : 'wav'}` }));

  await t.test('fifteen unique attachments are recognized and the sixteenth is rejected', async () => {
    const content = Array.from({ length: 16 }, (_, index) => {
      const name = `limit-${index}.png`;
      fs.copyFileSync(path.join(dir, 'image.png'), path.join(dir, name));
      return { type: 'image_url', image_url: { url: `/files/input/${name}` } };
    });
    const result = await normalizeAgentMessageMedia([{ role: 'user', content: content.slice(0, 15) }]);
    assert.equal(result[0].content.length, 15);
    assert.ok(result[0].content.every((part: any) => part.image_url.url.startsWith('data:image/jpeg;base64,')));
    await assert.rejects(normalizeAgentMessageMedia([{ role: 'user', content }]), /最多支持 15/);
  });

  await t.test('image, video and audio become visual frames and standard input_audio', async () => {
    const input = [{ role: 'user', content: buildAgentUserContent('识别', uploaded) }];
    const normalized = await normalizeAgentMessageMedia(input);
    const content = normalized[0].content;
    const images = content.filter((part: any) => part.type === 'image_url');
    assert.ok(images.length > 1 && images.length <= 9);
    assert.ok(images.every((part: any) => part.image_url.url.startsWith('data:image/jpeg;base64,')));
    assert.ok(content.some((part: any) => part.type === 'text' && part.text.includes('不包含音轨')));
    const audio = content.find((part: any) => part.type === 'input_audio');
    assert.equal(audio.input_audio.format, 'wav');
    const bytes = Buffer.from(audio.input_audio.data, 'base64');
    assert.equal(bytes.subarray(0, 4).toString(), 'RIFF');
    assert.ok(bytes.length > 1000);
    assert.ok(!content.some((part: any) => part.type === 'audio_url' || part.type === 'video_url'));
    assert.match(JSON.stringify(input), /\/files\/input\/audio.wav/);
  });

  await t.test('m4a is converted rather than relabeled as wav', async () => {
    const normalized = await normalizeAgentMessageMedia([{ role: 'user', content: [{ type: 'audio_url', audio_url: { url: '/files/input/audio.m4a' } }] }]);
    assert.equal(normalized[0].content[0].input_audio.format, 'wav');
    assert.equal(Buffer.from(normalized[0].content[0].input_audio.data, 'base64').subarray(0, 4).toString(), 'RIFF');
  });

  await t.test('untrusted paths, remote files and invalid audio are rejected', async () => {
    for (const url of ['/files/input/..%2Foutside.wav', 'C:\\private.wav', 'https://example.com/audio.wav']) {
      await assert.rejects(normalizeAgentMessageMedia([{ role: 'user', content: [{ type: 'audio_url', audio_url: { url } }] }]));
    }
    fs.writeFileSync(path.join(dir, 'broken.wav'), 'not audio');
    await assert.rejects(normalizeAgentMessageMedia([{ role: 'user', content: [{ type: 'audio_url', audio_url: { url: '/files/input/broken.wav' } }] }]), /音频无法解码/);
  });

  await t.test('cancelled media requests do not continue decoding', async () => {
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(normalizeAgentMessageMedia([{ role: 'user', content: buildAgentUserContent('识别', uploaded) }], { signal: controller.signal }), { name: 'AbortError' });
  });
});

test('only the agent proxy opts into agent-specific media preparation', () => {
  const source = fs.readFileSync(new URL('../backend/src/routes/proxy.js', import.meta.url), 'utf8');
  const agent = source.slice(source.indexOf('router.post("/agent"'), source.indexOf('// POST /api/proxy/llm\r'));
  assert.match(agent, /messages = await normalizeAgentMessageMedia\(messages/);
  assert.ok(agent.indexOf('normalizeAgentMessageMedia') < agent.indexOf('await fetch(upstream'));
});

test('canvas capture listener leaves agent attachment paste to the composer', () => {
  const source = fs.readFileSync(new URL('../src/components/Canvas.tsx', import.meta.url), 'utf8');
  const listener = source.slice(source.indexOf('const onPaste = (e: ClipboardEvent)'), source.indexOf("window.addEventListener('paste', onPaste, true)"));
  const guard = listener.indexOf('pasteTarget.closest(\'[data-canvas-floating-ui="agent-panel"]\')');
  assert.ok(guard >= 0);
  assert.ok(guard < listener.indexOf('collectCanvasMediaFiles(e.clipboardData)'));
  assert.ok(guard < listener.indexOf('readSystemClipboardImageFile()'));
});

test('canvas media collection covers uploads, outputs and material sets without duplicate URLs', () => {
  const media = collectAgentNodeMedia({
    imageUrl: 'photo.png', imageUrls: ['/files/output/photo.png'], generatedImages: ['/files/output/photo.png'],
    videoUrl: '/files/output/clip.mp4', directAudioUrl: '/files/output/voice.wav',
    audioUrl_1: '/files/output/voice-2.wav',
    materialSetItems: [{ kind: 'video', url: '/files/output/clip.mp4' }, { kind: 'image', url: '/files/input/ref.png' }, { kind: 'text', text: 'not an attachment' }],
    apiKey: 'not-for-model',
  });
  assert.deepEqual(media.map((item) => item.kind), ['image', 'video', 'audio', 'image', 'audio']);
  assert.equal(media.filter((item) => item.url.endsWith('photo.png')).length, 1);
  assert.ok(!JSON.stringify(media).includes('not-for-model'));
  assert.deepEqual(collectAgentNodeMedia({ prompt: 'text only' }), []);
});

test('existing canvas files are referenced with HEAD only, not re-uploaded', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, '/files/output/photo.png');
    assert.equal(init.method, 'HEAD');
    return new Response(null, { headers: { 'content-type': 'image/png', 'content-length': '123' } });
  });
  const result = await prepareAgentCanvasMedia({ kind: 'image', url: 'http://localhost:18766/files/output/photo.png?v=1', name: '人物' }, 'http://localhost:18766', new AbortController().signal);
  assert.deepEqual(result, { kind: 'image', url: '/files/output/photo.png', name: '人物', size: 123, mime: 'image/png' });
  assert.equal(fetch.mock.calls.length, 1);
});

test('temporary and readable remote media are materialized through the existing upload endpoint', async (t) => {
  for (const url of ['blob:http://localhost:18766/image', 'https://media.example/image']) {
    const calls: string[] = [];
    t.mock.method(globalThis, 'fetch', async (target: string, init: RequestInit) => {
      calls.push(target);
      if (target === url) {
        assert.equal(init.credentials, 'omit');
        return new Response('image-data', { headers: { 'content-type': 'image/png' } });
      }
      assert.equal(target, '/api/files/upload');
      const file = (init.body as FormData).get('file') as File;
      assert.equal(file.name, 'agent-material.png');
      assert.equal(await file.text(), 'image-data');
      return new Response(JSON.stringify({ success: true, data: { url: '/files/input/material.png' } }));
    });
    const result = await prepareAgentCanvasMedia({ kind: 'image', url }, 'http://localhost:18766', new AbortController().signal);
    assert.equal(result.url, '/files/input/material.png');
    assert.deepEqual(calls, [url, '/api/files/upload']);
    t.mock.restoreAll();
  }
});

test('canvas material import rejects missing, oversized and incompatible files', async (t) => {
  const signal = new AbortController().signal;
  const item = { kind: 'image' as const, url: '/files/output/photo.png' };
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }));
  await assert.rejects(prepareAgentCanvasMedia(item, 'http://localhost', signal), /404/);
  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { headers: { 'content-length': String(AGENT_FILE_SIZE_LIMIT + 1) } }));
  await assert.rejects(prepareAgentCanvasMedia(item, 'http://localhost', signal), /20MB/);
  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { headers: { 'content-length': '123' } }));
  await assert.rejects(prepareAgentCanvasMedia({ ...item, kind: 'video' }, 'http://localhost', signal), /类型/);
  await assert.rejects(prepareAgentCanvasMedia({ ...item, url: 'file:///private.png' }, 'http://localhost', signal), /不支持/);
});

test('unknown-size remote streams enforce the attachment byte limit before upload', async (t) => {
  let cancelled = false;
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(AGENT_FILE_SIZE_LIMIT + 1)); },
    cancel() { cancelled = true; },
  }), { headers: { 'content-type': 'image/png' } }));
  await assert.rejects(prepareAgentCanvasMedia({ kind: 'image', url: 'https://media.example/large.png' }, 'http://localhost', new AbortController().signal), /20MB/);
  assert.equal(cancelled, true);
  assert.equal(fetch.mock.calls.length, 1);
});

test('canvas import preserves source node identity in model context', () => {
  const parts = buildAgentUserContent('分析', [{ ...fixtures[0], sourceNodeId: 'node-28', sourceCanvasId: 'canvas-1' }]);
  assert.match(JSON.stringify(parts), /node-28/);
  assert.match(JSON.stringify(parts), /canvas-1/);
});

test('node toolbar replaces execution controls with a non-sending Agent import action and leaves edit buttons intact', () => {
  const toolbar = fs.readFileSync(new URL('../src/components/NodeActionBar.tsx', import.meta.url), 'utf8');
  assert.match(toolbar, /onAddToAgent\(selectedNode.id\)/);
  assert.match(toolbar, /添加到 Agent/);
  assert.doesNotMatch(toolbar, /triggerRun|cancelAll|onToggleCollapse|取消选中|>RUN</);
  const canvas = fs.readFileSync(new URL('../src/components/Canvas.tsx', import.meta.url), 'utf8');
  assert.match(canvas, /items: collectAgentNodeMedia\(node.data\)/);
  assert.match(canvas, /canvasImportRequest=\{agentImportRequest\}/);
  const panel = fs.readFileSync(new URL('../src/components/AgentPanel.tsx', import.meta.url), 'utf8');
  const effect = panel.slice(panel.indexOf('const request = canvasImportRequest;'), panel.indexOf('const selectedLabel = useMemo'));
  assert.match(effect, /request.canvasId !== snapshot.canvasId/);
  assert.match(effect, /consumedCanvasImportRef/);
  assert.match(effect, /previous.includes\(id\)/);
  assert.doesNotMatch(effect, /sendMessage\(|onExecuteCommands\(/);
  for (const file of ['UploadNode', 'OutputNode']) {
    assert.match(fs.readFileSync(new URL(`../src/components/nodes/${file}.tsx`, import.meta.url), 'utf8'), /<span>Edit<\/span>/);
  }
});

test('Agent image attachments match the image generation reference thumbnail size', () => {
  const panel = fs.readFileSync(new URL('../src/components/AgentPanel.tsx', import.meta.url), 'utf8');
  const imageNode = fs.readFileSync(new URL('../src/components/nodes/ImageV4Node.tsx', import.meta.url), 'utf8');
  assert.match(imageNode, /h-\[48px\] w-\[48px\]/);
  assert.match(panel, /<img src=\{attachment.url\}[^\n]+h-\[48px\] w-\[48px\][^\n]+object-cover/);
  assert.match(panel, /attachment.kind === 'image' \? 'w-\[48px\] shrink-0'/);
  assert.match(panel, /item.kind === 'image' \? 'group relative w-\[48px\] shrink-0'/);
  assert.match(panel, /onClick=\{\(\) => insertMentionToken\(item.token, item\)\}/);
  assert.match(panel, /aria-label=\{`移除本次附件 \$\{item.name\}`\}/);
});

test('tidy layout is wired into the canvas executor and the agent prompt', () => {
  const canvas = fs.readFileSync(new URL('../src/components/Canvas.tsx', import.meta.url), 'utf8');
  assert.match(canvas, /case 'tidy_layout':/);
  assert.match(canvas, /tidyCanvasNodes\(nodesRef\.current, edgesRef\.current/);
  const panel = fs.readFileSync(new URL('../src/components/AgentPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /tidy_layout\(scope,gap,columnGap,maxRows\)/);
  assert.match(panel, /用户说“整理\/排版\/对齐画布/);
});

test('Agent @ menu renders uploaded and canvas materials as thumbnails instead of text rows', () => {
  const panel = fs.readFileSync(new URL('../src/components/AgentPanel.tsx', import.meta.url), 'utf8');
  const menu = panel.slice(panel.indexOf('t8-agent-panel__mention-menu'), panel.indexOf('ref={editorRef}'));
  assert.match(menu, /attachmentCandidates\.map/);
  assert.match(menu, /canvasMaterialCandidates\.map/);
  assert.match(menu, /<AgentMentionMediaTile/);
  assert.doesNotMatch(menu, /text-cyan-300">\{item\.token\}/);
  // 缩略图格子：图片用 SmartImage 缩略图，视频 / 音频用图标，并带素材编号角标。
  const tile = panel.slice(panel.indexOf('function AgentMentionMediaTile'), panel.indexOf('function extractContent'));
  assert.match(tile, /<SmartImage src=\{media\.url\}/);
  assert.match(tile, /media\.kind === 'video' \? <VideoIcon size=\{16\} \/> : <Music size=\{16\} \/>/);
  assert.match(tile, /agentMentionNumber\(media\.token\)/);
  // 画布素材来自画布节点，token 与附件共用编号。
  assert.match(panel, /canvasMaterialCandidates = useMemo/);
  assert.match(panel, /insertCanvasMaterialMention/);
  assert.match(panel, /attachmentSequenceRef\.current\[material\.kind\]/);
});

test('Agent editor rebinds hand-typed @素材 tokens and pads a trailing reference', () => {
  const panel = fs.readFileSync(new URL('../src/components/AgentPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /rebindAgentMentions\(input, inputMentions, attachments\)/);
  assert.match(panel, /trailingMentionPadRef/);
  const mentions = fs.readFileSync(new URL('../src/components/agentMentions.ts', import.meta.url), 'utf8');
  assert.match(mentions, /export function rebindAgentMentions/);
});

test('Agent @ 候选按相关度排序并支持中文搜索词，不再静默丢弃素材', () => {
  const panel = fs.readFileSync(new URL('../src/components/AgentPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /rankMentionCandidates\(attachments, mentionQuery\.query, mediaSearchText/);
  assert.match(panel, /rankMentionCandidates\(canvasMaterials \|\| \[\], mentionQuery\.query/);
  assert.match(panel, /CANVAS_MATERIAL_CANDIDATE_LIMIT/);
  // "@" 紧跟在英文/数字后不当作新引用（与视频节点 prompt 一致），中文后仍可引用。
  assert.match(panel, /const MENTION_BOUNDARY_WORD_RE = \/\[A-Za-z0-9_/);
  const search = fs.readFileSync(new URL('../src/utils/mentionCandidateSearch.ts', import.meta.url), 'utf8');
  assert.match(search, /'图片', '图像', '图'/);
  assert.match(search, /'视频'/);
  assert.match(search, /'音频'/);
});

test('Agent 以 DOM 为真值插入/发送，且输入法组合标记不会卡住', () => {
  const panel = fs.readFileSync(new URL('../src/components/AgentPanel.tsx', import.meta.url), 'utf8');
  // 插入引用与发送都先读 DOM（readEditorGround），避免输入法/粘贴后 state 落后导致丢字。
  assert.match(panel, /const readEditorGround = \(\) => \{/);
  assert.match(panel, /const ground = readEditorGround\(\);/);
  assert.match(panel, /const ground = readEditorGround\(\);\n\s+const query = getMentionQuery\(ground\.text/);
  // 普通 input 事件与失焦都必须复位组合标记，否则后续打字和 @ 都会被丢弃。
  assert.match(panel, /composingRef\.current = false;\n\s+commitEditorState\(\);/);
  assert.match(panel, /onBlur=\{\(\) => \{[\s\S]{0,240}composingRef\.current = false;/);
});

test('canvas media collection includes node reference images', () => {
  assert.deepEqual(collectAgentNodeMedia({ referenceImages: ['/files/input/ref.png'] }), [
    { kind: 'image', url: '/files/input/ref.png' },
  ]);
});

test('image generation nodes do not show the floating Agent action over their toolbar', () => {
  const toolbar = fs.readFileSync(new URL('../src/components/NodeActionBar.tsx', import.meta.url), 'utf8');
  const selection = toolbar.slice(toolbar.indexOf('const selectedNode ='), toolbar.indexOf('if (!selectedNode)'));
  assert.match(selection, /node.type !== 'image-v4'/);
  assert.match(selection, /node.type !== 'image'/);
  assert.doesNotMatch(selection, /node.type !== '(upload|output|video|seedance|material-set)'/);
});
