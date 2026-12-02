import { createContext, useContext } from 'react';
import { useCanvasStore } from '../stores/canvas';

export const ImageGenerationCanvasContext = createContext<string | null>(null);

export function useCaptureImageGenerationCanvasId() {
  const loadedCanvasId = useContext(ImageGenerationCanvasContext);
  return () => useCanvasStore.getState().activeId === loadedCanvasId ? loadedCanvasId : null;
}
