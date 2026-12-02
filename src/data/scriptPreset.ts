/**
 * 剧本设定器数据表
 *
 * 数据来源：2026-11-02 在 www.liblib.tv/canvas 用登录态浏览器实机走查，
 * 逐项点开六个页签抓取的真实选项。字段上限、文案、顺序均照抄站点，
 * 详见 LibTV-设定器-实机走查.md。
 *
 * key 的说明（重要，避免后人误以为全都是实测）：
 * - 已实测 key：fantasy_xianxia / strong_heroine / ancient / rebirth_revenge / group_pet
 *              + 8 个爆款预设 key
 * - 其余 key 是按站点同样的 snake_case 语义规则命名的**本地 key**，只用于本项目的状态管理，
 *   不与服务端对齐（本项目不连 LibTV 后端）。若要接真实后端，替换本文件的 key 即可。
 */

export type PresetFieldKey = 'audience' | 'characters' | 'era' | 'highlights' | 'visualStyle';

export interface PresetOption {
  key: string;
  name: string;
  /** true 表示站点实测到 key */
  verified?: boolean;
}

export interface PresetField {
  fieldKey: PresetFieldKey;
  /** 站点字段名 */
  name: string;
  /** 站点显示的「至多 N 项」；1 表示单选 */
  maxSelect: number;
  options: PresetOption[];
}

export interface GenreItem {
  key: string;
  name: string;
  verified?: boolean;
}

export interface HotPreset {
  key: string;
  name: string;
  /** 图未加载时的兜底底色 */
  tint: string;
  /**
   * 点该预设时落到的题材。
   * ⚠️ 这是按预设名做的推断映射——预设的完整设定（受众/看点/画风等）在站点上未抓取到，
   * 所以点预设只切题材，不伪造其余字段。
   *
   * 缩略图不需要单独存：站点上预设卡片复用的就是对应题材那张图（实测预设 1「玄幻修仙逆袭」
   * 与题材「玄幻修仙」指向同一个 webp 文件），所以直接用 genreIcon(genreKey) 渲染即可。
   */
  genreKey: string;
}

export interface StructureItem {
  key: string;
  name: string;
}

/** 题材 15 项（单选）—— 站点顺序 */
export const GENRES: GenreItem[] = [
  { key: 'fantasy_xianxia', name: '玄幻修仙', verified: true },
  { key: 'urban_realistic', name: '都市现实' },
  { key: 'costume_romance', name: '古装言情' },
  { key: 'suspense_mystery', name: '悬疑推理' },
  { key: 'horror_weird', name: '惊悚怪谈' },
  { key: 'crime_spy', name: '犯罪谍战' },
  { key: 'family_ethics', name: '家庭伦理' },
  { key: 'post_apocalyptic_scifi', name: '末世科幻' },
  { key: 'historical_legend', name: '历史传奇' },
  { key: 'comedy', name: '喜剧' },
  { key: 'mainstream_theme', name: '主旋律' },
  { key: 'sports_competition', name: '体育竞技' },
  { key: 'workplace_industry', name: '职场行业' },
  { key: 'heritage_ich', name: '文旅非遗' },
  { key: 'custom', name: '其他' },
];

/**
 * 题材图（`public/libtv-assets/genre/*.webp`，站点实测抓取，256×256 webp）。
 *
 * 站点 15 个题材里只抓到 14 张图，「其他」没有独立图 → 返回空串，由 UI 兜底成纯色圆。
 * 素材来源与使用边界见 `public/libtv-assets/README.md`。
 */
const GENRE_WITH_ICON = new Set([
  'fantasy_xianxia',
  'urban_realistic',
  'costume_romance',
  'suspense_mystery',
  'horror_weird',
  'crime_spy',
  'family_ethics',
  'post_apocalyptic_scifi',
  'historical_legend',
  'comedy',
  'mainstream_theme',
  'sports_competition',
  'workplace_industry',
  'heritage_ich',
]);

