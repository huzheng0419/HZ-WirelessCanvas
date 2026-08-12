import { memo, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Handle, Position, useReactFlow, type NodeProps } from '@xyflow/react';
import { AlertCircle, CheckCircle2, Image as ImageIcon, Loader2, Maximize2, Megaphone, Play, Sparkles, Upload, X } from 'lucide-react';
import { generateLlm, queryImageStatus, queryVideo, submitImageAsync, submitVideo, uploadFile } from '../../services/generation';
import { useRunTrigger } from '../../hooks/useRunTrigger';
import { useThemeStore } from '../../stores/theme';
import SmartImage from '../SmartImage';
import { useOrderedMaterials } from './useOrderedMaterials';
import { useUpdateNodeData } from './useUpdateNodeData';
import { useUpstreamMaterials, type Material } from './useUpstreamMaterials';

type CreativePrompt = { kind: 'image' | 'video'; title: string; prompt: string };

const TASK_TYPES = [
  ['auto', '自动识别'],
  ['feed-ads', '15秒信息流广告'],
  ['tvc', '30秒品牌TVC'],
  ['poster', '海报/KV'],
  ['ecommerce', '电商套图'],
  ['detail-page', '详情页强化图'],
  ['amazon-a-plus', 'Amazon A+'],
  ['ugc', 'UGC生活方式'],
  ['campaign', '品牌Campaign'],
] as const;

const PLATFORMS = ['', '抖音', 'TikTok', '小红书', 'Instagram', 'Facebook', 'Amazon', '淘宝/天猫', '京东', '拼多多'];
const RATIOS = ['1:1', '3:4', '4:3', '9:16', '16:9', '2:3', '3:2'];
const RESOLUTIONS = ['1K', '2K', '4K'];

const SYSTEM_PROMPT = `你是世界级 AI 广告、品牌、电商视觉创意系统。
你融合 4A 广告创意总监、品牌战略顾问、TVC 导演、平面设计总监、电商视觉总监、商业摄影指导和社交媒体投放专家。
任务：根据产品、文案、品牌、平台、目标人群、活动、参考图和上游补充信息，输出工业级品牌视觉与广告创意方案。
必须遵守：
1. 自动识别任务类型，统一品牌视觉语言，保证产品一致性。
2. 方案要包含项目定位、创意方向、视觉 DNA、执行方案、AI 生成 prompt、平台适配建议。
3. 所有 prompt 必须是中文，不要出现英文术语；画面描述要可直接用于 AI 生图或视频。
4. 如果有参考图，必须围绕同一个产品/主体，不得凭空替换品类。
5. 输出末尾必须追加独立 json 代码块，格式为 [{"kind":"image"|"video","title":"中文标题","prompt":"中文生成提示词"}]。`;

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function asArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && !!item.trim()) : [];
}

function parsePrompts(text: string): { plan: string; prompts: CreativePrompt[] } {
  const blocks = Array.from(text.matchAll(/```json\s*([\s\S]*?)```/gi));
  for (const block of blocks) {
    try {
      const parsed = JSON.parse(block[1]);
      if (!Array.isArray(parsed)) continue;
      const prompts = parsed
        .filter((item) => item && typeof item === 'object')
        .map((item): CreativePrompt => ({
          kind: item.kind === 'video' ? 'video' : 'image',
          title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : '未命名创意',
          prompt: typeof item.prompt === 'string' ? item.prompt.trim() : '',
        }))
        .filter((item) => item.prompt);
      if (prompts.length) {
        return { plan: text.replace(block[0], '').trim(), prompts };
      }
    } catch {
      // Try next block.
    }
  }
  return { plan: text.trim(), prompts: [] };
}

