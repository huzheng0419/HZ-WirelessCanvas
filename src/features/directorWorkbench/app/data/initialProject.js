export const workflowSteps = [
  { id: "idea", index: "01", label: "创意策划" },
  { id: "script", index: "02", label: "剧本开发" },
  { id: "assets", index: "03", label: "角色与场景提取" },
  { id: "prompt", index: "04", label: "Prompt 生成" },
  { id: "promptOptimize", index: "05", label: "Prompt 优化" },
  { id: "storyboard", index: "06", label: "分镜设计" },
  { id: "model", index: "07", label: "导入画布" },
  { id: "canvas", index: "08", label: "进入画布" },
];

export const videoTypes = ["广告片", "剧情短片", "产品展示", "音乐影像", "纪录片"];

export const videoModels = [
  {
    id: "seedance",
    name: "Seedance 2.0",
    meta: "中文短剧 / 人物运动 / 首尾帧",
    maxDuration: 15,
    strengths: ["中文语义", "人物一致性", "动态镜头"],
    language: "中文友好",
    consistency: "高",
  },
];

export const cinemaMasters = [
  { id: "Christopher Nolan", label: "克里斯托弗·诺兰" },
  { id: "Denis Villeneuve", label: "丹尼斯·维伦纽瓦" },
  { id: "Wong Kar-wai", label: "王家卫" },
  { id: "Ridley Scott", label: "雷德利·斯科特" },
  { id: "Sofia Coppola", label: "索菲亚·科波拉" },
  { id: "Bong Joon-ho", label: "奉俊昊" },
];

export const cinemaMasterDetails = {
  "Christopher Nolan": {
    style: "时间非线性 / IMAX 宏大叙事 / 实用特效",
    signature: "低饱和度冷调、IMAX 画幅、交叉剪辑、汉斯·季默配乐",
    palette: "冷蓝灰 / 暖钨丝 / 高对比",
    camera: "IMAX 70mm / 手持跟拍 / 大广角",
    recommend: "科幻、悬疑、宏大叙事、时间主题",
  },
  "Denis Villeneuve": {
    style: "极简构图 / 缓慢节奏 / 存在主义氛围",
    signature: "对称构图、薄雾、低角度仰拍、环境音主导",
    palette: "沙漠橙 / 钢灰 / 雾白 / 低饱和",
    camera: "阿莱 Alexa / 长焦压缩 / 缓慢推进",
    recommend: "科幻、悬疑、氛围驱动、视觉史诗",
  },
  "Wong Kar-wai": {
    style: "碎片化叙事 / 浓烈情绪 / 都市孤独",
    signature: "手持晃动、降格拍摄、霓虹色、独白旁白、梅林茂配乐",
    palette: "霓虹绿 / 洋红 / 暖黄 / 高饱和",
    camera: "手持 35mm / 特写 / 窄景深 / 动态模糊",
    recommend: "爱情、都市、情绪短片、音乐影像",
  },
  "Ridley Scott": {
    style: "视觉先驱 / 黑色电影 / 未来主义",
    signature: "烟雾弥漫、霓虹雨夜、低角度仰拍、强侧光",
    palette: "蓝绿冷调 / 霓虹品红 / 金属灰 / 高对比",
    camera: "35mm / 轨道运动 / 低角度 / 烟雾氛围",
    recommend: "科幻、黑色电影、广告、视觉冲击",
  },
  "Sofia Coppola": {
    style: "女性视角 / 疏离感 / 柔和梦幻",
    signature: "柔光、 pastel 色调、缓慢镜头、流行音乐反差",
    palette: "粉雾 / 奶油 / 淡蓝 / 低对比",
    camera: "手持 / 自然光 / 中近景 / 静态构图",
    recommend: "剧情、女性主题、文艺、音乐影像",
  },
  "Bong Joon-ho": {
    style: "类型混合 / 社会隐喻 / 黑色幽默",
    signature: "横移镜头、空间层次、冷暖对比、类型突变",
    palette: "绿调 / 地下室暗黄 / 高对比冷暖",
    camera: "横移轨道 / 垂直空间构图 / 手持混合",
    recommend: "剧情、社会题材、黑色幽默、类型混合",
  },
};

const cinemaMasterLabelMap = Object.fromEntries(cinemaMasters.map((master) => [master.id, master.label]));

export function getCinemaMasterLabel(masterId) {
  return cinemaMasterLabelMap[masterId] || masterId || "";
}

export const defaultProject = {
  id: "project-local-1",
  title: "New Project",
  logline: "",
  videoType: "剧情短片",
  status: "draft",
  activeStep: "idea",
  activeView: "idea",
  savedAt: null,
  ai: {
    status: "idle",
    message: "等待创意输入",
    progress: 0,
    suggestion: null,
    error: null,
  },
  thinkingSteps: [],
  // 创意策划 Agent 多步工作流状态（按视频类型分派到山音编剧 / TVC 导演）
  creativeAgent: {
    enabled: false,
    agentId: null,
    mode: "quick",
    stepIndex: 0,
    results: {},
    checkpoint: "",
  },
  parameters: {
    duration: "auto",
    aspectRatio: "16:9",
    resolution: "4K",
    mood: "克制 / 孤独 / 高级",
    colorStyle: "冷调 / 蓝绿色调",
    lightStyle: "低光 / 高对比",
    rhythm: 0.62,
    drama: 0.68,
    shotDensity: 0.74,
    motion: 0.42,
    characterConsistency: 0.9,
    sceneConsistency: 0.84,
    smartReference: true,
    directorRef: true,
    model: "seedance",
    master: "Christopher Nolan",
  },
  plan: null,
  script: [],
  scriptSource: null,
  scriptAnalysis: {
    status: "idle",
    characters: [],
    locations: [],
    error: null,
    extractedAt: null,
  },
  assets: [],
  characters: [],
  scenes: [],
  props: [],
  shots: [],
  prompts: [],
  promptOptimize: { sessions: {} },
  promptStyleDirty: false,
  promptStyleReference: null,
  canvasRuns: {},
  lastExportedAt: null,
  builtInSkill: {
    id: "seedance-script-director2",
    label: "Seedance Script Director",
    publicPath: "/skills/seedance-script-director2",
  },
};

export function createFreshProject(title = "") {
  return {
    ...defaultProject,
    id: `project-${Date.now()}`,
    title,
    savedAt: new Date().toISOString(),
    thinkingSteps: [],
  };
}
