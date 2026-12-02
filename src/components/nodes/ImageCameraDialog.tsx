import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronUp, CircleHelp, X } from 'lucide-react';

export interface ImageCameraParams {
  cameraBodyId: string | null;
  lensId: string | null;
  focalLengthMm: number | null;
  aperture: string | null;
}

interface CameraOption {
  id: string;
  label: string;
  image: string;
}

interface LensOption extends CameraOption {
  focalLengths: number[];
}

const ASSET_ROOT = '/image-camera';

export const EMPTY_IMAGE_CAMERA_PARAMS: ImageCameraParams = {
  cameraBodyId: null,
  lensId: null,
  focalLengthMm: null,
  aperture: null,
};

const CAMERA_BODIES: CameraOption[] = [
  { id: 'arri-alexa-mini-lf', label: 'ARRI ALEXA Mini LF', image: `${ASSET_ROOT}/arri-alexa-mini-lf-CrQXqC7g.png` },
  { id: 'arri-alexa-35', label: 'ARRI ALEXA 35', image: `${ASSET_ROOT}/arri-alexa-35-D7JiIZ4l.png` },
  { id: 'sony-venice-2', label: 'Sony VENICE 2', image: `${ASSET_ROOT}/sony-venice-2-biQ4-Ygd.png` },
  { id: 'canon-c500-mark-ii', label: 'Canon EOS C500 Mark II', image: `${ASSET_ROOT}/canon-eos-c500-mark-ii-CbZb5Nc1.png` },
  { id: 'panavision-dxl2', label: 'Panavision DXL2', image: `${ASSET_ROOT}/panavision-dxl2-DM-bvdT5.png` },
];

const LENSES: LensOption[] = [
  { id: 'arri-signature-prime', label: 'ARRI Signature Prime', focalLengths: [18, 24, 35, 50, 85, 135], image: `${ASSET_ROOT}/arri-signature-prime-CcOdH99H.png` },
  { id: 'zeiss-supreme-prime', label: 'ZEISS Supreme Prime', focalLengths: [18, 24, 35, 50, 85, 135], image: `${ASSET_ROOT}/zeiss-supreme-prime-kEqBf2JS.png` },
  { id: 'cooke-s4i-prime', label: 'Cooke S4/i Prime', focalLengths: [18, 25, 32, 40, 50, 75, 100], image: `${ASSET_ROOT}/cooke-s4i-prime-i3sLd5T9.png` },
  { id: 'canon-cne-prime', label: 'Canon CN-E Prime', focalLengths: [20, 24, 35, 50, 85, 135], image: `${ASSET_ROOT}/canon-cn-e-prime-DLoJCkNd.png` },
  { id: 'panavision-primo-70', label: 'Panavision Primo 70', focalLengths: [24, 35, 50, 80, 100, 135], image: `${ASSET_ROOT}/panavision-primo-70-BtYXdOI0.png` },
];

const APERTURES = [
  { value: 'f/1.4', image: `${ASSET_ROOT}/f-1_4-uGT-yMZ2.png` },
  { value: 'f/1.8', image: `${ASSET_ROOT}/f-1_8-CEARIxoW.png` },
  { value: 'f/2', image: `${ASSET_ROOT}/f-2-DHLWVXai.png` },
  { value: 'f/2.8', image: `${ASSET_ROOT}/f-2_8-DPBahb1H.png` },
  { value: 'f/4', image: `${ASSET_ROOT}/f-4-DlcQXKkQ.png` },
  { value: 'f/5.6', image: `${ASSET_ROOT}/f-5_6-4v2U4uuW.png` },
  { value: 'f/8', image: `${ASSET_ROOT}/f-8-1GBZvhkM.png` },
];

