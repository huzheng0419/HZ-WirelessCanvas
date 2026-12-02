const DEFAULT_MAX_CHUNK_CHARS = 5200;
const DEFAULT_RETRIES = 2;
const DEFAULT_CONCURRENCY = 3;
const ASSET_SKILL_ID = "seedance-script-director3";

function text(value) {
  return String(value ?? "").trim();
}

function compact(value, limit = 1200) {
  const content = text(value).replace(/\s+/g, " ");
  return content.length > limit ? `${content.slice(0, limit)}…` : content;
}

function normalizeName(value) {
  return text(value)
    .replace(/[\s，。！？、；：：“”‘’（）()《》【】\[\]{}<>·_\-—/\\]/g, "")
    .toLowerCase();
}

function unique(items) {
  return [...new Set((items || []).map(text).filter(Boolean))];
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function sceneId(scene, index) {
  return text(scene?.id || scene?.sceneId || scene?.code || `scene-${index + 1}`);
}

function sceneTitle(scene, index) {
  return text(scene?.title || scene?.heading || scene?.name || scene?.location || `第${index + 1}场`);
}

function sceneBody(scene) {
  return [scene?.rawText, scene?.beat, scene?.description, scene?.dialogue]
    .map(text)
    .filter(Boolean)
    .join("\n");
}

function normalizeScenes(project = {}) {
  if (Array.isArray(project.script) && project.script.length) {
    return project.script.map((scene, index) => ({
      ...scene,
      id: sceneId(scene, index),
      title: sceneTitle(scene, index),
      location: text(scene?.location),
      time: text(scene?.time),
      rawText: sceneBody(scene),
    }));
  }
  if (Array.isArray(project.script?.scenes) && project.script.scenes.length) {
    return project.script.scenes.map((scene, index) => ({
      ...scene,
      id: sceneId(scene, index),
      title: sceneTitle(scene, index),
      location: text(scene?.location),
      time: text(scene?.time),
      rawText: sceneBody(scene),
    }));
  }
  const raw = text(project.scriptSource?.text || project.scriptText || project.script);
  return raw ? [{ id: "scene-1", title: "完整剧本", location: "", time: "", rawText: raw }] : [];
}

function formatSceneForExtraction(scene, index) {
  return [
    `【场次 ${index + 1}】`,
    `sceneId: ${scene.id}`,
    `标题: ${scene.title || "未命名"}`,
    scene.location ? `地点: ${scene.location}` : "",
    scene.time ? `时间: ${scene.time}` : "",
    scene.rawText || scene.beat || scene.description || scene.dialogue || "",
  ].filter(Boolean).join("\n");
}

function splitLongScene(sceneText, maxChars) {
  if (sceneText.length <= maxChars) return [sceneText];
  const parts = [];
  let cursor = 0;
  while (cursor < sceneText.length) {
    parts.push(sceneText.slice(cursor, cursor + maxChars));
    cursor += maxChars;
  }
  return parts;
}

export function scriptTextWithSceneMeta(project = {}) {
  return normalizeScenes(project)
    .map((scene, index) => formatSceneForExtraction(scene, index))
    .join("\n\n");
}

export function buildScriptAssetChunks(project = {}, options = {}) {
  const maxChars = Math.max(80, Number(options.maxChars || options.maxChunkChars || DEFAULT_MAX_CHUNK_CHARS));
  const scenes = normalizeScenes(project);
  const chunks = [];
  let current = [];
  let currentIds = [];
  let currentStart = 0;
  let currentLength = 0;

  const flush = () => {
    if (!current.length) return;
    chunks.push({
      index: chunks.length + 1,
      sceneStart: currentStart + 1,
      sceneEnd: currentStart + current.length,
      sceneIds: [...currentIds],
      text: current.join("\n\n"),
    });
    current = [];
    currentIds = [];
    currentStart = 0;
    currentLength = 0;
  };

  scenes.forEach((scene, index) => {
    const sceneText = formatSceneForExtraction(scene, index);
    if (sceneText.length > maxChars) {
      flush();
      splitLongScene(sceneText, maxChars).forEach((part) => {
        chunks.push({
          index: chunks.length + 1,
          sceneStart: index + 1,
          sceneEnd: index + 1,
          sceneIds: [scene.id],
          text: part,
        });
      });
      return;
    }

    const nextLength = currentLength ? currentLength + 2 + sceneText.length : sceneText.length;
    if (current.length && nextLength > maxChars) flush();
    if (!current.length) currentStart = index;
    current.push(sceneText);
    currentIds.push(scene.id);
    currentLength = currentLength ? currentLength + 2 + sceneText.length : sceneText.length;
  });

  flush();
  return chunks;
}

function parseJsonLike(content) {
  const raw = text(content);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    // continue
  }
  const block = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (block) {
    try {
      return JSON.parse(block[1].trim());
    } catch {
      // continue
    }
  }
  const first = raw.indexOf("{");
  const last = raw.lastIndexOf("}");
  if (first >= 0 && last > first) {
    try {
      return JSON.parse(raw.slice(first, last + 1));
    } catch {
      return null;
    }
  }
  return null;
}