export const genreIcon = (key: string | null | undefined): string =>
  key && GENRE_WITH_ICON.has(key) ? `/libtv-assets/genre/${key}.webp` : '';

/** 爆款预设 Top 8 —— key 全部实测；genreKey 为推断映射 */
export const HOT_PRESETS: HotPreset[] = [
  { key: 'xianxia_rise', name: '玄幻修仙逆袭', tint: 'linear-gradient(135deg,#2b2f4a,#4a3a2a)', genreKey: 'fantasy_xianxia' },
  { key: 'workplace_growth', name: '现实职场成长', tint: 'linear-gradient(135deg,#243040,#3a3f4a)', genreKey: 'workplace_industry' },
  { key: 'apocalypse_base', name: '末世生存基建', tint: 'linear-gradient(135deg,#2a2320,#4a2a1c)', genreKey: 'post_apocalyptic_scifi' },
  { key: 'heritage_guochao', name: '非遗国潮视觉', tint: 'linear-gradient(135deg,#3a2418,#5a3a1e)', genreKey: 'heritage_ich' },
  { key: 'ancient_sweet', name: '古代女频甜宠', tint: 'linear-gradient(135deg,#3a2a2e,#5a3a44)', genreKey: 'costume_romance' },
  { key: 'rule_horror', name: '规则怪谈悬疑', tint: 'linear-gradient(135deg,#1c2024,#2e3a3a)', genreKey: 'horror_weird' },
  { key: 'rebirth_revenge_drama', name: '重生复仇爽剧', tint: 'linear-gradient(135deg,#33201e,#5a2a24)', genreKey: 'urban_realistic' },
  { key: 'sect_darling_daily', name: '仙门团宠日常', tint: 'linear-gradient(135deg,#22303a,#2e4a4a)', genreKey: 'fantasy_xianxia' },
];

