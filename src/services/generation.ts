/**
 * 生成服务 - 封装代理调用
 * 所有请求走 /api/proxy/* (后端会注入对应 Key 并转存结果)
 */
import type { AdvancedProviderConfig } from '../types/canvas';
import { ANTIGRAVITY_IMAGE_PROVIDER_ID, CODEX_IMAGE_PROVIDER_ID, DOUBAO_IMAGE_PROVIDER_ID, antigravityImageReferenceLimitError } from '../utils/advancedProviders.ts';

const MAX_CODEX_IMAGE_REFERENCES = 5;

export function codexImageReferenceLimitError(count: number): string | null {
  if (count <= MAX_CODEX_IMAGE_REFERENCES) return null;
  return `Codex CLI 单次最多支持 ${MAX_CODEX_IMAGE_REFERENCES} 张参考图，当前有 ${count} 张。请减少参考图或切换生图来源。`;
}

async function readJsonResponse(r: Response, context?: { label: string; missingRouteMessage?: string }): Promise<any> {
  const text = await r.text();
  if (!text.trim()) throw new Error(context ? `${context.label}没有返回数据（HTTP ${r.status}）。` : `HTTP ${r.status}: empty response`);
  try {
    return JSON.parse(text);
  } catch {
    if (context) {
      if (context.missingRouteMessage && (r.status === 404 || (r.ok && /^\s*</.test(text)))) {
        throw new Error(context.missingRouteMessage);
      }
      throw new Error(`${context.label}返回异常（HTTP ${r.status}），请检查画布后端后重试。`);
    }
    throw new Error(`HTTP ${r.status}: invalid JSON response`);
  }
}

export interface GenerateImageRequest {
  model: string;          // 节点 id (gpt-image-2 / nano-banana-2 / nano-banana-pro / grok-image)
  apiModel?: string;       // 上游真实模型名(优先使用)
  paramKind?: 'gpt-size' | 'banana-ratio' | 'grok-image' | 'mj';
  prompt: string;
  n?: number;
  // 主参数(双协议通用):
  aspectRatio?: string;    // camelCase 兼容字段，后端仍以 aspect_ratio 为主
  aspect_ratio?: string;   // 1:1 / 16:9 / Auto …
  sizeLevel?: string;      // camelCase 兼容字段，后端仍以 image_size 为主
  image_size?: string;     // 1K / 2K / 4K (banana) 或像素串(GPT 也可透传)
  // 多张参考图(base64 dataURL 或 http(s):// URL)
  images?: Array<string | {
    url: string;
    source?: string;
    xixiReferenceSource?: string;
    role?: string;
    mediaRole?: string;
  }>;
  quality?: string;
  providerParams?: Record<string, any>;
  // 兼容旧参数:若传了 size(像素串)则优先用、image 单张也会并入 images
  size?: string;
  image?: string;
  useCommonApi?: boolean;
}

export interface GenerateImageResult {
  urls: string[]; // 本地相对 URL,如 /files/output/xxx.png
  raw: any;
}

export async function generateImage(req: GenerateImageRequest): Promise<GenerateImageResult> {
  const r = await fetch('/api/proxy/image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  const data = await r.json();
  if (!r.ok || !data.success) {
    throw new Error(data?.error || `HTTP ${r.status}`);
  }
  return data.data;
}

export interface GenerateExternalImageRequest {
  providerId: string;
  provider?: AdvancedProviderConfig;
  providerModel?: string;
  model?: string;
  prompt: string;
  size?: string;
  width?: number;
  height?: number;
  n?: number;
  images?: Array<string | {
    url: string;
    source?: string;
    xixiReferenceSource?: string;
    role?: string;
    mediaRole?: string;
  }>;
  videos?: string[];
  audios?: string[];
  negativePrompt?: string;
  negative?: string;
  seed?: number;
  providerParams?: Record<string, any>;
}

export interface GenerateExternalImageResult {
  imageUrls: string[];
  remoteImageUrls?: string[];
  videoUrls?: string[];
  audioUrls?: string[];
  text?: string;
  taskId?: string;
  raw?: any;
  provider?: any;
}

export async function generateExternalImage(req: GenerateExternalImageRequest, canvasId?: string | null): Promise<GenerateExternalImageResult> {
  const cli = req.providerId === CODEX_IMAGE_PROVIDER_ID ? 'codex'
    : req.providerId === DOUBAO_IMAGE_PROVIDER_ID ? 'doubao'
      : req.providerId === ANTIGRAVITY_IMAGE_PROVIDER_ID ? 'antigravity' : '';
  const referenceCount = req.images?.length ?? 0;
  const referenceError = cli === 'codex' ? codexImageReferenceLimitError(referenceCount)
    : cli === 'antigravity' ? antigravityImageReferenceLimitError(referenceCount) : null;
  if (referenceError) throw new Error(referenceError);
  const cliLabels = { codex: 'Codex', doubao: '豆包', antigravity: 'Antigravity' };
  const label = cli ? `${cliLabels[cli]} CLI 生图接口` : '生图接口';
  const missingRouteMessage = cli ? `当前画布后端缺少${label}。请重启画布服务，再重新生成。` : undefined;
  const endpoint = cli ? `/api/mcp/agent/cli/${cli}/image` : '/api/proxy/external/image';
  const r = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cli === 'doubao' && canvasId ? { ...req, canvasId } : req),
  });
  const data = await readJsonResponse(r, { label, missingRouteMessage });
  if (!r.ok || !data?.success) {
    if (missingRouteMessage && (r.status === 404 || data?.code === 'cli_route_not_found')) throw new Error(missingRouteMessage);
    throw new Error(data?.error || `${label}调用失败（HTTP ${r.status}）。`);
  }
  const payload = data.data || {};
  return {
    imageUrls: Array.isArray(payload.imageUrls) ? payload.imageUrls : [],
    remoteImageUrls: Array.isArray(payload.remoteImageUrls) ? payload.remoteImageUrls : undefined,
    videoUrls: Array.isArray(payload.videoUrls) ? payload.videoUrls : undefined,
    audioUrls: Array.isArray(payload.audioUrls) ? payload.audioUrls : undefined,
    text: typeof payload.text === 'string' ? payload.text : undefined,
    taskId: payload.taskId,
    raw: payload.raw,
    provider: payload.provider,
  };
}