function mergeText(existing, incoming, limit = 1800) {
  const values = unique([existing, incoming]);
  return compact(values.join("；"), limit);
}

function refsFromAsset(asset) {
  return unique([...(asset?.sceneRefs || []), ...(asset?.sceneIds || []), asset?.sceneId]);
}

function sceneLookup(project = {}) {
  const map = new Map();
  normalizeScenes(project).forEach((scene, index) => {
    const aliases = unique([scene.id, scene.title, scene.location, `场次${index + 1}`, `第${index + 1}场`]);
    aliases.forEach((alias) => map.set(normalizeName(alias), scene.id));
  });
  return map;
}

function normalizeRefs(refs, lookup) {
  return unique((refs || []).map((ref) => lookup.get(normalizeName(ref)) || text(ref)).filter(Boolean));
}

function fallbackId(kind, stamp, index) {
  return `${kind}-skill-${stamp}-${index + 1}`;
}

function firstNonEmpty(...values) {
  return values.map(text).find(Boolean) || "";
}

function mergeByName(items, kind, project, stamp) {
  const lookup = sceneLookup(project);
  const records = new Map();
  asArray(items).forEach((item) => {
    const name = firstNonEmpty(item?.name, item?.location, item?.title);
    if (!name) return;
    const key = normalizeName(name);
    const previous = records.get(key) || {};
    const sceneIds = unique([
      ...(previous.sceneIds || []),
      ...normalizeRefs(refsFromAsset(item), lookup),
    ]);
    const merged = {
      ...previous,
      ...item,
      name,
      kind,
      type: kind,
      origin: item?.origin || previous.origin || "skill-extracted",
      skillId: item?.skillId || previous.skillId || ASSET_SKILL_ID,
      sceneIds,
      sceneRefs: sceneIds,
      description: mergeText(previous.description, item?.description || item?.visual || item?.appearance || item?.function),
      assetPrompt: firstNonEmpty(item?.assetPrompt, previous.assetPrompt),
      referenceImage: firstNonEmpty(item?.referenceImage, previous.referenceImage),
    };
    if (kind === "character") merged.role = firstNonEmpty(item?.role, previous.role, item?.identity, "剧情角色");
    if (kind === "scene") merged.location = firstNonEmpty(item?.location, previous.location, name);
    if (kind === "prop") {
      merged.category = firstNonEmpty(item?.category, previous.category, "剧情道具");
      merged.function = mergeText(previous.function, item?.function || item?.use, 800);
    }
    records.set(key, merged);
  });
  return [...records.values()].map((item, index) => ({
    id: item.id || fallbackId(kind, stamp, index),
    ...item,
    sceneCount: item.sceneCount || item.sceneIds?.length || 1,
  }));
}

