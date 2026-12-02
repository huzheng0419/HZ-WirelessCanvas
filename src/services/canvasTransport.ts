export class CanvasHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function isRetryableCanvasTransportError(error: unknown): boolean {
  return error instanceof TypeError
    || (error instanceof DOMException && error.name === 'TimeoutError')
    || (error instanceof CanvasHttpError && (error.status === 408 || error.status === 429 || error.status >= 500));
}

export async function retryCanvasTransport<T>(request: () => Promise<T>, delays = [250, 800, 2000]): Promise<T> {
  for (const delay of delays) {
    try {
      return await request();
    } catch (error) {
      if (!isRetryableCanvasTransportError(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  return request();
}

export async function postMcpCommandState(commandId: string, event: 'start' | 'release' | 'result', data: Record<string, unknown>) {
  const body = JSON.stringify(data);
  await retryCanvasTransport(async () => {
    const response = await fetch(`/api/mcp/commands/${encodeURIComponent(commandId)}/${event}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) throw new CanvasHttpError(response.status, `画布命令状态更新失败 HTTP ${response.status}`);
  });
}

export async function deliverMcpCommandResult(commandId: string, data: Record<string, unknown>): Promise<void> {
  const deadline = Date.now() + 5 * 60 * 1000;
  for (;;) {
    try {
      await postMcpCommandState(commandId, 'result', data);
      return;
    } catch (error) {
      if (!isRetryableCanvasTransportError(error) || Date.now() >= deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
}
