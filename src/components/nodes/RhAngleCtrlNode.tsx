import { memo, useMemo, useRef, useState } from 'react';
import { Handle, Position, useReactFlow, type NodeProps } from '@xyflow/react';
import { AlertCircle, Camera, CheckCircle2, Image as ImageIcon, Loader2, Play, Rotate3D, Upload, X } from 'lucide-react';
import { queryRh, submitRh, uploadFile, uploadRhAsset } from '../../services/generation';
import { useRunTrigger } from '../../hooks/useRunTrigger';
import { useThemeStore } from '../../stores/theme';
import SmartImage from '../SmartImage';
import FullscreenImageViewer from '../FullscreenImageViewer';
import { useOrderedMaterials } from './useOrderedMaterials';
import { useUpdateNodeData } from './useUpdateNodeData';
import { useUpstreamMaterials, type Material } from './useUpstreamMaterials';

const RH_ANGLE_APP_ID = '2043308188245692417';

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function imageUrlsFromRh(payload: any): string[] {
  const list = [
    payload?.urls,
    payload?.imageUrls,
    payload?.data?.urls,
    payload?.data?.imageUrls,
    payload?.outputs,
    payload?.data?.outputs,
  ].flatMap((item) => Array.isArray(item) ? item : []);
  const single = [
    payload?.url,
    payload?.imageUrl,
    payload?.resultUrl,
    payload?.data?.url,
    payload?.data?.imageUrl,
    payload?.data?.resultUrl,
  ];
  return [...single, ...list.map((item: any) => typeof item === 'string' ? item : item?.url || item?.fileUrl)]
    .filter((url): url is string => typeof url === 'string' && !!url.trim());
}

function statusFromRh(payload: any) {
  return String(payload?.status || payload?.data?.status || payload?.state || payload?.data?.state || '').toUpperCase();
}

function angleLabel(horizontal: number, vertical: number, zoom: number) {
  const dirs = ['正面', '右前侧', '右侧', '右后侧', '背面', '左后侧', '左侧', '左前侧'];
  const index = Math.round((((horizontal % 360) + 360) % 360) / 45) % dirs.length;
  const pitch = vertical > 15 ? '俯视' : vertical < -10 ? '仰视' : '平视';
  const distance = zoom >= 7 ? '近景' : zoom <= 3 ? '远景' : '中景';
  return `${dirs[index]} · ${pitch} · ${distance}`;
}

