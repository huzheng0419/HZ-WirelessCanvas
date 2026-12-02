export const PLACEHOLDER_NODE_LABELS = new Set(['[text]', 'text']);

export const NODE_LABEL_REPAIRS: Record<string, string> = {
  text: '文本',
  'text-v2': '文本节点V2',
  image: '图片',
  'image-v4': '图像生成',
  'rh-angle-ctrl': '图像角度控制',
  'rh-angle-ctrl-v2': '角度控制V2',
  'ecommerce-creative': '电商创意',
  'video-remove-subtitles': '去字幕(VTR)',
  'video-remove-watermark': '去水印(VWR)',
  edit: '编辑',
  seedance: 'SD2.0',
  'seedance-2-5': 'SD2.5',
  'cd-video': 'CD视频',
  'video-gen': '视频生成',
  cinematic: '电影感',
  'video-motion': '视频运镜',
  'pose-master': '姿势大师',
  'aggregate-parser': '聚合解析',
  'text-split': '文本分割',
  'multi-angle-visual': '可视化多角度',
  'multi-angle-3d': '多角度 3D',
  'panorama-720': '720 全景',
  'penguin-portrait': '企鹅肖像',
  audio: '音频',
  llm: 'LLM',
  'llm-director': '导演分镜',
  'llm-script-breakdown': '一键拆解剧本',
  'seedance-script-director-agent': '一键拆解剧本',
  'llm-storyboard-review': '分镜审核',
  'llm-character-extract': '提取人设',
  'llm-scene-extract': '提取场景',
  'llm-prop-extract': '提取道具',
  upload: '上传素材',
  'material-set': '素材集',
  'rh-tools': 'RH超市',
  'rh-toolbox': 'RH工具箱',
  loop: '循环器',
  'pick-from-set': '从合集获取',
  'image-compare': '图像对比',
  'panorama-3d': '3D全景',
  'director-stage-v2': '导演台V2',
  'director-stage-v4': '导演台V4',
  'frame-pair': '首尾帧获取',
  'remove-ai-watermark': '去AI水印',
  output: '输出素材',
};

export function isPlaceholderNodeLabel(value: unknown): boolean {
  return typeof value === 'string' && PLACEHOLDER_NODE_LABELS.has(value.trim());
}

export function repairPlaceholderNodeData(type: string | undefined, data: Record<string, any>): Record<string, any> {
  if (!isPlaceholderNodeLabel(data.label)) return data;

  const repairedLabel = NODE_LABEL_REPAIRS[String(type || '')] || '';
  if (repairedLabel) return { ...data, label: repairedLabel };

  const { label: _label, ...rest } = data;
  return rest;
}
