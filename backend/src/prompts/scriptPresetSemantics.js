/**
 * 剧本 Copilot —— key 语义表（后端权威副本）
 *
 * ⚠️ 与前端 `src/data/scriptPreset.ts` / `scriptAdapt.ts` / `scriptDirector.ts` 是**同一份 key 空间**。
 *    前端负责 UI 呈现（渐变、封面、上限），后端负责把 key 翻译成给模型看的语义。
 *    两份表存在漂移风险，因此：
 *      1. 后端对未知 key 会在响应的 `unknown_keys` 里显式报告，不静默吞掉；
 *      2. `tests/scriptPresetSemantics.test.ts` 会交叉校验两边 key 完全一致，漂移即测试失败。
 *
 * key 来源（避免后人误以为全是实测）：
 * - 站点实测 key：fantasy_xianxia / strong_heroine / ancient / rebirth_revenge / group_pet
 *                + 8 个爆款预设 key + story_expand / optimize_shots / storyboard_from_line
 * - 其余为按站点 snake_case 规则命名的本地 key，只在本项目内自洽，不与 LibTV 服务端对齐
 */

const GENRES = {
  fantasy_xianxia: { label: '玄幻修仙', hint: '修真体系、境界升级、宗门门派' },
  urban_realistic: { label: '都市现实', hint: '当代都市生活、职场与情感' },
  costume_romance: { label: '古装言情', hint: '古代背景下的情感主线' },
  suspense_mystery: { label: '悬疑推理', hint: '案件、谜题、反转' },
  horror_weird: { label: '惊悚怪谈', hint: '超自然、规则恐怖、氛围压迫' },
  crime_spy: { label: '犯罪谍战', hint: '卧底、博弈、身份暴露风险' },
  family_ethics: { label: '家庭伦理', hint: '家族关系、代际冲突' },
  post_apocalyptic_scifi: { label: '末世科幻', hint: '灾变后的生存与秩序重建' },
  historical_legend: { label: '历史传奇', hint: '真实历史背景下的传奇人物' },
  comedy: { label: '喜剧', hint: '以笑点驱动，误会与反差' },
  mainstream_theme: { label: '主旋律', hint: '正向价值、时代叙事' },
  sports_competition: { label: '体育竞技', hint: '赛事、训练、团队与对手' },
  workplace_industry: { label: '职场行业', hint: '行业规则、专业细节、晋升' },
  heritage_ich: { label: '文旅非遗', hint: '非遗技艺、地域文化' },
  custom: { label: '其他', hint: '用户自定义方向' },
};

const STRUCTURES = {
  three_act: { label: '三幕式', hint: '建置—对抗—解决' },
  five_act: { label: '五幕式', hint: '五段递进，适合长剧' },
  hero_journey: { label: '英雄旅程', hint: '启程—试炼—回归' },
  parallel: { label: '平行结构', hint: '两条及以上主线并行推进' },
  cross: { label: '交叉结构', hint: '多线交叉剪辑、彼此勾连' },
  nonlinear: { label: '非线性结构', hint: '打乱时序，靠信息差制造悬念' },
  circular: { label: '环形结构', hint: '首尾呼应、闭环' },
  episodic: { label: '单元结构', hint: '每集独立事件 + 主线串联' },
};

