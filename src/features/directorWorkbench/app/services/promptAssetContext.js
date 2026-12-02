const PUNCTUATION = /[\s，。！？、；：：“”‘’（）()《》【】\[\]{}<>·_\-—/\\]/g;

function normalize(value) {
  return String(value || "").replace(PUNCTUATION, "").toLowerCase();
}

function clean(value, limit = 1200) {
  const text = String(value || "").trim();
  if (!text) return "";
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function assetKind(asset, fallbackKind = "") {
  const raw = String(asset?.kind || asset?.type || fallbackKind).toLowerCase();
  if (raw.includes("character") || raw.includes("角色") || raw.includes("人物")) return "character";
  if (raw.includes("scene") || raw.includes("场景") || raw.includes("地点")) return "scene";
  if (raw.includes("prop") || raw.includes("道具") || raw.includes("物品")) return "prop";
  return fallbackKind;
}

function assetImage(asset) {
  return asset?.referenceImage || asset?.image || asset?.generatedImage || "";
}

/** 每类资产最多作为参考图的数量上限。 */
export const REFERENCE_LIMITS = { characters: 4, scenes: 2, props: 2 };

/** 判断一个 URL 能否作为真实参考图：过滤空值与提取时填入的占位图。 */
export function isUsableAssetImage(url) {
  if (!url) return false;
  const u = String(url).trim();
  if (!u) return false;
  if (u.startsWith("/assets/")) return false; // 提取资产时填入的占位图
  return true;
}

/** 取资产真实参考图 URL：referenceImage > image > generatedImage，并过滤占位图。 */
export function assetReferenceUrl(asset) {
  return [asset?.referenceImage, asset?.image, asset?.generatedImage].find(isUsableAssetImage) || "";
}

/** 从已匹配的资产结果提取参考图 URL，按类型上限并过滤占位图。 */
export function referenceUrlsFromMatches(matches = {}, options = {}) {
  const limits = { ...REFERENCE_LIMITS, ...(options.limits || {}) };
  const pick = (list, max) =>
    (list || [])
      .map((asset) => ({ asset, url: assetReferenceUrl(asset) }))
      .filter((item) => item.url)
      .slice(0, max)
      .map((item) => item.url);
  const characters = pick(matches.characters, limits.characters);
  const scenes = pick(matches.scenes, limits.scenes);
  const props = pick(matches.props, limits.props);
  return { characters, scenes, props, urls: [...characters, ...scenes, ...props] };
}

/** 统一入口：按文本匹配资产并提取真实参考图 URL（单镜头/多宫格/对比视图共用）。 */
export function matchReferenceAssets(project = {}, targetText = "", options = {}) {
  const matches = matchPromptAssets(project, targetText);
  return { matches, ...referenceUrlsFromMatches(matches, options) };
}

function assetKey(asset, kind) {
  return asset?.id || `${kind}:${normalize(asset?.name || asset?.location || asset?.fileName)}`;
}

function mergeAsset(existing, incoming, kind) {
  const merged = { ...(existing || {}), ...incoming, kind };
  merged.referenceImage = assetImage(incoming) || assetImage(existing);
  merged.image = incoming?.image || existing?.image || merged.referenceImage;
  return merged;
}

/** 收集项目中的角色/场景资产，并把资产卡片上的最新图片同步进来。 */
export function collectPromptAssets(project = {}) {
  const records = new Map();
  const append = (items, fallbackKind) => {
    (items || []).forEach((item) => {
      if (!item) return;
      const kind = assetKind(item, fallbackKind);
      if (kind !== "character" && kind !== "scene" && kind !== "prop") return;
      const key = assetKey(item, kind);
      records.set(key, mergeAsset(records.get(key), item, kind));
    });
  };
  // assets 最后合并，以采用用户在资产卡片中替换/生成后的最新图片。
  append(project.characters, "character");
  append(project.scenes, "scene");
  append(project.props, "prop");
  append(project.assets, "");
  return [...records.values()].filter((asset) => asset.name || asset.location);
}

function aliasesFor(asset) {
  const values = [asset.name, asset.location];
  if (asset.fileName) values.push(String(asset.fileName).replace(/\.[^.]+$/, ""));
  return [...new Set(values.map(normalize).filter((value) => value.length >= 2))];
}

function scoreAsset(asset, normalizedText, kind) {
  let score = 0;
  aliasesFor(asset).forEach((alias) => {
    if (normalizedText.includes(alias)) score = Math.max(score, alias.length + 10);
  });
  if (kind === "scene") {
    const location = normalize(asset.location);
    if (location && normalizedText.includes(location)) score += 8;
  }
  return score;
}

/**
 * 根据「当前这一组 Prompt 文本」自动匹配其中明确提到的角色/场景/道具。
 * 只接受资产名称/地点在本组文本中的明确命中：
 * - 不把匹配场次的整段原文/beat/对白并入匹配文本（那会把同场次但本组未出现的人/物带入）；
 * - 不再因为资产关联到某场次（sceneIds/sceneRefs）就强制纳入；
 * 从而保证提交给模型的只是本组真正提到的资产，而不是项目里的全部资产。
 * （第三个参数 sourceScenes 仅为兼容旧调用保留，不再用于扩大匹配范围。）
 */
export function matchPromptAssets(project = {}, targetText = "") {
  const normalizedText = normalize(targetText);
  const ranked = collectPromptAssets(project)
    .map((asset) => ({ asset, score: scoreAsset(asset, normalizedText, asset.kind) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);
  return {
    characters: ranked.filter((item) => item.asset.kind === "character").map((item) => item.asset),
    scenes: ranked.filter((item) => item.asset.kind === "scene").map((item) => item.asset),
    props: ranked.filter((item) => item.asset.kind === "prop").map((item) => item.asset),
  };
}

function assetLine(asset) {
  const label = asset.name || asset.location || "未命名资产";
  const identity = asset.kind === "character"
    ? clean(asset.role || "角色身份未填写", 240)
    : asset.kind === "scene"
      ? clean(asset.location || asset.name || "场景地点未填写", 240)
      : clean(asset.category || asset.function || "剧情道具", 240);
  const description = clean(asset.description, 700) || "暂无补充描述";
  const prompt = clean(asset.assetPrompt, 1400);
  const image = clean(assetImage(asset), 1000);
  return [
    `${asset.kind === "character" ? "角色" : asset.kind === "scene" ? "场景" : "道具"}「${label}」`,
    `${asset.kind === "character" ? "身份" : asset.kind === "scene" ? "地点" : "类别/作用"}：${identity}`,
    `一致性描述：${description}`,
    prompt ? `资产规范：${prompt}` : "",
    image ? `对应参考图（已自动标注为「${label}」，不是待用户解释的图序号）：${image}` : "对应参考图：未提供",
  ].filter(Boolean).join("；");
}

export function formatMatchedAssetContext(matches, heading = "自动匹配角色、场景与道具资产") {
  const characters = matches?.characters || [];
  const scenes = matches?.scenes || [];
  const props = matches?.props || [];
  return [
    `【${heading}｜后端调用前已完成】`,
    "以下对应关系来自项目资产库，名称与身份/空间关系为权威约束。直接使用资产名称，不要要求用户说明“图1是谁、图2是什么场景”，不要把未匹配资产强行写进剧情。",
    `匹配角色（${characters.length}）：${characters.length ? "" : "无明确命中"}`,
    ...characters.map(assetLine),
    `匹配场景（${scenes.length}）：${scenes.length ? "" : "无明确命中"}`,
    ...scenes.map(assetLine),
    `匹配道具（${props.length}）：${props.length ? "" : "无明确命中"}`,
    ...props.map(assetLine),
  ].join("\n");
}

/** 生成全剧 Prompt 时提交一次资产目录，并逐场明确自动匹配结果。 */
export function buildProjectPromptAssetContext(project = {}) {
  const scriptScenes = project.script || [];
  const sceneMappings = scriptScenes.map((scene, index) => {
    const sceneText = [scene?.title, scene?.location, scene?.rawText, scene?.beat, scene?.dialogue].filter(Boolean).join("\n");
    const matches = matchPromptAssets(project, sceneText, [scene]);
    const characters = matches.characters.map((asset) => asset.name).filter(Boolean).join("、") || "无明确命中";
    const scenes = matches.scenes.map((asset) => asset.name || asset.location).filter(Boolean).join("、") || "无明确命中";
    const props = matches.props.map((asset) => asset.name).filter(Boolean).join("、") || "无明确命中";
    return `场次${index + 1}「${scene?.title || scene?.location || "未命名"}」→ 角色：${characters}；场景：${scenes}；道具：${props}`;
  });
  const allMatches = scriptScenes.reduce((result, scene) => {
    const sceneText = [scene?.title, scene?.location, scene?.rawText, scene?.beat, scene?.dialogue].filter(Boolean).join("\n");
    const matched = matchPromptAssets(project, sceneText, [scene]);
    matched.characters.forEach((asset) => result.characters.set(assetKey(asset, "character"), asset));
    matched.scenes.forEach((asset) => result.scenes.set(assetKey(asset, "scene"), asset));
    matched.props.forEach((asset) => result.props.set(assetKey(asset, "prop"), asset));
    return result;
  }, { characters: new Map(), scenes: new Map(), props: new Map() });
  // 没有结构化场次时，直接以完整剧本文本匹配。
  if (!scriptScenes.length) {
    const matched = matchPromptAssets(project, project.scriptSource?.text || "");
    matched.characters.forEach((asset) => allMatches.characters.set(assetKey(asset, "character"), asset));
    matched.scenes.forEach((asset) => allMatches.scenes.set(assetKey(asset, "scene"), asset));
    matched.props.forEach((asset) => allMatches.props.set(assetKey(asset, "prop"), asset));
  }
  return [
    formatMatchedAssetContext({
      characters: [...allMatches.characters.values()],
      scenes: [...allMatches.scenes.values()],
      props: [...allMatches.props.values()],
    }),
    sceneMappings.length ? `【逐场资产映射】\n${sceneMappings.join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
}

/** 给最终 Prompt 注入精简的自动匹配约束，确保本地降级结果也使用正确资产。 */
export function injectMatchedAssetsIntoPrompt(promptText, project = {}, sourceScenes = []) {
  const matches = matchPromptAssets(project, promptText, sourceScenes);
  if (!matches.characters.length && !matches.scenes.length && !matches.props.length) return promptText;
  const lines = [
    "自动匹配资产：",
    ...matches.characters.map((asset) => `角色「${asset.name}」＝${clean(asset.role || asset.description, 320) || "沿用角色资产"}${assetImage(asset) ? `；参考图：${assetImage(asset)}` : ""}`),
    ...matches.scenes.map((asset) => `场景「${asset.name || asset.location}」＝${clean(asset.location || asset.description, 320) || "沿用场景资产"}${assetImage(asset) ? `；参考图：${assetImage(asset)}` : ""}`),
    ...matches.props.map((asset) => `道具「${asset.name}」＝${clean(asset.description || asset.function, 320) || "沿用道具资产的造型、材质和状态"}${assetImage(asset) ? `；参考图：${assetImage(asset)}` : ""}`),
  ];
  const block = lines.join("\n");
  return String(promptText || "").includes("【基础设定】")
    ? String(promptText).replace("【基础设定】", `【基础设定】\n${block}`)
    : `${block}\n\n${promptText}`;
}

export default {
  collectPromptAssets,
  matchPromptAssets,
  formatMatchedAssetContext,
  buildProjectPromptAssetContext,
  injectMatchedAssetsIntoPrompt,
  REFERENCE_LIMITS,
  isUsableAssetImage,
  assetReferenceUrl,
  referenceUrlsFromMatches,
  matchReferenceAssets,
};
