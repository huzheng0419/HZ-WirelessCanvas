import type { LucideIcon } from 'lucide-react';
import {
  Aperture,
  Clapperboard,
  Contact,
  Film,
  Globe,
  Grid2x2,
  Grid3x3,
  Layers,
  LayoutPanelTop,
  Package,
  Redo2,
  ScanFace,
  SunMedium,
  Undo2,
  UserRound,
} from 'lucide-react';

export type ImagePresetGroup = 'storyboard' | 'space' | 'texture' | 'setting';
/** image：必须有当前图像；prompt：必须有文字描述；any：二者至少其一 */
export type ImagePresetInput = 'image' | 'prompt' | 'any';

export interface ImagePresetPromptContext {
  userText: string;
  plan: string;
  hasImage: boolean;
  options: Record<string, string>;
  emotion: string;
}

export interface ImagePresetOption {
  key: string;
  title: string;
  choices: string[];
  default: string;
}

export interface ImagePreset {
  scene: string;
  group: ImagePresetGroup;
  label: string;
  explain: string;
  icon: LucideIcon;
  input: ImagePresetInput;
  /** 按优先级排列，取第一个当前模型支持的比例；Auto 表示跟随参考图 */
  aspectRatios: string[];
  sizeLevel: string;
  /** 存在时先调用 API 设置中的 LLM 规划内容，结果作为 plan 传给 buildPrompt */
  planner?: { system: string; instruction: string };
  /** 存在时点击预设先展开参数面板，选择结果通过 options 传给 buildPrompt */
  options?: ImagePresetOption[];
  emotions?: string[];
  buildPrompt: (ctx: ImagePresetPromptContext) => string;
}

export const IMAGE_PRESET_GROUPS: Array<{ id: ImagePresetGroup; label: string }> = [
  { id: 'storyboard', label: '分镜叙事' },
  { id: 'texture', label: '质感调节' },
  { id: 'space', label: '空间与机位' },
  { id: 'setting', label: '设定图' },
];

export const CAMERA_POSITION_GRID_PROMPT = `九个格子必须表现为 同一场景由九个不同摄影机机位拍摄，强调 电影感构图、镜头语言、景别变化、空间调度和视觉叙事感，而不是简单裁切、缩放或重复构图。

严格保持参考图中的环境、空间结构、光线方向、色温、时间、天气、美术风格、人物状态一致。
如果参考图是空镜，九个画面都保持空镜，不增加人物；如果参考图中有人物，则保持人物数量、身份、五官、发型、服装、体态、道具一致，不换人、不增减人，确保角色连续性和空间连续性。

九个机位以电影摄影方式设计，构图高级、叙事明确、层次丰富，包含以下镜头：

左上： 超广角大全景，establishing shot，完整交代环境和空间关系，具有明显前景、中景、背景层次。
上中： 正面中远景，稳定叙事构图，主体明确，环境信息充足。
右上： 高机位俯拍，具有调度感和整体空间俯视关系。
左中： 左侧三分之四机位，中景，强调人物与环境之间的纵深。
中间： hero shot，最强电影感构图，视觉中心明确，最具海报感与主镜头气质。
右中： 右侧三分之四机位，作为反打视角，形成镜头组接关系。
左下： 低机位仰拍，增强气势、戏剧张力和前景压迫感。
下中： 侧面90度机位，中景或全身景，突出人物走位或空间关系。
右下： 斜后方 reverse angle 反向机位，合理展示原图镜头背后的另一侧空间，但必须符合原场景逻辑。

所有画面都要体现 真实摄影机在三维空间中的移动和布位，具备明显不同的观察角度、透视变化和镜头语言。
合理使用电影镜头焦段，如 24mm、35mm、50mm、85mm，形成不同的景别与透视：广角用于环境交代，中焦用于叙事，中长焦用于压缩空间和突出主体。

画面风格要求：
cinematic composition, film still, storyboard contact sheet, professional cinematography, strong visual storytelling, realistic lighting, dramatic framing, layered depth, foreground framing, balanced negative space, rule of thirds, leading lines, natural depth of field, subtle lens compression, realistic perspective, high-end film look

输出为整齐规范的 3×3 九宫格，每格边界清晰，画幅统一，视觉统一，具有电影分镜板和导演监视器截图的感觉。
无文字、无编号、无字幕、无水印。保持参考图原始画幅比例。`;

const IDENTITY_LOCK = '严格保持参考图中人物的身份、五官、发型、服装、体态和道具一致，场景的空间结构、美术风格、光线方向与色调一致，不换人、不增减人物。';

