import { matchGenreTemplate, generateShotsFromTemplate } from "../data/genreTemplates";
import { getShotSize, getFocalLength, getCameraMovement, getLighting, getComposition } from "../data/cinemaGrammar";
import { buildPromptsForShots } from "../data/modelPromptTemplates";
import { extractCharactersFromShots, extractScenesFromShots, injectConsistencyToShots, generateCharacterConsistencyText, generateSceneConsistencyText } from "./consistencyService";
import { isTvcType, getTvcShotTemplate, convertShotsToTvc, validateProductAppearance, buildTvcPrompt, buildMultiPhaseVideoPrompt } from "../data/tvcDirector";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const thinkingTemplates = [
  "分析创意核心情绪与叙事目标",
  "匹配视觉风格与电影大师参考",
  "拆解三幕结构与关键节拍",
  "规划角色与场景资产清单",
  "设计镜头语言与景别节奏",
  "评估角色与场景一致性约束",
  "按目标模型重写 Prompt 策略",
];

export function createThinkingSteps() {
  return thinkingTemplates.map((text, index) => ({
    id: `think-${index}`,
    text,
    status: "pending",
  }));
}

export async function generateDirectorPackage(project, onThinkingUpdate) {
  if (!project.logline.trim()) {
    throw new Error("请先输入一个创意，AI Director 才能开始拆解。");
  }

  const steps = createThinkingSteps();
  if (onThinkingUpdate) onThinkingUpdate(steps);

  // Simulate thinking progression
  for (let i = 0; i < steps.length; i++) {
    await wait(280 + Math.random() * 200);
    steps[i].status = "done";
    if (i + 1 < steps.length) steps[i + 1].status = "thinking";
    if (onThinkingUpdate) onThinkingUpdate([...steps]);
  }

  await wait(400);

  const title = project.title === "Untitled Film" || project.title === "New Project"
    ? deriveTitle(project.logline)
    : project.title;

  const masterStyle = project.parameters.master || "Christopher Nolan";
  const modelId = project.parameters.model || "seedance";
  const videoType = project.parameters.type || "广告片";
  const duration = project.parameters.duration || 30;

  // 判断是否为 TVC 广告片
  const isTvc = isTvcType(videoType);

  let templateShots;
  let genreTemplate;

  if (isTvc) {
    // TVC 广告片：使用 TVC 专属分镜模板
    const tvcTemplate = getTvcShotTemplate(duration);
    templateShots = tvcTemplate.map((shot, index) => ({
      id: `shot-${index + 1}`,
      code: shot.code,
      beat: shot.beat,
      world: shot.world,
      sceneType: shot.sceneType,
      productVisible: shot.productVisible,
      size: shot.size,
      lens: shot.lens,
      movement: shot.movement,
      lighting: shot.lighting,
      composition: shot.composition,
      duration: shot.duration,
      description: shot.description,
      image: "",
      status: "已生成",
    }));
    genreTemplate = { name: "TVC 广告片", id: "tvc" };
  } else {
    // 其他类型：使用通用类型片模板
    genreTemplate = matchGenreTemplate(videoType);
    templateShots = generateShotsFromTemplate(genreTemplate, { logline: project.logline });
  }

  // 自动提取角色和场景
  const autoCharacters = extractCharactersFromShots(templateShots);
  const autoScenes = extractScenesFromShots(templateShots);

  // 为镜头注入一致性
  const shotsWithConsistency = injectConsistencyToShots(templateShots, autoCharacters, autoScenes);

  // TVC 产品出镜率验证
  let tvcValidation = null;
  if (isTvc) {
    tvcValidation = validateProductAppearance(templateShots);
  }

  return {
    title,
    status: "active",
    activeStep: "storyboard",
    activeView: "storyboard",
    thinkingSteps: steps.map((s) => ({ ...s, status: "done" })),
    ai: {
      status: "success",
      message: isTvc
        ? `已基于 TVC 广告导演 Skill 生成 ${templateShots.length} 个镜头（产品出镜率 ${tvcValidation?.visibleRate}%）`
        : `已基于「${genreTemplate.name}」模板生成策划、剧本、资产、分镜（${templateShots.length}个镜头）与 Prompt 草案`,
      progress: 100,
      suggestion: {
        level: isTvc && !tvcValidation?.passed ? "warning" : "info",
        title: isTvc ? "TVC 导演建议" : "导演建议",
        body: isTvc
          ? `已启用 TVC 广告导演 Skill。产品出镜率 ${tvcValidation?.visibleRate}%${tvcValidation?.passed ? "，符合铁律。" : "，未达 70% 铁律，建议调整分镜。"}${tvcValidation?.issues?.length ? ` 问题：${tvcValidation.issues.map(i => i.message).join("；")}` : ""}可在创意策划中调整画风方向和产品植入策略。`
          : `已使用「${genreTemplate.name}」分镜模板。自动提取 ${autoCharacters.length} 个角色和 ${autoScenes.length} 个场景，一致性描述已注入每个镜头。`,
      },
      error: null,
    },
    plan: {
      concept: `基于「${project.logline.slice(0, 40)}${project.logline.length > 40 ? "…" : ""}」，采用「${isTvc ? "TVC 广告导演 Skill" : genreTemplate.name}」叙事结构，通过光影对比与镜头节奏推进角色内心变化。`,
      audience: isTvc ? "品牌方、广告导演、目标消费者" : "AI 视频创作者、广告导演、短片创作团队",
      tone: `${masterStyle} 风格 / 高级 / 克制 / 电影感`,
      deliverables: isTvc
        ? ["TVC创意方案", "产品多视图", "分镜关键帧", "Multi-Phase视频脚本", "End Frame"]
        : ["导演阐述", "三幕结构", "角色资产", "关键分镜", "模型适配 Prompt"],
      master: masterStyle,
      model: modelId,
      genre: isTvc ? "TVC 广告片" : genreTemplate.name,
      isTvc,
      tvcArtStyle: project.parameters.tvcArtStyle || "A",
      tvcStrategy: project.parameters.tvcStrategy || "brand-world-crosscut",
      tvcValidation,
    },
    script: generateScript(project.logline, masterStyle),
    assets: generateAssets(),
    shots: shotsWithConsistency.map((item) => item.shot),
    characters: autoCharacters,
    scenes: autoScenes,
    prompts: [],
  };
}

