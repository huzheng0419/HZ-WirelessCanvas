/**
 * 一致性管理引擎（Consistency Management Engine）
 *
 * 纯逻辑，不依赖 LLM。负责：
 * - 角色一致性：标准化角色描述，跨镜头自动注入
 * - 场景一致性：标准化场景描述，跨镜头自动注入
 * - 一致性检查：比对镜头间的角色/场景差异，标记不一致
 * - 角色库管理：项目内角色的增删改查
 *
 * 用途：AI 视频生成中最关键的问题——跨镜头人物和场景一致性。
 */

// ==================== 角色描述模板 ====================

/**
 * 角色描述字段顺序（一致性 Prompt 的标准结构）
 */
export const characterFields = [
  { key: "gender", label: "性别", en: "gender" },
  { key: "age", label: "年龄", en: "age" },
  { key: "bodyType", label: "体型", en: "body type" },
  { key: "hair", label: "发型发色", en: "hair" },
  { key: "face", label: "面部特征", en: "facial features" },
  { key: "clothing", label: "服装", en: "clothing" },
  { key: "accessories", label: "标志物/配饰", en: "accessories" },
  { key: "gait", label: "步态/动作习惯", en: "gait" },
];

// ==================== 场景描述模板 ====================

export const sceneFields = [
  { key: "location", label: "地点", en: "location" },
  { key: "time", label: "时间", en: "time of day" },
  { key: "weather", label: "天气", en: "weather" },
  { key: "architecture", label: "建筑/空间结构", en: "architecture" },
  { key: "furniture", label: "主要家具/道具", en: "furniture and props" },
  { key: "colorScheme", label: "色彩方案", en: "color scheme" },
  { key: "lightingSource", label: "光源", en: "light source" },
];

// ==================== 角色库 ====================

/**
 * 创建标准化角色
 */
export function createCharacter(data = {}) {
  return {
    id: data.id || `CHAR-${Date.now()}`,
    name: data.name || "未命名角色",
    role: data.role || "主要角色",
    description: data.description || "",
    gender: data.gender || "",
    age: data.age || "",
    bodyType: data.bodyType || "",
    hair: data.hair || "",
    face: data.face || "",
    clothing: data.clothing || "",
    accessories: data.accessories || "",
    gait: data.gait || "",
    referenceImage: data.referenceImage || "",
    consistencyKey: data.consistencyKey || "",
  };
}

/**
 * 生成角色的一致性描述文本（英文，用于注入 Prompt）
 */
export function generateCharacterConsistencyText(character) {
  const parts = [];
  if (character.gender) parts.push(`${character.gender}`);
  if (character.age) parts.push(`${character.age} years old`);
  if (character.bodyType) parts.push(`${character.bodyType} build`);
  if (character.hair) parts.push(`${character.hair} hair`);
  if (character.face) parts.push(`${character.face}`);
  if (character.clothing) parts.push(`wearing ${character.clothing}`);
  if (character.accessories) parts.push(`with ${character.accessories}`);
  if (character.gait) parts.push(`${character.gait} movement`);

  const text = parts.join(", ");
  return text ? `[Character: ${character.name}] ${text}` : "";
}

/**
 * 生成角色的中文描述（用于 UI 显示）
 */
export function generateCharacterDescription(character) {
  const parts = [];
  if (character.gender) parts.push(character.gender);
  if (character.age) parts.push(`${character.age}岁`);
  if (character.bodyType) parts.push(character.bodyType);
  if (character.hair) parts.push(character.hair);
  if (character.clothing) parts.push(`穿${character.clothing}`);
  if (character.accessories) parts.push(`佩戴${character.accessories}`);
  return parts.join("，") || "暂无详细描述";
}

// ==================== 场景库 ====================

/**
 * 创建标准化场景
 */