const QUICK_PRESETS: Array<{
  id: string;
  title: string;
  summary: string;
  selection: ImageCameraParams;
}> = [
  { id: 'portrait-closeup', title: '人物人像', summary: '85mm · 浅景深', selection: { cameraBodyId: 'arri-alexa-35', lensId: 'zeiss-supreme-prime', focalLengthMm: 85, aperture: 'f/1.8' } },
  { id: 'environment-wide', title: '环境广角', summary: '24mm · 空间纵深', selection: { cameraBodyId: 'arri-alexa-mini-lf', lensId: 'arri-signature-prime', focalLengthMm: 24, aperture: 'f/4' } },
  { id: 'cinematic-medium', title: '电影中景', summary: '50mm · 平衡构图', selection: { cameraBodyId: 'sony-venice-2', lensId: 'cooke-s4i-prime', focalLengthMm: 50, aperture: 'f/2.8' } },
  { id: 'dialogue-natural', title: '自然对话', summary: '35mm · 自然视角', selection: { cameraBodyId: 'canon-c500-mark-ii', lensId: 'canon-cne-prime', focalLengthMm: 35, aperture: 'f/2.8' } },
  { id: 'group-scene', title: '群像场景', summary: '35mm · 宽阔取景', selection: { cameraBodyId: 'sony-venice-2', lensId: 'zeiss-supreme-prime', focalLengthMm: 35, aperture: 'f/4' } },
  { id: 'long-shot', title: '远景压缩', summary: '135mm · 远距压缩', selection: { cameraBodyId: 'panavision-dxl2', lensId: 'panavision-primo-70', focalLengthMm: 135, aperture: 'f/2.8' } },
  { id: 'establishing-wide', title: '大场建立', summary: '18mm · 超广空间', selection: { cameraBodyId: 'arri-alexa-mini-lf', lensId: 'zeiss-supreme-prime', focalLengthMm: 18, aperture: 'f/5.6' } },
  { id: 'closeup-detail', title: '近景特写', summary: '100mm · 细节压近', selection: { cameraBodyId: 'panavision-dxl2', lensId: 'panavision-primo-70', focalLengthMm: 100, aperture: 'f/2' } },
  { id: 'full-body', title: '全身构图', summary: '50mm · 全身比例', selection: { cameraBodyId: 'canon-c500-mark-ii', lensId: 'canon-cne-prime', focalLengthMm: 50, aperture: 'f/4' } },
  { id: 'two-shot', title: '双人对话', summary: '75mm · 双人构图', selection: { cameraBodyId: 'sony-venice-2', lensId: 'cooke-s4i-prime', focalLengthMm: 75, aperture: 'f/2.8' } },
];

function cycle<T>(values: T[], current: T | null, direction: 1 | -1): T | null {
  const options: Array<T | null> = [null, ...values];
  const index = Math.max(0, options.findIndex((value) => value === current));
  return options[(index + direction + options.length) % options.length];
}

function sameParams(a: ImageCameraParams, b: ImageCameraParams) {
  return a.cameraBodyId === b.cameraBodyId
    && a.lensId === b.lensId
    && a.focalLengthMm === b.focalLengthMm
    && a.aperture === b.aperture;
}

interface StepCardProps {
  label: string;
  value: string;
  subValue?: string;
  image?: string | null;
  onStep: (direction: 1 | -1) => void;
}

function StepCard({ label, value, subValue, image, onStep }: StepCardProps) {
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center gap-2">
      <div className="text-xs text-zinc-500">{label}</div>
      <button type="button" onClick={() => onStep(-1)} className="rounded p-1 text-zinc-500 hover:bg-white/5 hover:text-zinc-200" aria-label={`${label}上一个`}>
        <ChevronUp size={17} />
      </button>
      <div className="relative flex h-[118px] w-full max-w-[155px] items-center justify-center overflow-hidden rounded-[18px] border border-white/10 bg-gradient-to-b from-white/[0.045] to-white/[0.02]">
        {image ? <img src={image} alt={value} className="absolute inset-0 h-full w-full object-contain p-2 opacity-60" /> : null}
        <div className="relative z-10 max-w-[138px] px-3 text-center text-lg font-semibold leading-tight text-white drop-shadow-[0_2px_5px_rgba(0,0,0,0.9)]">
          {value}
          {subValue ? <span className="ml-1 text-sm font-normal text-zinc-400">{subValue}</span> : null}
        </div>
      </div>
      <button type="button" onClick={() => onStep(1)} className="rounded p-1 text-zinc-500 hover:bg-white/5 hover:text-zinc-200" aria-label={`${label}下一个`}>
        <ChevronDown size={17} />
      </button>
    </div>
  );
}