const FIELDS = {
  audience: {
    label: '目标受众',
    hint: '决定叙事节奏、爽点密度与情感浓度；同一剧情对男频/女频的呈现方式不同',
    options: {
      male_oriented: '男频',
      female_oriented: '女频',
      general: '泛人群',
      overseas: '出海',
      senior: '银发',
      custom: '其他',
    },
  },
  characters: {
    label: '角色设定',
    hint: '主角与核心人物的类型化标签，决定人物弧光与关系张力；可多选，需在同一人物弧上共融',
    options: {
      underdog: '小人物',
      office_worker: '打工人',
      strong_heroine: '女强',
      imperfect_growth: '不完美成长型',
      professional: '专业型',
      genius: '天才',
      dual_strong: '双强',
      scheming: '腹黑',
      black_lotus: '黑莲花',
      loyal_dog: '忠犬',
      yandere: '病娇',
      lucky_baby: '福宝',
      eldest_daughter: '大小姐',
      young_master: '少爷',
      prince: '王爷',
      princess_consort: '王妃',
      emperor: '皇帝',
      general: '将军',
      cultivator: '修士',
      dragon_king: '龙王',
      healer: '医者',
      lawyer: '律师',
      detective: '警探',
      teacher: '教师',
      model: '模特',
      custom: '其他',
    },
  },
  era: {
    label: '时代背景',
    hint: '故事发生的时空，决定美术、道具、称谓与语言风格',
    options: {
      ancient: '古代',
      modern: '现代',
      fantasy_world: '架空',
      apocalypse: '末世',
      republic: '民国',
      retro_8090: '年代（80–90s）',
      near_future: '近未来',
      parallel_world: '平行世界',
      time_travel: '多时空穿越',
      custom: '其他',
    },
  },
  highlights: {
    label: '核心看点',
    hint: '观众买单的情绪爽点与叙事机制，是分集钩子的主要来源；可多选，需落到具体情节而非标签堆砌',
    options: {
      artifact_cheat: '器物金手指',
      collection_upgrade: '收集升级',
      base_building: '基建生存',
      professional_crush: '专业碾压',
      hidden_identity_boss: '马甲大佬',
      marriage_first: '先婚后爱',
      rebirth_revenge: '重生复仇',
      group_pet: '团宠被爱',
      ip_derivative: 'IP二创',
      mutual_salvation: '双向救赎',
      isekai_travel: '穿越异世',
      pretend_weak: '扮猪吃虎',
      industry_detail: '亲历行业细节',
      real_growth: '真实成长',
      rule_taboo: '规则禁忌',
      unit_mystery: '单元解谜',
      culture_reuse: '文化元素新用',
      style_mashup: '风格混搭',
      visual_spectacle: '视觉奇观',
      hidden_identity: '隐藏身份',
      real_fake_daughter: '真假千金',
      contract_marriage: '契约婚姻',
      cute_baby: '萌宝助攻',
      son_in_law: '赘婿逆袭',
      system: '系统傍身',
      bickering_couple: '欢喜冤家',
      ordinary_plight: '普通人的处境',
      era_portrait: '群像时代切片',
      older_woman_younger_man: '姐弟恋',
      book_transmigration: '穿书',
      time_loop: '时间循环',
    },
  },
  visualStyle: {
    label: '画风',
    hint: '影像质感与调色方向（单选）；直接影响分镜描述与出图提示词用词',
    options: {
      cold_palace: '冷峻宫廷权谋',
      domestic_suspense: '国产冷调悬疑',
      urban_realism: '都市写实',
      soft_costume_romance: '柔光古装言情',
      japanese_youth_film: '日系青春胶片',
      realistic_wuxia: '写实江湖武侠',
      studio_commercial: '高调棚拍广告',
      classic_hollywood: '经典好莱坞',
      cyberpunk_scifi: '赛博科幻',
      cold_arthouse: '冷感文艺',
      dark_horror: '暗黑恐怖',
      cg_fantasy_3d: '3D 奇幻动画',
      industrial: '工业质感',
      retro_hongkong: '怀旧港片',
      aesthetic_guofeng_3d: '唯美国风 3D',
      cel_shaded_anime: '三渲二动漫',
      hyperreal_3d: '超写实 3D',
      dark_fantasy_cg: '暗调奇幻 CG',
      oriental_fantasy_3d: '东方玄幻 3D',
      classic_domestic_art: '经典国产美术',
      guofeng_mural: '国风壁画',
    },
  },
};

const ADAPT_DIRECTIONS = {
  story_expand: { label: '故事扩写', hint: '在保留原主线的前提下延长篇幅，补充支线与细节，不改变结局走向' },
  plot_conflict: { label: '强化冲突', hint: '提高对抗强度与人物目标的对立性，压缩缓冲段落' },
  hook: { label: '强化钩子', hint: '强化每集开头与结尾的悬念，重排信息揭示顺序' },
  condense: { label: '剧本浓缩', hint: '合并冗余情节、削减支线，把篇幅压缩到目标集数' },
};

const DIRECTOR_ACTIONS = {
  optimize_shots: {
    label: '优化镜头语言',
    hint: '保持剧情不变，把平铺叙述改写为有景别、机位、运动与节奏的镜头描述',
  },
  storyboard_from_line: {
    label: '一句话生成分镜',
    hint: '把给定的一句剧情扩写成可直接出图的连续分镜',
  },
};

/**
 * 导演角色：**有名字**。
 *
 * 首次走查误判为「无名字」—— 名称放在头像按钮的 `aria-label` 里，只读 innerText 抓不到。
 * 二次走查（2026-11-02）用 aria-label 拿到了全部 7 个真实名称。
 *
 * 这些名字代表**执导风格**，不是剧中人物，prompt 里必须讲清这一点，
 * 否则模型容易把「TVC广告」当成一个角色写进剧本。
 */
const DIRECTOR_ROLES = {
  director_1: { label: '自动', hint: '不指定风格，由模型按题材自行决定镜头处理' },
  director_2: { label: 'TVC广告', hint: '广告片节奏：强视觉冲击、卖点前置、快切' },
  director_3: { label: '悬疑短剧', hint: '悬念驱动：信息差、暗调、留白与反转' },
  director_4: { label: '口播带货', hint: '素人口播视角：口语化、直面镜头、强引导' },
  director_5: { label: '动画剧情', hint: '动画叙事：夸张表演、分镜感构图' },
  director_6: { label: '纪录片', hint: '纪实语感：长镜、自然光、观察式叙述' },
  director_7: { label: '卡点MV', hint: '卡点剪辑：音画同步、节拍驱动、强节奏' },
};

module.exports = {
  GENRES,
  STRUCTURES,
  FIELDS,
  ADAPT_DIRECTIONS,
  DIRECTOR_ACTIONS,
  DIRECTOR_ROLES,
};