/** 六个字段 —— 上限与选项全部实测 */
export const PRESET_FIELDS: PresetField[] = [
  {
    fieldKey: 'audience',
    name: '目标受众',
    maxSelect: 2,
    options: [
      { key: 'male_oriented', name: '男频' },
      { key: 'female_oriented', name: '女频' },
      { key: 'general', name: '泛人群' },
      { key: 'overseas', name: '出海' },
      { key: 'senior', name: '银发' },
      { key: 'custom', name: '其他' },
    ],
  },
  {
    fieldKey: 'characters',
    name: '角色设定',
    maxSelect: 5,
    options: [
      { key: 'underdog', name: '小人物' },
      { key: 'office_worker', name: '打工人' },
      { key: 'strong_heroine', name: '女强', verified: true },
      { key: 'imperfect_growth', name: '不完美成长型' },
      { key: 'professional', name: '专业型' },
      { key: 'genius', name: '天才' },
      { key: 'dual_strong', name: '双强' },
      { key: 'scheming', name: '腹黑' },
      { key: 'black_lotus', name: '黑莲花' },
      { key: 'loyal_dog', name: '忠犬' },
      { key: 'yandere', name: '病娇' },
      { key: 'lucky_baby', name: '福宝' },
      { key: 'eldest_daughter', name: '大小姐' },
      { key: 'young_master', name: '少爷' },
      { key: 'prince', name: '王爷' },
      { key: 'princess_consort', name: '王妃' },
      { key: 'emperor', name: '皇帝' },
      { key: 'general', name: '将军' },
      { key: 'cultivator', name: '修士' },
      { key: 'dragon_king', name: '龙王' },
      { key: 'healer', name: '医者' },
      { key: 'lawyer', name: '律师' },
      { key: 'detective', name: '警探' },
      { key: 'teacher', name: '教师' },
      { key: 'model', name: '模特' },
      { key: 'custom', name: '其他' },
    ],
  },
  {
    fieldKey: 'era',
    name: '时代背景',
    maxSelect: 2,
    options: [
      { key: 'ancient', name: '古代', verified: true },
      { key: 'modern', name: '现代' },
      { key: 'fantasy_world', name: '架空' },
      { key: 'apocalypse', name: '末世' },
      { key: 'republic', name: '民国' },
      { key: 'retro_8090', name: '年代（80–90s）' },
      { key: 'near_future', name: '近未来' },
      { key: 'parallel_world', name: '平行世界' },
      { key: 'time_travel', name: '多时空穿越' },
      { key: 'custom', name: '其他' },
    ],
  },
  {
    fieldKey: 'highlights',
    name: '核心看点',
    maxSelect: 3,
    options: [
      { key: 'artifact_cheat', name: '器物金手指' },
      { key: 'collection_upgrade', name: '收集升级' },
      { key: 'base_building', name: '基建生存' },
      { key: 'professional_crush', name: '专业碾压' },
      { key: 'hidden_identity_boss', name: '马甲大佬' },
      { key: 'marriage_first', name: '先婚后爱' },
      { key: 'rebirth_revenge', name: '重生复仇', verified: true },
      { key: 'group_pet', name: '团宠被爱', verified: true },
      { key: 'ip_derivative', name: 'IP二创' },
      { key: 'mutual_salvation', name: '双向救赎' },
      { key: 'isekai_travel', name: '穿越异世' },
      { key: 'pretend_weak', name: '扮猪吃虎' },
      { key: 'industry_detail', name: '亲历行业细节' },
      { key: 'real_growth', name: '真实成长' },
      { key: 'rule_taboo', name: '规则禁忌' },
      { key: 'unit_mystery', name: '单元解谜' },
      { key: 'culture_reuse', name: '文化元素新用' },
      { key: 'style_mashup', name: '风格混搭' },
      { key: 'visual_spectacle', name: '视觉奇观' },
      { key: 'hidden_identity', name: '隐藏身份' },
      { key: 'real_fake_daughter', name: '真假千金' },
      { key: 'contract_marriage', name: '契约婚姻' },
      { key: 'cute_baby', name: '萌宝助攻' },
      { key: 'son_in_law', name: '赘婿逆袭' },
      { key: 'system', name: '系统傍身' },
      { key: 'bickering_couple', name: '欢喜冤家' },
      { key: 'ordinary_plight', name: '普通人的处境' },
      { key: 'era_portrait', name: '群像时代切片' },
      { key: 'older_woman_younger_man', name: '姐弟恋' },
      { key: 'book_transmigration', name: '穿书' },
      { key: 'time_loop', name: '时间循环' },
    ],
  },
  {
    fieldKey: 'visualStyle',
    // 站点唯一的单选字段，面板顶部多一个「自定义」入口
    name: '画风',
    maxSelect: 1,
    options: [
      { key: 'cold_palace', name: '冷峻宫廷权谋' },
      { key: 'domestic_suspense', name: '国产冷调悬疑' },
      { key: 'urban_realism', name: '都市写实' },
      { key: 'soft_costume_romance', name: '柔光古装言情' },
      { key: 'japanese_youth_film', name: '日系青春胶片' },
      { key: 'realistic_wuxia', name: '写实江湖武侠' },
      { key: 'studio_commercial', name: '高调棚拍广告' },
      { key: 'classic_hollywood', name: '经典好莱坞' },
      { key: 'cyberpunk_scifi', name: '赛博科幻' },
      { key: 'cold_arthouse', name: '冷感文艺' },
      { key: 'dark_horror', name: '暗黑恐怖' },
      { key: 'cg_fantasy_3d', name: '3D 奇幻动画' },
      { key: 'industrial', name: '工业质感' },
      { key: 'retro_hongkong', name: '怀旧港片' },
      { key: 'aesthetic_guofeng_3d', name: '唯美国风 3D' },
      { key: 'cel_shaded_anime', name: '三渲二动漫' },
      { key: 'hyperreal_3d', name: '超写实 3D' },
      { key: 'dark_fantasy_cg', name: '暗调奇幻 CG' },
      { key: 'oriental_fantasy_3d', name: '东方玄幻 3D' },
      { key: 'classic_domestic_art', name: '经典国产美术' },
      { key: 'guofeng_mural', name: '国风壁画' },
    ],
  },
];

