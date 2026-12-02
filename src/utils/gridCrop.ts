export interface GridCropMargins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface GridCropCuts {
  horizontal: number[];
  vertical: number[];
}

export const normalizeGridCropMargins = (value: Partial<GridCropMargins> = {}): GridCropMargins => {
  const pixel = (n: unknown) => Math.max(0, Math.round(Number(n) || 0));
  return { top: pixel(value.top), right: pixel(value.right), bottom: pixel(value.bottom), left: pixel(value.left) };
};

export const resolveGridCropCuts = (count: number, positions?: number[]): number[] => {
  if (positions?.length === count - 1 && positions.every((pos, i) =>
    Number.isFinite(pos) && pos > (i === 0 ? 0 : positions[i - 1]) && pos < 1
  )) return positions;
  return Array.from({ length: count - 1 }, (_, i) => (i + 1) / count);
};

export const moveGridCropCut = (positions: number[], index: number, position: number, minimumDistance = 0.001): number[] => {
  const min = (positions[index - 1] ?? 0) + minimumDistance;
  const max = (positions[index + 1] ?? 1) - minimumDistance;
  if (min > max) return positions;
  return positions.map((pos, i) => i === index ? Math.max(min, Math.min(max, position)) : pos);
};

export const buildGridCropGeometry = (
  width: number,
  height: number,
  rows: number,
  cols: number,
  gap: number,
  margins: GridCropMargins,
  cuts: Partial<GridCropCuts> = {},
) => {
  const contentW = width - margins.left - margins.right;
  const contentH = height - margins.top - margins.bottom;
  if (contentW < cols || contentH < rows) throw new Error('外边距过大，剩余区域不足以切分');
  const horizontal = resolveGridCropCuts(rows, cuts.horizontal);
  const vertical = resolveGridCropCuts(cols, cuts.vertical);
  const xs = [0, ...vertical, 1].map((pos) => margins.left + pos * contentW);
  const ys = [0, ...horizontal, 1].map((pos) => margins.top + pos * contentH);
  const rects = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = Math.round(xs[col] + (col === 0 ? 0 : gap / 2));
      const y = Math.round(ys[row] + (row === 0 ? 0 : gap / 2));
      const right = Math.round(xs[col + 1] - (col === cols - 1 ? 0 : gap / 2));
      const bottom = Math.round(ys[row + 1] - (row === rows - 1 ? 0 : gap / 2));
      if (right <= x || bottom <= y) throw new Error('切线过近或去缝间距过大，请调整后再切分');
      rects.push({ row, col, x, y, w: right - x, h: bottom - y });
    }
  }
  return { xs, ys, horizontal, vertical, rects, contentW, contentH };
};
