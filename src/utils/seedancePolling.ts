export const MAX_SEEDANCE_POLL_ERRORS = 5;

export function isSeedanceTaskMissingError(value: unknown): boolean {
  const message = String(value || '');
  return /\b404\b|not\s+found|does\s+not\s+exist|资源.*不存在|任务.*不存在/i.test(message);
}