function deriveTitle(logline) {
  const words = logline.trim().split(/\s+/).slice(0, 4).join(" ");
  return words || "Echoes of the City";
}

function generateScript(logline, master) {
  const base = [
    {
      id: "scene-1",
      title: "INT. 主场景 - 夜晚",
      beat: "角色处于静止状态，环境光勾勒轮廓，建立空间与情绪基调。",
      intent: "建立孤独、压抑、等待的基调，让观众进入角色的内心世界。",
    },
    {
      id: "scene-2",
      title: "INT. 主场景 - 夜晚 - 近景",
      beat: "角色与某个物件产生互动，微小动作暴露内心波动，环境声渐入。",
      intent: "把抽象情绪落到可拍摄的具体动作上，建立情感锚点。",
    },
    {
      id: "scene-3",
      title: "INT. 主场景 - 夜晚 - 窗边/出口",
      beat: "角色起身移动，光影发生变化，最终做出决定并离开画面。",
      intent: "完成从停滞到行动的情绪推进，留下开放式结尾。",
    },
  ];
  return base.map((scene, i) => ({
    ...scene,
    id: `scene-${i + 1}`,
    beat: `${scene.beat}（参考 ${master} 的镜头语言）`,
  }));
}

function generateAssets() {
  return [
    { id: "asset-1", type: "角色", name: "核心角色", status: "已锁定", consistency: 92, image: "/assets/frame-city-room.jpg" },
    { id: "asset-2", type: "场景", name: "主场景空间", status: "可生成", consistency: 88, image: "/assets/frame-city-wide.jpg" },
    { id: "asset-3", type: "道具", name: "关键物件", status: "需补充", consistency: 73, image: "/assets/frame-hands.jpg" },
    { id: "asset-4", type: "角色", name: "配角/群演", status: "待生成", consistency: 0, image: "/assets/frame-silhouette.jpg" },
  ];
}

function generateShots(master) {
  const shots = [
    { code: "01", size: "中景", lens: "24mm", movement: "固定机位", duration: 7, image: "/assets/frame-city-wide.jpg", description: "广角建立镜头，角色在空间中显得渺小，环境光勾勒轮廓。" },
    { code: "02", size: "近景", lens: "50mm", movement: "缓慢推进", duration: 5, image: "/assets/frame-close-face.jpg", description: "角色面部表情，眼神变化是情绪转折点，浅景深分离背景。" },
    { code: "03", size: "特写", lens: "85mm", movement: "轻微手持", duration: 4, image: "/assets/frame-hands.jpg", description: "手部与物件的互动，细节动作传递内心波动，高对比光影。" },
    { code: "04", size: "中景", lens: "35mm", movement: "背后跟拍", duration: 6, image: "/assets/frame-silhouette.jpg", description: "角色起身走向光源/出口，剪影效果，完成从停滞到行动。" },
  ];
  return shots.map((shot, i) => ({
    id: `shot-${i + 1}`,
    ...shot,
    description: `${shot.description}（${master} 风格参考）`,
    status: "已生成",
  }));
}