export interface GenerateExternalVideoRequest {
  providerId: string;
  providerModel?: string;
  model?: string;
  prompt: string;
  aspect_ratio?: string;
  ratio?: string;
  duration?: number | string;
  resolution?: string;
  seed?: number;
  images?: Array<string | { url: string; role?: string; mediaRole?: string }>;
  assetImages?: string[];
  videos?: Array<string | { url: string; role?: string; mediaRole?: string }>;
  audios?: Array<string | { url: string; role?: string; mediaRole?: string }>;
  providerParams?: Record<string, any>;
}

export interface GenerateExternalVideoResult {
  videoUrls: string[];
  remoteVideoUrls?: string[];
  lastFrameUrl?: string;
  taskId?: string;
  raw?: any;
  provider?: any;
}

export interface XixiReferenceUploadRequest {
  providerId: string;
  kind: 'image' | 'audio' | 'video';
  source: string;
  timeoutMs?: number;
}

export interface XixiReferenceUploadResult {
  xixiReferenceUrl: string;
  xixiReferenceSource: string;
  xixiReferenceKind: 'image' | 'audio' | 'video';
  xixiReferenceUploadedAt: string;
  xixiReferenceProvider: string;
  provider?: any;
}

export async function uploadXixiReference(req: XixiReferenceUploadRequest): Promise<XixiReferenceUploadResult> {
  const r = await fetch('/api/proxy/external/xixiapi/reference/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  const data = await r.json();
  if (!r.ok || !data.success) {
    throw new Error(data?.error || `HTTP ${r.status}`);
  }
  return data.data;
}

export async function generateExternalVideo(req: GenerateExternalVideoRequest, options?: {
  onSubmitted: (taskId: string) => void;
  signal: AbortSignal;
}): Promise<GenerateExternalVideoResult> {
  if (options) {
    const { signal, onSubmitted } = options;
    signal.throwIfAborted();
    const submitted = await submitExternalVideo(req);
    signal.throwIfAborted();
    if (submitted.videoUrls.length) return submitted;
    if (!submitted.taskId) throw new Error('扩展平台没有返回任务号。');
    onSubmitted(submitted.taskId);
    const deadline = Date.now() + 45 * 60 * 1000;
    while (Date.now() < deadline) {
      signal.throwIfAborted();
      const result = await queryExternalVideo({ taskId: submitted.taskId, providerId: req.providerId, signal });
      signal.throwIfAborted();
      if (result.videoUrls.length) return result;
      if (result.status === 'failed' || result.code === 'task_failed') throw new Error(result.error || '视频生成失败。');
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          clearTimeout(timer);
          reject(signal.reason);
        };
        const timer = setTimeout(() => {
          signal.removeEventListener('abort', onAbort);
          resolve();
        }, 5000);
        signal.addEventListener('abort', onAbort, { once: true });
      });
    }
    throw new Error(`视频生成等待超时，任务号 ${submitted.taskId}`);
  }
  const r = await fetch('/api/proxy/external/video', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  const data = await r.json();
  if (!r.ok || !data.success) {
    throw new Error(data?.error || `HTTP ${r.status}`);
  }
  const payload = data.data || {};
  return {
    videoUrls: Array.isArray(payload.videoUrls) ? payload.videoUrls : [],
    remoteVideoUrls: Array.isArray(payload.remoteVideoUrls) ? payload.remoteVideoUrls : undefined,
    lastFrameUrl: typeof payload.lastFrameUrl === 'string' ? payload.lastFrameUrl : undefined,
    taskId: payload.taskId,
    raw: payload.raw,
    provider: payload.provider,
  };
}

export async function submitExternalVideo(req: GenerateExternalVideoRequest, submissionId?: string): Promise<GenerateExternalVideoResult> {
  const r = await fetch('/api/proxy/external/video/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(submissionId ? { 'x-video-submission-id': submissionId } : {}) },
    body: JSON.stringify(req),
  });
  const data = await r.json();
  if (!r.ok || !data.success) {
    throw new Error(data?.error || `HTTP ${r.status}`);
  }
  const payload = data.data || {};
  return {
    videoUrls: Array.isArray(payload.videoUrls) ? payload.videoUrls : [],
    remoteVideoUrls: Array.isArray(payload.remoteVideoUrls) ? payload.remoteVideoUrls : undefined,
    lastFrameUrl: typeof payload.lastFrameUrl === 'string' ? payload.lastFrameUrl : undefined,
    taskId: payload.taskId,
    raw: payload.raw,
    provider: payload.provider,
  };
}

