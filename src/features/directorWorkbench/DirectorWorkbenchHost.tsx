import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
// The director workbench source is intentionally kept in its original JSX form
// so the integrated UI and behavior stay aligned with D:\AI导演工作台.
// @ts-expect-error -- migrated JavaScript module has no declaration file.
import { App as DirectorApp } from './app/App.jsx';
import directorStyles from './app/styles.css?raw';

export type CanvasLaunchContext = {
  projectId: string;
  projectTitle: string;
  shotId: string;
  shotCode: string;
  shotTitle: string;
  prompt: string;
  model: string;
  aspectRatio: string;
  resolution: string;
  duration: number;
  targetCanvasId?: string;
  targetCanvasName?: string;
  // project: 当前项目首次导入时创建项目画布；new: 用户主动新建一张画布并绑定当前项目。
  createCanvasMode?: 'project' | 'new';
  assetRefs?: Array<{
    id: string;
    name: string;
    kind: string;
    image: string;
  }>;
};

type Props = {
  onOpenCanvas: (context: CanvasLaunchContext) => void;
  onEnterLastCanvas?: (projectId: string) => Promise<{ ok: boolean; message: string }>;
};

export default function DirectorWorkbenchHost({ onOpenCanvas, onEnterLastCanvas }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [portalRoot, setPortalRoot] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
    shadow.replaceChildren();
    const style = document.createElement('style');
    style.textContent = `
      :host { display: block; width: 100%; height: 100%; color-scheme: dark; }
      .director-shadow-root { width: 100%; height: 100%; min-height: 100vh; }
      ${directorStyles.replaceAll(':root', ':host')}
    `;
    const root = document.createElement('div');
    root.className = 'director-shadow-root';
    shadow.append(style, root);
    setPortalRoot(root);
    return () => setPortalRoot(null);
  }, []);

  return <div ref={hostRef} className="h-screen w-screen overflow-hidden bg-[#101318]">
    {portalRoot ? createPortal(<DirectorApp onOpenCanvas={onOpenCanvas} onEnterLastCanvas={onEnterLastCanvas} />, portalRoot) : null}
  </div>;
}
