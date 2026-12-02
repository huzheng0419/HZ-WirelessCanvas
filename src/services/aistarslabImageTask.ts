import type { GenerateExternalImageRequest, GenerateExternalImageResult } from './generation';

export interface AistarslabImageTask {
  taskId: string;
  providerId: string;
  prompt: string;
  submittedAt: number;
}

export class ImageTaskError extends Error {
  terminal: boolean;
  constructor(message: string, terminal = false) {
    super(message);
    this.terminal = terminal;
  }
}

export async function submitAistarslabImage(req: GenerateExternalImageRequest): Promise<AistarslabImageTask> {
  const response = await fetch('/api/proxy/external/image', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...req, async: true }), signal: AbortSignal.timeout(180000),
  });
  const body = await response.json();
  if (!response.ok || !body.success || !body.data?.taskId) throw new Error(body.error || '未收到任务 ID，请先检查平台任务列表，不要重复提交。');
  return { taskId: body.data.taskId, providerId: req.providerId, prompt: req.prompt, submittedAt: Date.now() };
}

const pending = new Map<string, Promise<GenerateExternalImageResult>>();

export function waitForAistarslabImage(task: AistarslabImageTask, options: {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
} = {}): Promise<GenerateExternalImageResult> {
  const key = `${task.providerId}:${task.taskId}`;
  const existing = pending.get(key);
  if (existing) return existing;
  const promise = (async () => {
    const deadline = Date.now() + (options.timeoutMs ?? 60 * 60 * 1000);
    const fetchImpl = options.fetchImpl || fetch;
    const sleep = options.sleep || ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    let lastError = '';
    while (Date.now() < deadline) {
      try {
        const params = new URLSearchParams({ taskId: task.taskId, providerId: task.providerId });
        const response = await fetchImpl(`/api/proxy/external/image/query?${params}`, { signal: AbortSignal.timeout(90000) });
        if (response.status === 429 || response.status >= 500) throw new Error(`查询暂不可用：HTTP ${response.status}`);
        const body = await response.json();
        if (!response.ok || !body.success || body.data?.status === 'failed') {
          throw new ImageTaskError(body.error || body.data?.error || '图片任务失败', true);
        }
        const result = body.data;
        if (result?.status === 'completed' && result.imageUrls?.length) return result;
        lastError = result?.error || '';
      } catch (error) {
        if (error instanceof ImageTaskError && error.terminal) throw error;
        lastError = error instanceof Error ? error.message : String(error);
      }
      await sleep(10000);
    }
    throw new ImageTaskError(`结果查询超时，任务 ID 已保留，可重新查询而无需重新生成。${lastError ? ` ${lastError}` : ''}`);
  })().finally(() => pending.delete(key));
  pending.set(key, promise);
  return promise;
}
