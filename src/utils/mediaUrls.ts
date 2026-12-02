const BARE_OUTPUT_MEDIA_RE = /^([^/\\?#]+\.(?:png|jpe?g|webp|gif|bmp|avif|tiff?|mp4|webm|mov|m4v|mkv|avi|mp3|wav|ogg|m4a|flac|aac))([?#].*)?$/i;
const URL_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

export function normalizeCanvasMediaUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  const clean = value.trim();
  if (!clean) return '';
  if (
    clean.startsWith('/') ||
    clean.startsWith('\\') ||
    clean.startsWith('./') ||
    clean.startsWith('../') ||
    URL_SCHEME_RE.test(clean)
  ) {
    return clean;
  }
  const bareOutput = clean.match(BARE_OUTPUT_MEDIA_RE);
  if (!bareOutput) return clean;
  return `/files/output/${encodeURIComponent(bareOutput[1])}${bareOutput[2] || ''}`;
}
