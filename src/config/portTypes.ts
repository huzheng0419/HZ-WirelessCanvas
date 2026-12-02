import type { Node } from '@xyflow/react';

export type PortType = 'text' | 'image' | 'video' | 'audio' | 'metadata' | 'config' | 'any';

export const PORT_COLOR: Record<PortType, string> = {
  text: '#7dd3fc',
  image: '#fcd34d',
  video: '#fda4af',
  audio: '#c4b5fd',
  metadata: '#67e8f9',
  config: '#a5b4fc',
  any: '#cbd5e1',
};

export const PORT_LABEL: Record<PortType, string> = {
  text: '文本',
  image: '图像',
  video: '视频',
  audio: '音频',
  metadata: '元数据',
  config: '配置',
  any: '任意',
};

type PortSpec = {
  inputs: PortType[];
  outputs: PortType[];
};

export const NODE_PORTS: Record<string, PortSpec> = {
  text: { inputs: ['text', 'image', 'video', 'audio'], outputs: ['text'] },
  'text-v2': { inputs: ['text', 'image', 'video', 'audio'], outputs: ['text'] },
  image: { inputs: ['text', 'image'], outputs: ['image'] },
  'image-v4': { inputs: ['text', 'image'], outputs: ['image'] },
  'rh-angle-ctrl': { inputs: ['image'], outputs: ['image'] },
  'rh-angle-ctrl-v2': { inputs: ['image'], outputs: ['image'] },
  'ecommerce-creative': { inputs: ['text', 'image'], outputs: ['text'] },
  video: { inputs: ['text', 'image', 'video', 'audio'], outputs: ['video'] },
  seedance: { inputs: ['text', 'image', 'video', 'audio'], outputs: ['video'] },
'seedance-2-5': { inputs: ['text', 'image', 'video', 'audio'], outputs: ['video'] },
'cd-video': { inputs: ['text', 'image', 'video', 'audio'], outputs: ['video'] },
  'video-gen': { inputs: ['text', 'image', 'video', 'audio'], outputs: ['video'] },
  audio: { inputs: ['text', 'audio'], outputs: ['audio'] },
  llm: { inputs: ['text', 'image', 'video'], outputs: ['text'] },
  'llm-script-breakdown': { inputs: ['text'], outputs: ['text'] },
  'llm-director': { inputs: ['text', 'image', 'video'], outputs: ['text'] },
  'seedance-script-director-agent': { inputs: ['text'], outputs: ['text'] },
  'llm-storyboard-review': { inputs: ['text'], outputs: ['text'] },
  'llm-character-extract': { inputs: ['text'], outputs: ['text'] },
  'llm-scene-extract': { inputs: ['text'], outputs: ['text'] },
  'llm-prop-extract': { inputs: ['text'], outputs: ['text'] },
  runninghub: { inputs: ['text', 'image', 'video', 'audio', 'config'], outputs: ['image', 'video'] },
  'runninghub-wallet': { inputs: ['text', 'image', 'video', 'audio', 'config'], outputs: ['image', 'video'] },
  'rh-config': { inputs: ['text', 'image', 'video', 'audio'], outputs: ['config'] },
  'rh-tools': { inputs: ['text', 'image', 'video', 'audio'], outputs: ['image', 'video', 'audio'] },
  'rh-toolbox': { inputs: ['text', 'image', 'video', 'audio'], outputs: ['text', 'image', 'video', 'audio'] },
  'multi-angle-3d': { inputs: ['text', 'image'], outputs: ['image'] },
  'panorama-720': { inputs: ['text'], outputs: ['image'] },
  'penguin-portrait': { inputs: ['text', 'image', 'metadata'], outputs: ['image'] },
  'portrait-metadata': { inputs: ['image'], outputs: ['metadata'] },
  'storyboard-grid': { inputs: ['image'], outputs: ['image'] },
  'drawing-board': { inputs: ['image'], outputs: ['image'] },
  browser: { inputs: [], outputs: ['text', 'image'] },
  'image-compare': { inputs: ['image'], outputs: ['image'] },
  'frame-extractor': { inputs: ['video'], outputs: ['image'] },
  'frame-pair': { inputs: ['video'], outputs: ['image'] },
  'video-remove-subtitles': { inputs: ['video'], outputs: ['video'] },
  'video-remove-watermark': { inputs: ['video'], outputs: ['video'] },
  loop: { inputs: ['text', 'image', 'video', 'audio'], outputs: ['text', 'image', 'video', 'audio'] },
  'pick-from-set': { inputs: ['text', 'image', 'video', 'audio'], outputs: ['text', 'image', 'video', 'audio'] },
  'text-split': { inputs: ['text'], outputs: ['text'] },
  resize: { inputs: ['image'], outputs: ['image'] },
  combine: { inputs: ['image'], outputs: ['image'] },
  'remove-bg': { inputs: ['image'], outputs: ['image'] },
  upscale: { inputs: ['image'], outputs: ['image'] },
  'grid-crop': { inputs: ['image'], outputs: ['image'] },
  'grid-editor': { inputs: ['image'], outputs: ['image'] },
  edit: { inputs: ['text', 'image'], outputs: ['image'] },
  idea: { inputs: [], outputs: ['text'] },
  bp: { inputs: ['text'], outputs: ['text'] },
  relay: { inputs: ['any'], outputs: ['any'] },
  'remove-ai-watermark': { inputs: ['image', 'video', 'audio'], outputs: ['image', 'video', 'audio', 'text', 'metadata'] },
  'video-output': { inputs: ['video'], outputs: [] },
  'video-edit': { inputs: ['video', 'text'], outputs: ['video'] },
  cinematic: { inputs: [], outputs: ['text'] },
  'video-motion': { inputs: [], outputs: ['text'] },
  'multi-angle-visual': { inputs: ['image'], outputs: ['text'] },
  'pose-master': { inputs: ['text', 'image', 'metadata'], outputs: ['image', 'text', 'metadata'] },
  'aggregate-parser': { inputs: ['text'], outputs: ['text', 'image', 'video', 'audio'] },
  'panorama-3d': { inputs: ['image'], outputs: ['image'] },
  'director-stage-v2': { inputs: ['image'], outputs: ['image'] },
  'director-stage-v4': { inputs: ['image'], outputs: ['image'] },
  upload: { inputs: [], outputs: [] },
  'material-set': { inputs: ['text', 'image', 'video', 'audio'], outputs: ['text', 'image', 'video', 'audio'] },
  output: { inputs: ['text', 'image', 'video', 'audio', 'any'], outputs: ['any'] },
  groupBox: { inputs: [], outputs: ['any'] },
};

