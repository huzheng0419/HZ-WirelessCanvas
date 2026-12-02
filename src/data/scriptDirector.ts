/**
 * 导演执导
 *
 * 实机走查（2026-11-02 二次走查，修正了首次结论）：
 * - 首次判断「站点没有角色名」是**错的**。角色名放在头像按钮的 `aria-label` 上，
 *   只读 innerText 当然抓不到。二次走查拿到的 7 个名字见下。
 * - 站点真实布局是**横向角色头像条**（圆形，选中放大到 90px 并显示名字，未选中 40px + opacity 20%），
 *   选中后用大圆头像 + 「导演角色 · 名字」+ 两个药丸动作按钮呈现。
 *   首次实现的「4 列渐变卡片网格」与站点不符，已重做。
 * - 两个动作：优化镜头语言 / 一句话生成分镜，点击即生效（站点没有「确认」按钮）。
 *
 * 封面图已本地化到 public/libtv-assets/director/（来源与使用边界见该目录 README）。
 */

export interface DirectorRole {
  key: string;
  /** 站点实测名称（来自头像按钮 aria-label） */
  name: string;
  /** 站点从未选中状态过渡用的淡色（本地资产缺失时的兜底底色） */
  tint: string;
  /** 本地头像（512×512 webp） */
  coverUrl: string;
  /** 原始素材地址，便于追溯与日后替换 */
  source: string;
  /** true = 站点实测到名字 */
  verified?: boolean;
  /**
   * 角色口头禅 —— 站点在头像右上角弹的对话气泡。
   * **只有「自动」这一句是实测到的**（2026-11-03 实机走查）。
   * 其余角色切不过去（站点的小头像要悬停才出现，自动化点不到），
   * 所以这里留空、UI 上也不画气泡 —— 宁可没有，现编一句装成实测更糟。
   */
  quote?: string;
}

const dir = (n: number) => `/libtv-assets/director/director_${n}.webp`;
const src = (id: string) => `https://liblibai-online.liblib.cloud/skill/cover/${id}.png`;

export const DIRECTOR_ROLES: DirectorRole[] = [
  { key: 'director_1', name: '自动', tint: 'linear-gradient(135deg,#2b2f4a,#43364a)', coverUrl: dir(1), source: src('1789050211590'), verified: true, quote: '批量优化镜头，交给我！' },
  { key: 'director_2', name: 'TVC广告', tint: 'linear-gradient(135deg,#243040,#3a4a4a)', coverUrl: dir(2), source: src('1789051148495'), verified: true },
  { key: 'director_3', name: '悬疑短剧', tint: 'linear-gradient(135deg,#2a2320,#4a3226)', coverUrl: dir(3), source: src('1789050139354'), verified: true },
  { key: 'director_4', name: '口播带货', tint: 'linear-gradient(135deg,#3a2418,#4a3a2a)', coverUrl: dir(4), source: src('1789050935856'), verified: true },
  { key: 'director_5', name: '动画剧情', tint: 'linear-gradient(135deg,#3a2a2e,#4a3a44)', coverUrl: dir(5), source: src('1789051534113'), verified: true },
  { key: 'director_6', name: '纪录片', tint: 'linear-gradient(135deg,#1c2024,#2e3a3a)', coverUrl: dir(6), source: src('1789051465420'), verified: true },
  { key: 'director_7', name: '卡点MV', tint: 'linear-gradient(135deg,#22303a,#2e4a4a)', coverUrl: dir(7), source: src('1789050721564'), verified: true },
];

export interface DirectorAction {
  key: string;
  name: string;
  /** 站点按钮上的图标名（lucide） */
  icon: 'camera' | 'clapperboard';
  /** true = 面板上实测到的按钮文案 */
  verified?: boolean;
}

export const DIRECTOR_ACTIONS: DirectorAction[] = [
  { key: 'optimize_shots', name: '优化镜头语言', icon: 'camera', verified: true },
  { key: 'storyboard_from_line', name: '一句话生成分镜', icon: 'clapperboard', verified: true },
];

/** 站点面板的标语（实测文案，仅在角色未选中时出现） */
export const DIRECTOR_TAGLINE = '批量优化镜头，交给我！';

/** 站点显示的字段格式：「导演角色 · 卡点MV」 */
export const directorRoleLabel = (role: DirectorRole): string => `导演角色 · ${role.name}`;

export const directorSummary = (roleLabel: string, actionName: string): string =>
  `${actionName} · ${roleLabel}`;