export function createScene(data = {}) {
  return {
    id: data.id || `SCENE-${Date.now()}`,
    name: data.name || "未命名场景",
    description: data.description || "",
    location: data.location || "",
    time: data.time || "",
    weather: data.weather || "",
    architecture: data.architecture || "",
    furniture: data.furniture || "",
    colorScheme: data.colorScheme || "",
    lightingSource: data.lightingSource || "",
    referenceImage: data.referenceImage || "",
  };
}

/**
 * 生成场景的一致性描述文本（英文，用于注入 Prompt）
 */
export function generateSceneConsistencyText(scene) {
  const parts = [];
  if (scene.location) parts.push(`${scene.location}`);
  if (scene.time) parts.push(`${scene.time}`);
  if (scene.weather) parts.push(`${scene.weather} weather`);
  if (scene.architecture) parts.push(`${scene.architecture}`);
  if (scene.furniture) parts.push(`with ${scene.furniture}`);
  if (scene.colorScheme) parts.push(`${scene.colorScheme} color palette`);
  if (scene.lightingSource) parts.push(`${scene.lightingSource} lighting`);

  const text = parts.join(", ");
  return text ? `[Scene: ${scene.name}] ${text}` : "";
}

// ==================== 跨镜头一致性注入 ====================

/**
 * 为单个镜头注入一致性文本
 * @param {Object} shot - 镜头数据
 * @param {Array} characters - 项目角色库
 * @param {Array} scenes - 项目场景库
 * @returns {Object} { shot, consistencyText, characterIds, sceneId }
 */
export function injectConsistencyToShot(shot, characters = [], scenes = []) {
  const consistencyParts = [];

  // 识别镜头中出现的角色（通过 description 中的名字匹配）
  const shotCharacters = characters.filter((c) => {
    if (shot.characterIds && shot.characterIds.includes(c.id)) return true;
    return shot.description && (shot.description.includes(c.name) || shot.description.includes(c.name?.toLowerCase?.()));
  });

  shotCharacters.forEach((c) => {
    const text = generateCharacterConsistencyText(c);
    if (text) consistencyParts.push(text);
  });

  // 识别镜头场景
  let shotScene = null;
  if (shot.sceneId) {
    shotScene = scenes.find((s) => s.id === shot.sceneId);
  }
  if (!shotScene && scenes.length > 0) {
    // 默认使用第一个场景
    shotScene = scenes[0];
  }
  if (shotScene) {
    const text = generateSceneConsistencyText(shotScene);
    if (text) consistencyParts.push(text);
  }

  return {
    shot,
    consistencyText: consistencyParts.join(". "),
    characterIds: shotCharacters.map((c) => c.id),
    sceneId: shotScene?.id || null,
  };
}

/**
 * 为所有镜头批量注入一致性
 */
export function injectConsistencyToShots(shots, characters = [], scenes = []) {
  return shots.map((shot) => injectConsistencyToShot(shot, characters, scenes));
}

// ==================== 一致性检查 ====================

/**
 * 检查两个镜头之间的角色一致性
 * @returns {Array} 不一致项列表
 */
export function checkCharacterConsistency(shotA, shotB, characters = []) {
  const issues = [];

  // 检查角色是否在两个镜头中都出现但描述不一致
  characters.forEach((char) => {
    const inA = shotA.description?.includes(char.name) || shotA.characterIds?.includes(char.id);
    const inB = shotB.description?.includes(char.name) || shotB.characterIds?.includes(char.id);

    if (inA && inB) {
      // 两个镜头都有这个角色，检查服装是否一致
      if (char.clothing) {
        const aHasClothing = shotA.description?.includes(char.clothing.split(" ")[0]);
        const bHasClothing = shotB.description?.includes(char.clothing.split(" ")[0]);
        if (aHasClothing && !bHasClothing) {
          issues.push({
            type: "clothing",
            character: char.name,
            message: `角色 ${char.name} 在镜头 ${shotA.code} 穿 ${char.clothing}，但镜头 ${shotB.code} 未提及相同服装`,
            severity: "warning",
          });
        }
      }
    }
  });

  return issues;
}

/**
 * 检查两个镜头之间的场景一致性
 */
