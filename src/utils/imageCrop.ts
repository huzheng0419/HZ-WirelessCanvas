export interface ImageCropBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function fitImageCropAspectRatio(
  crop: ImageCropBox,
  imageSize: { w: number; h: number },
  aspectRatio: number,
  corner?: 'tl' | 'tr' | 'bl' | 'br',
): ImageCropBox {
  // 裁剪框使用相对坐标，固定比例需要先换算到原图像素。
  const relativeRatio = aspectRatio * imageSize.h / imageSize.w;
  if (!corner) {
    let w = Math.min(1, Math.sqrt(crop.w * crop.h * relativeRatio));
    const h = Math.min(1, w / relativeRatio);
    w = h * relativeRatio;
    return {
      x: Math.max(0, Math.min(1 - w, crop.x + crop.w / 2 - w / 2)),
      y: Math.max(0, Math.min(1 - h, crop.y + crop.h / 2 - h / 2)),
      w,
      h,
    };
  }

  const right = corner === 'tr' || corner === 'br';
  const bottom = corner === 'bl' || corner === 'br';
  const anchorX = right ? crop.x : crop.x + crop.w;
  const anchorY = bottom ? crop.y : crop.y + crop.h;
  const maxW = Math.min(right ? 1 - anchorX : anchorX, (bottom ? 1 - anchorY : anchorY) * relativeRatio);
  const minW = Math.min(maxW, Math.max(0.02, 0.02 * relativeRatio));
  // 把拖动位置投影到固定比例的对角线上，保持对角锚点不动。
  const projectedW = (crop.w * imageSize.w * aspectRatio + crop.h * imageSize.h)
    * aspectRatio / (aspectRatio * aspectRatio + 1) / imageSize.w;
  const w = Math.max(minW, Math.min(maxW, projectedW));
  const h = w / relativeRatio;
  return { x: right ? anchorX : anchorX - w, y: bottom ? anchorY : anchorY - h, w, h };
}
