/**
 * 剧本 Copilot —— 结构化设定 → prompt 编译器
 *
 * 为什么要有这一层（架构判断，写在这里免得后人重复讨论）：
 *   最初的实现是前端 `AgentPanel.formatPresetContext()` 把设定拼成一行
 *   「【剧本设定】题材：玄幻修仙｜集数：20｜…」塞进 user message。
 *   问题是字段语义全靠模型自己猜，换模型 / 调 prompt / 加校验都无处下手。
 *
 *   这里把「结构化 payload → 自然语言指令」搬到后端，收益：
 *     1. 字段语义只有一份权威定义（scriptPresetSemantics.js），可版本化；
 *     2. 前端只传 key，不再持有 prompt 措辞；
 *     3. 日后换成真正的 agent 引擎，只替换本文件的实现，前端一行不用改。
 *
 * 契约对齐说明：
 *   站点实测的提交契约是
 *     { agent_name:"libtv_agent_script_copilot", script_mode:"create",
 *       genre_key, has_custom_genre, episode_count, setting_list:[{field_key, option_key_list}] }
 *   本文件的入参沿用同一套 key 命名（script_mode → mode，另有 adapt / direct 两段扩展），
 *   但 agent_name 用本项目自己的名字，**不冒充** LibTV 的 agent。
 */

const {
  GENRES,
  STRUCTURES,
  FIELDS,
  ADAPT_DIRECTIONS,
  DIRECTOR_ACTIONS,
  DIRECTOR_ROLES,
} = require('./scriptPresetSemantics');

const SCHEMA_VERSION = 1;
const AGENT_NAME = 'canvas_agent_script_copilot';
const EPISODE_MIN = 1;
const EPISODE_MAX = 100;
const CN_NUM = ['一', '二', '三', '四', '五', '六', '七', '八'];

/** 查表；查不到就把原始 key 记进 unknown，并在文本里显式标出，绝不静默猜测 */
function lookup(table, key, unknown, bucket) {
  if (!key) return null;
  const hit = table[key];
  if (hit) return hit;
  unknown.push({ bucket, key });
  return { label: null, hint: null };
}

function clampEpisodes(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(EPISODE_MAX, Math.max(EPISODE_MIN, Math.round(n)));
}

/** key=xxx → 名字（若无名字则标记为未收录） */
function renderKey(key, entry) {
  if (!entry || !entry.label) return `${key}=未收录`;
  return `${key}=${entry.label}`;
}

// ---------- create：设定器 ----------

function composeCreate(preset, unknown) {
  const paramLines = [];
  const genre = lookup(GENRES, preset.genre_key, unknown, 'genre');
  const fusion = preset.fusion_genre_key ? lookup(GENRES, preset.fusion_genre_key, unknown, 'genre') : null;
  const structure = preset.structure_key ? lookup(STRUCTURES, preset.structure_key, unknown, 'structure') : null;
  const episodes = clampEpisodes(preset.episode_count, 20);

  if (preset.genre_key) {
    paramLines.push(`- ${renderKey(preset.genre_key, genre)} → 题材${genre.hint ? `：${genre.hint}` : ''}`);
  }
  if (fusion) {
    paramLines.push(
      `- ${renderKey(preset.fusion_genre_key, fusion)} → 融合题材（与主题材混合，不并列成两个故事）${
        fusion.hint ? `：${fusion.hint}` : ''
      }`
    );
  }
  if (structure) {
    paramLines.push(`- ${renderKey(preset.structure_key, structure)} → 剧本结构${structure.hint ? `：${structure.hint}` : ''}`);
  }
  paramLines.push(`- episode_count=${episodes} → 总集数（必须严格等于此数）`);

  // setting_list 是稀疏表：空字段不进数组，未出现的字段即「用户未指定」
  const settingList = Array.isArray(preset.setting_list) ? preset.setting_list : [];
  const rows = [];
  for (const row of settingList) {
    const fieldKey = row && row.field_key;
    if (!fieldKey) continue;
    const field = lookup(FIELDS, fieldKey, unknown, 'field');
    const picked = Array.isArray(row.option_key_list) ? row.option_key_list : [];
    if (picked.length === 0) continue;
    const names = picked.map((key) => {
      const name = field.options ? field.options[key] : null;
      if (!name) {
        unknown.push({ bucket: 'option', key: `${fieldKey}.${key}` });
        return `${key}（未收录选项）`;
      }
      return `${key}=${name}`;
    });
    rows.push({ fieldKey, field, names });
  }

  const settingLines = [];
  if (rows.length === 0) {
    settingLines.push('用户未指定任何设定项。全部字段按题材自行合理设定，不要反问。');
  } else {
    settingLines.push('未出现在下面的字段 = 用户未指定，由你按题材合理补全，不要反问用户。');
    for (const row of rows) {
      const label = row.field.label ?? `${row.fieldKey}（未收录字段）`;
      settingLines.push(`- ${row.fieldKey}（${label}）：${row.names.join('、')}`);
      if (row.field.hint) settingLines.push(`  字段语义：${row.field.hint}`);
    }
  }

  // 有融合题材时摘要写成「A×B · N 集」：这段 summary 会显示在「落成画布节点」按钮上，
  // 只留主题材的话，用户看不出融合生效了。
  const mainLabel = genre.label ?? preset.genre_key;
  const fusionLabel =
    fusion && preset.fusion_genre_key !== preset.genre_key
      ? (fusion.label ?? preset.fusion_genre_key)
      : null;
  // 站点实测：融合后 chip 原文是「玄幻修仙 + 悬疑推理 · 20 集」，两个题材之间是「空格 + 空格」。
  // 这个 summary 会显示在「落成画布节点」按钮上，必须和前端 chip 保持一致。
  const genreText = fusionLabel ? `${mainLabel} + ${fusionLabel}` : mainLabel;
  const summary = [genreText, `${episodes} 集`].filter(Boolean).join(' · ');
  return {
    sections: [
      { title: '结构化参数（用户明确选择，优先级高于你的默认偏好）', lines: paramLines },
      { title: `设定项 setting_list（共 ${rows.length} 项）`, lines: settingLines, indent: true },
    ],
    summary,
  };
}

