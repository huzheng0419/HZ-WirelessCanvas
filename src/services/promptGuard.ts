/**
 * 提示词防回滚基线（prompt guard）
 *
 * 背景：画布前端持有整份节点快照，任务状态一变（提交、进度、完成）就会把整份画布写回磁盘。
 * 若这段时间里有外部写入（MCP 批处理接口改 prompt / promptMentions），前端内存里的旧文本
 * 会连同 status 一起把新文本覆盖掉，表现为“刚修好的提示词又回滚了”。
 *
 * 做法：前端记录“上一次与服务端对齐时”每个节点的 prompt 指纹。
 * 保存前，指纹仍等于基线的节点 = 用户没动过这段正文，此时以服务端磁盘上的正文为准；
 * 指纹变了 = 用户在画布上改过，按用户的版本写。
 */

const baselineByCanvas = new Map<string, Map<string, string>>();

/** FNV-1a 32 位 + 长度，够用来区分两段正文，且对 5000 字的提示词也很快 */
export function hashPromptText(text: unknown): string {
  if (typeof text !== 'string' || text.length === 0) return '';
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${(hash >>> 0).toString(36)}:${text.length}`;
}

/** 画布载入完成或保存成功后调用：把当前正文当作“与服务端一致”的基线 */
export function rememberPromptBaseline(canvasId: string | null | undefined, nodes: unknown) {
  if (!canvasId || !Array.isArray(nodes)) return;
  const next = new Map<string, string>();
  for (const node of nodes as any[]) {
    const id = node?.id;
    if (typeof id !== 'string') continue;
    const prompt = node?.data?.prompt;
    if (typeof prompt !== 'string' || prompt.length === 0) continue;
    next.set(id, hashPromptText(prompt));
  }
  if (next.size === 0) {
    baselineByCanvas.delete(canvasId);
    return;
  }
  baselineByCanvas.set(canvasId, next);
}

/** 保存前读取当前画布的基线指纹，没有基线则返回空对象（不做任何干预） */
export function buildPromptGuard(canvasId: string | null | undefined): Record<string, string> {
  if (!canvasId) return {};
  const baseline = baselineByCanvas.get(canvasId);
  if (!baseline || baseline.size === 0) return {};
  const guard: Record<string, string> = {};
  for (const [nodeId, fingerprint] of baseline) guard[nodeId] = fingerprint;
  return guard;
}

export function forgetPromptBaseline(canvasId: string | null | undefined) {
  if (!canvasId) return;
  baselineByCanvas.delete(canvasId);
}