interface ImageCameraDialogProps {
  promptOwnerId?: string;
  open: boolean;
  value: ImageCameraParams;
  onApply: (value: ImageCameraParams) => void;
  onClose: () => void;
}

export default function ImageCameraDialog({ open, value, onApply, onClose, promptOwnerId }: ImageCameraDialogProps) {
  const [draft, setDraft] = useState<ImageCameraParams>(value);
  const [showHelp, setShowHelp] = useState(false);
  const prevOpenRef = useRef(false);

  // 只在弹窗「关闭 -> 打开」的瞬间用外部已保存值初始化草稿。
  // 弹窗打开期间，父节点可能因任何原因重渲染并传入新的 value 对象引用，
  // 此时绝不能用它覆盖用户正在编辑的 draft，否则选择会被「回弹」重置，
  // 点「使用」时写入的也是被重置后的值。
  useEffect(() => {
    if (open && !prevOpenRef.current) setDraft(value);
    prevOpenRef.current = open;
  }, [open, value]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const lens = LENSES.find((item) => item.id === draft.lensId) || null;
  const cameraBody = CAMERA_BODIES.find((item) => item.id === draft.cameraBodyId) || null;
  const aperture = APERTURES.find((item) => item.value === draft.aperture) || null;
  const focalLengths = lens?.focalLengths || [18, 24, 35, 50, 85, 135];
  const activePreset = useMemo(
    () => QUICK_PRESETS.find((preset) => sameParams(preset.selection, draft))?.id || '',
    [draft],
  );

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[11000] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onMouseDown={onClose}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <section
        data-prompt-owner={promptOwnerId}
        role="dialog"
        aria-modal="true"
        aria-label="相机参数"
        className="flex max-h-[calc(100vh-28px)] w-[820px] max-w-[calc(100vw-28px)] flex-col overflow-hidden rounded-[20px] border border-white/15 bg-[#18191b] text-white shadow-[0_30px_90px_rgba(0,0,0,0.7)]"
        onMouseDown={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex h-[70px] shrink-0 items-center justify-between px-4">
          <h2 className="text-sm font-semibold">相机参数</h2>
          <button type="button" onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-black/25 text-zinc-400 hover:text-white" aria-label="关闭">
            <X size={18} />
          </button>
        </header>

        <div className="ui-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          <div className="rounded-[16px] bg-white/[0.025] p-2.5">
            <div className="mb-2 flex items-center justify-between text-[10px] text-zinc-500">
              <span>快捷预设</span>
              <span>点击后自动带入下方参数</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
              {QUICK_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setDraft(preset.selection)}
                  className={`min-h-11 rounded-[10px] border px-2.5 py-1.5 text-left transition ${
                    activePreset === preset.id
                      ? 'border-blue-400/60 bg-blue-500/15'
                      : 'border-white/10 bg-white/[0.025] hover:bg-white/[0.055]'
                  }`}
                >
                  <span className="block truncate text-[11px] font-medium text-zinc-100">{preset.title}</span>
                  <span className="mt-1 block truncate text-[9px] text-zinc-500">{preset.summary}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 flex items-start gap-3">
            <StepCard
              label="相机机身"
              value={cameraBody?.label || '未设置'}
              image={cameraBody?.image}
              onStep={(direction) => {
                const id = cycle(CAMERA_BODIES.map((item) => item.id), draft.cameraBodyId, direction);
                setDraft((current) => ({ ...current, cameraBodyId: id }));
              }}
            />
            <div className="hidden h-[198px] w-px self-center bg-white/10 sm:block" />
            <StepCard
              label="镜头系列"
              value={lens?.label || '未设置'}
              image={lens?.image}
              onStep={(direction) => {
                const id = cycle(LENSES.map((item) => item.id), draft.lensId, direction);
                const nextLens = LENSES.find((item) => item.id === id) || null;
                setDraft((current) => ({
                  ...current,
                  lensId: id,
                  focalLengthMm: current.focalLengthMm && nextLens?.focalLengths.includes(current.focalLengthMm)
                    ? current.focalLengthMm
                    : nextLens?.focalLengths[0] || current.focalLengthMm,
                }));
              }}
            />
            <div className="hidden h-[198px] w-px self-center bg-white/10 sm:block" />
            <StepCard
              label="焦距"
              value={draft.focalLengthMm ? String(draft.focalLengthMm) : '未设置'}
              subValue={draft.focalLengthMm ? 'mm' : undefined}
              image={draft.focalLengthMm ? `${ASSET_ROOT}/focal-${[18, 24, 35, 50, 85, 135].includes(draft.focalLengthMm) ? draft.focalLengthMm : 50}mm-${({ 18: 'BFtreQn2', 24: 'CflcOSZc', 35: 'BAjyspdr', 50: 'BQGf4z7O', 85: 'DSAqSD-6', 135: '4fG9fuJM' } as Record<number, string>)[draft.focalLengthMm] || 'BQGf4z7O'}.jpg` : null}
              onStep={(direction) => setDraft((current) => ({
                ...current,
                focalLengthMm: cycle(focalLengths, current.focalLengthMm, direction),
              }))}
            />
            <div className="hidden h-[198px] w-px self-center bg-white/10 sm:block" />
            <StepCard
              label="光圈"
              value={draft.aperture || '未设置'}
              image={aperture?.image}
              onStep={(direction) => setDraft((current) => ({
                ...current,
                aperture: cycle(APERTURES.map((item) => item.value), current.aperture, direction),
              }))}
            />
          </div>

          {showHelp && (
            <div className="mt-3 rounded-xl border border-white/10 bg-black/20 p-3 text-[11px] leading-5 text-zinc-400">
              <p><strong className="text-zinc-200">相机机身</strong>影响色彩科学、动态范围和整体影像质感。</p>
              <p><strong className="text-zinc-200">镜头系列</strong>影响锐度、反差、焦外和镜头呼吸特征。</p>
              <p><strong className="text-zinc-200">焦距</strong>控制视角宽窄、空间压缩和人物透视。</p>
              <p><strong className="text-zinc-200">光圈</strong>控制景深与背景虚化程度，数值越小景深越浅。</p>
            </div>
          )}
        </div>

        <footer className="flex h-[58px] shrink-0 items-center justify-between border-t border-white/10 px-4">
          <button type="button" onClick={() => setShowHelp((value) => !value)} className="flex items-center gap-1.5 text-[11px] text-zinc-500 hover:text-zinc-200">
            <CircleHelp size={14} /> 参数说明
          </button>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setDraft(EMPTY_IMAGE_CAMERA_PARAMS)} className="rounded-lg px-3 py-2 text-[11px] font-semibold text-zinc-300 hover:bg-white/5">清空</button>
            <button type="button" onClick={onClose} className="rounded-lg bg-black/30 px-3 py-2 text-[11px] font-semibold text-zinc-200 hover:bg-black/45">取消</button>
            <button type="button" onClick={() => { onApply(draft); onClose(); }} className="rounded-lg bg-blue-500 px-3 py-2 text-[11px] font-semibold text-white hover:bg-blue-400">使用</button>
          </div>
        </footer>
      </section>
    </div>,
    document.body,
  );
}

export function formatImageCameraPrompt(value: ImageCameraParams): string {
  const camera = CAMERA_BODIES.find((item) => item.id === value.cameraBodyId)?.label;
  const lens = LENSES.find((item) => item.id === value.lensId)?.label;
  return [camera, lens, value.focalLengthMm ? `${value.focalLengthMm}mm` : '', value.aperture || '']
    .filter(Boolean)
    .join('，');
}
