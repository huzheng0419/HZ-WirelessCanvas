import type { ReactNode } from 'react';

type Props = {
  background: string;
  title: string;
  children: ReactNode;
};

export function VideoGenerationAnimation({ background, title, children }: Props) {
  const base = import.meta.env.BASE_URL || '/';
  const assetPath = `${base.endsWith('/') ? base : `${base}/`}liquid-orb.html`;

  return (
    <div
      className="relative h-full w-full overflow-hidden rounded-[inherit]"
      style={{ backgroundColor: background }}
    >
      <iframe
        src={`${assetPath}?bg=${encodeURIComponent(background)}`}
        title={title}
        allow="webgpu"
        className="pointer-events-none h-full w-full border-0"
      />
      <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center px-4">
        <div className="rounded-full border border-white/18 bg-black/68 px-3 py-1 text-[11px] font-semibold text-cyan-100 shadow-[0_0_24px_rgba(190,240,255,0.22)] backdrop-blur">
          {children}
        </div>
      </div>
    </div>
  );
}
