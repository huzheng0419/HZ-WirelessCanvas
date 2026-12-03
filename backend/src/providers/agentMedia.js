const fs = require('fs').promises;
const path = require('path');
const { spawn } = require('child_process');
const sharp = require('sharp');
const config = require('../config');
const { resolveOutputPath } = require('../utils/outputStorage');
const { extractVideoFramesToDataUrls, extractVideoFrameSamples, resolveBundledFfmpeg } = require('./llmMedia');

const MAX_BYTES = 20 * 1024 * 1024;
const MAX_ATTACHMENTS = 15;
const MAX_CLI_IMAGES = 24;
const MAX_CACHED_VIDEO_BYTES = 16 * 1024 * 1024;
const MAX_CACHED_VIDEOS = 32;
const cliVideoFrames = new Map();
let cachedVideoBytes = 0;
const EXTENSIONS = {
  image: new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.bmp', '.tif', '.tiff']),
  video: new Set(['.mp4', '.webm', '.mov', '.m4v', '.mkv', '.avi']),
  audio: new Set(['.mp3', '.wav', '.m4a', '.ogg', '.flac', '.aac', '.opus']),
};

async function resolveAgentFile(url, kind) {
  const match = /^\/files\/(input|output)\/([^?#]+)$/.exec(String(url || ''));
  if (!match) throw new Error('智能体附件必须是已上传到本地画布的素材');
  const output = match[1] === 'output' ? resolveOutputPath(url, { existing: true }) : null;
  const name = output ? path.basename(output) : decodeURIComponent(match[2]);
  if ((match[1] === 'output' && !output) || name.includes('/') || name.includes('\\') || !EXTENSIONS[kind].has(path.extname(name).toLowerCase())) {
    throw new Error('附件格式或路径无效');
  }
  const root = output ? null : await fs.realpath(config.INPUT_DIR);
  const file = output || await fs.realpath(path.join(root, name));
  if (root && !file.startsWith(root + path.sep)) throw new Error('附件超出素材目录');
  const stat = await fs.stat(file);
  if (!stat.isFile() || !stat.size || stat.size > MAX_BYTES) throw new Error('附件为空或超过 20MB，请裁剪或压缩后上传');
  return { file, stat };
}

function prepareAgentImage(file) {
  return sharp(file, { animated: false }).rotate().resize(1536, 1536, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' }).jpeg({ quality: 85 }).toBuffer();
}

function frameBuffer(url) {
  return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
}

async function prepareCliVideo({ file, stat }, frameCount, signal) {
  signal?.throwIfAborted();
  const key = JSON.stringify([file, stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs, frameCount]);
  const cached = cliVideoFrames.get(key);
  if (cached) {
    cliVideoFrames.delete(key);
    cliVideoFrames.set(key, cached);
    return cached.frames;
  }
  const frames = await extractVideoFrameSamples(file, { signal, localVideoOnly: true, videoFrameCount: frameCount, videoFrameMaxSize: 720, ffmpegTimeoutMs: 60000 });
  signal?.throwIfAborted();
  if (!frames.length) throw new Error('无法从视频附件提取画面，请检查格式和本地 FFmpeg，或换一段视频重试');

  const bytes = frames.reduce((total, frame) => total + frame.url.length, 0);
  if (bytes <= MAX_CACHED_VIDEO_BYTES && !cliVideoFrames.has(key)) {
    while (cliVideoFrames.size >= MAX_CACHED_VIDEOS || cachedVideoBytes + bytes > MAX_CACHED_VIDEO_BYTES) {
      const oldest = cliVideoFrames.keys().next().value;
      cachedVideoBytes -= cliVideoFrames.get(oldest).bytes;
      cliVideoFrames.delete(oldest);
    }
    cliVideoFrames.set(key, { frames, bytes });
    cachedVideoBytes += bytes;
  }
  return frames;
}

async function videoContactSheet(frames) {
  const width = 576;
  const height = 432;
  const layers = await Promise.all(frames.map(async ({ url }, index) => ({
    input: await sharp(frameBuffer(url)).resize(width, height, { fit: 'contain', background: '#161616' }).jpeg().toBuffer(),
    left: index % 2 * width,
    top: Math.floor(index / 2) * height,
  })));
  return sharp({ create: { width: width * 2, height: Math.ceil(frames.length / 2) * height, channels: 3, background: '#161616' } })
    .composite(layers).jpeg({ quality: 85 }).toBuffer();
}

async function prepareAgentCliMedia(messages, directory, signal, { contactSheets = false, currentMessageIndex = 0 } = {}) {
  const parts = messages.flatMap(({ content }) => Array.isArray(content) ? content : []);
  const media = parts.filter((part) => part?.type !== 'text');
  if (media.length > MAX_ATTACHMENTS) throw new Error('每轮最多识别 15 个素材，请减少附件');
  if (parts.some((part) => !part || !['text', 'image_url', 'video_url'].includes(part.type)
    || (part.type === 'text' && typeof part.text !== 'string'))) {
    throw new Error('CLI 支持图片和视频画面，音频请使用支持音频的 API 模型');
  }
  const videoCount = media.filter((part) => part.type === 'video_url').length;
  const frameCount = videoCount ? Math.min(12, Math.floor((MAX_CLI_IMAGES - media.length + videoCount) / videoCount)) : 0;
  const files = [];
  const requiredFiles = [];
  const output = [];
  const addImage = async (buffer, required) => {
    signal?.throwIfAborted();
    const filename = path.join(directory, `agent-image-${files.length + 1}.jpg`);
    await fs.writeFile(filename, buffer);
    if (required) requiredFiles.push(filename);
    return files.push(filename);
  };
  for (const [messageIndex, { role, content }] of messages.entries()) {
    if (!Array.isArray(content)) { output.push({ role, content }); continue; }
    const required = messageIndex >= currentMessageIndex;
    const text = [];
    for (const part of content) {
      signal?.throwIfAborted();
      if (part.type === 'text') { text.push(part.text); continue; }
      const kind = part.type === 'image_url' ? 'image' : 'video';
      let media;
      try {
        const source = await resolveAgentFile(part[part.type]?.url, kind).catch(() => {
          throw new Error('无法读取附件，请上传本机画布支持的文件（单个不超过 20MB）');
        });
        media = kind === 'image'
          ? await prepareAgentImage(source.file).catch(() => { throw new Error('无法解码图片附件，请换一张图片重试'); })
          : await prepareCliVideo(source, frameCount, signal);
      } catch (error) {
        signal?.throwIfAborted();
        if (required) throw error;
        text.push('这条历史消息的附件本轮无法读取。如需查看内容，请用户重新引用该素材。');
        continue;
      }
      if (kind === 'image') {
        text.push(`对应附图 ${await addImage(media, required)}。`);
        continue;
      }
      text.push('此视频只提供按时间顺序抽取的画面，时间为约值，不包含音轨。');
      if (contactSheets) {
        for (let offset = 0; offset < media.length; offset += 4) {
          const group = media.slice(offset, offset + 4);
          const index = await addImage(await videoContactSheet(group), required);
          text.push(`附图 ${index} 从左到右、从上到下各格约为 ${group.map(({ seconds }) => `${seconds.toFixed(1)} 秒`).join('、')}。`);
        }
      } else {
        for (const { url, seconds } of media) text.push(`附图 ${await addImage(frameBuffer(url), required)}（约 ${seconds.toFixed(1)} 秒）。`);
      }
    }
    output.push({ role, content: text.join('\n\n') });
  }
  return { messages: output, files, requiredFiles };
}

function audioToInputPart(file, signal) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(resolveBundledFfmpeg(), [
      '-hide_banner', '-loglevel', 'error', '-nostdin', '-protocol_whitelist', 'file,pipe',
      '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-f', 'wav', 'pipe:1',
    ], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const chunks = [];
    let size = 0;
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (error) { child.kill(); reject(error); }
      else resolve({ type: 'input_audio', input_audio: { format: 'wav', data: Buffer.concat(chunks).toString('base64') } });
    };
    const abort = () => finish(signal.reason || new Error('音频处理已取消'));
    const timer = setTimeout(() => finish(new Error('音频处理超时，请缩短音频后重试')), 60000);
    signal?.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > MAX_BYTES) finish(new Error('音频解码后超过 20MB，请缩短音频后重试'));
      else chunks.push(chunk);
    });
    child.on('error', () => finish(new Error('无法启动音频解码器，请检查本地 FFmpeg')));
    child.on('close', (code) => finish(code === 0 && size > 44 ? null : new Error('音频无法解码，请检查文件是否有效')));
    if (signal?.aborted) abort();
  });
}

