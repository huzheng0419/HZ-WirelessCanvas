export interface CinematicLlmCandidate<TProvider = unknown> {
  source: 'direct' | 'external';
  model: string;
  label: string;
  provider?: TProvider;
}

export function isLlmBalanceError(error: unknown): boolean {
  const message = String((error as any)?.message || error || '');
  return /insufficient[_\s-]*(balance|quota|credit)|balance.*insufficient|quota.*(exceeded|exhausted)|exceeded.*quota|payment required|余额不足|账户余额/i.test(message);
}

export function uniqueCinematicLlmCandidates<TProvider>(
  candidates: CinematicLlmCandidate<TProvider>[],
): CinematicLlmCandidate<TProvider>[] {
  const seen = new Set<string>();
  return candidates.filter((candidate) => {
    const providerId = candidate.provider && typeof candidate.provider === 'object' && 'id' in candidate.provider
      ? String(candidate.provider.id)
      : 'direct';
    const key = `${candidate.source}:${providerId}:${candidate.model}`;
    if (!candidate.model || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
