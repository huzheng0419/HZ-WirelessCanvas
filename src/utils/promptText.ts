export function removePromptBlankLines(value: string): string {
  return String(value || '')
    .split(/\r\n|\r|\n/)
    .filter((line) => line.trim().length > 0)
    .join('\n');
}

export interface PromptTextRange {
  start: number;
  end: number;
  token?: string;
}

export function removePromptBlankLinesWithRanges<T extends PromptTextRange>(
  value: string,
  ranges: T[],
): { value: string; ranges: T[] } {
  const text = String(value || '');
  const lines: Array<{ text: string; start: number; end: number }> = [];
  const newlineRe = /\r\n|\r|\n/g;
  let start = 0;
  let match: RegExpExecArray | null;

  while ((match = newlineRe.exec(text))) {
    lines.push({ text: text.slice(start, match.index), start, end: match.index });
    start = match.index + match[0].length;
  }
  lines.push({ text: text.slice(start), start, end: text.length });

  let nextValue = '';
  const nextRanges: T[] = [];

  for (const line of lines) {
    if (line.text.trim().length === 0) continue;
    const lineOffset = nextValue.length + (nextValue ? 1 : 0);
    const originalLineStart = line.start;
    const originalLineEnd = line.end;
    if (nextValue) nextValue += '\n';
    nextValue += line.text;

    for (const range of ranges) {
      if (range.start < originalLineStart || range.end > originalLineEnd) continue;
      const nextStart = lineOffset + range.start - originalLineStart;
      const nextEnd = lineOffset + range.end - originalLineStart;
      const token = text.slice(range.start, range.end);
      if (range.token && token !== range.token) continue;
      nextRanges.push({ ...range, start: nextStart, end: nextEnd });
    }
  }

  return { value: nextValue, ranges: nextRanges };
}

export function mapPromptBlankLineOffset(value: string, offset: number): number {
  const text = String(value || '');
  const target = Math.max(0, Math.min(text.length, offset));
  const newlineRe = /\r\n|\r|\n/g;
  let lineStart = 0;
  let nextOffset = 0;
  let match: RegExpExecArray | null;

  const visitLine = (lineEnd: number): number | null => {
    const line = text.slice(lineStart, lineEnd);
    const isKept = line.trim().length > 0;
    if (target < lineStart) return nextOffset;
    if (!isKept) {
      if (target <= lineEnd) return nextOffset;
      return null;
    }
    const keptLineStart = nextOffset + (nextOffset ? 1 : 0);
    if (target <= lineEnd) return keptLineStart + target - lineStart;
    nextOffset = keptLineStart + line.length;
    return null;
  };

  while ((match = newlineRe.exec(text))) {
    const mapped = visitLine(match.index);
    if (mapped !== null) return mapped;
    lineStart = match.index + match[0].length;
  }

  const mapped = visitLine(text.length);
  return mapped ?? nextOffset;
}

export function mapPromptEditOffset(previous: string, next: string, offset: number): number {
  const caret = Math.max(0, Math.min(previous.length, offset));
  let start = 0;
  while (start < Math.min(previous.length, next.length) && previous[start] === next[start]) start += 1;
  if (caret <= start) return caret;

  let previousEnd = previous.length;
  let nextEnd = next.length;
  while (previousEnd > start && nextEnd > start && previous[previousEnd - 1] === next[nextEnd - 1]) {
    previousEnd -= 1;
    nextEnd -= 1;
  }
  return caret >= previousEnd ? nextEnd + caret - previousEnd : Math.min(nextEnd, caret);
}