/** 剧本结构 8 种（单选） */
export const STRUCTURES: StructureItem[] = [
  { key: 'three_act', name: '三幕式' },
  { key: 'five_act', name: '五幕式' },
  { key: 'hero_journey', name: '英雄旅程' },
  { key: 'parallel', name: '平行结构' },
  { key: 'cross', name: '交叉结构' },
  { key: 'nonlinear', name: '非线性结构' },
  { key: 'circular', name: '环形结构' },
  { key: 'episodic', name: '单元结构' },
];

export const EPISODE_DEFAULT = 20;
export const EPISODE_MIN = 1;
export const EPISODE_MAX = 100;

/** 确认后回填到输入区的那句固定文案（站点原文） */
export const PRESET_PROMPT_TEXT = '基于我的设定，帮我写个剧本';

/** 设定选择状态 */
export type PresetSelections = Partial<Record<PresetFieldKey, string[]>>;

export interface PresetSettingRow {
  field_key: PresetFieldKey;
  option_key_list: string[];
}

export interface ScriptPresetDraft {
  genreKey: string | null;
  fusionGenreKey: string | null;
  episodeCount: number;
  structureKey: string | null;
  selections: PresetSelections;
}

/** 初始草稿：站点打开时就默认选中第一个题材（实测确认时摘要直接是「玄幻修仙 · 20 集」） */
export const emptyDraft = (): ScriptPresetDraft => ({
  genreKey: GENRES[0]?.key ?? null,
  fusionGenreKey: null,
  episodeCount: EPISODE_DEFAULT,
  structureKey: null,
  selections: {},
});

export const genreName = (key: string | null): string =>
  GENRES.find((g) => g.key === key)?.name ?? '';

export const fieldByKey = (key: PresetFieldKey): PresetField | undefined =>
  PRESET_FIELDS.find((f) => f.fieldKey === key);

export const optionName = (fieldKey: PresetFieldKey, optionKey: string): string =>
  fieldByKey(fieldKey)?.options.find((o) => o.key === optionKey)?.name ?? optionKey;

/**
 * 摘要行：站点未融合时只取「题材 · 集数」（实测）。
 *
 * 融合题材是本地补的一条：站点没采到「融合后摘要长什么样」，但如果摘要里只有主题材，
 * 用户确认后回填的 chip 看起来就像融合没生效 —— 所以有融合时写成「题材A×题材B · N 集」。
 */
export const buildSummaryLabel = (draft: ScriptPresetDraft): string => {
  const name = genreName(draft.genreKey);
  if (!name) return '';
  const fusion = genreName(draft.fusionGenreKey);
  // 站点实测：融合后 chip 原文是「玄幻修仙 + 悬疑推理 · 20 集」——
  // 两个题材之间是「空格 + 空格」，不是 ×。别自作主张改成 ×。
  const head = fusion && draft.fusionGenreKey !== draft.genreKey ? `${name} + ${fusion}` : name;
  return `${head} · ${draft.episodeCount} 集`;
};

/**
 * 转成站点同构的 setting_list：**只包含已选字段**，空字段不进数组。
 * 实测依据：未选任何项时服务端收到的是 []。
 */
export const toSettingList = (selections: PresetSelections): PresetSettingRow[] =>
  PRESET_FIELDS.reduce<PresetSettingRow[]>((acc, field) => {
    const picked = selections[field.fieldKey] ?? [];
    if (picked.length > 0) acc.push({ field_key: field.fieldKey, option_key_list: [...picked] });
    return acc;
  }, []);

/** 上限截断：超出的丢掉，站点同行为 */
export const toggleOption = (
  current: string[] | undefined,
  optionKey: string,
  maxSelect: number,
): string[] => {
  const list = current ?? [];
  if (list.includes(optionKey)) return list.filter((k) => k !== optionKey);
  if (maxSelect === 1) return [optionKey];
  if (list.length >= maxSelect) return [...list.slice(1), optionKey];
  return [...list, optionKey];
};