const STORYBOARD_PLANNER_RULES = '只输出分镜列表，不要任何解释、标题或 Markdown 代码块。每个分镜一行，使用中文。';

function extra(userText: string) {
  return userText ? `\n\n补充要求：${userText}` : '';
}

const PORTRAIT_OPTION_PROMPTS: Record<string, string> = {
  轻度对齐: '人物与场景做轻度对齐，仅修正明显的边缘与透视不协调',
  自然融合: '人物与场景自然融合，边缘、透视与空间关系真实可信',
  深度融合: '人物与场景深度融合，接触面、遮挡、环境反射与空气透视完全统一',
  柔和补光: '面部用柔和补光提亮暗部，光比温和',
  自然匹配: '人物光影与环境光源方向、色温、强度自然匹配',
  氛围强化: '强化环境氛围光对人物的影响，轮廓光与环境色更明显',
  清透修饰: '皮肤清透干净，轻度修饰瑕疵但保留真实感',
  自然肤质: '保留自然肤质，可见细微毛孔和肤色变化，去除塑料感与过度磨皮',
  真实肌理: '呈现真实皮肤肌理，毛孔、细纹、绒毛与皮肤色斑清晰真实',
  柔和纹理: '服装与材质纹理柔和细腻',
  自然纹理: '服装、发丝与材质纹理自然清晰',
  颗粒质感: '整体带有胶片颗粒质感，材质纹理更有触感',
  柔焦: '整体柔焦，画面柔和朦胧',
  标准清晰: '清晰度标准自然，不过度锐化',
  高清锐化: '高清锐化，眼睛、睫毛、发丝等细节锐利分明',
};

function referenceLine(hasImage: boolean) {
  return hasImage ? `\n\n以参考图为依据：${IDENTITY_LOCK}` : '';
}