// ---------- adapt：剧本改编 ----------

function composeAdapt(adapt, unknown) {
  const direction = lookup(ADAPT_DIRECTIONS, adapt.direction_key, unknown, 'adapt_direction');
  const episodes = clampEpisodes(adapt.episode_count, 100);
  const lines = [
    `- ${renderKey(adapt.direction_key, direction)} → 改编方向`,
    ...(direction.hint ? [`  方向语义：${direction.hint}`] : []),
    `- episode_count=${episodes} → 改编后的总集数（必须严格等于此数）`,
    '  原剧本来源：用户附带的剧本正文或画布上选中的剧本节点。',
    '  若两者都取不到，直接说明「需要先提供原剧本」，**不要凭空编造一份原剧本**。',
  ];
  return {
    sections: [{ title: '改编任务', lines }],
    summary: `改编 · ${direction.label ?? adapt.direction_key} · ${episodes} 集`,
  };
}

// ---------- direct：导演执导 ----------

function composeDirect(direct, unknown) {
  const role = lookup(DIRECTOR_ROLES, direct.role_key, unknown, 'director_role');
  const action = lookup(DIRECTOR_ACTIONS, direct.action_key, unknown, 'director_action');
  const lines = [
    `- ${renderKey(direct.role_key, role)} → 执导风格`,
    ...(role.hint ? [`  风格语义：${role.hint}`] : []),
    '  注意：这是**执导风格名**，不是剧中人物。不要把它当角色写进故事。',
    `- ${renderKey(direct.action_key, action)} → 执导动作`,
    ...(action.hint ? [`  动作语义：${action.hint}`] : []),
  ];
  return {
    sections: [{ title: '执导任务', lines }],
    summary: `${action.label ?? direct.action_key} · ${role.label ?? direct.role_key}`,
  };
}

/** 章节编号按实际存在的段落从「一、」递增，避免单独用改编时出现无头无尾的「三、」 */
function renderSections(sections) {
  const out = [];
  sections.forEach((section, index) => {
    const mark = CN_NUM[index] ?? String(index + 1);
    out.push(`${mark}、${section.title}`);
    for (const line of section.lines) {
      // 整段缩进时所有行一起位移，否则子行（已自带缩进）会与父行错位
      out.push(section.indent ? `  ${line}` : line);
    }
    out.push('');
  });
  return out;
}

/**
 * 主编译入口。
 * @param {object} payload { mode, preset?, adapt?, direct? }
 * @returns {{ promptBlock: string, summary: string, unknown_keys: Array, agent_name: string, schema_version: number, modes: string[] }}
 */
function composeScriptPrompt(payload) {
  const input = payload && typeof payload === 'object' ? payload : {};
  const unknown = [];
  const modes = [];
  const sections = [];
  const summaries = [];

  const preset = input.preset && typeof input.preset === 'object' ? input.preset : null;
  const adapt = input.adapt && typeof input.adapt === 'object' ? input.adapt : null;
  const direct = input.direct && typeof input.direct === 'object' ? input.direct : null;

  if (preset) {
    const out = composeCreate(preset, unknown);
    sections.push(...out.sections);
    summaries.push(out.summary);
    modes.push('create');
  }
  if (adapt) {
    const out = composeAdapt(adapt, unknown);
    sections.push(...out.sections);
    summaries.push(out.summary);
    modes.push('adapt');
  }
  if (direct) {
    const out = composeDirect(direct, unknown);
    sections.push(...out.sections);
    summaries.push(out.summary);
    modes.push('direct');
  }

  if (modes.length === 0) {
    return {
      promptBlock: '',
      summary: '',
      unknown_keys: [],
      agent_name: AGENT_NAME,
      schema_version: SCHEMA_VERSION,
      modes: [],
    };
  }

  sections.push({
    title: '执行要求',
    lines: [
      '1. 严格沿用系统提示里规定的 JSON 输出结构：剧本正文写进 reply 字段，不要输出 Markdown 代码块。',
      '2. 上面的 key 是用户的明确选择，不要改写选项、不要替换成同义标签。',
      '3. 未指定的字段自行合理设定，不要反问用户；拿到信息不足以致无法开工时，才在 reply 里说明缺什么。',
      '4. 不要输出与本次设定无关的通用创作建议。',
    ],
  });

  const header = [`【剧本创作指令】agent=${AGENT_NAME} schema=${SCHEMA_VERSION} mode=${modes.join('+')}`, ''];
  const promptBlock = [...header, ...renderSections(sections)].join('\n').replace(/\n{3,}/g, '\n\n').trim();

  return {
    promptBlock,
    summary: summaries.filter(Boolean).join(' ｜ '),
    unknown_keys: unknown,
    agent_name: AGENT_NAME,
    schema_version: SCHEMA_VERSION,
    modes,
  };
}

module.exports = {
  composeScriptPrompt,
  SCHEMA_VERSION,
  AGENT_NAME,
  EPISODE_MIN,
  EPISODE_MAX,
};