export function getNodeInputs(node: Node | null | undefined): PortType[] {
  if (!node?.type) return [];
  return NODE_PORTS[node.type]?.inputs ?? [];
}

export function getNodeOutputs(node: Node | null | undefined): PortType[] {
  if (!node?.type) return [];
  if (node.type === 'upload') {
    const uploadType = (node.data as any)?.uploadType;
    return uploadType === 'image' ? ['image'] : uploadType === 'video' ? ['video'] : uploadType === 'audio' ? ['audio'] : [];
  }
  if (node.type === 'material-set') {
    const kind = (node.data as any)?.materialSetKind;
    const items = (node.data as any)?.materialSetItems;
    if (!Array.isArray(items) || items.length === 0) return [];
    return kind === 'text' ? ['text'] : kind === 'image' ? ['image'] : kind === 'video' ? ['video'] : kind === 'audio' ? ['audio'] : [];
  }
  return NODE_PORTS[node.type]?.outputs ?? [];
}

export function arePortsCompatible(outputs: PortType[], inputs: PortType[]): boolean {
  if (outputs.length === 0 || inputs.length === 0) return false;
  if (outputs.includes('any') || inputs.includes('any')) return true;
  return outputs.some((output) => inputs.includes(output));
}

export function isConnectionValid(source: Node | null | undefined, target: Node | null | undefined): boolean {
  if (!source || !target || source.id === target.id) return false;
  if (source.type === 'loop' && target.type === 'output') return false;
  return arePortsCompatible(getNodeOutputs(source), getNodeInputs(target));
}