function mergeScenes(scriptScenes, project) {
  const lookup = sceneLookup(project);
  const records = new Map();
  asArray(scriptScenes).forEach((scene, index) => {
    const id = lookup.get(normalizeName(scene?.id)) || text(scene?.id || `scene-${index + 1}`);
    const previous = records.get(id) || {};
    records.set(id, {
      ...previous,
      ...scene,
      id,
      title: firstNonEmpty(scene?.title, previous.title, scene?.heading, id),
      location: firstNonEmpty(scene?.location, previous.location),
      characterNames: unique([...(previous.characterNames || []), ...(scene?.characterNames || []), ...(scene?.characters || [])]),
      propNames: unique([...(previous.propNames || []), ...(scene?.propNames || []), ...(scene?.props || [])]),
    });
  });
  return [...records.values()];
}

function fillAssetPrompts(payload, templates = {}) {
  const scenes = asArray(payload.scenes).map((asset) => ({
    ...asset,
    assetPrompt: asset.assetPrompt || buildScenePrompt(asset, templates.scene || ""),
  }));
  return {
    characters: asArray(payload.characters).map((asset) => ({
      ...asset,
      assetPrompt: asset.assetPrompt || buildCharacterPrompt(asset, templates.character || ""),
    })),
    scenes,
    locations: scenes,
    props: asArray(payload.props).map((asset) => ({
      ...asset,
      assetPrompt: asset.assetPrompt || buildPropPrompt(asset, templates.prop || ""),
    })),
  };
}

function replacePlaceholder(template, prefix, replacement) {
  const escaped = String(prefix).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return String(template || "").replace(new RegExp(`\\[${escaped}[^\\]]*\\]`, "g"), replacement);
}

function buildCharacterPrompt(asset, template) {
  if (!template) return compact(`${asset.name}，${asset.role || "剧情角色"}，${asset.description || "按剧本保持外形、服装和身份一致"}`, 1200);
  let result = template;
  result = result.replaceAll("[角色名或代称]", asset.name || "角色");
  result = replacePlaceholder(result, "一句话总结角色身份", asset.description || `${asset.name}，${asset.role || "剧情角色"}，保持跨镜头身份与服装一致。`);
  result = replacePlaceholder(result, "约 280-360 个中文字符。写清年龄段", `${asset.name}，${asset.role || "剧情角色"}，写实单人角色资产，脸型、骨相、眉眼、鼻梁、嘴唇、下颌轮廓清楚，真实皮肤纹理、毛孔细腻、细腻微纹理，加强皮肤纹理，强化面部轮廓，完整保留原生皮肤瑕疵感，毛孔轻微泛红，拒绝过度磨皮和美化。`);
  result = replacePlaceholder(result, "约 280-360 个中文字符。写清发型轮廓", `${asset.description || asset.name || "角色"}的发型、妆容与服装按剧本身份保持一致，腰部以上服装结构、材质、纹样、颜色明确，非手持配饰稳定，不使用手持道具。`);
  return result;
}

function buildScenePrompt(asset, template) {
  if (!template) return compact(`${asset.name || asset.location}，${asset.description || "无人空镜场景资产，保留人物合成空间"}`, 1200);
  let result = template;
  const name = asset.name || asset.location || "场景";
  result = result.replaceAll("[场景名称]", name);
  result = replacePlaceholder(result, "一句话总结时代", asset.description || `${name}，剧本主要场景，保留空间功能、陈设与真实光源。`);
  result = result.replace("[时代/风格]的[具体地点]，[室内/室外]，[时间与天气]，[核心功能]", `${name}，${asset.location || name}，时间天气按剧本，核心功能清楚可见`);
  result = replacePlaceholder(result, "核心主体陈设", "核心陈设");
  result = replacePlaceholder(result, "描述远处/背景", "描述远处与背景");
  result = replacePlaceholder(result, "描述木、石", "描述木、石、金属、布料、玻璃等");
  result = replacePlaceholder(result, "用天气、光线", "用天气、光线和陈设状态");
  result = replacePlaceholder(result, "描述主光源", "描述主光源、辅助光和色彩关系");
  return result;
}