export const IMAGE_PRESETS: ImagePreset[] = [
  {
    scene: 'storyboard_canvas_skill_new',
    group: 'storyboard',
    label: '调度故事板',
    explain: '生成带运动轨迹的调度草图分镜',
    icon: LayoutPanelTop,
    input: 'prompt',
    aspectRatios: ['16:9'],
    sizeLevel: '4K',
    planner: {
      system: `你是资深电影分镜导演。把用户给出的 10-15 秒小剧情片段拆成 4-6 个调度分镜。
每个分镜必须包含：镜号、景别、机位/角度、画面内容（角色、动作、道具）、调度（角色走位方向与镜头运动，如推/拉/摇/移/跟）、对白（没有则写“无”）。
${STORYBOARD_PLANNER_RULES}
格式：镜1｜景别｜机位｜画面内容｜调度｜对白`,
      instruction: '请把下面的剧情整理为 4-6 个中文调度分镜。若附带参考图，角色和场景以参考图为准。',
    },
    buildPrompt: ({ plan, hasImage }) => `绘制一张导演手绘风格的中文调度故事板，横向整齐排列 4-6 个分镜格，每格画幅统一、边框清晰。
画面为黑白铅笔速写草图，线条简洁利落，重点表现构图、景别和人物位置关系。
每格画面内用醒目的箭头标出人物走位方向和摄影机运动轨迹（推、拉、摇、移、跟），画面下方用简短中文标注镜号、景别和机位。
镜头之间动作连贯、空间关系一致，符合 180 度轴线规则。${referenceLine(hasImage)}

分镜内容：
${plan}`,
  },
  {
    scene: 'storyboard_canvas_skill',
    group: 'storyboard',
    label: '故事板',
    explain: '把剧情片段生成为成片质感的分镜故事板',
    icon: Clapperboard,
    input: 'prompt',
    aspectRatios: ['16:9'],
    sizeLevel: '4K',
    planner: {
      system: `你是电影分镜师。把用户给出的剧情拆成 4-8 个连贯镜头，内容过长时提炼关键剧情，每个镜头写清：镜号、景别、机位、画面内容（角色外观、动作、表情、场景、光线）。
画面描述要具体可画，前后镜头的角色外观、服装、场景和时间必须连续一致。
${STORYBOARD_PLANNER_RULES}
格式：镜1｜景别｜机位｜画面内容`,
      instruction: '请把下面的剧情整理为 4-8 个连贯镜头。若附带参考图，角色和场景以参考图为准。',
    },
    buildPrompt: ({ plan, hasImage }) => `生成一张电影故事板，整齐排列 4-8 个分镜格，每格画幅统一、边框清晰，按阅读顺序从左到右、从上到下排列。
每格都是完成度高的电影剧照质感画面，真实光影、电影级构图和调色，景别和机位各不相同，镜头组接自然。
所有分镜中的角色外观、服装、场景、光线和时间保持连续一致。每格下方只标注镜号，不添加其他文字、字幕或水印。${referenceLine(hasImage)}

分镜内容：
${plan}`,
  },
  {
    scene: 'continuous_storyboard_grid_25',
    group: 'storyboard',
    label: '25宫格连贯分镜',
    explain: '生成 5×5 连续分镜长图',
    icon: Film,
    input: 'any',
    aspectRatios: ['16:9'],
    sizeLevel: '4K',
    planner: {
      system: `你是电影分镜师。根据参考图和/或用户描述，推演一段连续剧情，拆成恰好 25 个连贯镜头。
节奏要有起承转合，镜头景别、机位交替变化，动作前后衔接；角色、服装、场景、光线保持连续。
${STORYBOARD_PLANNER_RULES}
格式：1｜景别｜画面内容（一句话）`,
      instruction: '请推演并输出 25 个连贯镜头。若附带参考图，第 1 个镜头从参考图画面出发。',
    },
    buildPrompt: ({ plan, hasImage }) => `生成一张 5×5 共 25 格的连贯电影分镜图，网格整齐、每格画幅统一、边界清晰，按从左到右、从上到下的顺序叙事。
25 个画面构成一段连续剧情，动作衔接自然，景别和机位富有变化，电影级构图与光影。
所有格子中的角色外观、服装、场景、光线和色调完全一致。无文字、无编号、无字幕、无水印。${referenceLine(hasImage)}

分镜顺序：
${plan}`,
  },
  {
    scene: 'story_beat_grid_4',
    group: 'storyboard',
    label: '剧情推演四宫格',
    explain: '按起承转合推演 4 个剧情节点',
    icon: Grid2x2,
    input: 'any',
    aspectRatios: ['16:9'],
    sizeLevel: '4K',
    planner: {
      system: `你是电影编剧兼分镜师。根据参考图和/或用户描述，按“起、承、转、合”推演 4 个剧情节点，每个节点是一个关键画面。
每个画面写清景别、机位、角色动作与表情、环境变化；剧情要有明确的冲突或转折，前后因果合理。
${STORYBOARD_PLANNER_RULES}
格式：起｜景别｜画面内容`,
      instruction: '请推演 4 个剧情节点。若附带参考图，“起”从参考图画面出发。',
    },
    buildPrompt: ({ plan, hasImage }) => `生成一张 2×2 四宫格电影剧情图，四格画幅统一、边界清晰，按左上、右上、左下、右下的顺序表现起、承、转、合四个剧情节点。
每格都是电影剧照质感画面，景别和机位各不相同，剧情推进清晰，情绪层层递进。
四格中的角色外观、服装、场景和光线保持连续一致。无文字、无字幕、无水印。${referenceLine(hasImage)}

剧情节点：
${plan}`,
  },
  {
    scene: 'frame_prediction_plus_3s',
    group: 'storyboard',
    label: '画面推演 - 3秒后',
    explain: '基于物理逻辑，生成 3 秒后的动作结果',
    icon: Redo2,
    input: 'image',
    aspectRatios: ['16:9'],
    sizeLevel: '4K',
    buildPrompt: ({ userText }) => `把参考图视为一段连续视频中第 0 秒的画面，生成同一镜头 3 秒后的画面。
根据画面中人物和物体正在进行的动作、运动方向、速度、惯性与重力，按真实物理规律推演 3 秒后的合理结果：动作完成或推进到下一阶段，运动中的物体位移到合理位置，表情和姿态随之自然变化。
保持同一机位、同一镜头焦段和构图框架，输出 16:9 横向画面（允许极小的自然镜头运动），${IDENTITY_LOCK}
画面真实连贯，像从视频中截取的下一帧关键画面。无文字、无字幕、无水印。${extra(userText)}`,
  },
  {
    scene: 'frame_prediction_minus_5s',
    group: 'storyboard',
    label: '画面推演 - 5秒前',
    explain: '基于物理逻辑，反推 5 秒前的动作起因',
    icon: Undo2,
    input: 'image',
    aspectRatios: ['16:9'],
    sizeLevel: '4K',
    buildPrompt: ({ userText }) => `把参考图视为一段连续视频中第 5 秒的画面，反推生成同一镜头 5 秒前（第 0 秒）的画面。
根据画面中的动作状态、物体位置、运动痕迹和因果关系，按真实物理规律反推动作发生之前的起因：人物处于动作开始前的准备姿态，物体回到运动前的位置，事件尚未发生或刚刚开始。
保持同一机位、同一镜头焦段和构图框架，输出 16:9 横向画面，${IDENTITY_LOCK}
画面真实连贯，像从同一段视频中截取的更早一帧。无文字、无字幕、无水印。${extra(userText)}`,
  },
  {
    scene: 'portrait_texture_adjustment',
    group: 'texture',
    label: '人像质感调节',
    explain: '调节人物质感与情绪，让人物更自然、更真实',
    icon: ScanFace,
    input: 'any',
    aspectRatios: ['Auto'],
    sizeLevel: '2K',
    options: [
      { key: 'subject_scene_fusion', title: '人景融合', choices: ['轻度对齐', '自然融合', '深度融合'], default: '自然融合' },
      { key: 'lighting_fusion', title: '光影融合', choices: ['柔和补光', '自然匹配', '氛围强化'], default: '自然匹配' },
      { key: 'skin_texture', title: '皮肤', choices: ['清透修饰', '自然肤质', '真实肌理'], default: '自然肤质' },
      { key: 'surface_texture', title: '纹理', choices: ['柔和纹理', '自然纹理', '颗粒质感'], default: '自然纹理' },
      { key: 'sharpness', title: '锐度', choices: ['柔焦', '标准清晰', '高清锐化'], default: '标准清晰' },
    ],
    emotions: ['欣然愉悦', '浅然莞尔', '含情凝望', '满眼宠溺', '万般无奈', '骤然错愕', '难以置信', '惊魂未定', '受惊后退', '心跳骤停', '暴怒沉怒', '隐忍愠怒', '眉宇凝霜', '积郁憋闷', '强忍悲戚', '默然垂泪', '触景伤情', '隐忍心伤', '哀悼压抑', '淡然自若', '警觉审视', '欲言又止', '冷眼漠然', '疏离冷淡', '疲惫失神'],
    buildPrompt: ({ userText, hasImage, options, emotion }) => `${hasImage ? `对参考图中的人像做专业级质感调节，构图、姿态、服装和背景保持不变。\n${IDENTITY_LOCK}` : '生成一张真实自然的电影感人像照片，人物外观按描述设计。'}
${Object.values(options).map((value) => PORTRAIT_OPTION_PROMPTS[value]).filter(Boolean).join('；')}。
${emotion ? `人物情绪调整为「${emotion}」：通过眼神、眉眼、嘴角和面部肌肉的细微变化自然表现这种情绪，表演克制真实，不夸张。` : (hasImage ? '保持人物原有表情。' : '')}
整体像高端电影剧照或商业人像摄影的原片精修，真实、细腻、通透，去除 AI 油腻感。无文字、无水印。${extra(userText)}`,
  },
  {
    scene: 'cinematic_lighting_correction',
    group: 'texture',
    label: '电影级光影校正',
    explain: '调整画面光影质感与景别视角',
    icon: SunMedium,
    input: 'image',
    aspectRatios: ['16:9'],
    sizeLevel: '4K',
    buildPrompt: ({ userText }) => `对参考图进行电影级光影校正，并优化景别与机位视角：保持画面主体与内容不变，可微调取景、景别和拍摄角度，让构图更有电影感，输出 16:9 横向画面。
${IDENTITY_LOCK}
重建有动机的电影布光：明确的主光方向与合理的光源依据，柔和的辅光和轮廓光，主体与背景分离清晰，暗部保留细节，高光不过曝。
进行电影级调色：统一克制的色彩倾向、自然的肤色、丰富的影调层次和细腻的胶片质感，适度的景深与空气感。
最终画面像电影剧照，光影高级、氛围统一。无文字、无字幕、无水印。${extra(userText)}`,
  },
  {
    scene: '720_panoramic',
    group: 'space',
    label: '720全景',
    explain: '把场景转为可环视的全景图',
    icon: Globe,
    input: 'any',
    aspectRatios: ['2:1', '21:9', '16:9'],
    sizeLevel: '2K',
    buildPrompt: ({ userText, hasImage }) => `生成一张 360°×180° 等距柱状投影（equirectangular）全景图，可直接用于 720 度 VR 全景浏览。
${hasImage ? '以参考图的场景为基础向四周完整扩展，保持场景的空间结构、美术风格、材质、光线方向和色调一致，参考图内容位于全景正前方。' : '严格按照描述构建完整的环境空间。'}
地平线水平位于画面垂直中线，画面左右两端无缝衔接，天空（顶部）和地面（底部）按等距柱状投影自然拉伸，透视正确，无明显拼接痕迹。
画面中不出现主体人物特写，以环境为主。无文字、无水印。${extra(userText)}`,
  },
  {
    scene: 'multi_camera_grid_9',
    group: 'space',
    label: '多机位九宫格',
    explain: '同一场景九个电影机位',
    icon: Grid3x3,
    input: 'image',
    aspectRatios: ['16:9'],
    sizeLevel: '4K',
    buildPrompt: ({ userText }) => `${CAMERA_POSITION_GRID_PROMPT.replace('保持参考图原始画幅比例。', '整张图为 16:9 横向画幅。')}${extra(userText)}`,
  },
  {
    scene: 'character_face_turnaround_3view',
    group: 'setting',
    label: '角色脸部三视图',
    explain: '正面、四分之三侧、正侧面头像',
    icon: Aperture,
    input: 'any',
    aspectRatios: ['16:9'],
    sizeLevel: '2K',
    buildPrompt: ({ userText, hasImage }) => `生成一张角色脸部三视图设定图，纯白背景，横向等距排列三个头部特写：左为正面、中为四分之三侧面、右为 90 度正侧面。
三个视角的头像大小、高度和眼睛水平线对齐，平光均匀照明，中性表情，清晰展示五官结构、脸型、发际线和发型。
${hasImage ? IDENTITY_LOCK : '角色外观按描述设计，三个视角为同一个人。'}
画面干净专业，像角色设计的脸部参考图。无文字、无水印。${extra(userText)}`,
  },
  {
    scene: 'character_setting_sheet',
    group: 'setting',
    label: '角色设定图',
    explain: '角色主视觉与设定拆解',
    icon: UserRound,
    input: 'any',
    aspectRatios: ['16:9'],
    sizeLevel: '4K',
    buildPrompt: ({ userText, hasImage }) => `生成一张完整的专业角色设定图（character design sheet），浅色干净背景，版式整齐有分区：
左侧为角色全身主视觉；中部为正面、侧面、背面全身三视图；右侧为 4-6 个表情头像，以及服装、配饰、道具的局部细节特写和配色色卡。
${hasImage ? IDENTITY_LOCK : '角色外观按描述设计，所有分区为同一角色。'}
所有分区比例统一、风格统一，可加简短中文分区标注。无水印。${extra(userText)}`,
  },
  {
    scene: 'character_turnaround_3view',
    group: 'setting',
    label: '角色三视图',
    explain: '正面、侧面、背面全身三视图',
    icon: Contact,
    input: 'any',
    aspectRatios: ['16:9'],
    sizeLevel: '4K',
    buildPrompt: ({ userText, hasImage }) => `生成一张纯白背景的角色三视图，从左到右依次为：正面肖像特写、正面全身、90 度侧面全身、背面全身。
全身三视图采用中性站姿（A-pose 或自然站立），身高比例一致、脚底在同一水平线上，平光均匀照明，完整展示服装、配饰和体型。
${hasImage ? IDENTITY_LOCK : '角色外观按描述设计，各视图为同一角色。'}
画面干净专业，像动画/游戏角色设计参考图。无文字、无水印。${extra(userText)}`,
  },
  {
    scene: 'scene_setting_sheet',
    group: 'setting',
    label: '场景设定图',
    explain: '场景主视觉与空间拆解',
    icon: Layers,
    input: 'any',
    aspectRatios: ['16:9'],
    sizeLevel: '4K',
    buildPrompt: ({ userText, hasImage }) => `生成一张专业场景设定图（environment design sheet），版式整齐有分区：
大图为场景主视觉概念图；其余分区包括 2-3 个不同角度的场景视图、俯视平面布局图、关键道具与材质细节特写，以及光线氛围和配色色卡。
${hasImage ? '严格以参考图中的场景为准，保持空间结构、建筑与陈设、美术风格、材质和色调一致。' : '场景按描述设计，所有分区为同一个场景。'}
透视准确，风格统一，可加简短中文分区标注。无水印。${extra(userText)}`,
  },
  {
    scene: 'product_setting_sheet',
    group: 'setting',
    label: '产品设定图',
    explain: '产品主视觉与多视角拆解',
    icon: Package,
    input: 'any',
    aspectRatios: ['16:9'],
    sizeLevel: '4K',
    buildPrompt: ({ userText, hasImage }) => `生成一张专业产品设定图（product design sheet），浅色干净背景，版式整齐有分区：
大图为产品主视觉渲染图；其余分区包括正视图、侧视图、背视图、俯视图，材质与工艺细节特写、关键结构说明图和配色方案色卡。
${hasImage ? '严格以参考图中的产品为准，保持外形、比例、结构、材质、颜色、Logo 和细节一致，不改变产品设计。' : '产品按描述设计，所有分区为同一件产品。'}
棚拍质感的均匀布光，透视准确，可加简短中文分区标注。无水印。${extra(userText)}`,
  },
];
