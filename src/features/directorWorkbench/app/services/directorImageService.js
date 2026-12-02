import { generateExternalImage } from "../../../../services/generation";
import {
  advancedProviderModelOptions,
  advancedProvidersForNode,
  externalImageSizeFor,
} from "../../../../utils/advancedProviders";
import { resolveDirectorStyleContext } from "./seedanceSkillService";
import {
  assetReferenceUrl,
  formatMatchedAssetContext,
  matchPromptAssets,
  matchReferenceAssets,
  REFERENCE_LIMITS,
} from "./promptAssetContext";

export function directorImageProviders(settings) {
  return advancedProvidersForNode(settings?.advancedProviders, "image");
}

export function directorImageModels(provider) {
  return provider ? advancedProviderModelOptions(provider, "image") : [];
}

export function directorProviderLabel(provider) {
  return provider?.name || provider?.label || provider?.id || "未命名平台";
}

export async function generateDirectorImage({
  providerId,
  providerModel,
  prompt,
  aspectRatio = "16:9",
  sizeLevel = "2K",
  negativePrompt = "无文字，无水印，无畸形结构，无多余人物，无廉价CG感，无模糊",
  images = [],
}) {
  if (!providerId) throw new Error("请先在右侧 AI 助手中选择可用的生图平台和模型");
  if (!providerModel) throw new Error("请选择生图模型");
  if (!String(prompt || "").trim()) throw new Error("当前卡片没有可用于生图的 Prompt");

  const result = await generateExternalImage({
    providerId,
    providerModel,
    model: providerModel,
    prompt: String(prompt).trim(),
    negativePrompt,
    negative: negativePrompt,
    size: externalImageSizeFor(aspectRatio, sizeLevel),
    n: 1,
    images: images.filter(Boolean),
    providerParams: {
      aspectRatio,
      aspect_ratio: aspectRatio,
      imageSize: sizeLevel,
      image_size: sizeLevel,
    },
  });

  const url = result.imageUrls?.[0] || result.remoteImageUrls?.[0];
  if (!url) throw new Error("API 已返回，但没有获得图片地址");
  return {
    url,
    providerId,
    providerModel,
    provider: result.provider,
    generatedAt: new Date().toISOString(),
  };
}

export function assetImagePrompt(asset) {
  if (asset.assetPrompt) return asset.assetPrompt;
  if (asset.kind === "character" || asset.type === "角色") {
    return `## 高细节腰部以上半身肖像角色卡提示词\n\n### 角色：${asset.name}\n角色设定解析：以导入参考图为身份与外形依据，生成可复用写实角色资产。\n\n主体：\n> 单人写实角色，真实皮肤纹理、毛孔细腻、细腻微纹理，加强皮肤纹理，强化面部轮廓，完整保留原生皮肤瑕疵感，毛孔轻微泛红，拒绝过度磨皮和美化，中性克制表情。\n\n发型发饰妆容与服装：\n> 严格保持参考图中的发型、妆容、服装结构、材质与颜色，不增加手持物。\n\n背景：\n> 纯白色背景。\n\n画质：\n> 写实高细节半身肖像摄影，平视镜头，面部清晰，服装材质清楚，边缘干净，光线均匀。\n\n构图：\n> 单人腰部以上半身构图，正面面对镜头，头部和上半身完整，可见双手自然垂直下放，无手持物，无表演姿势，无其他人物，无环境，四周留白干净。`;
  }
  if (asset.kind === "prop" || asset.type === "道具") {
    return `## 白底单体道具资产图提示词\n\n### 道具：${asset.name}\n类别与剧情作用：${asset.category || "剧情道具"}；${asset.function || "保持剧本指定的使用方式与状态连续"}。\n造型描述：${asset.description || "严格依据参考图保持造型、比例、材质、颜色、磨损和状态"}。\n\n主体：\n> 单个完整道具，真实物理结构与材质，所有关键部件清晰，保持剧本规定的当前状态。\n\n背景与构图：\n> 纯白色无缝背景，单体居中，完整展示，不裁切，四周留白。\n\n摄影和画质：\n> 写实产品资产摄影，平视或轻微俯视，均匀柔光，边缘清晰，高清材质细节。\n\n负面约束：\n> 无人物、无手、无环境、无额外物品、无包装文字、无字幕、无水印、无悬浮、无结构畸变。`;
  }
  return `## 场景资产空镜提示词\n\n### 场景资产：${asset.name}\n场景设定解析：以导入参考图为空间与材质依据，生成可复用影视场景资产。\n\n描述：\n> 一张影视级干净空镜背景资产图，画面中没有人物、没有剪影、没有动作场面、没有正在发生的剧情。\n\n主体与核心陈设：\n> 保持参考图核心陈设与空间关系，形成清晰前景、中景、背景层次，保留人物调度空间。\n\n环境背景：\n> 门窗、建筑延伸和空间出口清楚，无景深虚化、散景或背景模糊。\n\n材质与细节：\n> 保持参考图中的真实材质、磨损与使用痕迹。\n\n情绪氛围：\n> 用真实光源、陈设状态与空间留白表达氛围。\n\n摄影和画质：\n> 平视稳定透视，影视级场景美术资产图，高清细节，边缘清晰，无畸变。\n\n光影与色彩：\n> 光线、色温与明暗关系遵循参考图。\n\n构图：\n> 干净空镜构图，中心或主要通道留出人物合成空间。负面约束：无人、无剪影、无手部、无动物、无动作场面、无水印、无文字、无景深虚化。`;
}