export async function regeneratePrompts(project) {
  if (!project.shots.length) {
    throw new Error("请先生成或添加分镜，再生成 Prompt。");
  }

  await wait(650);

  const modelId = project.parameters.model || "seedance";
  const master = project.parameters.master || "Christopher Nolan";
  const isTvc = project.plan?.isTvc || isTvcType(project.parameters.type);
  const artStyle = project.plan?.tvcArtStyle || project.parameters.tvcArtStyle || "A";
  const tvcStrategy = project.plan?.tvcStrategy || project.parameters.tvcStrategy || "brand-world-crosscut";

  // 构建一致性文本
  let consistencyText = "";
  if (project.characters && project.characters.length > 0) {
    consistencyText = project.characters
      .map((c) => generateCharacterConsistencyText(c))
      .filter(Boolean)
      .join(". ");
  }
  if (project.scenes && project.scenes.length > 0) {
    const sceneText = project.scenes
      .map((s) => generateSceneConsistencyText(s))
      .filter(Boolean)
      .join(". ");
    consistencyText = consistencyText ? `${consistencyText}. ${sceneText}` : sceneText;
  }

  const modelName = "Seedance 2.0";

  let prompts;

  if (isTvc) {
    // TVC 广告片：使用 6 层 Prompt 结构
    prompts = project.shots.map((shot, index) => {
      const tvcPrompt = buildTvcPrompt({
        artStyle,
        subject: shot.description || "产品主体",
        environment: shot.world === "品牌世界" ? "品牌世界使用场景" : "纯影棚产品世界",
        lighting: shot.lighting || "电影级布光",
        composition: `${shot.size || "中景"}，${shot.movement || "固定机位"}，${shot.composition || "三分法构图"}`,
        extra: consistencyText,
      });
      return {
        id: `prompt-${shot.id || index}`,
        target: modelName,
        shot: shot.code,
        text: tvcPrompt,
        negative: "低质量，模糊，变形，文字，水印，logo，静态，冻结",
        model: modelId,
        tvcWorld: shot.world,
        tvcSceneType: shot.sceneType,
        edited: false,
      };
    });

    // 生成 Multi-Phase 视频脚本（附加到第一个 prompt 或单独返回）
    const multiPhaseScript = buildMultiPhaseVideoPrompt({
      shots: project.shots,
      artStyle,
      productDescription: project.logline?.slice(0, 50) || "产品",
      placementStrategy: tvcStrategy,
    });

    // 将 Multi-Phase 脚本附加到返回结果（通过第一个 prompt 的 multiPhase 字段）
    if (prompts[0]) {
      prompts[0].multiPhaseScript = multiPhaseScript;
    }
  } else {
    // 其他类型：使用模型专属模板
    prompts = buildPromptsForShots(project.shots, modelId, {
      consistencyText,
      directorStyle: `${master} inspired visual language`,
    }).map((p, index) => ({
      id: `prompt-${project.shots[index]?.id || index}`,
      target: modelName,
      shot: p.shot,
      text: p.text,
      negative: p.negative,
      model: p.model,
      edited: false,
    }));
  }

  return prompts;
}

function generateEnglishPrompt(shot, master, params) {
  const mood = params.mood || "cinematic, restrained, emotional";
  const light = params.lightStyle || "low-key, high contrast";
  const color = params.colorStyle || "cool teal tones";
  return [
    `Cinematic shot, ${shot.size}, ${shot.lens}, ${shot.movement}.`,
    shot.description,
    `${master} inspired visual language, ${mood}, ${light}, ${color}.`,
    `Character consistency maintained, film grain, production-ready AI video prompt, 24fps.`,
  ].join(" ");
}

function generateChinesePrompt(shot, master, params) {
  const mood = params.mood || "电影感、克制、情绪饱满";
  const light = params.lightStyle || "低光、高对比";
  const color = params.colorStyle || "冷调蓝绿";
  return [
    `电影级镜头，${shot.size}，${shot.lens}，${shot.movement}。`,
    shot.description,
    `参考${master}的视觉语言，${mood}，${light}，${color}。`,
    `保持角色一致性，胶片颗粒感，24帧，专业 AI 视频生成 Prompt。`,
  ].join("");
}

export async function generateSingleShotPrompt(shot, project) {
  await wait(300);
  const modelId = project.parameters.model || "seedance";
  const master = project.parameters.master || "Christopher Nolan";
  const modelName = "Seedance 2.0";
  const isChinese = modelId === "seedance";
  const text = isChinese
    ? `电影级镜头，${shot.size}，${shot.lens}，${shot.movement}。${shot.description}参考${master}的视觉语言。保持角色一致性，胶片颗粒感。`
    : `Cinematic shot, ${shot.size}, ${shot.lens}, ${shot.movement}. ${shot.description} ${master} inspired, character consistent, film grain.`;
  return { id: `prompt-${shot.id}`, target: modelName, shot: shot.code, text, edited: false };
}