async function normalizeAgentMessageMedia(messages, { signal } = {}) {
  const cache = new Map();
  const output = [];
  let encodedBytes = 0;
  for (const message of messages) {
    if (!Array.isArray(message.content)) { output.push(message); continue; }
    const content = [];
    for (const part of message.content) {
      signal?.throwIfAborted();
      const kind = ({ image_url: 'image', video_url: 'video', audio_url: 'audio' })[part?.type];
      if (!kind) { content.push(part); continue; }
      const url = part[`${kind}_url`]?.url;
      const key = `${kind}:${url}`;
      if (!cache.has(key)) {
        if (cache.size >= MAX_ATTACHMENTS) throw new Error('每次识别最多支持 15 个素材，请减少附件或清空对话');
        const { file } = await resolveAgentFile(url, kind);
        let prepared;
        if (kind === 'image') {
          const image = await prepareAgentImage(file);
          prepared = [{ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${image.toString('base64')}` } }];
        } else if (kind === 'video') {
          const frames = await extractVideoFramesToDataUrls(file, { videoFrameCount: 8, videoFrameMaxSize: 720, ffmpegTimeoutMs: 60000 });
          if (!frames.length) throw new Error('视频关键帧提取失败，请检查视频格式和本地 FFmpeg');
          prepared = [
            { type: 'text', text: `以下是此视频按时间顺序抽取的 ${frames.length} 张关键帧，仅用于画面识别，不包含音轨，也不是完整逐帧视频。不要推测未提供的声音或遗漏的动作。` },
            ...frames.map((url) => ({ type: 'image_url', image_url: { url } })),
          ];
        } else {
          prepared = [await audioToInputPart(file, signal)];
        }
        signal?.throwIfAborted();
        cache.set(key, prepared);
      }
      const prepared = cache.get(key);
      encodedBytes += Buffer.byteLength(JSON.stringify(prepared));
      if (encodedBytes > 32 * 1024 * 1024) throw new Error('本次识别素材总量过大，请分批发送或缩短音频');
      content.push(...prepared);
    }
    output.push({ ...message, content });
  }
  return output;
}

module.exports = { normalizeAgentMessageMedia, prepareAgentCliMedia };