/** 组装单镜头的匹配文本：描述 + 标题 + 意图 + 节拍 + 所属 Seedance Prompt。 */
export function storyboardShotText(project, shot) {
  const matchingPrompt = (project.prompts || []).find((prompt) => prompt.shotIds?.includes(shot.id));
  return [shot.description, shot.title, shot.intent, shot.beat, matchingPrompt?.text].filter(Boolean).join("\n");
}

/**
 * 单镜头生图的统一产物：一次匹配，同时产出「提示词 + 参考图」，
 * 保证文字注入的资产与实际传入的参考图来自同一份匹配结果。
 */
export function storyboardShotContext(project, shot) {
  const matchingPrompt = (project.prompts || []).find((prompt) => prompt.shotIds?.includes(shot.id));
  const directorStyle = resolveDirectorStyleContext(project);
  const { matches, urls } = matchReferenceAssets(project, storyboardShotText(project, shot));
  const prompt = [
    `电影分镜静帧，镜头 ${shot.code}。`,
    `剧情事实与动作：${shot.description}`,
    `摄影参数：${shot.size}，${shot.lens}，${shot.movement}，画幅 ${project.parameters?.aspectRatio || "16:9"}。`,
    directorStyle?.instruction || "使用当前项目的写实电影摄影语言，不改变剧情、人物关系、对白和事件顺序。",
    matchingPrompt?.text ? `所属 Seedance 组：${matchingPrompt.text}` : "",
    formatMatchedAssetContext(matches, "当前分镜自动匹配资产"),
    "只使用当前分镜明确命中的角色、场景与道具；道具的造型、材质、状态、所在位置和持握/使用方式必须连续，不得添加未命中的道具。",
    "输出一张写实电影分镜静帧，无字幕、无水印、无界面文字。",
  ].filter(Boolean).join("\n");
  return { prompt, references: urls, matches };
}

export function storyboardImagePrompt(project, shot) {
  return storyboardShotContext(project, shot).prompt;
}

/** 由镜头数自动选宫格：4→四宫格，5-6→六宫格，7-9→九宫格。 */
export function storyboardGridLayout(shotCount) {
  if (shotCount === 4) return { columns: 2, rows: 2, label: "四宫格" };
  if (shotCount >= 5 && shotCount <= 6) return { columns: 3, rows: 2, label: "六宫格" };
  if (shotCount >= 7 && shotCount <= 9) return { columns: 3, rows: 3, label: "九宫格" };
  return null;
}

/**
 * 多宫格参考图：对每个镜头分别匹配，按资产 id 去重合并，再按类型上限截取。
 * 避免「全局匹配把其他镜头的资产带进来」，也避免把占位图当作真实参考。
 */
function storyboardGridReferenceUrls(project, shots) {
  const buckets = { characters: [], scenes: [], props: [] };
  shots.forEach((shot) => {
    const matches = matchPromptAssets(project, storyboardShotText(project, shot));
    const push = (list, bucket) => {
      (list || []).forEach((asset) => {
        const url = assetReferenceUrl(asset);
        if (!url) return;
        const key = asset?.id || url;
        if (!bucket.some((item) => item.key === key)) bucket.push({ key, url });
      });
    };
    push(matches.characters, buckets.characters);
    push(matches.scenes, buckets.scenes);
    push(matches.props, buckets.props);
  });
  return [
    ...buckets.characters.slice(0, REFERENCE_LIMITS.characters).map((item) => item.url),
    ...buckets.scenes.slice(0, REFERENCE_LIMITS.scenes).map((item) => item.url),
    ...buckets.props.slice(0, REFERENCE_LIMITS.props).map((item) => item.url),
  ];
}

/** 多宫格生图的统一产物：逐镜头匹配 + 去重参考图，同时产出提示词与参考图。 */
export function storyboardGridImageGeneration(project, shots) {
  const layout = storyboardGridLayout(shots.length);
  if (!layout) return { prompt: "", references: [] };
  const prompts = shots.map((shot, index) => `【第${index + 1}格／镜头${shot.code}】\n${storyboardImagePrompt(project, shot)}`);
  const prompt = [
    `影视分镜板，严格 ${layout.columns} 列 × ${layout.rows} 行的${layout.label}，总共 ${shots.length} 格。`,
    "每格是独立、清晰、无缝的电影静帧；按从左到右、从上到下的顺序对应下列镜头。不得合并镜头、不得漏格、不得添加文字、字幕、水印、编号或界面。",
    ...prompts,
  ].join("\n\n");
  return { prompt, references: storyboardGridReferenceUrls(project, shots) };
}

export function storyboardGridImagePrompt(project, shots) {
  return storyboardGridImageGeneration(project, shots).prompt;
}
