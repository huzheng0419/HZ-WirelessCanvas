function imageResultKey(value: string): string {
  const raw = value.trim();
  if (!raw || /^data:/i.test(raw) || /^blob:/i.test(raw)) return raw;
  try {
    const parsed = new URL(raw);
    // Generated-image services may attach different temporary signatures to one file.
    return `${parsed.protocol}//${parsed.host}${decodeURIComponent(parsed.pathname)}`.toLowerCase();
  } catch {
    return raw;
  }
}

/** Keep one result for one generated image, even when it has multiple signed URLs. */
export function dedupeImageResultUrls(values: unknown[]): string[] {
  const seen = new Set<string>();
  const output: string[] = [];
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const url = value.trim();
    if (!url) continue;
    const key = imageResultKey(url);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    output.push(url);
  }
  return output;
}