const EcommerceCreativeNode = ({ id, data, selected }: NodeProps) => {
  const d = data as any;
  const update = useUpdateNodeData(id);
  const rf = useReactFlow();
  const isDark = useThemeStore((state) => state.theme === 'dark');
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);

  const status = String(d.status || 'idle');
  const isRunning = status === 'running' || status === 'generating';
  const localImages = asArray(d.referenceImages);
  const materialOrder: string[] = Array.isArray(d.materialOrder) ? d.materialOrder : [];
  const taskType = String(d.taskType || 'auto');
  const platform = String(d.platform || '');
  const adGoal = String(d.adGoal || '');
  const audience = String(d.audience || '');
  const festival = String(d.festival || '');
  const brandInfo = String(d.brandInfo || '');
  const copy = String(d.copy || '');
  const styleDirection = String(d.styleDirection || '');
  const aspectRatio = String(d.aspectRatio || '1:1');
  const resolution = String(d.resolution || '2K');
  const allowText = d.allowText === true;
  const autoRun = d.autoRun !== false;
  const model = String(d.model || 'gemini-3.1-pro-preview');
  const imageModel = String(d.imageModel || 'gpt-image-2');
  const videoModel = String(d.videoModel || 'veo3.1');
  const plan = String(d.outputText || d.plan || '');
  const prompts: CreativePrompt[] = Array.isArray(d.prompts) ? d.prompts : [];

  const upstream = useUpstreamMaterials(id);
  const localMaterials = useMemo<Material[]>(
    () => localImages.map((url, index) => ({
      id: `ecommerce-local:${url}`,
      kind: 'image',
      url,
      sourceNodeId: id,
      origin: 'local',
      label: `参考图 ${index + 1}`,
    })),
    [id, localImages],
  );
  const images = useOrderedMaterials([...localMaterials, ...upstream.images], materialOrder);
  const texts = useOrderedMaterials(upstream.texts, materialOrder);
  const referenceImages = images.map((item) => item.url).slice(0, 4);

  const handleUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    if (!files.length) return;
    setError('');
    try {
      const uploaded: string[] = [];
      for (const file of files.slice(0, Math.max(0, 4 - localImages.length))) {
        const result = await uploadFile(file);
        uploaded.push(result.url);
      }
      update({ referenceImages: [...localImages, ...uploaded] });
    } catch (cause: any) {
      setError(cause?.message || '上传参考图失败');
    } finally {
      event.target.value = '';
    }
  };

  const buildUserPrompt = () => {
    const lines = [
      brandInfo && `【品牌信息】${brandInfo}`,
      copy && `【产品文案/标题】${copy}`,
      platform && `【目标平台】${platform}`,
      adGoal && `【广告目标】${adGoal}`,
      audience && `【目标人群】${audience}`,
      festival && `【节日/活动】${festival}`,
      styleDirection && `【风格方向】${styleDirection}`,
      texts.length > 0 && `【上游补充文本】\n${texts.map((item) => item.url).join('\n\n')}`,
      referenceImages.length > 0 && `【参考素材】用户已提供 ${referenceImages.length} 张产品/参考图。所有创意必须保持产品一致性。`,
      taskType !== 'auto' && `【指定任务类型】${TASK_TYPES.find(([key]) => key === taskType)?.[1] || taskType}`,
      `【图片比例】${aspectRatio}`,
      `【画质】${resolution}`,
      `【画面文字】${allowText ? '允许画面出现设计文字' : '尽量不要在画面中生成文字，避免错字'}`,
    ].filter(Boolean);
    return `${lines.join('\n')}\n\n请输出完整创意方案，并在最后给出严格 JSON prompt 清单。`;
  };

  const pollImage = async (taskId: string) => {
    for (let i = 0; i < 180; i += 1) {
      await sleep(2500);
      const result = await queryImageStatus(taskId, imageModel);
      if (result.status === 'completed' && result.urls?.length) return result.urls;
      if (result.status === 'failed') throw new Error(result.error || '图片生成失败');
    }
    throw new Error('图片生成超时');
  };

  const pollVideo = async (taskId: string) => {
    for (let i = 0; i < 360; i += 1) {
      await sleep(5000);
      const result = await queryVideo(taskId, videoModel);
      const url = result.videoUrl || result.url || (result as any)?.raw?.video_url || (result as any)?.raw?.videoUrl;
      const status = String(result.status || '').toUpperCase();
      if ((status === 'SUCCESS' || status === 'SUCCEEDED' || status === 'COMPLETED') && url) return url;
      if (status === 'FAILURE' || status === 'FAILED' || status === 'ERROR') throw new Error(result.failReason || '视频生成失败');
    }
    throw new Error('视频生成超时');
  };

  const createChildNodes = async (items: CreativePrompt[]) => {
    const node = rf.getNode(id);
    if (!node || !items.length) return;
    const stamp = Date.now().toString(36);
    const newNodes: any[] = [];
    const newEdges: any[] = [];
    let imageY = node.position.y - 60;
    let videoY = node.position.y - 60;
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      const isVideo = item.kind === 'video';
      const childId = `ecom-child-${id}-${index}-${stamp}`;
      const position = isVideo
        ? { x: node.position.x + 1040, y: videoY }
        : { x: node.position.x + 460, y: imageY };
      if (isVideo) videoY += 560;
      else imageY += 560;

      const childData: Record<string, any> = isVideo
        ? {
            label: item.title,
            model: videoModel,
            ratio: aspectRatio,
            duration: 5,
            prompt: item.prompt,
            status: 'idle',
          }
        : {
            label: item.title,
            imageV4Mode: referenceImages.length ? 'reference-image' : 'text-image',
            model: imageModel,
            apiModel: imageModel,
            aspectRatio,
            sizeLevel: resolution,
            allowText,
            referenceImages,
            prompt: item.prompt,
            status: 'idle',
          };

      if (autoRun && !isVideo) {
        try {
          const submitted = await submitImageAsync({
            model: imageModel,
            apiModel: imageModel,
            prompt: item.prompt,
            aspectRatio,
            aspect_ratio: aspectRatio,
            sizeLevel: resolution,
            image_size: resolution,
            images: referenceImages,
            n: 1,
            quality: 'auto',
          });
          const urls = submitted.sync ? (submitted.urls || []) : await pollImage(submitted.taskId || '');
          if (urls.length) Object.assign(childData, { status: 'success', imageUrl: urls[0], imageUrls: urls, urls });
        } catch (cause: any) {
          Object.assign(childData, { status: 'error', error: cause?.message || '自动出图失败' });
        }
      }
      if (autoRun && isVideo) {
        try {
          const submitted = await submitVideo({
            model: videoModel,
            prompt: item.prompt,
            aspect_ratio: aspectRatio,
            duration: 5,
          });
          const url = await pollVideo(submitted.taskId);
          Object.assign(childData, { status: 'success', videoUrl: url, imageUrl: url, urls: [url], taskId: submitted.taskId });
        } catch (cause: any) {
          Object.assign(childData, { status: 'error', error: cause?.message || '自动生成视频失败' });
        }
      }

      newNodes.push({ id: childId, type: isVideo ? 'video' : 'image-v4', position, data: childData });
      newEdges.push({
        id: `edge-ecom-${id}-${childId}`,
        source: id,
        target: childId,
        sourceHandle: isVideo ? 'text' : 'text',
        targetHandle: isVideo ? 'text' : 'text',
        style: { stroke: '#EC4899', strokeWidth: 1.5 },
      });
    }
    rf.setNodes((nodes) => [...nodes.filter((node) => !String(node.id).startsWith(`ecom-child-${id}-`)), ...newNodes]);
    rf.setEdges((edges) => [...edges.filter((edge) => !String(edge.target).startsWith(`ecom-child-${id}-`)), ...newEdges]);
  };

  const run = async () => {
    if (isRunning) return;
    if (!adGoal && !brandInfo && !copy && !styleDirection && !texts.length && !referenceImages.length) {
      setError('缺少创意输入：请填写广告目标、品牌信息、文案，或连接上游素材');
      return;
    }
    setError('');
    update({ status: 'running', progress: '生成创意方案', error: '' });
    try {
      const result = await generateLlm({
        model,
        temperature: 0.65,
        max_tokens: 12000,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content: [
              { type: 'text', text: buildUserPrompt() },
              ...referenceImages.map((url) => ({ type: 'image_url', image_url: { url } })),
            ] as any,
          },
        ],
      });
      const parsed = parsePrompts(result.content);
      update({
        status: 'success',
        progress: '100%',
        outputText: parsed.plan,
        plan: parsed.plan,
        prompts: parsed.prompts,
        error: '',
      });
      if (autoRun && parsed.prompts.length) {
        await createChildNodes(parsed.prompts);
      }
    } catch (cause: any) {
      const message = cause?.message || '生成创意方案失败';
      setError(message);
      update({ status: 'error', error: message });
    }
  };

  useRunTrigger(id, run, 'llm');

  const panel = isDark ? 'bg-[#1A1A1A] text-slate-100' : 'bg-white text-slate-900';
  const border = selected ? 'border-pink-400 shadow-[0_0_0_1px_rgba(236,72,153,.45),0_16px_48px_rgba(0,0,0,.42)]' : 'border-slate-700/70';

  return (
    <div className={`relative w-[420px] overflow-hidden rounded-2xl border-2 ${border} ${panel}`}>
      <Handle type="target" id="image" position={Position.Left} style={{ top: 92, background: '#EC4899' }} />
      <Handle type="target" id="text" position={Position.Left} style={{ top: 150, background: '#38BDF8' }} />
      <Handle type="source" id="text" position={Position.Right} style={{ top: 116, background: '#EC4899' }} />
      <div className="mx-3 mt-2.5 h-[3px] rounded-full bg-gradient-to-r from-pink-400 to-fuchsia-500" />
      <div className="flex items-center gap-3 px-4 py-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-pink-400/10 text-pink-300 ring-1 ring-pink-400/20">
          <Megaphone size={18} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold">{String(d.label || '电商创意')}</div>
          <div className="text-[10px] text-slate-500">AI 广告与品牌创意操作系统</div>
        </div>
        <span className="rounded-md bg-pink-400/10 px-1.5 py-0.5 text-[10px] font-bold text-pink-300 ring-1 ring-pink-400/25">ECOM</span>
      </div>

      <div className="space-y-3 border-t border-[#222] px-4 py-3">
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1 text-[10px] text-slate-500">任务类型
            <select value={taskType} onChange={(e) => update({ taskType: e.target.value })} className="h-8 w-full rounded-lg border border-slate-700 bg-slate-900 px-2 text-[11px] text-slate-100">
              {TASK_TYPES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
          <label className="space-y-1 text-[10px] text-slate-500">目标平台
            <select value={platform} onChange={(e) => update({ platform: e.target.value })} className="h-8 w-full rounded-lg border border-slate-700 bg-slate-900 px-2 text-[11px] text-slate-100">
              {PLATFORMS.map((item) => <option key={item || 'any'} value={item}>{item || '不限平台'}</option>)}
            </select>
          </label>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <input value={adGoal} onChange={(e) => update({ adGoal: e.target.value })} placeholder="广告目标，如新品首发" className="h-8 rounded-lg border border-slate-700 bg-slate-900 px-2 text-[11px] outline-none" />
          <input value={audience} onChange={(e) => update({ audience: e.target.value })} placeholder="目标人群" className="h-8 rounded-lg border border-slate-700 bg-slate-900 px-2 text-[11px] outline-none" />
          <input value={festival} onChange={(e) => update({ festival: e.target.value })} placeholder="节日/活动" className="h-8 rounded-lg border border-slate-700 bg-slate-900 px-2 text-[11px] outline-none" />
          <input value={styleDirection} onChange={(e) => update({ styleDirection: e.target.value })} placeholder="风格方向" className="h-8 rounded-lg border border-slate-700 bg-slate-900 px-2 text-[11px] outline-none" />
        </div>
        <textarea value={brandInfo} onChange={(e) => update({ brandInfo: e.target.value })} placeholder="品牌信息" className="h-16 w-full resize-none rounded-lg border border-slate-700 bg-slate-900 px-2 py-2 text-[11px] outline-none" />
        <textarea value={copy} onChange={(e) => update({ copy: e.target.value })} placeholder="产品文案/标题" className="h-16 w-full resize-none rounded-lg border border-slate-700 bg-slate-900 px-2 py-2 text-[11px] outline-none" />
      </div>

      <div className="border-t border-[#222] px-4 py-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[10px] font-medium text-slate-500">参考图</span>
          <button type="button" onClick={() => fileRef.current?.click()} className="flex items-center gap-1 rounded-md border border-slate-700 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800">
            <Upload size={12} />
            上传
          </button>
          <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={handleUpload} />
        </div>
        <div className="grid grid-cols-4 gap-2">
          {images.slice(0, 4).map((item) => (
            <div key={item.id} className="group relative aspect-square overflow-hidden rounded-lg border border-slate-700 bg-slate-900">
              <SmartImage src={item.url} alt={item.label || '参考图'} className="h-full w-full object-cover" thumbSize={160} />
              {item.origin === 'local' && (
                <button type="button" onClick={() => update({ referenceImages: localImages.filter((url) => url !== item.url) })} className="absolute right-1 top-1 hidden rounded-full bg-black/70 p-1 text-white group-hover:block">
                  <X size={11} />
                </button>
              )}
            </div>
          ))}
          {!images.length && <button type="button" onClick={() => fileRef.current?.click()} className="col-span-4 flex h-16 items-center justify-center gap-1 rounded-lg border border-dashed border-slate-700 text-[11px] text-slate-500"><ImageIcon size={14} />上传或连接产品图</button>}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 border-t border-[#222] px-4 py-3">
        <select value={aspectRatio} onChange={(e) => update({ aspectRatio: e.target.value })} className="h-8 rounded-lg border border-slate-700 bg-slate-900 px-2 text-[11px]">
          {RATIOS.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
        <select value={resolution} onChange={(e) => update({ resolution: e.target.value })} className="h-8 rounded-lg border border-slate-700 bg-slate-900 px-2 text-[11px]">
          {RESOLUTIONS.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
        <label className="flex h-8 items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-900 text-[11px]">
          <input type="checkbox" checked={autoRun} onChange={(e) => update({ autoRun: e.target.checked })} />
          自动出图
        </label>
        <label className="col-span-3 flex h-8 items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-2 text-[11px]">
          <input type="checkbox" checked={allowText} onChange={(e) => update({ allowText: e.target.checked })} />
          允许画面文字
        </label>
      </div>

      <div className="border-t border-[#222] px-4 py-3">
        {isRunning && <div className="mb-2 flex items-center gap-1.5 text-[10px] text-pink-300"><Loader2 size={13} className="animate-spin" />{d.progress || '生成中'}</div>}
        {(error || d.error) && <div className="mb-2 flex items-start gap-1.5 text-[10px] text-red-400"><AlertCircle size={13} className="mt-0.5 shrink-0" /><span>{error || d.error}</span></div>}
        {status === 'success' && <div className="mb-2 flex items-center gap-1.5 text-[11px] text-pink-300"><CheckCircle2 size={14} />创意方案已生成 · {prompts.length} 条 prompt</div>}
        {plan && (
          <div className="relative mb-2 max-h-28 overflow-auto rounded-lg border border-slate-700 bg-slate-950 p-2 pr-7 text-[10px] leading-relaxed text-slate-300 whitespace-pre-wrap">
            {plan}
            <button type="button" onClick={() => setEditing(true)} className="absolute right-1 top-1 rounded p-0.5 text-slate-500 hover:bg-slate-800 hover:text-slate-200" title="放大编辑">
              <Maximize2 size={12} />
            </button>
          </div>
        )}
        {prompts.length > 0 && (
          <div className="mb-2 space-y-1">
            {prompts.slice(0, 4).map((item, index) => <div key={index} className="truncate rounded-md bg-pink-400/10 px-2 py-1 text-[10px] text-pink-200">{item.kind === 'video' ? '视频' : '图片'} · {item.title}</div>)}
          </div>
        )}
        <button type="button" onClick={run} disabled={isRunning} className="flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-pink-500 text-xs font-semibold text-white disabled:opacity-50">
          {isRunning ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
          生成电商创意
        </button>
      </div>
      {editing && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60" onClick={() => setEditing(false)}>
          <div className="flex h-[60vh] w-[520px] max-w-[90vw] flex-col rounded-xl border border-slate-700 bg-[#1a1b1f] shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-700 px-4 py-3">
              <span className="text-sm font-semibold text-slate-200">创意方案编辑</span>
              <button type="button" onClick={() => setEditing(false)} className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white">
                <X size={16} />
              </button>
            </div>
            <textarea
              value={plan}
              onChange={(e) => update({ outputText: e.target.value, plan: e.target.value })}
              className="flex-1 resize-none bg-transparent p-4 text-[12px] leading-relaxed text-slate-200 outline-none"
              placeholder="创意方案内容..."
            />
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
};

export default memo(EcommerceCreativeNode);
