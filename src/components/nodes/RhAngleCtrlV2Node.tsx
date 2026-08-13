﻿import { memo, useMemo, useRef, useState } from 'react';
import { Handle, Position, useReactFlow, type NodeProps } from '@xyflow/react';
import { AlertCircle, CheckCircle2, Image as ImageIcon, Loader2, Play, Rotate3D, RotateCcw, Upload, X } from 'lucide-react';
import { queryImageStatus, submitImageAsync, uploadFile } from '../../services/generation';
import { useRunTrigger } from '../../hooks/useRunTrigger';
import SmartImage from '../SmartImage';
import FullscreenImageViewer from '../FullscreenImageViewer';
import { useOrderedMaterials } from './useOrderedMaterials';
import { useUpdateNodeData } from './useUpdateNodeData';
import { useUpstreamMaterials, type Material } from './useUpstreamMaterials';

const PANEL_W = 390;
const ANGLE_IMAGE_MODEL = 'gpt-image-2';
const ANGLE_IMAGE_API_MODEL = 'gpt-image-2';

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function round1(value: number) {
  return Math.round(value * 10) / 10;
}

class RhAngleCancelledError extends Error {
  constructor() {
    super('已取消生成');
    this.name = 'RhAngleCancelledError';
  }
}

function getScale(zoom: number) {
  return clamp(0.5 + zoom / 10, 0.5, 1.5);
}

function angleLabel(horizontal: number, vertical: number, zoom: number) {
  const dirs = ['正面', '右前侧', '右侧', '右后侧', '背面', '左后侧', '左侧', '左前侧'];
  const index = Math.round((((horizontal % 360) + 360) % 360) / 45) % dirs.length;
  const pitch = vertical > 15 ? '俯视' : vertical < -10 ? '仰视' : '平视';
  const distance = zoom >= 7 ? '近景' : zoom <= 3 ? '远景' : '中景';
  return `${dirs[index]} · ${pitch} · ${distance}`;
}

function shortNodeId(nodeId: string) {
  return nodeId.length > 10 ? `${nodeId.slice(0, 6)}…${nodeId.slice(-4)}` : nodeId;
}

function formatAnglePrompt(horizontal: number, vertical: number, zoom: number) {
  return [
    `基于参考图生成同一主体的新角度图片：${angleLabel(horizontal, vertical, zoom)}。`,
    `水平旋转角度 ${Math.round(horizontal)} 度，垂直视角 ${Math.round(vertical)} 度，镜头距离/缩放 ${round1(zoom)}/10。`,
    '必须保持主体身份、材质、颜色、结构、服装、产品细节和整体风格一致。',
    '只改变观察角度、姿态透视和构图，不添加新主体，不改变人物或产品设定。',
    '画面清晰，真实光影，边缘干净，无字幕，无水印。',
  ].join('\n');
}