export async function queryExternalVideo(params: {
  taskId: string;
  providerId?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<GenerateExternalVideoResult & { status?: string; progress?: string; error?: string; code?: string }> {
  const qs = new URLSearchParams({ taskId: params.taskId });
  if (params.providerId) qs.set('providerId', params.providerId);
  if (params.timeoutMs) qs.set('timeoutMs', String(params.timeoutMs));
  const r = await fetch(`/api/proxy/external/video/query?${qs.toString()}`, { signal: params.signal });
  const data = await r.json();
  if (!r.ok || !data.success) {
    throw new Error(data?.error || `HTTP ${r.status}`);
  }
  const payload = data.data || {};
  return {
    videoUrls: Array.isArray(payload.videoUrls) ? payload.videoUrls : [],
    remoteVideoUrls: Array.isArray(payload.remoteVideoUrls) ? payload.remoteVideoUrls : undefined,
    lastFrameUrl: typeof payload.lastFrameUrl === 'string' ? payload.lastFrameUrl : undefined,
    taskId: payload.taskId,
    raw: payload.raw,
    provider: payload.provider,
    status: payload.status,
    progress: payload.progress,
    error: payload.error,
    code: payload.code,
  };
}

// ========================================================================
// 图像异步任务(对齐 gpt-image-2-web 的 submit + poll 模式)
// submitImageAsync 返 { sync, taskId?, urls?, status, progress }
//   - sync=true: 同步完成,urls 已存在
//   - sync=false: 需轮询 queryImageStatus(taskId)
// ========================================================================
export interface ImageSubmitResult {
  sync: boolean;
  taskId?: string;
  urls?: string[];
  status: string;       // pending / running / completed / failed
  progress: string;     // '0%' / '50%' / '100%'
  raw?: any;
}

export async function submitImageAsync(req: GenerateImageRequest): Promise<ImageSubmitResult> {
  const r = await fetch('/api/proxy/image/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  const data = await r.json();
  if (!r.ok || !data.success) {
    const err = data?.error;
    const message = typeof err === 'string' ? err : (err?.message || err?.error || `HTTP ${r.status}`);
    throw new Error(message);
  }
  return data.data;
}

export interface ImageQueryResult {
  status: string;       // pending / running / completed / failed
  progress: string;
  urls?: string[];
  error?: string;
}

// apiModel 透传给后端，让轮询阶段复用与 submit 一致的分类 API Key
// (否则 hint 为空时会 fallback 到通用 zhenzhenApiKey，分类 key 失效)
export async function queryImageStatus(taskId: string, apiModel?: string): Promise<ImageQueryResult> {
  const qs = apiModel ? `?model=${encodeURIComponent(apiModel)}` : '';
  const r = await fetch(`/api/proxy/image/status/${encodeURIComponent(taskId)}${qs}`);
  const data = await r.json();
  if (!r.ok) throw new Error(data?.error || `HTTP ${r.status}`);
  // 失败状态下 success=false 但返回 body 中仍包含 status:'failed'
  const result = data.data || { status: data.success ? 'pending' : 'failed', progress: '0%', error: data?.error };
  if (typeof result.progress === 'number' && Number.isFinite(result.progress)) {
    result.progress = `${Math.max(0, Math.min(100, Math.round(result.progress)))}%`;
  }
  return result;
}

// ========================================================================
// FAL 渠道(独立提交 + 轮询,对齐 gpt-image-2-web runGPTFal / runNanoFal)
//   submitImageFal 返 { sync, urls? } 或 { sync:false, requestId, responseUrl, endpoint }
//   queryImageFal  返 { status: 'pending'|'completed'|'failed', urls?, error? }
// ========================================================================
export interface FalSubmitRequest {
  /** 'gpt-image-2-fal' | 'nano-banana-pro-fal' */
  apiModel: string;
  prompt: string;
  /** 参考图 URL(本地 /files/* 或 base64 dataURI),后端会上传到 /v1/files 取 URL */
  images?: string[];
  /** 生成张数 1-4 */
  n?: number;
  /** 输出格式 png / jpeg / webp */
  format?: 'png' | 'jpeg' | 'webp';
  /** 同步模式(true 会在提交请求中附加 sync_mode:true,贞贞上游如果接受会同步返 images) */
  sync?: boolean;

  // === gpt-fal 专属 ===
  /** 'edit' | 'gen';不填时有参考图走 edit,无参考图走 gen */
  mode?: 'edit' | 'gen';
  /** 'auto' / 'square_hd' / 'square' / 'portrait_4_3' / 'portrait_16_9' / 'landscape_4_3' / 'landscape_16_9' / 'custom' */
  size?: string;
  /** size === 'custom' 时有效,后端会 snap 到 16 倍数 */
  customW?: number;
  customH?: number;
  /** 'low' | 'medium' | 'high' | 'auto' 主项目默认 medium */
  quality?: 'low' | 'medium' | 'high' | 'auto';
  providerParams?: Record<string, any>;

  // === nbpro-fal 专属 ===
  /** 'auto' / '21:9' / '16:9' / '3:2' / '4:3' / '5:4' / '1:1' / '4:5' / '3:4' / '2:3' / '9:16' */
  aspect_ratio?: string;
  /** '1K' / '2K' / '4K' */
  resolution?: string;
  /** '1'(严)..'6'(松) 默认 '4' */
  safety_tolerance?: string;
  /** 0 = 不传 */
  seed?: number;
  system_prompt?: string;
  enable_web_search?: boolean;
  /** 'image_url'(上传贞贞取 URL) | 'base64' 默认 'image_url' */
  image_mode?: 'image_url' | 'base64';
}

export interface FalSubmitResult {
  sync: boolean;
  urls?: string[];
  requestId?: string;
  responseUrl?: string;
  endpoint?: string;
}

export async function submitImageFal(req: FalSubmitRequest): Promise<FalSubmitResult> {
  const r = await fetch('/api/proxy/image/fal/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  const data = await r.json();
  if (!r.ok || !data.success) throw new Error(data?.error || `HTTP ${r.status}`);
  return data.data;
}

export interface FalQueryResult {
  status: 'pending' | 'completed' | 'failed' | string;
  urls?: string[];
  error?: string;
  falStatus?: string;
}

export async function queryImageFal(params: { responseUrl?: string; endpoint?: string; requestId?: string }): Promise<FalQueryResult> {
  const r = await fetch('/api/proxy/image/fal/query', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await r.json();
  // 后端在 FAILED 时会 success=false 但 data.status='failed',这里返回结果供上层判断
  if (!r.ok && !data.data) throw new Error(data?.error || `HTTP ${r.status}`);
  return data.data || { status: 'failed', error: data?.error || 'unknown' };
}

// ========== Midjourney (严格对齐 gpt-image-2-web/index.html runMJ L4437~L4694 + uploadMJImage L4407) ==========
// 后端路由: /api/proxy/mj/imagine | /api/proxy/mj/task/:id | /api/proxy/mj/upload

export type MjSpeed = 'fast' | 'turbo' | 'relax';

export interface MjPromptParts {
  prompt: string;
  model?: string;       // 例如 'v 8.1' / 'niji 7'
  ar?: string;          // 例如 '1:1' / '16:9'
  no?: string;
  c?: number;
  s?: number;
  iw?: number;
  sw?: number;
  cw?: number;
  sv?: string;          // '1' | '2' | '3' | '4'
  srefUrls?: string[];  // --sref 风格参考图 URL
  orefUrls?: string[];  // --oref 角色参考图 URL
}

/** 拼装 MJ prompt — 与 index.html L4467~L4485 严格一致 */
export function buildMjPrompt(p: MjPromptParts): string {
  let full = p.prompt || '';
  if (p.model) full += ` --${p.model}`;
  if (p.ar) full += ` --ar ${p.ar}`;
  if (p.no) full += ` --no ${p.no}`;
  if (p.c) full += ` --c ${p.c}`;
  if (p.s) full += ` --s ${p.s}`;
  if (p.iw) full += ` --iw ${p.iw}`;
  if (p.sw) full += ` --sw ${p.sw}`;
  if (p.cw) full += ` --cw ${p.cw}`;
  if (p.sv && p.sv !== '0' && p.sv !== '1') full += ` --sv ${p.sv}`;
  for (const u of p.srefUrls || []) if (u) full += ` --sref ${u}`;
  for (const u of p.orefUrls || []) if (u) full += ` --oref ${u}`;
  return full;
}

export interface MjImagineRequest {
  prompt: string;          // 已经拼装好的完整 prompt
  speed?: MjSpeed;
  base64Array?: string[];  // 通常空数组(参考图走 sref/oref URL)
  ar?: string;
  no?: string;
  c?: number;
  s?: number;
  iw?: number;
  sw?: number;
  cw?: number;
  sv?: string;
  seed?: number;
  remix?: boolean;
}

export interface MjImagineResult {
  taskId: string;
  raw: any;
}

export async function submitMjImagine(req: MjImagineRequest): Promise<MjImagineResult> {
  const r = await fetch('/api/proxy/mj/imagine', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  const data = await r.json();
  if (!r.ok || !data.success) throw new Error(data?.error || `HTTP ${r.status}`);
  const upstream = data.data || {};
  // upstream.code === 1 表示提交成功(主项目 L4658)
  if (upstream.code !== undefined && upstream.code !== 1) {
    throw new Error(upstream.description || upstream.error || 'MJ imagine 提交失败');
  }
  const taskId = String(upstream.result || upstream.task_id || '');
  if (!taskId) throw new Error('未拿到 MJ taskId: ' + JSON.stringify(upstream).slice(0, 200));
  return { taskId, raw: upstream };
}

export interface MjTaskResult {
  status: 'SUBMITTED' | 'IN_PROGRESS' | 'SUCCESS' | 'FAILURE' | string;
  progress?: string;
  imageUrl?: string;
  imageUrls?: string[];   // 4 张子图
  failReason?: string;
  raw: any;
}

export async function queryMjTask(taskId: string, speed: MjSpeed = 'fast'): Promise<MjTaskResult> {
  const r = await fetch(`/api/proxy/mj/task/${encodeURIComponent(taskId)}?speed=${encodeURIComponent(speed)}`);
  const data = await r.json();
  if (!r.ok || !data.success) throw new Error(data?.error || `HTTP ${r.status}`);
  const d = data.data || {};
  // 主项目 L4675~L4694: image_urls 可能是 JSON 字符串 / 对象数组 / 字符串数组
  // 元素可能为字符串 '...' 或对象 { url: '...' }，对齐主项目用 x.url || x 兼容
  // 另外上游字段名可能为 snake_case (image_url/image_urls) 或 camelCase (imageUrl/imageUrls)
  let imageUrls: string[] | undefined;
  const rawList = d.image_urls ?? d.imageUrls;
  if (rawList) {
    let parsed: any = rawList;
    if (typeof parsed === 'string') {
      try { parsed = JSON.parse(parsed); } catch { parsed = null; }
    }
    if (Array.isArray(parsed)) {
      imageUrls = parsed
        .map((x: any) => (typeof x === 'string' ? x : (x && (x.url || x.image_url || x.imageUrl)) || ''))
        .filter((u: any): u is string => typeof u === 'string' && !!u);
    }
  }
  return {
    status: d.status || 'IN_PROGRESS',
    progress: d.progress,
    imageUrl: d.image_url || d.imageUrl,
    imageUrls,
    failReason: d.fail_reason || d.failReason,
    raw: d,
  };
}

/** 上传参考图(sref/oref)并取 URL — 对应主项目 uploadMJImage L4407 */
export async function uploadMjImage(file: File, speed: MjSpeed = 'fast'): Promise<string> {
  const dataUrl = await fileToDataUrl(file);
  const r = await fetch('/api/proxy/mj/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ base64Data: dataUrl, speed }),
  });
  const data = await r.json();
  if (!r.ok || !data.success) throw new Error(data?.error || `HTTP ${r.status}`);
  const url = data.data?.url || '';
  if (!url) throw new Error('MJ upload 未返回 URL');
  return url;
}

// LLM
// content 支持多模态:字符串 或 [{type:'text',text} | {type:'image_url',image_url:{url}} | {type:'video_url',video_url:{url}}]
// (对齐 gpt-image-2-web _doSendChat 多模态格式, index.html L8106~L8123)
export type LlmContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }
  | { type: 'video_url'; video_url: { url: string } };

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | LlmContentPart[];
}

export interface GenerateLlmRequest {
  model: string;
  messages: LlmMessage[];
  llmImageProfile?: 'cinematic-reference';
  temperature?: number;
  max_tokens?: number;
  top_p?: number;
  presence_penalty?: number;
  frequency_penalty?: number;
  repetition_penalty?: number;
  top_k?: number;
  /** 视频传入方式：frames 默认用内置 ffmpeg 抽关键帧；native-base64 发送压缩原视频；url 转绝对 URL。 */
  llmVideoMode?: 'frames' | 'native-base64' | 'compressed-base64' | 'url';
  videoMaxWidth?: number;
  videoMaxHeight?: number;
  videoMaxBase64Mb?: number;
  videoCrf?: number;
  /** 关键帧模式下抽取的帧数，后端会按视频时长均匀抽取。 */
  videoFrameCount?: number;
  /** 流式开关;默认 false(非流式) */
  stream?: boolean;
}

export interface GenerateLlmResult {
  content: string;
  /** 仅 gpt-image-2-all 等出图模型返回 */
  imageUrls?: string[];
  raw: any;
  model: string;
}

const EMPTY_LLM_TEXT_ERROR = '模型未返回可显示文本。请检查模型名称、API 权限，或关闭 SSE 流式输出后重试。';

function textFromLlmContent(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value.map((part) => textFromLlmContent(part)).filter(Boolean).join('\n');
  }
  if (value && typeof value === 'object') {
    const part = value as Record<string, unknown>;
    return textFromLlmContent(
      part.text
      ?? part.content
      ?? part.value
      ?? part.output_text
      ?? part.reasoning_content
      ?? part.parts,
    );
  }
  return '';
}

function unwrapLlmPayload(value: unknown): Record<string, any> {
  let data = value && typeof value === 'object' ? value as Record<string, any> : {};
  for (let i = 0; i < 4; i += 1) {
    const nested = data.data;
    if (!nested || typeof nested !== 'object' || Array.isArray(nested)) break;
    if (data.choices || data.output || data.output_text || data.content || data.text) break;
    data = nested as Record<string, any>;
  }
  return data;
}

export function extractLlmText(raw: unknown): string {
  const data = unwrapLlmPayload(raw);
  const choice = Array.isArray(data.choices) ? data.choices[0] : undefined;
  const candidates = [
    choice?.message?.content,
    choice?.message?.reasoning_content,
    choice?.delta?.content,
    choice?.delta?.reasoning_content,
    choice?.text,
    choice?.content,
    data.output_text,
    data.text,
    data.content,
    data.message?.content,
    data.message?.reasoning_content,
    data.result,
    data.response,
    data.answer,
    data.candidates?.[0]?.content?.parts,
    data.candidates?.[0]?.content,
    data.output,
  ];

  for (const candidate of candidates) {
    const text = textFromLlmContent(candidate).trim();
    if (text) return text;
  }
  return '';
}

export async function generateLlm(req: GenerateLlmRequest): Promise<GenerateLlmResult> {
  const r = await fetch('/api/proxy/llm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...req, stream: false }),
  });
  const data = await r.json();
  if (!r.ok) {
    const err = data?.error;
    const message = typeof err === 'string' ? err : (err?.message || err?.error || `HTTP ${r.status}`);
    throw new Error(message);
  }
  // 后端 /llm 透传上游原始响应(OpenAI 格式)，需要从中提取 content
  const raw = data?.data || data;
  const content = extractLlmText(raw);
  const imageUrls = Array.isArray(raw?.imageUrls) ? raw.imageUrls : undefined;
  if (!content && !imageUrls?.length) throw new Error(EMPTY_LLM_TEXT_ERROR);
  return { content, imageUrls, raw, model: req.model };
}

export interface GenerateExternalLlmRequest extends Omit<GenerateLlmRequest, 'stream'> {
  providerId: string;
  provider?: AdvancedProviderConfig;
  providerModel?: string;
  providerParams?: Record<string, any>;
}

export async function generateExternalLlm(req: GenerateExternalLlmRequest): Promise<GenerateLlmResult> {
  const r = await fetch('/api/proxy/external/llm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  const data = await r.json();
  if (!r.ok || !data.success) {
    throw new Error(data?.error || `HTTP ${r.status}`);
  }
  const payload = data.data || {};
  const content = payload.text || payload.content || extractLlmText(payload.raw) || extractLlmText(payload);
  return {
    content,
    imageUrls: Array.isArray(payload.imageUrls) ? payload.imageUrls : undefined,
    raw: payload.raw,
    model: req.model,
  };
}

/**
 * 流式 LLM 调用,后端透传上游 SSE。
 * @param req 请求(自动注入 stream:true)
 * @param opts.onDelta 每个增量片段回调(实时拼接)
 * @param opts.signal AbortSignal 支持中断
 * @returns 最终拼接后的完整 content
 * 对齐 gpt-image-2-web index.html L8262~L8295 流式解析逻辑。
 */
export async function generateLlmStream(
  req: GenerateLlmRequest,
  opts: { onDelta?: (chunk: string) => void; signal?: AbortSignal } = {}
): Promise<{ content: string }> {
  const r = await fetch('/api/proxy/llm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...req, stream: true }),
    signal: opts.signal,
  });
  if (!r.ok) {
    // 后端在 stream 错路仍返 JSON
    let msg = `HTTP ${r.status}`;
    try {
      const j = await r.json();
      msg = j?.error || msg;
    } catch {
      /* noop */
    }
    throw new Error(msg);
  }
  if (!r.body) throw new Error('上游未返回可读流');
  const reader = r.body.getReader();
  const decoder = new TextDecoder();
  let assembled = '';
  let buffer = '';
  // SSE 按行解析
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const raw of lines) {
      const line = raw.trim();
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') {
        if (!assembled.trim()) throw new Error(EMPTY_LLM_TEXT_ERROR);
        return { content: assembled };
      }
      try {
        const j = JSON.parse(data);
        const chunk = extractLlmText(j);
        if (chunk) {
          assembled += chunk;
          opts.onDelta?.(chunk);
        }
      } catch {
        /* 心跳或不完整 JSON 忽略 */
      }
    }
  }
  if (!assembled.trim()) {
    throw new Error(EMPTY_LLM_TEXT_ERROR);
  }
  return { content: assembled };
}