function buildPropPrompt(asset, template) {
  if (!template) return compact(`${asset.name}，${asset.category || "剧情道具"}，${asset.description || asset.function || "白底单体道具资产，材质、状态和使用痕迹清楚"}`, 1200);
  let result = template;
  const name = asset.name || "道具";
  result = result.replaceAll("[道具名称]", name);
  result = replacePlaceholder(result, "一句话总结道具的时代", asset.description || `${name}，${asset.category || "剧情道具"}，核心材质、状态和视觉识别点清楚。`);
  result = result.replaceAll("[道具类别]", asset.category || "剧情道具");
  result = result.replaceAll("[核心识别特征]", asset.description || asset.function || "核心识别特征清楚");
  result = result.replaceAll("[主色]", "剧本指定主色");
  result = result.replaceAll("[辅助色]", "材质辅助色");
  result = result.replaceAll("[旧化/宝石/金属点缀色]", "旧化或材质点缀色");
  result = result.replaceAll("[正面/三分之四角度/俯视角]", "三分之四角度");
  return result;
}

export function mergeCompactAssetExtractions(results = [], project = {}, options = {}) {
  const stamp = options.stamp || Date.now();
  const compactPayload = {
    scriptScenes: mergeScenes(results.flatMap((result) => asArray(result?.scriptScenes)), project),
    characters: mergeByName(results.flatMap((result) => asArray(result?.characters)), "character", project, stamp),
    scenes: mergeByName(results.flatMap((result) => asArray(result?.locations || result?.scenes)), "scene", project, stamp),
    props: mergeByName(results.flatMap((result) => asArray(result?.props)), "prop", project, stamp),
  };
  return fillAssetPrompts(compactPayload, options.templates || {});
}

function buildChunkPrompt({ chunk, chunkCount }) {
  return `【任务】只从下面这段剧本中提取角色、场景、道具和场次关系。不要生成分镜，不要写生图长提示词，不要输出 Markdown。\n\n【范围】片段 ${chunk.index}/${chunkCount}，场次 ${chunk.sceneStart}-${chunk.sceneEnd}。\n\n【提取要求】\n1. 角色：只提取真实人物/生物角色，保留身份、外貌、服装、关系和出现的 sceneRefs。\n2. 场景：只提取可复用空间地点，保留地点、时间天气、核心陈设和 sceneRefs。\n3. 道具：提取会影响画面连续性或生图一致性的关键物品，保留类别、功能、材质、状态和 sceneRefs。\n4. sceneRefs 必须使用原文 sceneId，不要使用“图1/图2”。\n5. 输出必须是 JSON：{"scriptScenes":[{"id":"sceneId","title":"场次标题","location":"地点","characterNames":["角色"],"propNames":["道具"]}],"characters":[{"name":"角色名","role":"身份","description":"可见外形与服装","sceneRefs":["sceneId"]}],"locations":[{"name":"地点名","location":"地点","description":"空间和陈设","sceneRefs":["sceneId"]}],"props":[{"name":"道具名","category":"类别","function":"剧情作用","description":"造型材质状态","sceneRefs":["sceneId"]}]}。\n\n【剧本片段】\n${chunk.text}`;
}

/** 判断是否为超时/中止类错误：上游僵死或用户中断时重试大概率仍失败。 */
function isAbortLikeError(error) {
  const name = error?.name;
  const message = String(error?.message || "");
  return name === "AbortError"
    || name === "TimeoutError"
    || /(aborted|timeout|timed out|请求超时)/i.test(message);
}

async function callChunk({ chatCompletion, systemPrompt, userPrompt, maxTokens, retries }) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const result = await chatCompletion({
        systemPrompt,
        userPrompt,
        temperature: 0.1,
        maxTokens,
      });
      const parsed = parseJsonLike(result?.content || result);
      if (!parsed) throw new Error("LLM 返回内容无法解析为 JSON");
      return parsed;
    } catch (error) {
      lastError = error;
      // 超时/中止是持续性、非瞬态问题，重试只会把失败拖成数倍超时，立即放弃。
      if (isAbortLikeError(error) || attempt >= retries) break;
    }
  }
  throw lastError;
}

