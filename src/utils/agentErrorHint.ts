/**
 * 把智能体网关的英文报错翻译成「下一步该做什么」。
 *
 * 为什么需要这个：面板发出的 `/api/proxy/agent` 会把上游原文透回来，例如
 * `Authentication Fails, Your api key: ****9587 is invalid (request_id: 3f2a…)`。
 * 对写代码的人这行字信息量足够，但对正在赶片子的人只有「看不懂的英文」。
 * 更糟的是三类完全不同的故障（key 错、额度空、模型名不在网关里）在 UI 上长得一模一样。
 *
 * 原则：**只加解释，不改写原文**。原文里的 request_id 是找服务商工单的唯一凭据，丢掉就查不了。
 */

const RULES: Array<{ pattern: RegExp; hint: string }> = [
  {
    pattern: /authentication fail|invalid api key|api key.*invalid|incorrect api key|unauthorized|401/i,
    hint: '智能体 API Key 无效。去「设置中心 → 智能体」换成可用的 Key；注意 Base URL 与 Key 必须属于同一家服务商，混搭会报这个错。',
  },
  {
    pattern: /insufficient_user_quota|quota|额度不足|余额不足|billing/i,
    hint: '账户额度不足（Key 本身是有效的）。请在服务商后台补充余额后重试。',
  },
  {
    pattern: /no available channel|model.*not.*(exist|found)|invalid model|does not exist|不支持.*模型/i,
    hint: '当前网关里没有这个模型名。去「设置中心 → 智能体」的模型列表抄一个网关真实存在的名字，不要自己拼。',
  },
  {
    pattern: /rate limit|too many requests|429/i,
    hint: '被限流了。等几十秒再发，或换成额度更宽裕的模型。',
  },
  {
    pattern: /context length|maximum context|too many tokens|上下文/i,
    hint: '这次请求超出模型的上下文长度。剧本原文偏长时可以分段改编，或换长上下文模型。',
  },
  {
    pattern: /econnrefused|fetch failed|network error|enotfound|timeout|超时/i,
    hint: '连不上网关。检查网络代理，以及「设置中心 → 智能体」里的 Base URL 是否写错（多写/少写 `/v1` 都会 404）。',
  },
];

/**
 * 返回可追加在原始报错后面的一段提示；认不出来的错误返回空串。
 * @param message 上游或代理给的原始报错
 */
export function agentErrorHint(message: string | undefined | null): string {
  const text = String(message ?? '');
  if (!text) return '';
  for (const rule of RULES) {
    if (rule.pattern.test(text)) return `\n\n${rule.hint}`;
  }
  return '';
}