/** File → dataURL(对齐主项目 FileReader.readAsDataURL) */
export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(String(e.target?.result || ''));
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
}

// 文件上传
export async function uploadFile(file: File, signal?: AbortSignal): Promise<{ url: string; filename: string }> {
  const fd = new FormData();
  fd.append('file', file);
  const r = await fetch('/api/files/upload', { method: 'POST', body: fd, signal });
  const data = await r.json();
  if (!r.ok || !data.success) {
    throw new Error(data?.error || `HTTP ${r.status}`);
  }
  return data.data;
}

// ========================================================================
// Video FAL 渠道(独立提交 + 轮询,对齐 gpt-image-2-web runVeo3Fal / runGrokFal / runSora2Fal)
//   submitVideoFal 返 { sync, videoUrl? } 或 { sync:false, requestId, responseUrl, endpoint }
//   queryVideoFal  返 { status: 'pending'|'completed'|'failed', videoUrl?, error? }
// ========================================================================
export interface VideoFalSubmitRequest {
  /** 'veo3.1-fal' | 'grok-video-fal' | 'grok-imagine-video-1.5' | 'sora-2' */
  apiModel: string;
  prompt: string;
  /** 参考图(base64 dataURI 或本地 /files/* URL) */
  images?: string[];
  /** veo-fal: '16:9' | '9:16' */
  aspect_ratio?: string;
  /** veo-fal: '8s' */
  duration?: string;
  /** veo-fal: '720p' | '1080p' | '4k';  grok-fal: '720p' | '480p' */
  resolution?: string;
  /** veo-fal: 生成音频 */
  generate_audio?: boolean;
  /** veo-fal: 1-6 (默认 4) */
  safety_tolerance?: number;
  /** 参考图上传方式: 'image_url'(上传取URL) | 'base64'；Grok 1.5 默认 base64 */
  image_mode?: 'image_url' | 'base64';
  /** grok-fal: 时长秒数 1-30 */
  gkDuration?: number;
  /** grok-fal: 比例 */
  gkRatio?: string;
  /** grok-fal: 图生视频取首图; 参考生视频取最多 7 张参考图 */
  gkMode?: 'image_to_video' | 'reference_to_video';
  /** grok-fal reference_to_video: 额外公网参考图 URL */
  gkReferenceUrls?: string[];
  /** sora-fal: auto | text_to_video | image_to_video */
  soraMode?: 'auto' | 'text_to_video' | 'image_to_video';
  /** sora-fal: '16:9' | '9:16' | 'auto' */
  soraRatio?: string;
  /** sora-fal: 时长秒数 4/8/12/16/20 */
  soraDuration?: number;
  /** sora-fal: '720p' | 'auto' */
  soraResolution?: string;
  /** sora-fal: 是否删除上游视频缓存 */
  soraDeleteVideo?: boolean;
  /** sora-fal: detect_and_block_ip */
  soraBlockIp?: boolean;
  /** sora-fal: 最多 2 个 character id，逗号分隔 */
  soraCharacterIds?: string;
}