export function checkSceneConsistency(shotA, shotB, scenes = []) {
  const issues = [];

  if (shotA.sceneId && shotB.sceneId && shotA.sceneId !== shotB.sceneId) {
    const sceneA = scenes.find((s) => s.id === shotA.sceneId);
    const sceneB = scenes.find((s) => s.id === shotB.sceneId);
    if (sceneA && sceneB) {
      issues.push({
        type: "scene_change",
        message: `场景从 ${sceneA.name} 切换到 ${sceneB.name}，请确认是否为有意的场景转换`,
        severity: "info",
      });
    }
  }

  // 检查光线是否一致（同场景不应有剧烈光线变化）
  if (shotA.sceneId === shotB.sceneId && shotA.lighting && shotB.lighting) {
    const hardLights = ["hard-light", "top-light", "under-light"];
    const softLights = ["soft-light", "practical"];
    const aIsHard = hardLights.includes(shotA.lighting);
    const bIsHard = hardLights.includes(shotB.lighting);
    if (aIsHard !== bIsHard) {
      issues.push({
        type: "lighting_inconsistency",
        message: `同场景内光线从 ${shotA.lighting} 变为 ${shotB.lighting}，可能导致视觉不连贯`,
        severity: "warning",
      });
    }
  }

  return issues;
}

/**
 * 全项目一致性检查
 * @returns {Object} { totalIssues, warnings, errors, byShot }
 */
export function runConsistencyCheck(shots, characters = [], scenes = []) {
  const allIssues = [];

  for (let i = 0; i < shots.length - 1; i++) {
    const charIssues = checkCharacterConsistency(shots[i], shots[i + 1], characters);
    const sceneIssues = checkSceneConsistency(shots[i], shots[i + 1], scenes);
    allIssues.push(...charIssues, ...sceneIssues);
  }

  return {
    totalIssues: allIssues.length,
    warnings: allIssues.filter((i) => i.severity === "warning"),
    errors: allIssues.filter((i) => i.severity === "error"),
    infos: allIssues.filter((i) => i.severity === "info"),
    issues: allIssues,
  };
}

// ==================== 角色/场景库管理 ====================

/**
 * 从剧本/分镜中自动提取角色
 */
export function extractCharactersFromShots(shots) {
  const found = new Map();
  const patterns = [
    /(一个|一位|一名)([^，。、\s]{2,10})/g,
    /([A-Z][a-z]+)\s*(man|woman|girl|boy|person)/g,
  ];

  shots.forEach((shot) => {
    if (!shot.description) return;
    patterns.forEach((pattern) => {
      let match;
      while ((match = pattern.exec(shot.description)) !== null) {
        const name = match[0];
        if (!found.has(name)) {
          found.set(name, createCharacter({ name, role: "自动提取" }));
        }
      }
    });
  });

  return Array.from(found.values());
}

/**
 * 从分镜中自动提取场景
 */
export function extractScenesFromShots(shots) {
  const found = new Map();
  const scenePatterns = [
    /(INT\.|EXT\.|内景|外景)[^，。\n]{2,30}/g,
    /在([^，。、\s]{2,15})(里|中|内|旁)/g,
  ];

  shots.forEach((shot) => {
    if (!shot.description) return;
    scenePatterns.forEach((pattern) => {
      let match;
      while ((match = pattern.exec(shot.description)) !== null) {
        const name = match[0].replace(/^(INT\.|EXT\.|内景|外景)\s*/, "");
        if (!found.has(name)) {
          found.set(name, createScene({ name, location: name }));
        }
      }
    });
  });

  return Array.from(found.values());
}

// ==================== 导出 ====================

export default {
  characterFields,
  sceneFields,
  createCharacter,
  createScene,
  generateCharacterConsistencyText,
  generateCharacterDescription,
  generateSceneConsistencyText,
  injectConsistencyToShot,
  injectConsistencyToShots,
  checkCharacterConsistency,
  checkSceneConsistency,
  runConsistencyCheck,
  extractCharactersFromShots,
  extractScenesFromShots,
};
