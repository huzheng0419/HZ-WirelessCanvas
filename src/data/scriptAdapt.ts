/**
 * 剧本改编：指令模板与方向词
 *
 * 全部来自实机采集（2026-11-02 二次走查），不是推断：
 *   1. 面板进入改编态后，欢迎区显示 4 条指令行，标题取自 `button[title]`；
 *   2. 点其中任意一条，编辑器被灌入富文本模板（三个 node-chatInlineTag + 两段文本）：
 *        [上传剧本] 往 [方向词] 方向改编，一共 [100 集]
 *   3. 方向词的取值**不等于**指令行标题：例如「浓缩剧本」灌进去是「剧本浓缩」。
 *
 * 走查结论：站点的改编**没有方向选择器、没有集数控件、没有确认按钮**。
 * 点指令行即生效，方向/集数是模板里可整体删除的 inline tag。
 * 所以这里只保留「指令标题 → 方向词」的映射 + 模板生成，不再提供挑选 UI。
 *
 * 与站点的有意偏离（不假装对齐）：
 *   - 站点模板首位的「上传剧本」是可点开文件选择器的 tag；
 *     本项目输入区是 textarea，没有文件槽位，因此模板省略该槽位。
 *     TODO(upload): 接入剧本文件上传后再补回，见 docs/script-copilot.md 第 6 节。
 *   - 站点的方向和集数是富文本节点，可点击/可拖拽；本项目是纯文本，只能整体改写。
 */

export interface AdaptDirection {
  key: string;
  /** 欢迎区指令行的标题（实机采集自 button[title]） */
  action: string;
  /** 灌入模板里的方向词（实机采集自 inline tag 文本） */
  name: string;
  /** 指令行左侧图标 */
  icon: 'wand' | 'collapse' | 'expand' | 'hook';
}

export const ADAPT_DIRECTIONS: AdaptDirection[] = [
  { key: 'plot_conflict', action: '强化剧本里情节冲突', name: '强化冲突', icon: 'wand' },
  { key: 'condense', action: '浓缩剧本', name: '剧本浓缩', icon: 'collapse' },
  { key: 'story_expand', action: '基于我的设定扩写剧本', name: '故事扩写', icon: 'expand' },
  { key: 'hook', action: '强化剧本里每集开头钩子', name: '强化钩子', icon: 'hook' },
];

/** 站点模板里的默认集数（实机采集：每条指令行都灌 100 集） */
export const ADAPT_EPISODE_DEFAULT = 100;

/** 改编态输入框的占位（实机采集自编辑器 aria-label） */
export const ADAPT_PLACEHOLDER = '输入你的改编想法...';

/** 改编态欢迎区标题（实机采集） */
export const ADAPT_WELCOME_TITLE = '让 TV Director 辅助你改编剧本';

/**
 * 生成插入输入区的模板文本。
 * 站点原文：`上传剧本 往 强化冲突 方向改编，一共 100 集`
 * 这里省略「上传剧本」槽位——纯文本里没有上传按钮，留着反而是假的。
 */
export const buildAdaptText = (directionName: string, episodes = ADAPT_EPISODE_DEFAULT): string =>
  `往 ${directionName} 方向改编，一共 ${episodes} 集`;

/** chip 上显示的摘要 */
export const adaptSummary = (directionName: string): string => `剧本改编 · ${directionName}`;