const RhAngleCtrlNode = ({ id, data, selected }: NodeProps) => {
  const d = data as any;
  const update = useUpdateNodeData(id);
  const rf = useReactFlow();
  const isDark = useThemeStore((state) => state.theme === 'dark');
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [fullscreenUrl, setFullscreenUrl] = useState('');

  const localImages: string[] = Array.isArray(d.referenceImages) ? d.referenceImages : [];
  const materialOrder: string[] = Array.isArray(d.materialOrder) ? d.materialOrder : [];
  const horizontalAngle = clamp(Number.isFinite(Number(d.horizontalAngle)) ? Number(d.horizontalAngle) : 0, 0, 360);
  const verticalAngle = clamp(Number.isFinite(Number(d.verticalAngle)) ? Number(d.verticalAngle) : 0, -90, 90);
  const zoom = clamp(Number.isFinite(Number(d.zoom)) ? Number(d.zoom) : 5, 0, 10);
  const status = String(d.status || 'idle');
  const isRunning = status === 'running' || status === 'generating';
  const imageUrl = typeof d.imageUrl === 'string' ? d.imageUrl : '';

  const upstream = useUpstreamMaterials(id);
  const localMaterials = useMemo<Material[]>(
    () => localImages.map((url, index) => ({
      id: `rh-angle-local:${url}`,
      kind: 'image',
      url,
      sourceNodeId: id,
      origin: 'local',
      label: `输入图 ${index + 1}`,
    })),
    [id, localImages],
  );
  const orderedImages = useOrderedMaterials([...localMaterials, ...upstream.images], materialOrder);
  const sourceImage = orderedImages[0]?.url || '';

  const handleUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      const result = await uploadFile(file);
      update({ referenceImages: [result.url] });
    } catch (cause: any) {
      setError(cause?.message || '上传图片失败');
    } finally {
      event.target.value = '';
    }
  };

  const poll = async (taskId: string) => {
    for (let i = 0; i < 180; i += 1) {
      await sleep(3000);
      const result = await queryRh(taskId);
      const urls = imageUrlsFromRh(result);
      const st = statusFromRh(result);
      update({ progress: `${Math.min(99, Math.round(((i + 1) / 180) * 100))}%` });
      if (urls.length && (!st || st === 'SUCCESS' || st === 'COMPLETED' || st === 'SUCCEEDED')) return urls;
      if (st === 'FAILED' || st === 'FAILURE' || st === 'ERROR') {
        throw new Error(result.failReason || (result as any)?.message || 'RunningHub 角度控制失败');
      }
    }
    throw new Error('RunningHub 角度控制超时');
  };

  const createResultNode = (url: string) => {
    const node = rf.getNode(id);
    if (!node) return;
    const childId = `rh-angle-result-${Date.now()}`;
    rf.addNodes({
      id: childId,
      type: 'image-v4',
      position: { x: node.position.x + 620, y: node.position.y + 50 },
      data: {
        label: '角度调整结果',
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
      style: { stroke: '#A78BFA', strokeWidth: 1.5 },
    });
  };

  const run = async () => {
    if (isRunning) return;
    if (!sourceImage) {
      setError('请先上传图片或连接上游图片');
      return;
    }
    setError('');
    update({ status: 'running', progress: '0%', error: '' });
    try {
      const asset = await uploadRhAsset(sourceImage);
      const customNodeInfoList = [
        { nodeId: '10', fieldName: 'image', fieldValue: asset.fileName, description: 'image' },
        { nodeId: '15', fieldName: 'horizontal_angle', fieldValue: String(Math.round(horizontalAngle)), description: 'horizontal_angle' },
        { nodeId: '15', fieldName: 'vertical_angle', fieldValue: String(Math.round(verticalAngle)), description: 'vertical_angle' },
        { nodeId: '15', fieldName: 'zoom', fieldValue: String(Math.round(zoom * 10) / 10), description: 'zoom' },
      ];
      const submitted = await submitRh({
        webappId: RH_ANGLE_APP_ID,
        customNodeInfoList,
        nodeInfoList: customNodeInfoList,
        inputs: {
          image: asset.fileName,
          horizontal_angle: Math.round(horizontalAngle),
          vertical_angle: Math.round(verticalAngle),
          zoom: Math.round(zoom * 10) / 10,
        },
      });
      const urls = await poll(submitted.taskId);
      update({ status: 'success', progress: '100%', imageUrl: urls[0], imageUrls: urls, urls, error: '' });
      createResultNode(urls[0]);
    } catch (cause: any) {
      const message = cause?.message || '图像角度控制失败';
      setError(message);
      update({ status: 'error', error: message });
    }
  };

  useRunTrigger(id, run, 'image');

  const border = selected ? 'border-violet-400 shadow-[0_0_0_1px_rgba(167,139,250,0.5),0_16px_48px_rgba(0,0,0,.42)]' : 'border-slate-700/70';
  const panel = isDark ? 'bg-[#1A1A1A] text-slate-100' : 'bg-white text-slate-900';

  return (
    <div className={`relative w-[360px] overflow-hidden rounded-2xl border-2 ${border} ${panel}`}>
      <Handle type="target" id="image" position={Position.Left} style={{ top: 92, background: '#A78BFA' }} />
      <Handle type="source" id="image" position={Position.Right} style={{ top: 92, background: '#A78BFA' }} />
      <div className="mx-3 mt-2.5 h-[3px] rounded-full bg-gradient-to-r from-violet-400 to-purple-500" />
      <div className="flex items-center gap-3 px-4 py-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-400/10 text-violet-300 ring-1 ring-violet-400/20">
          <Rotate3D size={18} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold">{String(d.label || '图像角度控制')}</div>
          <div className="text-[10px] text-slate-500">RunningHub 图像视角控制器</div>
        </div>
        <span className="rounded-md bg-violet-400/10 px-1.5 py-0.5 text-[10px] font-bold text-violet-300 ring-1 ring-violet-400/25">RH</span>
      </div>

      <div className="border-t border-[#222] px-4 py-3">
        <div className="mb-2 text-[10px] font-medium text-slate-500">① 输入图片</div>
        <div className="flex items-center gap-3">
          {sourceImage ? (
            <div className="group relative h-20 w-28 overflow-hidden rounded-lg bg-black ring-1 ring-[#2A2A2A]">
              <SmartImage src={sourceImage} alt="输入图片" className="h-full w-full object-cover" thumbSize={240} />
              {localImages.includes(sourceImage) && (
                <button type="button" onClick={() => update({ referenceImages: [] })} className="absolute right-1 top-1 hidden rounded-full bg-black/70 p-1 text-white group-hover:block">
                  <X size={11} />
                </button>
              )}
            </div>
          ) : (
            <button type="button" onClick={() => fileRef.current?.click()} className="flex h-20 w-28 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-slate-700 text-[10px] text-slate-500 hover:border-violet-400 hover:text-violet-300">
              <ImageIcon size={16} />
              上传/连接图片
            </button>
          )}
          <div className="min-w-0 flex-1 space-y-2">
            <button type="button" onClick={() => fileRef.current?.click()} className="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-violet-400/10 text-[11px] text-violet-300 ring-1 ring-violet-400/25 hover:bg-violet-400/20">
              <Upload size={13} />
              上传图片
            </button>
            <div className="text-[10px] text-slate-500">{sourceImage ? '已准备输入图' : '也可连接上游 image 端口'}</div>
          </div>
        </div>
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={handleUpload} />
      </div>

      <div className="border-t border-[#222] px-4 py-3">
        <div className="mb-2 text-[10px] font-medium text-slate-500">② 视角参数</div>
        <div className="flex gap-3">
          <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-lg border border-slate-700 bg-[#050814] [perspective:520px]">
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_35%_28%,rgba(255,255,255,0.04),transparent_42%)]" />
            <div className="absolute inset-0 flex items-center justify-center [transform-style:preserve-3d]">
              <div
                className="relative h-16 w-16 [transform-style:preserve-3d]"
                style={{ transform: `rotateX(${verticalAngle}deg) rotateY(${horizontalAngle}deg) scale(${0.82 + zoom / 24})` }}
              >
                <div className="absolute inset-0 rounded-md border border-[#30343d] bg-[#12161d] shadow-[inset_0_1px_0_rgba(255,255,255,.05),0_10px_18px_rgba(0,0,0,.42)] [backface-visibility:hidden] [transform:translateZ(28px)]">
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-0.5 text-[#16d0a1]">
                    <Camera size={12} strokeWidth={2.1} />
                    <span className="text-[9px] font-semibold leading-none">正面</span>
                  </div>
                </div>
                <div className="absolute inset-0 rounded-md border border-[#2b3038] bg-[#1b2028] [backface-visibility:hidden] [transform:translateZ(-28px)]" />
                <div className="absolute inset-0 rounded-md border border-[#2f343d] bg-[#20252d] [backface-visibility:hidden] [transform:rotateY(90deg)_translateZ(28px)]" />
                <div className="absolute inset-0 rounded-md border border-[#272c35] bg-[#171c24] [backface-visibility:hidden] [transform:rotateY(-90deg)_translateZ(28px)]" />
                <div className="absolute inset-0 rounded-md border border-[#3a404a] bg-[#2a303a] [backface-visibility:hidden] [transform:rotateX(90deg)_translateZ(28px)]" />
                <div className="absolute inset-0 rounded-md border border-[#1b2028] bg-[#10141a] [backface-visibility:hidden] [transform:rotateX(-90deg)_translateZ(28px)]" />
              </div>
            </div>
          </div>
          <div className="flex-1 space-y-2">
            <label className="block text-[11px] text-slate-300">水平角度 {horizontalAngle}°
              <input type="range" min={0} max={360} step={1} value={horizontalAngle} onChange={(e) => update({ horizontalAngle: Number(e.target.value) })} className="w-full accent-violet-400" />
            </label>
            <label className="block text-[11px] text-slate-300">垂直角度 {verticalAngle}°
              <input type="range" min={-90} max={90} step={1} value={verticalAngle} onChange={(e) => update({ verticalAngle: Number(e.target.value) })} className="w-full accent-violet-400" />
            </label>
            <label className="block text-[11px] text-slate-300">缩放 {zoom}
              <input type="range" min={0} max={10} step={0.1} value={zoom} onChange={(e) => update({ zoom: Number(e.target.value) })} className="w-full accent-violet-400" />
            </label>
          </div>
        </div>
      </div>

      <div className="border-t border-[#222] px-4 py-3">
        {isRunning && (
          <div className="mb-2 flex items-center gap-1.5 text-[10px] text-violet-300">
            <Loader2 size={13} className="animate-spin" />
            正在调整角度 {d.progress || ''}
          </div>
        )}
        {(error || d.error) && (
          <div className="mb-2 flex items-start gap-1.5 text-[10px] text-red-400">
            <AlertCircle size={13} className="mt-0.5 shrink-0" />
            <span>{error || d.error}</span>
          </div>
        )}
        {status === 'success' && imageUrl && (
          <button type="button" onClick={() => setFullscreenUrl(imageUrl)} className="mb-2 flex items-center gap-2 text-[11px] text-violet-300">
            <CheckCircle2 size={14} />
            已生成结果，点击查看
          </button>
        )}
        <button type="button" disabled={!sourceImage || isRunning} onClick={run} className="flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-violet-500 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">
          {isRunning ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
          开始角度控制
        </button>
      </div>

      {fullscreenUrl && <FullscreenImageViewer src={fullscreenUrl} title="角度调整结果" onClose={() => setFullscreenUrl('')} />}
    </div>
  );
};

export default memo(RhAngleCtrlNode);
