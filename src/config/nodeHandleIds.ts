/**
 * nodeHandleIds —— 各节点类型的 Handle id 声明。
 *
 * 为什么需要它：
 *   @xyflow/react 在渲染边时，会用边对象上的 `sourceHandle` / `targetHandle`
 *   去节点的 `handleBounds` 里精确查找同名 Handle；只有 `null`（空 id）才会退化
 *   到“取第一个 Handle”。
 *
 *   大多数节点（image / video / seedance / text / llm ...）只暴露一个 source /
 *   target Handle 且不带 id，此时边里存的 sourceHandle/targetHandle 也是 null，
 *   两者天然匹配。
 *
 *   但少数节点定义了带 id 的 Handle，例如：
 *     - image-v4 的 source Handle id="image"（还有 target "text" / "image"）
 *     - frame-pair 的 source "first" / "last"
 *     - audio 的 source "audio-0" / "audio-1"
 *     - image-compare 的 target "a" / "b"
 *     - rh-angle-ctrl / rh-angle-ctrl-v2 的 "image"
 *     - ecommerce-creative 的 "image" / "text"
 *     - director-stage-v4 的 source "image" / "text" / "metadata"
 *
 *   当画布较大、缩放到「轻量紧凑模式」（CompactCanvasNode）时，紧凑节点只渲染
 *   一个不带 id 的 source/target Handle，于是上面这些“带 id 的边”就再也找不到
 *   对应 Handle，边不会被绘制 —— 表现就是“节点之间的连线看不见”。
 *
 *   因此紧凑节点渲染 Handle 时必须沿用真实节点定义的 Handle id，否则连线消失。
 *   下表补齐这些带 id 的节点；未登记的节点按单 Handle（id=null）处理。
 */

export interface NodeHandleIdSpec {
  /** 该节点类型的 target(source → 流入) Handle id 顺序表 */
  inputs?: Array<string | null>;
  /** 该节点类型的 source(流出) Handle id 顺序表 */
  outputs?: Array<string | null>;
}

export const NODE_HANDLE_IDS: Record<string, NodeHandleIdSpec> = {
  // 注意：image-v4 的输出(source)句柄刻意定义为 null（即不登记 id）。
  // React Flow 在懒加载/Suspense 阶段会先以 Placeholder 测量句柄，导致 “image” 这个
  // source handle id 解析不到（error008），sourceHandle="image" 的连线不会绘制。
  // 把输出登记为 null 后，normalizeEdgeHandles 会把旧的 "image" 边回退成 null，
  // 从而走「取第一个 source 句柄」路径，连线稳定可见。输入的 "text"/"image" 仍保留 id。
  'image-v4': { inputs: ['text', 'image'], outputs: [null] },
  'rh-angle-ctrl': { inputs: ['image'], outputs: ['image'] },
  'rh-angle-ctrl-v2': { inputs: ['image'], outputs: ['image'] },
  'ecommerce-creative': { inputs: ['image', 'text'], outputs: ['text'] },
  audio: { outputs: ['audio-0', 'audio-1'] },
  'frame-pair': { outputs: ['first', 'last'] },
  'image-compare': { inputs: ['a', 'b'] },
  'director-stage-v4': { inputs: ['image'], outputs: ['image', 'text', 'metadata'] },
  'video-remove-subtitles': { inputs: ['video'], outputs: ['video'] },
  'video-remove-watermark': { inputs: ['video'], outputs: ['video'] },
  'video-edit': { inputs: ['video', 'text'], outputs: ['video'] },
};

/** 取节点类型的 target(input) Handle id 列表；无登记时退化为 [null]。 */
export function getNodeInputHandleIds(type: string | null | undefined): Array<string | null> {
  const spec = NODE_HANDLE_IDS[type ?? ''];
  if (spec?.inputs && spec.inputs.length > 0) return spec.inputs;
  return [null];
}

/** 取节点类型的 source(output) Handle id 列表；无登记时退化为 [null]。 */
export function getNodeOutputHandleIds(type: string | null | undefined): Array<string | null> {
  const spec = NODE_HANDLE_IDS[type ?? ''];
  if (spec?.outputs && spec.outputs.length > 0) return spec.outputs;
  return [null];
}