export async function extractAssetsFromScriptChunks({
  project,
  skillContext = "",
  chatCompletion,
  templates = {},
  normalizePayload,
  onProgress,
  maxChunkChars = DEFAULT_MAX_CHUNK_CHARS,
  maxTokens = 5000,
  retries = DEFAULT_RETRIES,
  concurrency = DEFAULT_CONCURRENCY,
} = {}) {
  if (typeof chatCompletion !== "function") throw new Error("缺少画布 LLM 调用函数");
  const chunks = buildScriptAssetChunks(project, { maxChars: maxChunkChars });
  if (!chunks.length) throw new Error("剧本为空，请先导入或生成剧本");

  const systemPrompt = `${skillContext}\n\n【长剧本资产提取器】\n你只负责结构化提取场次、角色、场景和道具。保持输出紧凑 JSON。角色卡、场景卡、道具卡的完整生图提示词由后端按 Skill 模板生成，所以这里不要输出长篇 assetPrompt。`;
  const successes = [];
  const failures = [];
  const total = chunks.length;
  const maxWorkers = Math.max(1, Math.min(Number(concurrency) || DEFAULT_CONCURRENCY, total));
  let cursor = 0;
  let completed = 0;

  async function runWorker() {
    while (cursor < total) {
      const chunk = chunks[cursor];
      cursor += 1;
      try {
        onProgress?.({ current: chunk.index, completed, total, concurrency: maxWorkers, status: "processing", sceneStart: chunk.sceneStart, sceneEnd: chunk.sceneEnd });
        const parsed = await callChunk({
          chatCompletion,
          systemPrompt,
          userPrompt: `场次 ${chunk.sceneStart}-${chunk.sceneEnd}\n\n${buildChunkPrompt({ chunk, chunkCount: total })}`,
          maxTokens,
          retries,
        });
        successes.push({ chunk, parsed });
        completed += 1;
        onProgress?.({ current: chunk.index, completed, total, concurrency: maxWorkers, status: "done", sceneStart: chunk.sceneStart, sceneEnd: chunk.sceneEnd });
      } catch (error) {
        failures.push({ chunk, error });
        completed += 1;
        onProgress?.({ current: chunk.index, completed, total, concurrency: maxWorkers, status: "failed", sceneStart: chunk.sceneStart, sceneEnd: chunk.sceneEnd, error: error?.message || String(error) });
      }
    }
  }

  await Promise.all(Array.from({ length: maxWorkers }, () => runWorker()));

  if (!successes.length) {
    const message = failures.map((item) => `场次 ${item.chunk.sceneStart}-${item.chunk.sceneEnd}: ${item.error?.message || item.error}`).join("；");
    throw new Error(`画布 LLM 代理错误：${message || "fetch failed"}`);
  }

  successes.sort((a, b) => a.chunk.index - b.chunk.index);
  const merged = mergeCompactAssetExtractions(successes.map((item) => item.parsed), project, { templates });
  const normalized = typeof normalizePayload === "function" ? normalizePayload(merged, project) : merged;
  return {
    ...normalized,
    scriptScenes: merged.scriptScenes,
    extraction: {
      chunkCount: chunks.length,
      failedChunkCount: failures.length,
      concurrency: maxWorkers,
      partial: failures.length > 0,
      failures: failures.map((item) => ({ sceneStart: item.chunk.sceneStart, sceneEnd: item.chunk.sceneEnd, message: item.error?.message || String(item.error) })),
    },
  };
}

export default {
  scriptTextWithSceneMeta,
  buildScriptAssetChunks,
  mergeCompactAssetExtractions,
  extractAssetsFromScriptChunks,
};