const RhAngleCtrlV2Node = ({ id, data, selected }: NodeProps) => {
  const d = data as any;
  const rf = useReactFlow();
  const update = useUpdateNodeData(id);
  const fileRef = useRef<HTMLInputElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const cubeRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef({ active: false, sx: 0, sy: 0, sh: 0, sv: 0, h: 0, v: 0, raf: 0 });
  const cancelRef = useRef(false);
  const [error, setError] = useState('');
  const [fullscreenUrl, setFullscreenUrl] = useState('');

  const localImages: string[] = Array.isArray(d.referenceImages) ? d.referenceImages : [];
  const materialOrder: string[] = Array.isArray(d.materialOrder) ? d.materialOrder : [];
  const horizontalAngle = clamp(Number.isFinite(Number(d.horizontalAngle)) ? Number(d.horizontalAngle) : 0, 0, 360);
  const verticalAngle = clamp(Number.isFinite(Number(d.verticalAngle)) ? Number(d.verticalAngle) : 0, -30, 60);
  const zoom = clamp(Number.isFinite(Number(d.zoom)) ? Number(d.zoom) : 0.1, 0, 10);
  const status = String(d.status || 'idle');
  const isRunning = status === 'running' || status === 'generating';
  const imageUrl = typeof d.imageUrl === 'string' ? d.imageUrl : '';

  const upstream = useUpstreamMaterials(id);
  const localMaterials = useMemo<Material[]>(
    () => localImages.map((url, index) => ({
      id: `rh-angle-v2-local:${url}`,
      kind: 'image',
      url,
      sourceNodeId: id,
      origin: 'local',
      label: `输入图 ${index + 1}`,
    })),
    [id, localImages],
  );
  const orderedUpstreamImages = useOrderedMaterials(upstream.images, materialOrder);
  const orderedLocalImages = useOrderedMaterials(localMaterials, materialOrder);
  const sourceMaterial = orderedUpstreamImages[0] || orderedLocalImages[0];
  const sourceImage = sourceMaterial?.url || '';
  const upstreamSourceNode = sourceMaterial?.origin === 'upstream' ? rf.getNode(sourceMaterial.sourceNodeId) : null;
  const sourceName = upstreamSourceNode
    ? String((upstreamSourceNode.data as any)?.label || upstreamSourceNode.type || '上游节点')
    : sourceMaterial?.origin === 'local'
      ? '本地上传图片'
      : '';
  const sourceHint = upstreamSourceNode
    ? `已连接上游：${sourceName} · ${shortNodeId(upstreamSourceNode.id)}`
    : sourceMaterial?.origin === 'local'
      ? sourceName
      : '上传或连接一张图片';
  const scale = getScale(zoom);
  const transform = `rotateX(${-verticalAngle}deg) rotateY(${horizontalAngle}deg) scale3d(${scale}, ${scale}, ${scale})`;

  const patchAngles = (patch: Record<string, number>) => update(patch);

  const handleUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      const result = await uploadFile(file);
      update({ referenceImages: [result.url], materialOrder: [] });
    } catch (cause: any) {
      setError(cause?.message || '上传图片失败');
    } finally {
      event.target.value = '';
    }
  };

  const poll = async (taskId: string) => {
    for (let i = 0; i < 288; i += 1) {
      if (cancelRef.current) throw new RhAngleCancelledError();
      await sleep(2500);
      if (cancelRef.current) throw new RhAngleCancelledError();
      const result = await queryImageStatus(taskId, ANGLE_IMAGE_API_MODEL);
      if (cancelRef.current) throw new RhAngleCancelledError();
      update({ progress: result.progress || `${Math.min(99, Math.round(((i + 1) / 288) * 100))}%` });
      if (result.status === 'completed' || result.status === 'success') {
        const urls = Array.isArray(result.urls) ? result.urls : [];
        if (urls.length) return urls;
      }
      if (result.status === 'failed' || result.status === 'error') throw new Error(result.error || '角度控制生成失败');
    }
    throw new Error('角度控制生成超时');
  };

  const createResultNode = (url: string) => {
    const sourceNode = rf.getNode(id);
    if (!sourceNode) return;
    const childId = `rh-angle-v2-result-${Date.now()}`;
    rf.addNodes({
      id: childId,
      type: 'image-v4',
      position: { x: sourceNode.position.x + PANEL_W + 120, y: sourceNode.position.y + 24 },
      data: {
        label: `角度控制V2 · ${angleLabel(horizontalAngle, verticalAngle, zoom)}`,
        imageV4Mode: 'reference-image',
        referenceImages: [url],
        imageUrl: url,
        imageUrls: [url],
        urls: [url],
        status: 'success',
        autoCreated: true,
        horizontalAngle,
        verticalAngle,
        zoom,
      },
    });
    rf.addEdges({
      id: `edge-${id}-${childId}`,
      source: id,
      target: childId,
      sourceHandle: 'image',
      targetHandle: 'image',
      style: { stroke: '#14f1c8', strokeWidth: 1.6 },
    });
  };

  const run = async () => {
    if (isRunning) return;
    if (!sourceImage) {
      setError('请先上传图片或连接上游图像节点');
      return;
    }
    cancelRef.current = false;
    setError('');
    update({ status: 'generating', progress: '0%', error: '' });
    try {
      const prompt = formatAnglePrompt(horizontalAngle, verticalAngle, zoom);
      const submitted = await submitImageAsync({
        model: ANGLE_IMAGE_MODEL,
        apiModel: ANGLE_IMAGE_API_MODEL,
        useCommonApi: true,
        prompt,
        aspectRatio: '1:1',
        aspect_ratio: '1:1',
        sizeLevel: '2K',
        image_size: '2K',
        images: [sourceImage],
        n: 1,
        quality: 'auto',
      });
      if (cancelRef.current) throw new RhAngleCancelledError();
      const urls = submitted.sync ? (submitted.urls || []) : await poll(submitted.taskId || '');
      if (cancelRef.current) throw new RhAngleCancelledError();
      if (!urls.length) throw new Error('角度控制没有返回图片地址');
      update({
        status: 'success',
        progress: '100%',
        imageUrl: urls[0],
        imageUrls: urls,
        urls,
        previousPrompt: prompt,
        textSegments: [prompt],
        error: '',
      });
      createResultNode(urls[0]);
    } catch (cause: any) {
      if (cause instanceof RhAngleCancelledError || cancelRef.current) {
        setError('');
        update({ status: 'idle', progress: '', error: '' });
        cancelRef.current = false;
        return;
      }
      const message = cause?.message || '图像角度控制失败';
      setError(message);
      update({ status: 'error', error: message });
    }
  };

  const cancelRun = () => {
    if (!isRunning) return;
    cancelRef.current = true;
    setError('');
    update({ status: 'idle', progress: '', error: '' });
  };

  useRunTrigger(id, run, 'image');

  const applyDragFrame = () => {
    const s = dragRef.current;
    s.raf = 0;
    if (!s.active || !cubeRef.current) return;
    const nextH = clamp(s.sh + (s.h - s.sx) * 0.5, 0, 360);
    const nextV = clamp(s.sv + (s.v - s.sy) * 0.3, -30, 60);
    patchAngles({ horizontalAngle: Math.round(nextH), verticalAngle: Math.round(nextV) });
    cubeRef.current.style.transition = 'none';
    cubeRef.current.style.transform = `rotateX(${-nextV}deg) rotateY(${nextH}deg) scale3d(${scale}, ${scale}, ${scale})`;
  };

  const onMouseMove = (event: MouseEvent) => {
    const s = dragRef.current;
    if (!s.active) return;
    s.h = event.clientX;
    s.v = event.clientY;
    if (!s.raf) s.raf = requestAnimationFrame(applyDragFrame);
  };

  const onMouseUp = () => {
    const s = dragRef.current;
    if (!s.active) return;
    if (s.raf) cancelAnimationFrame(s.raf);
    applyDragFrame();
    s.active = false;
    if (viewportRef.current) viewportRef.current.style.cursor = '';
    if (cubeRef.current) {
      cubeRef.current.style.transition = '';
      cubeRef.current.style.transform = '';
    }
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('mouseup', onMouseUp);
  };

  const onMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('button,input')) return;
    event.preventDefault();
    event.stopPropagation();
    dragRef.current = {
      active: true,
      sx: event.clientX,
      sy: event.clientY,
      sh: horizontalAngle,
      sv: verticalAngle,
      h: event.clientX,
      v: event.clientY,
      raf: 0,
    };
    if (viewportRef.current) viewportRef.current.style.cursor = 'grabbing';
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  const onWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const step = event.deltaY > 0 ? 0.1 : -0.1;
    patchAngles({ zoom: round1(clamp(zoom + step, 0, 10)) });
  };

  const reset = () => patchAngles({ horizontalAngle: 0, verticalAngle: 0, zoom: 0.1 });
  const panelBorder = selected ? 'border-[#14f1c8]' : 'border-transparent';
  const panelShadow = selected ? 'shadow-[0_0_0_5px_rgba(20,241,200,.85),0_0_12px_rgba(20,241,200,.4),0_0_32px_rgba(20,241,200,.2),0_18px_60px_rgba(0,0,0,.5)]' : 'shadow-2xl';

  return (
    <div className={`t8-node rh-angle-v2-node relative overflow-visible rounded-[18px] border ${panelBorder} ${panelShadow} bg-[#1f2023] text-slate-100`} style={{ width: PANEL_W, '--t8-radius-node': '18px' } as React.CSSProperties}>
      <div className="overflow-hidden rounded-[18px]">
      <div className="flex items-center gap-3 border-b border-white/10 px-4 py-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#14f1c8]/10 text-[#14f1c8] ring-1 ring-[#14f1c8]/25">
          <Rotate3D size={18} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-semibold">{String(d.label || '角度控制V2')}</div>
          <div className="text-[10px] text-slate-400">GPT Image · 独立图片 Key</div>
        </div>
        <span className="rounded-md bg-white/10 px-2 py-1 text-[10px] font-semibold text-[#14f1c8] ring-1 ring-white/10">GPT</span>
      </div>

      <div className="space-y-3 px-4 py-4">
        <div className="flex gap-3">
          <div
            ref={viewportRef}
            className="nodrag nowheel relative h-[168px] w-[168px] shrink-0 overflow-hidden rounded-2xl border border-white/10 bg-[#242427] cursor-grab"
            style={{ perspective: 1000 }}
            onMouseDown={onMouseDown}
            onWheel={onWheel}
          >
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_42%,rgba(255,255,255,.08),transparent_36%),linear-gradient(transparent_15px,rgba(255,255,255,.045)_16px),linear-gradient(90deg,transparent_15px,rgba(255,255,255,.045)_16px)] bg-[length:auto,16px_16px,16px_16px]" />
            <div className="absolute inset-0 flex items-center justify-center [transform-style:preserve-3d]">
              <div
                ref={cubeRef}
                className="relative h-[100px] w-[100px] [transform-style:preserve-3d]"
                style={{ transform, transition: 'transform 0.2s ease-out' }}
              >
                <div className="absolute inset-0 overflow-hidden rounded-lg border border-[#14f1c8]/30 bg-[#111418] shadow-[0_18px_35px_rgba(0,0,0,.42)] [backface-visibility:hidden] [transform:translateZ(50px)]">
                  {sourceImage ? (
                    <SmartImage src={sourceImage} alt="角度预览" className="h-full w-full object-cover" thumbSize={360} />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-[#14f1c8]">
                      <ImageIcon size={20} />
                      <span className="text-[10px]">图片</span>
                    </div>
                  )}
                </div>
                <div className="absolute inset-0 rounded-lg border border-white/10 bg-[#181b20] [backface-visibility:hidden] [transform:rotateY(180deg)_translateZ(50px)]" />
                <div className="absolute inset-0 rounded-lg border border-white/10 bg-[#20242b] [backface-visibility:hidden] [transform:rotateY(90deg)_translateZ(50px)]" />
                <div className="absolute inset-0 rounded-lg border border-white/10 bg-[#161a20] [backface-visibility:hidden] [transform:rotateY(-90deg)_translateZ(50px)]" />
                <div className="absolute inset-0 rounded-lg border border-white/10 bg-[#2a2f38] [backface-visibility:hidden] [transform:rotateX(90deg)_translateZ(50px)]" />
                <div className="absolute inset-0 rounded-lg border border-white/10 bg-[#101318] [backface-visibility:hidden] [transform:rotateX(-90deg)_translateZ(50px)]" />
              </div>
            </div>
            <button type="button" className="nodrag absolute right-2 top-2 rounded-lg bg-black/40 p-1.5 text-slate-200 ring-1 ring-white/10 hover:bg-black/70" onClick={reset} title="重置">
              <RotateCcw size={13} />
            </button>
          </div>

          <div className="min-w-0 flex-1 space-y-2.5">
            <div className="rounded-lg bg-black/20 px-3 py-2 text-[11px] text-slate-300 ring-1 ring-white/10">
              <div className="truncate">{sourceHint}</div>
              {sourceImage && <div className="mt-1 text-[10px] text-slate-500">{angleLabel(horizontalAngle, verticalAngle, zoom)}</div>}
            </div>
            <button type="button" onClick={() => fileRef.current?.click()} className="nodrag flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-[#14f1c8]/10 text-[11px] font-medium text-[#14f1c8] ring-1 ring-[#14f1c8]/25 hover:bg-[#14f1c8]/20">
              <Upload size={13} />
              上传图片
            </button>
            {sourceImage && localImages.includes(sourceImage) && (
              <button type="button" onClick={() => update({ referenceImages: [], materialOrder: [] })} className="nodrag flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-white/5 text-[11px] text-slate-300 ring-1 ring-white/10 hover:bg-white/10">
                <X size={13} />
                移除本地输入
              </button>
            )}
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={handleUpload} />
          </div>
        </div>

        <div className="space-y-3 rounded-xl bg-black/20 p-3 ring-1 ring-white/10">
          <label className="block text-[11px] text-slate-300">
            <div className="mb-1 flex items-center justify-between"><span>旋转</span><span className="font-mono text-[#14f1c8]">{Math.round(horizontalAngle)}°</span></div>
            <input className="nodrag w-full accent-[#14f1c8]" type="range" min={0} max={360} step={1} value={horizontalAngle} onChange={(e) => patchAngles({ horizontalAngle: Number(e.target.value) })} />
          </label>
          <label className="block text-[11px] text-slate-300">
            <div className="mb-1 flex items-center justify-between"><span>倾斜</span><span className="font-mono text-[#14f1c8]">{Math.round(verticalAngle)}°</span></div>
            <input className="nodrag w-full accent-[#14f1c8]" type="range" min={-30} max={60} step={1} value={verticalAngle} onChange={(e) => patchAngles({ verticalAngle: Number(e.target.value) })} />
          </label>
          <label className="block text-[11px] text-slate-300">
            <div className="mb-1 flex items-center justify-between"><span>缩放</span><span className="font-mono text-[#14f1c8]">{zoom.toFixed(1)}</span></div>
            <input className="nodrag w-full accent-[#14f1c8]" type="range" min={0} max={10} step={0.1} value={zoom} onChange={(e) => patchAngles({ zoom: Number(e.target.value) })} />
          </label>
        </div>

        {isRunning && (
          <div className="flex items-center gap-2 rounded-lg bg-[#14f1c8]/10 px-3 py-2 text-[11px] text-[#14f1c8] ring-1 ring-[#14f1c8]/20">
            <Loader2 size={14} className="animate-spin shrink-0" />
            <span className="min-w-0 flex-1 truncate">正在生成 {d.progress || ''}</span>
            <button type="button" onClick={cancelRun} className="nodrag rounded-md bg-white/10 px-2 py-1 text-[10px] font-medium text-slate-100 ring-1 ring-white/10 hover:bg-white/20">取消</button>
          </div>
        )}
        {(error || d.error) && (
          <div className="flex items-start gap-2 rounded-lg bg-red-500/10 px-3 py-2 text-[11px] text-red-300 ring-1 ring-red-500/20">
            <AlertCircle size={14} className="mt-0.5 shrink-0" />
            <span>{error || d.error}</span>
          </div>
        )}
        {status === 'success' && imageUrl && (
          <button type="button" onClick={() => setFullscreenUrl(imageUrl)} className="nodrag flex w-full items-center justify-center gap-2 rounded-lg bg-white/10 px-3 py-2 text-[11px] text-[#14f1c8] ring-1 ring-white/10 hover:bg-white/20">
            <CheckCircle2 size={14} />
            已生成结果，点击查看
          </button>
        )}
        <button type="button" disabled={!sourceImage || isRunning} onClick={run} className="nodrag flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#14f1c8] text-xs font-semibold text-[#07110f] disabled:cursor-not-allowed disabled:opacity-45">
          {isRunning ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />}
          生成
        </button>
      </div>
      </div>

      {fullscreenUrl && <FullscreenImageViewer src={fullscreenUrl} title="角度控制V2结果" onClose={() => setFullscreenUrl('')} />}
      <Handle type="target" id="image" position={Position.Left} style={{ top: 96, background: '#14f1c8', borderColor: '#0a0b0d' }} />
      <Handle type="source" id="image" position={Position.Right} style={{ top: 96, background: '#14f1c8', borderColor: '#0a0b0d' }} />
    </div>
  );
};

export default memo(RhAngleCtrlV2Node);








