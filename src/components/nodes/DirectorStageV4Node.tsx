import { memo, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Box, Camera, Clapperboard, ExternalLink, Image as ImageIcon } from 'lucide-react';
import { uploadDataUrl } from '../../services/imageOps';
import { useUpdateNodeData } from './useUpdateNodeData';
import { useUpstreamMaterials } from './useUpstreamMaterials';
import { DirectorStageV4Workspace } from '../../features/directorStageV4/DirectorStageV4Workspace';
import { buildPrompt, createDefaultProject, normalizeProject } from '../../features/directorStageV4/project';
import type { DirectorStageOutput, DirectorStageProject } from '../../features/directorStageV4/types';

const handleStyle = { width: 12, height: 12, border: '2px solid #082f49', background: '#22d3ee' };

function DirectorStageV4Node(props: NodeProps) {
  const id = String(props.id);
  const data = props.data as any;
  const update = useUpdateNodeData(id);
  const upstream = useUpstreamMaterials(id);
  const [open, setOpen] = useState(false);
  const project = useMemo(() => normalizeProject(data?.directorStageV4Project ?? createDefaultProject()), [data?.directorStageV4Project]);
  const shot = project.cameraShots.find((item) => item.id === project.activeCameraShotId) ?? project.cameraShots[0];
  const connectedImages = useMemo(() => {
    const values = [data?.imageUrl, ...(Array.isArray(data?.imageUrls) ? data.imageUrls : []), ...(Array.isArray(data?.urls) ? data.urls : []), ...upstream.images.map((item) => item.url)];
    return [...new Set(values.filter((value): value is string => typeof value === 'string' && value.trim().length > 0))];
  }, [data?.imageUrl, data?.imageUrls, data?.urls, upstream.images]);
  const isElectron = typeof navigator !== 'undefined' && navigator.userAgent.includes('Electron');

  const handleProjectChange = (next: DirectorStageProject) => {
    update({
      directorStageV4Project: next,
      directorStageV4Status: '已保存',
      directorStageV4Prompt: buildPrompt(next),
      prompt: buildPrompt(next),
      outputText: buildPrompt(next),
      text: buildPrompt(next),
    });
  };

  const handleOutput = async (output: DirectorStageOutput) => {
    const imageUrl = output.imageUrl.startsWith('data:')
      ? await uploadDataUrl(output.imageUrl, 'director-stage-v4')
      : output.imageUrl;
    update({
      directorStageV4Project: output.project,
      directorStageV4Snapshot: { imageUrl, promptText: output.promptText, capturedAt: Date.now() },
      directorStageV4Prompt: output.promptText,
      directorStageV4Status: '截图已保存',
      imageUrl,
      imageUrls: [imageUrl],
      urls: [imageUrl],
      prompt: output.promptText,
      outputText: output.promptText,
      text: output.promptText,
      status: 'success',
    });
  };

  useEffect(() => {
    const api = window.t8pc?.directorStageV4;
    if (!api) return;
    return api.onPatch((payload) => {
      if (payload?.nodeId !== id || !payload?.nodePatch) return;
      update(payload.nodePatch);
    });
  }, [id, update]);

  const openWorkspace = async () => {
    const desktop = window.t8pc?.directorStageV4;
    if (!isElectron || !desktop) { setOpen(true); return; }
    await desktop.open({ nodeId: id, project, connectedImages });
  };

  return <>
    <div className="w-[360px] overflow-hidden rounded-xl border border-cyan-300/20 bg-[#15181c] text-white shadow-2xl shadow-black/30" data-node-kind="director-stage-v4">
      <Handle type="target" position={Position.Left} id="image" style={handleStyle} />
      <div className="flex items-center gap-3 border-b border-white/8 px-4 py-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-cyan-400/12 text-cyan-300"><Clapperboard size={19} /></div>
        <div className="min-w-0 flex-1"><div className="text-sm font-semibold">导演台V4</div><div className="mt-0.5 text-[11px] text-white/42">专业 3D 调度与镜头设计</div></div>
      </div>
      <div className="grid grid-cols-3 gap-2 p-3">
        <div className="rounded-lg border border-white/8 bg-black/16 p-2"><Box size={14} className="mb-1 text-cyan-300" /><div className="text-sm font-semibold">{project.entities.length}</div><div className="text-[10px] text-white/38">场景对象</div></div>
        <div className="rounded-lg border border-white/8 bg-black/16 p-2"><Camera size={14} className="mb-1 text-cyan-300" /><div className="text-sm font-semibold">{project.cameraShots.length}</div><div className="text-[10px] text-white/38">镜头</div></div>
        <div className="rounded-lg border border-white/8 bg-black/16 p-2"><ImageIcon size={14} className="mb-1 text-cyan-300" /><div className="truncate text-xs font-semibold">{shot?.name ?? '自由视角'}</div><div className="text-[10px] text-white/38">当前机位</div></div>
      </div>
      {data?.directorStageV4Snapshot?.imageUrl ? <img src={data.directorStageV4Snapshot.imageUrl} className="mx-3 h-32 w-[calc(100%-24px)] rounded-lg border border-white/8 object-cover" /> : null}
      <div className="flex items-center gap-2 p-3">
        <button className="nodrag nopan flex h-9 flex-1 items-center justify-center gap-2 rounded-lg bg-cyan-400/14 text-xs font-semibold text-cyan-100 transition hover:bg-cyan-400/22" onClick={() => void openWorkspace()}><ExternalLink size={14} />打开导演台</button>
        <span className="text-[10px] text-white/35">{data?.directorStageV4Status || '就绪'}</span>
      </div>
      <Handle type="source" position={Position.Right} id="image" style={{ ...handleStyle, top: '42%' }} />
      <Handle type="source" position={Position.Right} id="text" style={{ ...handleStyle, top: '62%', background: '#a78bfa' }} />
      <Handle type="source" position={Position.Right} id="metadata" style={{ ...handleStyle, top: '82%', background: '#fbbf24' }} />
    </div>
    {open ? createPortal(<DirectorStageV4Workspace
      initialProject={project}
      connectedImages={connectedImages}
      onChange={handleProjectChange}
      onOutput={handleOutput}
      onClose={() => setOpen(false)}
      onRequestDetach={isElectron && window.t8pc?.directorStageV4 ? () => void window.t8pc!.directorStageV4!.open({ nodeId: id, project, connectedImages }).then(() => setOpen(false)) : undefined}
    />, document.body) : null}
  </>;
}

export default memo(DirectorStageV4Node);
export { DirectorStageV4Node };