export interface VideoFalSubmitResult {
  sync: boolean;
  videoUrl?: string;
  requestId?: string;
  responseUrl?: string;
  endpoint?: string;
}

export async function submitVideoFal(req: VideoFalSubmitRequest): Promise<VideoFalSubmitResult> {
  const r = await fetch('/api/proxy/video/fal/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  const data = await r.json();
  if (!r.ok || !data.success) throw new Error(data?.error || `HTTP ${r.status}`);
  return data.data;
}

export interface VideoFalQueryResult {
  status: 'pending' | 'completed' | 'failed' | string;
  videoUrl?: string;
  error?: string;
  falStatus?: string;
}

export async function queryVideoFal(params: { responseUrl?: string; endpoint?: string; requestId?: string }): Promise<VideoFalQueryResult> {
  const r = await fetch('/api/proxy/video/fal/query', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await r.json();
  if (!r.ok && !data.data) throw new Error(data?.error || `HTTP ${r.status}`);
  return data.data || { status: 'failed', error: data?.error || 'unknown' };
}

// ========================================================================
// 视频生成(异步) — 完全对齐 gpt-image-2-web
//   - veo3.1   字段:  aspect_ratio + enhance_prompt + enable_upsample + seed + images(base64,≤3)
//   - veo-omni 字段:  aspect_ratio + duration=10 + images(base64,取第1张),后端转 /v1/videos multipart
//   - grok     字段:  ratio + duration(秒,数字) + resolution + seed + images(本地 URL/base64,≤7,后端转上游 URL)
//   - sora2    字段:  aspect_ratio + duration + private + seed + images(base64,≤1)
//   - seedance 字段:  沿用 veo 字段(零破坏)
// 后端通过 model 字段名自动选择协议,前端无需显式传 kind。
// ========================================================================
export interface VideoSubmitRequest {
  model: string;
  prompt: string;
  // Veo / Veo3.1
  aspect_ratio?: string;
  enhance_prompt?: boolean;
  enable_upsample?: boolean;
  // Grok Video
  ratio?: string;
  duration?: number;
  resolution?: string;
  // 通用
  seed?: number;
  /** Sora2 Zhenzhen API: 是否私密生成(对齐 gpt-image-2-web sr_private) */
  private?: boolean;
  is_private?: boolean;
  /**
   * 参考图。
   *  - veo3.1:   base64 dataURL,最多 3 张
   *  - veo-omni: base64 dataURL,取第 1 张并转为 input_reference multipart
   *  - grok:     可传 base64 dataURL 或 /files/* 本地 URL,最多 7 张(后端会上传到上游 /v1/files 取 URL)
   *  - sora2:    base64 dataURL,最多 1 张(后端会转为上游要求的裸 base64)
   *  - seedance: base64 dataURL,最多 3 张(同 veo)
   */
  images?: string[];
  inputVideoUrl?: string;
  inputVideoDuration?: number;
  mode?: string;
}

export async function submitVideo(req: VideoSubmitRequest): Promise<{ taskId: string }> {
  const r = await fetch('/api/proxy/video/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  const data = await r.json();
  if (!r.ok || !data.success) {
    const err = data?.error;
    const message = typeof err === 'string' ? err : (err?.message || err?.error || `HTTP ${r.status}`);
    throw new Error(message);
  }
  return data.data;
}

export interface VideoQueryResult {
  status: 'PENDING' | 'SUCCESS' | 'FAILURE' | 'RUNNING' | string;
  progress?: string;
  videoUrl?: string | null;
  url?: string | null;
  failReason?: string | null;
}

// model 透传给后端，让轮询阶段复用与 submit 一致的分类 API Key
export async function queryVideo(taskId: string, model?: string): Promise<VideoQueryResult> {
  const extra = model ? `&model=${encodeURIComponent(model)}` : '';
  const r = await fetch(`/api/proxy/video/query?taskId=${encodeURIComponent(taskId)}${extra}`);
  const data = await r.json();
  if (!r.ok || !data.success) throw new Error(data?.error || `HTTP ${r.status}`);
  return data.data;
}

// ========================================================================
// Seedance 2.0 (异步) — 完全对齐 gpt-image-2-web runSeedance / pollSeedance
//   submit: POST /api/proxy/seedance/submit
//   query : GET  /api/proxy/seedance/query?taskId=
// ========================================================================
export interface SeedanceSubmitRequest {
  nodeId?: string;
  /** 'doubao-seedance-2-0-260128' | 'doubao-seedance-2-0-fast-260128' */
  model: string;
  prompt: string;
  /** 时长(秒)，Seedance 2.5 支持 4..30 */
  duration?: number;
  /** 比例 16:9|9:16|1:1|4:3|3:4|21:9|9:21|adaptive */
  ratio?: string;
  /** 分辨率 480p|720p|native1080p|1080p|2k|4k */
  resolution?: string;
  /** 生成音频（默认 true） */
  generate_audio?: boolean;
  /** 返回末帧 */
  return_last_frame?: boolean;
  /** 水印 */
  watermark?: boolean;
  /** Seedance 2.5 输出容器格式 */
  output_format?: 'mp4' | 'mov';
  /** 启用 web_search 工具 */
  web_search?: boolean;
  /** 随机种子 -1=不传 */
  seed?: number;
  /** 首帧参考(base64 dataURL 或 /files/* URL)，后端会上传取 URL */
  firstFrame?: string;
  /** 末帧参考(需与 firstFrame 同时传) */
  lastFrame?: string;
  /** 参考图多张(reference_image) */
  refImages?: string[];
  assetImages?: string[];
  /** 参考视频 URL 多个 */
  videos?: string[];
  /** 参考音频 URL 多个 */
  audios?: string[];
  /** Seedance 2.5 omni reference subtask. */
  omni_reference_task_type?: 'auto' | 'edit' | 'extend';
}

export async function submitSeedance(req: SeedanceSubmitRequest): Promise<{ taskId: string }> {
  const r = await fetch('/api/proxy/seedance/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  const data = await r.json();
  if (!r.ok || !data.success) throw new Error(data?.error || `HTTP ${r.status}`);
  return data.data;
}

export interface SeedanceQueryResult {
  /** 'pending' | 'running' | 'succeeded' | 'failed' (已后端归一) */
  status: string;
  progress?: string;
  videoUrl?: string | null;
  failReason?: string | null;
}

export async function querySeedance(taskId: string): Promise<SeedanceQueryResult> {
  const r = await fetch(`/api/proxy/seedance/query?taskId=${encodeURIComponent(taskId)}`);
  const data = await r.json();
  if (!r.ok || !data.success) throw new Error(data?.error || `HTTP ${r.status}`);
  return data.data;
}

// ========================================================================
// 音频 Suno(异步)
// 完全对齐主项目 gpt-image-2-web 的 runSuno / runSunoCover / runSunoExtend
// ========================================================================
export type AudioMode = 'generate' | 'cover' | 'extend';
export interface AudioSubmitRequest {
  mode: AudioMode;
  prompt?: string;
  title?: string;
  tags?: string;
  /**
   * Suno 版本号：推荐传主项目原始值 (v3.0 / v3.5 / v4 / v4.5 / v4.5+ / v5 / v5.5)。
   * 后端 resolveSunoMv() 同时兼容带 'suno-' 前缀的旧调用方 (如 'suno-v5.5')。
   */
  version?: string;
  seed?: number;
  continue_clip_id?: string;
  continue_at?: number;
  cover_clip_id?: string;
}

export async function submitAudio(
  req: AudioSubmitRequest,
): Promise<{ taskId: string; clipIds: string[] }> {
  const r = await fetch('/api/proxy/audio/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  const data = await r.json();
  if (!r.ok || !data.success) throw new Error(data?.error || `HTTP ${r.status}`);
  return data.data;
}

export interface AudioTrack {
  id: string;
  clipId?: string;
  audioUrl: string;
  /** 上游原始 URL（后端 saveLocal=true 时同时返回） */
  remoteUrl?: string;
  imageUrl?: string;
  title?: string;
  tags?: string;
  duration?: number;
}
export interface AudioQueryResult {
  status: 'PENDING' | 'SUCCESS' | string;
  tracks: AudioTrack[];
  total: number;
  completed: number;
}

/**
 * 轮询 Suno feed。
 * @param clipIds 任务中的 clip id 列表
 * @param saveLocal 是否让后端将完成的音频转存到本地 output（默认 true）
 */
export async function queryAudio(clipIds: string[], saveLocal: boolean = true): Promise<AudioQueryResult> {
  const ids = clipIds.join(',');
  const params = new URLSearchParams({ clipIds: ids, saveLocal: String(saveLocal) });
  const r = await fetch(`/api/proxy/audio/query?${params.toString()}`);
  const data = await r.json();
  if (!r.ok || !data.success) throw new Error(data?.error || `HTTP ${r.status}`);
  return data.data;
}

/**
 * 将本地音频上传给 Suno 并获取 clipId（用于 cover/extend 模式）。
 * 后端代理 _sunoUploadAudio 的 5 步流程。
 */
export async function uploadAudioForSuno(
  file: File,
): Promise<{ clipId: string; uploadId: string; filename: string; size: number; mime: string }> {
  const fd = new FormData();
  fd.append('file', file, file.name);
  const r = await fetch('/api/proxy/audio/upload', { method: 'POST', body: fd });
  const data = await r.json();
  if (!r.ok || !data.success) throw new Error(data?.error || `HTTP ${r.status}`);
  return data.data;
}

// ========================================================================
// RunningHub 工作流(异步)
// v1.2.9.16: 取消 rhWalletApiKey / useWallet 分路 ——
// RH 钱包应用节点与普通 RunningHub 节点统一使用 settings.rhApiKey。
// ========================================================================
export interface RhSubmitRequest {
  webappId: string;
  nodeInfoList?: Array<{ nodeId: string; fieldName: string; fieldValue: any }>;
  customNodeInfoList?: Array<{ nodeId: string; fieldName: string; fieldValue: any; description?: string }>;
  inputs?: Record<string, any>;
  model?: string;
  instanceType?: string;
}

export async function submitRh(req: RhSubmitRequest): Promise<{ taskId: string }> {
  const r = await fetch('/api/proxy/runninghub/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  const data = await readJsonResponse(r);
  if (!r.ok || !data.success) throw new Error(data?.error || `HTTP ${r.status}`);
  const payload = data.data || {};
  const taskId = payload.taskId || payload.task_id || payload.id || payload.data?.taskId || payload.data?.task_id || payload.data?.id || '';
  if (!taskId) throw new Error('RunningHub submit did not return taskId');
  return { taskId: String(taskId) };
}

export interface RhQueryResult {
  status: 'PENDING' | 'SUCCESS' | 'RUNNING' | 'QUEUED' | 'FAILED' | string;
  urls: string[];
  failReason?: string | null;
  code?: number;
}

export async function queryRh(taskId: string): Promise<RhQueryResult> {
  const url = `/api/proxy/runninghub/query?taskId=${encodeURIComponent(taskId)}`;
  const r = await fetch(url);
  const data = await readJsonResponse(r);
  if (!r.ok || !data.success) throw new Error(data?.error || `HTTP ${r.status}`);
  return data.data;
}

export async function fetchRhAppInfo(webappId: string): Promise<any> {
  const url = `/api/proxy/runninghub/app-info?webappId=${encodeURIComponent(webappId)}`;
  const r = await fetch(url);
  const data = await readJsonResponse(r);
  if (!r.ok || !data.success) throw new Error(data?.error || `HTTP ${r.status}`);
  return data.data;
}

/**
 * 上传任意本地/远程素材到 RunningHub，拿到内部 fileName。
 * 用于 RhConfigNode / RunningHubNode 中 valueType=image|video|audio 的条目提交前的资源转换。
 */
export async function uploadRhAsset(url: string): Promise<{ fileName: string; fileType: string }> {
  const r = await fetch('/api/proxy/runninghub/upload-asset', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  const data = await readJsonResponse(r);
  if (!r.ok || !data.success) throw new Error(data?.error || `HTTP ${r.status}`);
  const payload = data.data || {};
  const fileName = payload.fileName || payload.filename || payload.data?.fileName || payload.data?.filename || payload.name || payload.data?.name || '';
  if (!fileName) throw new Error('RunningHub upload did not return fileName');
  return { fileName: String(fileName), fileType: String(payload.fileType || payload.type || 'image') };
}

// ============================================================================
// (原崩溃前遗留的 MJ 代码块已移除; MJ 实现参见上方 buildMjPrompt / submitMjImagine / queryMjTask / uploadMjImage 及 fileToDataUrl)
// ============================================================================
