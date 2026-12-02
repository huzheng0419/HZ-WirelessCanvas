import type { GenerateExternalVideoResult } from './generation';

export interface ExternalVideoSubmissionTicket {
  id: string;
  nodeKey: string;
  providerId: string;
  startedAt: number;
  stopped?: boolean;
}

const MAX_AGE_MS = 2 * 60 * 60 * 1000;
const NOT_FOUND_GRACE_MS = 8000;
const UNREACHABLE_GRACE_MS = 30000;
export const VIDEO_SUBMISSION_HEADER = 'x-video-submission-id';
export const UNKNOWN_VIDEO_SUBMISSION = '无法确认上次提交结果，请先到生成平台的任务列表核对，避免重复提交。';

export function createVideoSubmission(nodeKey: string, providerId: string, startedAt: number): ExternalVideoSubmissionTicket {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const id = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return { id, nodeKey, providerId, startedAt };
}

export function validVideoSubmission(ticket: ExternalVideoSubmissionTicket | undefined | null, nodeKey: string) {
  return ticket && ticket.nodeKey === nodeKey && typeof ticket.id === 'string' && typeof ticket.providerId === 'string'
    && Number.isFinite(ticket.startedAt) && Date.now() - ticket.startedAt < MAX_AGE_MS ? ticket : null;
}

export function readVideoSubmission(key: string) {
  try {
    return validVideoSubmission(JSON.parse(sessionStorage.getItem(key) || 'null'), key);
  } catch {
    return null;
  }
}

export function writeVideoSubmission(key: string, ticket: ExternalVideoSubmissionTicket | null) {
  try {
    if (ticket) sessionStorage.setItem(key, JSON.stringify(ticket));
    else sessionStorage.removeItem(key);
  } catch {
    // The copy in node data is still available if browser storage is disabled.
  }
}

function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    function cancel() {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      reject(signal.reason);
    }
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
  });
}

export async function recoverExternalVideoSubmission(ticket: ExternalVideoSubmissionTicket, signal: AbortSignal): Promise<GenerateExternalVideoResult> {
  const lookupStartedAt = Date.now();
  let lastResponseAt = lookupStartedAt;
  while (Date.now() - ticket.startedAt < MAX_AGE_MS) {
    signal.throwIfAborted();
    const response = await fetch('/api/proxy/external/video/submission', {
      headers: { [VIDEO_SUBMISSION_HEADER]: ticket.id },
      cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    }).catch(() => {
      signal.throwIfAborted();
      return null;
    });
    if (response?.status === 404 && Date.now() - lookupStartedAt >= NOT_FOUND_GRACE_MS) break;
    if (response?.ok) {
      lastResponseAt = Date.now();
      const { data } = await response.json();
      if (data?.state === 'accepted') return data.data;
      if (data?.state === 'failed') throw new Error(data.error || '视频提交失败。');
    } else if (Date.now() - lastResponseAt >= UNREACHABLE_GRACE_MS) {
      break;
    }
    await delay(2500, signal);
  }
  throw new Error(UNKNOWN_VIDEO_SUBMISSION);
}
