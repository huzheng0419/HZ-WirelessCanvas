import { useEffect } from 'react';
import { computeNodeSizeFromNatural, resolveLibtvNodeSize } from '../../config/nodeSize';

function loadNaturalSize(src: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new window.Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = reject;
    image.src = src;
  });
}

/**
 * 与图片V4 / 视频节点同一套尺寸规则：按图像或已加载媒体的原始比例（短边 350），
 * 无媒体尺寸时回落到 16:9。结果写入 data.contentWidth/contentHeight，由画布统一应用到节点尺寸。
 * 视频直接传入播放器读取的 naturalSize，避免额外加载一份视频。
 */
export function useMediaCardSize(
  data: Record<string, any> | undefined,
  imageUrl: string | undefined,
  update: (patch: Record<string, any>) => void,
  naturalSize?: { width: number; height: number },
  preserveSizeWhileLoading = false,
) {
  const contentWidth = data?.contentWidth;
  const contentHeight = data?.contentHeight;
  const naturalWidth = naturalSize?.width;
  const naturalHeight = naturalSize?.height;

  useEffect(() => {
    if (naturalWidth && naturalHeight) {
      const next = computeNodeSizeFromNatural(naturalWidth, naturalHeight);
      if (next.width !== contentWidth || next.height !== contentHeight) {
        update({ contentWidth: next.width, contentHeight: next.height });
      }
      return;
    }
    if (!imageUrl) {
      if (!preserveSizeWhileLoading && (contentWidth || contentHeight)) {
        update({ contentWidth: undefined, contentHeight: undefined });
      }
      return;
    }
    let cancelled = false;
    loadNaturalSize(imageUrl)
      .then(({ width, height }) => {
        if (cancelled) return;
        const next = computeNodeSizeFromNatural(width, height);
        if (next.width !== contentWidth || next.height !== contentHeight) {
          update({ contentWidth: next.width, contentHeight: next.height });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [imageUrl, naturalWidth, naturalHeight, contentWidth, contentHeight, preserveSizeWhileLoading, update]);

  return resolveLibtvNodeSize(data);
}
