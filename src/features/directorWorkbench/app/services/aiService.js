/**
 * AI Service 接口层
 *
 * 当前使用 Mock 实现。后续接入真实 API 时：
 * 1. 新建 realAiService.js，实现相同的函数签名
 * 2. 将下方 import 从 mockAiService 改为 realAiService
 * 3. 所有调用方无需修改
 *
 * 也可以通过环境变量 VITE_AI_SERVICE=mock|real 动态切换。
 *
 * API 配置优先级：
 * 1. 环境变量 VITE_AI_SERVICE=real 强制使用真实 API
 * 2. 设置中心中已启用且填写了 API Key 的模型 → 自动使用真实 API
 * 3. 以上都不满足 → 回退到 Mock 模式
 */

import { createThinkingSteps } from "./mockAiService";
import { readApiConfig, readRelayConfig } from "../hooks/useSettings";
import { generateImage as relayImageGen } from "./relayApiService";
import { canvasChatCompletion as relayChat, ensureCanvasLlmAvailable, isCanvasLlmAvailable } from "./canvasLlmService";
import {
  applyPromptOutputSettings,
  isAutoProjectDuration,
  loadAssetPromptTemplates,
  loadSeedanceSkillContext,
  normalizeSkillAssetPayload,
  promptGroupDurations,
  resolveDirectorStyleContext,
  extractAssetsWithSkill as quickExtractAssetsWithSkill,
} from "./seedanceSkillService";
import { computeSceneStats } from "./sceneExportService";
import { buildProjectPromptAssetContext, injectMatchedAssetsIntoPrompt } from "./promptAssetContext";
import { buildScriptAssetChunks, extractAssetsFromScriptChunks, scriptTextWithSceneMeta } from "./scriptAssetExtractionService";
import { resolveCreativeAgent, loadCreativeAgentSkillContext, buildAgentStepSystemPrompt, buildAgentStepUserPrompt, buildAgentSelfCheckSystemPrompt, buildAgentCheckpointSystemPrompt } from "./creativeAgentService";

const FORCE_REAL = import.meta.env.VITE_AI_SERVICE === "real";

function stripAssetPrompts(payload = {}) {
  const strip = (items = []) => items.map(({ assetPrompt, ...item }) => item);
  return {
    ...payload,
    characters: strip(payload.characters || []),
    scenes: strip(payload.scenes || []),
    props: strip(payload.props || []),
  };
}

/**
 * 判断画布 LLM 独立 API Key 是否可用
 * （模型在右侧 AI 助手中选择，API Key 在画布设置中配置）
 */
function shouldUseRelayLlm() {
  return isCanvasLlmAvailable();
}

/**
 * 判断中转站生图是否可用
 */
function shouldUseRelayImage() {
  const relay = readRelayConfig();
  if (!relay) return false;
  return relay.general?.useRelayForImage !== false;
}

/**
 * 判断当前模型是否应使用真实 API
 * @param {string} modelId - 模型 ID（当前仅支持 seedance）
 * @returns {boolean}
 */
function shouldUseRealApi(modelId) {
  if (FORCE_REAL) return true;
  const cfg = readApiConfig(modelId);
  return Boolean(cfg);
}

/**
 * 获取当前激活的 API 配置（供 UI 显示）
 */
function getActiveApiConfig(modelId) {
  return readApiConfig(modelId);
}

/**
 * 真实 API 调用占位（后续替换为实际 fetch）
 * 当用户在设置中心配置了 API Key 后，将走这里
 */
async function realApiCall(endpoint, payload, modelId) {
  const cfg = readApiConfig(modelId);
  if (!cfg) throw new Error(`未找到 ${modelId} 的 API 配置`);

  // TODO: 替换为各模型的真实 API 调用
  // 示例：
  // const res = await fetch(`${cfg.baseUrl}/${endpoint}`, {
  //   method: "POST",
  //   headers: {
  //     "Authorization": `Bearer ${cfg.apiKey}`,
  //     "Content-Type": "application/json",
  //   },
  //   body: JSON.stringify({ model: cfg.model, ...payload }),
  // });
  // if (!res.ok) throw new Error(`API ${res.status}: ${res.statusText}`);
  // return res.json();

  console.warn(`[AI Service] 真实 API 尚未实现，回退到 Mock。模型: ${modelId}, Endpoint: ${endpoint}`);
  return null; // 返回 null 让调用方回退到 Mock
}

/**
 * 尝试解析一段可能是 JSON 的字符串，失败返回 null。
 */
function tryParseJson(str) {
  if (!str) return null;
  try {
    return JSON.parse(str);
  } catch {
    return null;
  }
}

/**
 * 清洗 LLM 输出中常见的 JSON 瑕疵：
 * - 弯/全角引号（“ ” ＂）仅在充当 JSON 字符串分隔符时转回半角双引号；
 *   内容里用作标点的中文引号（如「“后备箱视角”」）保留原样，避免破坏合法内容。
 * - 对象/数组结尾多余的逗号（模型常见的 `,}` `,]`）去除。
 */
function sanitizeJsonText(text) {
  if (!text) return "";
  let s = String(text);
  // 右弯/全角引号紧跟在 , } ] 之前 → 是字符串结束分隔符
  s = s.replace(/[\u201D\uFF02](?=\s*[,}\]])/g, '"');
  // 左弯/全角引号紧跟在 { [ , : 或空白之后 → 是字符串开始分隔符
  s = s.replace(/([{\[,:\s])[\u201C\uFF02]/g, '$1"');
  // 去掉对象/数组结尾多余逗号
  s = s.replace(/,\s*([}\]])/g, "$1");
  return s;
}

/**
 * 从 LLM 响应中提取 JSON（处理 markdown 代码块包裹、前后解释文字、BOM、
 * 以及因 max_tokens 截断导致的残缺 JSON、LLM 误用的弯引号等情况）。
 */
function extractJson(text) {
  if (!text) return null;
  const raw = String(text).replace(/^\uFEFF/, "").trim();
  if (!raw) return null;

  const candidates = [raw];
  // 2) 提取 ```json ... ```（或 ``` ... ```）代码块，兼容大小写与多余空白
  const fencePattern = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match;
  while ((match = fencePattern.exec(raw))) {
    candidates.push(match[1].trim());
  }
  // 3) 提取首个 { 到最后一个 } 区间
  const firstBrace = raw.indexOf("{");
  if (firstBrace !== -1) {
    const lastBrace = raw.lastIndexOf("}");
    candidates.push(lastBrace > firstBrace ? raw.slice(firstBrace, lastBrace + 1) : raw.slice(firstBrace));
  }

  for (const candidate of candidates) {
    let parsed = tryParseJson(candidate);
    if (parsed) return parsed;
    parsed = tryParseJson(sanitizeJsonText(candidate));
    if (parsed) return parsed;
    const repaired = repairTruncatedJson(candidate);
    if (repaired) return repaired;
    const repairedSan = repairTruncatedJson(sanitizeJsonText(candidate));
    if (repairedSan) return repairedSan;
  }
  return null;
}

/**
 * 尝试修复被截断的 JSON：补全未闭合的字符串/数组/对象，并清理残缺尾部。
 * 仅当存在明显未闭合结构（大概率因 max_tokens 截断）时生效；否则返回 null 交由上层报错。
 */
function repairTruncatedJson(str) {
  if (!str) return null;
  const stack = [];
  let inString = false;
  let escaped = false;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{" || ch === "[") {
      stack.push(ch === "{" ? "}" : "]");
    } else if (ch === "}" || ch === "]") {
      if (stack.length && stack[stack.length - 1] === ch) stack.pop();
    }
  }
  // 没有任何未闭合结构，说明不是截断问题，交给上层报错
  if (!stack.length) return null;

  let repaired = str.trimEnd();
  // 清理残缺尾部：去掉悬挂的逗号/冒号；字符串在值中途被截断时补一个闭合引号，
  // 随后按 LIFO 依次补全未闭合的 ] / }。
  repaired = repaired.replace(/[,:]\s*$/, "");
  if (inString) repaired += '"';
  while (stack.length) repaired += stack.pop();
  return tryParseJson(repaired);
}

/**
 * 判断一段输入更像「已有剧本」还是「创意想法」。
 * 依据：场景标题标记（【场景 / 场景X / 第X场 / INT. / 外景 等）或多行「角色名：」对白。
 */
export function looksLikeScript(text) {
  const t = String(text || "").trim();
  if (t.length < 20) return false;
  if (/【场景|场景\s*\d|第\s*[一二三四五六七八九十\d]+\s*场|INT\.|EXT\.|内景|外景|FADE\s*IN/i.test(t)) return true;
  const dialogueLines = t
    .split(/\r?\n/)
    .filter((line) => /^\s*[\p{Script=Han}A-Za-z0-9_·]{1,20}\s*[：:]/u.test(line))
    .length;
  return dialogueLines >= 2;
}

/**
 * 中转站 LLM：生成完整导演工程包
 */
async function relayGenerateDirectorPackage(project, onThinkingUpdate) {
  // 创意策划 Agent：按视频类型分派到对应 Skill（超级编剧大师 / TVC 广告导演），注入其方法论并约束产出。
  const videoType = project.videoType || project.parameters?.type || "";
  const creativeAgent = resolveCreativeAgent(videoType);
  const skillBlock = creativeAgent
    ? (await loadCreativeAgentSkillContext(creativeAgent.id).catch((error) => {
        console.warn(`[创意策划 Agent] Skill 读取失败，已跳过注入（${creativeAgent.id}）`, error?.message || error);
        return "";
      }))
    : "";
  const systemPrompt = `${skillBlock}

你是一位资深 AI 视频导演和制片总监。用户会给你一个创意想法和视频参数，你需要输出完整的导演工程包，包括：创意策划、剧本大纲、资产清单、分镜表。

请严格以 JSON 格式输出，不要输出任何解释文字。JSON 结构如下：
{
  "plan": {
    "logline": "一句话故事梗概",
    "synopsis": "详细剧情概要 200-400字",
    "targetAudience": "目标受众",
    "keyMessage": "核心信息",
    "tone": "整体调性"
  },
  "script": {
    "title": "剧本标题",
    "scenes": [
      {
        "id": "S01",
        "heading": "场景标题 如：INT. 便利店 - 夜",
        "description": "场景描述",
        "dialogue": "对话内容（无则留空）",
        "duration": 5
      }
    ]
  },
  "assets": [
    {
      "id": "A01",
      "name": "资产名称",
      "type": "character|location|prop|reference",
      "description": "资产描述",
      "consistencyKey": "一致性关键词"
    }
  ],
  "shots": [
    {
      "id": "SH01",
      "code": "01",
      "sceneId": "S01",
      "size": "景别 如：中景/特写/全景",
      "lens": "焦段 如：35mm/50mm/85mm",
      "movement": "镜头运动 如：固定/推轨/手持",
      "angle": "角度 如：平视/仰拍/俯拍",
      "description": "镜头内容描述",
      "duration": 4,
      "image": ""
    }
  ]
}

分镜数量根据创意复杂度决定，一般 4-8 个镜头。每个镜头的 image 字段留空字符串。`;

  const agentDirective = creativeAgent
    ? (creativeAgent.id === "storyShort"
        ? `
【剧情短片 · 创作指引】
本片为 5-10 分钟叙事短片（视频类型：${videoType}）。请遵循已注入的「超级编剧大师」方法论：
1. 创意策划（plan.logline / plan.synopsis）遵循"目标+阻碍"、锐利的 Logline，与一段话故事提要（含主角、处境、事件、走向，语气暗示全片气质）。
2. 剧本遵循单一核心事件、四段式结构（起因→发展→高潮→结局），第一幕开场前 15 秒必须有一个"不太对"的日常画面作为视觉钩子。
3. 场景必须包含激励事件与"一切尽失"时刻；每个场景写清地点/时间、动作描写与口语化对白，用动作代替解释，避免直白对话，禁心理描写、禁括号暗示、禁说教。
4. 每个场景的 duration 为该场景预估秒数（对白约 200-250 字≈1 分钟，动作/蒙太奇按画面数量估算）。
5. 人物有明确的 Want / Need / 一次不可逆的弧光变化；结局展示"新常态"。
请按上述规范输出，但仍严格保持下方 JSON 结构。`
        : `
【TVC 广告片 · 创作指引】
本片为广告片 / TVC（视频类型：${videoType}）。请遵循已注入的「TVC 广告导演 Skill」方法论：
1. 围绕产品展开，明确产品、产品参考图与时长（15s/30s/60s），选择产品植入策略（产品电影化拆解 / 品牌世界穿梭 / 生活方式短片）。
2. 从 5 种画风方向（A 真人实拍 / B 电影剧照 / C 3A 游戏CG / D 高精CG引擎 / E 特定美学）中确定一种，给出画质与风格锚定。
3. 分镜与 script/scenes 请按 TVC 结构：品牌世界/产品世界交替、Match Cut、产品 Hero、End Frame；每个场景写清产品可见性。
4. 遵守 6 层 Prompt 结构（画质/主体/环境/光影/构图/风格）与产品出镜率铁律（≥70%、无产品格≤2、禁止连续 3 格以上无产品）。
5. shots 覆盖完整时长，含 Hook、核心卖点、Hero 与 End Frame，并标注 productVisible。
请按上述规范输出，但仍严格保持下方 JSON 结构。`)
    : "";
  const userPrompt = `创意想法：
${project.logline || project.idea || "（用户未输入创意）"}
${agentDirective}

视频参数：
- 类型：${videoType}
- 时长：${project.parameters?.duration || "未指定"}秒
- 分辨率：${project.parameters?.resolution || "未指定"}
- 视频模型：${project.parameters?.model || "未指定"}
- 风格参考：${project.parameters?.master || "未指定"}

请输出完整的导演工程包 JSON。`;

  try {
    // 更新思考步骤
    if (onThinkingUpdate) {
      const steps = createThinkingSteps();
      steps.forEach((s, i) => {
        if (i < 2) s.status = "done";
        else if (i === 2) s.status = "processing";
      });
      onThinkingUpdate(steps);
    }

    let result = await relayChat({
      systemPrompt,
      userPrompt,
      temperature: 0.8,
      maxTokens: 8000,
    });
    // 推理模型可能把额度先用于 reasoning，或单次输出被 max_tokens 截断。
    // 仅在明确因长度截断（finish_reason=length 导致 content 为空或解析失败）时，
    // 以更大额度自动重试一次（与 Seedance Script Director 3 Skill 的截断处理保持一致）。
    const parseOrNull = (content) => extractJson(content);
    let parsed = parseOrNull(result.content);
    if (!parsed && result.finishReason === "length") {
      console.warn("[Relay LLM] 首次输出被截断，正在以更大额度自动重试");
      result = await relayChat({
        systemPrompt,
        userPrompt,
        temperature: 0.8,
        maxTokens: 16000,
      });
      parsed = parseOrNull(result.content);
    }
    if (!parsed) {
      console.warn("[Relay LLM] 无法解析 JSON 响应", (result.content || "").slice(0, 200));
      const hint = result.finishReason === "length"
        ? "（输出已截断，请切换输出额度更大的模型，或缩短创意描述、减少分镜/剧本长度后重试）"
        : "";
      throw new Error(`LLM 返回内容无法解析为导演工程包 JSON${hint}`);
    }

    // 标记所有思考步骤完成
    if (onThinkingUpdate) {
      const steps = createThinkingSteps();
      steps.forEach((s) => (s.status = "done"));
      onThinkingUpdate(steps);
    }

    return {
      plan: parsed.plan,
      script: parsed.script,
      assets: parsed.assets || [],
      shots: parsed.shots || [],
      ai: {
        status: "success",
        message: `已通过中转站 LLM（${result.model}）生成导演工程包`,
        progress: 100,
        error: null,
        suggestion: null,
      },
    };
  } catch (error) {
    throw error;
  }
}

/**
 * 中转站 LLM：重新生成所有 Prompt
 */
async function relayRegeneratePrompts(project) {
  if (!project.shots || project.shots.length === 0) {
    throw new Error("没有可生成的分镜，请先生成分镜");
  }

  const systemPrompt = `你是一位资深 AI 视频 Prompt 工程师。根据分镜表和视频模型参数，为每个镜头生成高质量的 AI 视频生成 Prompt。

请严格以 JSON 格式输出：
{
  "prompts": [
    {
      "shot": "镜头编号 如：01",
      "text": "完整的英文 Prompt，包含：景别、焦段、镜头运动、光线、色彩、构图、主体动作、环境描述、风格关键词",
      "negative": "负面提示词（可选）"
    }
  ]
}

Prompt 要求：
- 使用英文
- 包含具体的摄影参数（镜头、焦段、运动、光线）
- 包含构图和画面描述
- 包含风格和质感关键词
- 每个 Prompt 100-200 词`;

  const shotsSummary = project.shots
    .map((s) => `镜头 ${s.code}: ${s.size}, ${s.lens}, ${s.movement}, ${s.description}`)
    .join("\n");

  const userPrompt = `视频模型：${project.parameters?.model || "通用"}
分辨率：${project.parameters?.resolution || "1080p"}

分镜表：
${shotsSummary}

请为每个镜头生成 AI 视频 Prompt JSON。`;

  try {
    const result = await relayChat({
      systemPrompt,
      userPrompt,
      temperature: 0.7,
      maxTokens: 3000,
    });

    const parsed = extractJson(result.content);
    if (!parsed || !parsed.prompts) {
      console.warn("[Relay LLM] Prompt 生成 JSON 解析失败", result.content.slice(0, 200));
      throw new Error("LLM 返回内容无法解析为 Prompt JSON");
    }

    return parsed.prompts;
  } catch (error) {
    throw error;
  }
}

/**
 * 中转站生图：生成单张图片
 */
async function relayGenerateImage(prompt, size = "1024x1024") {
  try {
    const result = await relayImageGen({ prompt, size, n: 1 });
    return result.images[0]?.url || result.images[0]?.b64_json || null;
  } catch (error) {
    console.warn("[Relay Image] 生图失败", error.message);
    return null;
  }
}

function scriptTextWithMeta(project) {
  return scriptTextWithSceneMeta(project);
}

export const aiService = {
  /**
   * 使用内置 seedance-script-director3 从剧本提取角色、场景与道具。
   * 画布 LLM 可用时，由 LLM 直接从剧本原文提取完整资产（含 assetPrompt），不依赖正则预提取；
   * 未配置 LLM 或调用失败时明确报错，避免悄悄退回正则而产生错误资产。
   */
  async extractAssetsWithSeedanceSkill(project) {
    const onProgress = typeof arguments[1] === "function" ? arguments[1] : null;
    let quickPayload = null;
    try {
      quickPayload = stripAssetPrompts(await quickExtractAssetsWithSkill(project, { assetPrompts: false }));
      onProgress?.({
        status: "quick",
        progress: 42,
        message: `快速扫描完成：先得到 ${quickPayload.characters?.length || 0} 个角色、${quickPayload.scenes?.length || 0} 个场景、${quickPayload.props?.length || 0} 个道具，正在并发精提取`,
        payload: {
          ...quickPayload,
          props: quickPayload.props || [],
          extraction: { mode: "quick", precise: false },
        },
      });
    } catch (quickError) {
      console.warn("[Seedance Script Director 3] 快速扫描失败，继续尝试精提取", quickError?.message || quickError);
    }
    const skillContext = await loadSeedanceSkillContext("assets");
    if (!await ensureCanvasLlmAvailable()) {
      if (quickPayload) {
        return {
          ...quickPayload,
          props: quickPayload.props || [],
          extraction: {
            mode: "quick",
            precise: false,
            warning: "未配置 LLM 独立 API Key，仅完成快速扫描；配置后可重新提取完整资产与道具。",
          },
        };
      }
      throw new Error("Seedance Script Director 3 Skill 需要先在画布设置中配置「LLM 独立 API Key」，并在 AI 助手中选择模型");
    }
    try {
      const result = await extractAssetsFromScriptChunks({
        project,
        skillContext,
        chatCompletion: relayChat,
        templates: await loadAssetPromptTemplates(),
        normalizePayload: normalizeSkillAssetPayload,
        onProgress: (event) => {
          const total = event.total || 1;
          const completed = event.completed || 0;
          const base = 42;
          const progress = Math.min(96, Math.round(base + (completed / total) * (96 - base)));
          const range = `场次 ${event.sceneStart}-${event.sceneEnd}`;
          const statusText = event.status === "failed" ? "失败" : event.status === "done" ? "完成" : "处理中";
          onProgress?.({
            ...event,
            progress,
            message: `精提取 ${completed}/${total}（并发 ${event.concurrency || 1}）：${range} ${statusText}`,
          });
        },
        concurrency: 3,
      });
      return {
        ...result,
        extraction: {
          ...(result.extraction || {}),
          mode: "precise",
          precise: true,
        },
      };
    } catch (error) {
      console.warn("[Seedance Script Director 3] 资产提取失败", error.message);
      throw error;
    }
  },

  /**
   * 按 seedance-script-director3 快速模式生成固定 00-15 秒 Prompt，并同步产出分镜数据。
   */
  async generateSeedancePrompts(project, options = {}) {
    // 严格 Agent 模式：prompt 生成必须走 LLM + seedance-script-director3 skill。
    // 未配置 LLM 直接报错，绝不静默降级到本地模板（本地模板不读取 SKILL，格式会与 skill 不一致）。
    if (!await ensureCanvasLlmAvailable()) {
      throw new Error("Prompt 生成需要先在画布设置中配置「LLM 独立 API Key」，并在 AI 助手中选择模型");
    }
    const skillContext = await loadSeedanceSkillContext("storyboard");
    const directorStyle = resolveDirectorStyleContext(project);
    const masterInstruction = directorStyle?.instruction || "未指定导演视觉参考";
    const params = project.parameters || {};
    const pct = (value, fallback) => `${Math.round(Number(value ?? fallback) * 100)}%`;
    const directorParams = `导演参数：风格强度 ${pct(params.rhythm, 0.62)}；剧情强度 ${pct(params.drama, 0.68)}；镜头密度 ${pct(params.shotDensity, 0.74)}；运动幅度 ${pct(params.motion, 0.42)}；角色一致性 ${pct(params.characterConsistency, 0.9)}；场景一致性 ${pct(params.sceneConsistency, 0.84)}。`;
    const directorContext = params.directorRef === false
      ? "导演风格参考已关闭：不使用任何导演/大师风格或导演参数，按所选 Skill 的默认规则（写实、克制、可拍摄）执行；只按要求生成，不加入任何导演风格化摄影语言。"
      : `导演视觉参考：${masterInstruction}\n${directorParams}\n请只把这套导演方法与参数转译为摄影语言（景别、构图、焦段、景深、机位、运镜、光影、色彩、节奏与剪辑）和跨镜头一致性，写入【氛围与画质】与镜头调度；不得改写剧情事实、对白原文、人物关系、行为动机与事件顺序。`;
    const autoDuration = isAutoProjectDuration(project.parameters?.duration);
    const groupDurations = promptGroupDurations(project);
    const totalDuration = autoDuration ? null : groupDurations.reduce((sum, duration) => sum + duration, 0);
    const aspectRatio = project.parameters?.aspectRatio || "16:9";
    const groupPlan = autoDuration
      ? "auto：不指定总时长和固定组数，由剧情节奏自然决定 Prompt 组数；每组建议不超过 15 秒。"
      : groupDurations.map((duration, index) => `第${index + 1}组 ${duration}秒`).join("、");
    const assetContext = buildProjectPromptAssetContext(project);
    if (shouldUseRelayLlm()) {
      try {
        const durationOverride = autoDuration
          ? "【时长模式覆盖】项目总时长为 auto。不要按固定总时长、固定组数或 15 秒余数计划拆分；请按剧情节奏、场景转换和对白密度自然决定 Prompt 组数。每组建议不超过 15 秒，但不需要凑满 15 秒。"
          : "";
        const seedanceSystemPrompt = `${durationOverride}\n\n${skillContext}\n\n请根据用户指定的项目总时长，把剧本拆成独立的 Seedance Prompt 组。每个完整组固定 15 秒，仅最后一组使用不足 15 秒的余数；组数与每组时长必须严格匹配用户提供的分组计划。每组 Prompt 必须明确写入项目总时长、当前组时长和画幅。系统已经自动匹配角色、场景与道具资产；必须按逐场映射选用正确资产，把对应角色身份、外形一致性、场景空间特征，以及剧情所需道具的造型、材质、状态与使用连续性写入每组【基础设定】，不得要求用户解释参考图序号。未在该组出现的道具不得强行加入。严格输出 JSON：{"groups":[{"title":"组标题","prompt":"包含【基础设定】【氛围与画质】【声音】【画面内容】的完整提示词","duration":15,"shots":[{"size":"景别","lens":"焦段","movement":"运镜","duration":3,"description":"完整镜头描述"}]}]}。不得删除或改写原始对白。导演参考只能改变摄影机、镜头、构图、光影、色彩、节奏和场面调度，禁止修改剧情事实、对白原文、人物关系、行为动机与事件顺序。`;
        let allGroups = [];
        if (autoDuration) {
          // 自动时长 + 长剧本：按场次切成若干片段，顺序生成每个片段的 Prompt 组，再按顺序拼接。
          // 避免单次调用吞掉整部剧本 + 上万 token 而导致极慢/超时。
          const promptChunks = buildScriptAssetChunks(project, {});
          if (!promptChunks.length) throw new Error("剧本为空，请先导入或生成剧本");
          for (let ci = 0; ci < promptChunks.length; ci += 1) {
            const chunk = promptChunks[ci];
            const chunkResult = await relayChat({
              systemPrompt: seedanceSystemPrompt,
              userPrompt: `${durationOverride}\n\n【输出要求｜必须执行｜本片段】\n本次为片段 ${chunk.index}/${promptChunks.length}（场次 ${chunk.sceneStart}-${chunk.sceneEnd}）。项目总时长：auto；画幅：${aspectRatio}；本片段 Prompt 组数：auto。\n只处理本片段内出现的剧情，按剧情自然段落输出 groups；不要为未出现的场次生成组，也不要跨越片段补全前后情节。每组不超过 15 秒但无需凑满。\n\n${assetContext}\n\n剧本片段：\n${chunk.text}\n\n${directorContext}`,
              temperature: 1,
              maxTokens: 10000,
              timeout: 240000,
              signal: options.signal,
            });
            const chunkParsed = extractJson(chunkResult.content);
            if (chunkParsed?.groups?.length) allGroups.push(...chunkParsed.groups);
          }
        } else {
          const result = await relayChat({
            systemPrompt: seedanceSystemPrompt,
            userPrompt: `${durationOverride}\n\n【输出要求｜必须执行】\n项目总时长：${totalDuration}秒\n画幅：${aspectRatio}\nPrompt 组数：${groupDurations.length}组\n分组计划：${groupPlan}\n完整组固定为15秒，只有最后一组可以是余数；例如60秒必须输出4组15秒，70秒必须输出4组15秒加1组10秒。\n\n${assetContext}\n\n剧本：\n${scriptTextWithMeta(project)}\n\n${directorContext}`,
            temperature: 1,
            maxTokens: 10000,
            timeout: 300000,
            signal: options.signal,
          });
          const parsed = extractJson(result.content);
          if (parsed?.groups?.length) allGroups = parsed.groups;
        }
        if (allGroups.length) {
          if (!autoDuration && allGroups.length !== groupDurations.length) {
            throw new Error(`LLM 返回 ${allGroups.length} 组，与总时长要求的 ${groupDurations.length} 组不一致`);
          }
          if (allGroups.some((group) => !group?.prompt || !Array.isArray(group.shots) || !group.shots.length)) {
            throw new Error("LLM 返回的 Prompt 分组不完整");
          }
          const prompts = [];
          const shots = [];
          allGroups.forEach((group, groupIndex) => {
            const autoGroupDuration = Math.max(1, Math.min(15, Number(group.duration) || group.shots.reduce((sum, shot) => sum + (Number(shot.duration) || 0), 0) || 15));
            const groupDuration = autoDuration ? autoGroupDuration : groupDurations[groupIndex];
            const sourceShots = autoDuration ? group.shots : group.shots.slice(0, Math.max(1, groupDuration));
            const groupShots = sourceShots.map((shot, shotIndex) => {
              const start = Math.round((groupDuration / sourceShots.length) * shotIndex);
              const end = shotIndex === sourceShots.length - 1
                ? groupDuration
                : Math.round((groupDuration / sourceShots.length) * (shotIndex + 1));
              const item = {
                ...shot,
                id: `shot-skill-${groupIndex + 1}-${shotIndex + 1}`,
                code: `${String(groupIndex + 1).padStart(2, "0")}-${String(shotIndex + 1).padStart(2, "0")}`,
                group: groupIndex + 1,
                duration: Math.max(1, Number(shot.duration) || end - start),
                timeRange: `${String(start).padStart(2, "0")}-${String(end).padStart(2, "0")}秒`,
                image: shot.image || ["/assets/frame-city-room.jpg", "/assets/frame-close-face.jpg", "/assets/frame-hands.jpg", "/assets/frame-city-wide.jpg"][(groupIndex + shotIndex) % 4],
                status: "已生成",
                skillId: "seedance-script-director3",
              };
              shots.push(item);
              return item;
            });
            prompts.push({
              id: `prompt-skill-${groupIndex + 1}`,
              target: "Seedance 2.0",
              shot: `组${groupIndex + 1}`,
              text: applyPromptOutputSettings(injectMatchedAssetsIntoPrompt(group.prompt, project), project, groupIndex),
              negative: "无字幕，无水印，无畸形人物，无动作断裂，无空间跳变",
              model: "seedance",
              edited: false,
              skillId: "seedance-script-director3",
              groupIndex: groupIndex + 1,
              shotIds: groupShots.map((shot) => shot.id),
            });
          });
          if (prompts.length && shots.length) return { prompts, shots, skillId: "seedance-script-director3" };
        }
      } catch (error) {
        if (error?.name === "AbortError" || options.signal?.aborted) throw error;
        // 不再静默降级到本地模板：直接把原因抛给 UI，避免产出与 skill 不一致的假 Prompt。
        throw new Error(`Seedance Prompt 生成失败：${error?.message || "LLM 调用失败"}`);
      }
    }
    // 防御：若未进入 LLM 分支或 LLM 未返回有效结果（理论上已被上方 ensure 拦截），明确报错。
    throw new Error("Seedance Prompt 生成失败：LLM 未返回可解析的 Prompt 分组");
  },

  /**
   * 生成完整导演工程包（策划、剧本、资产、分镜）
   * @param {Object} project - 当前项目数据
   * @param {Function} onThinkingUpdate - 思考步骤更新回调 (steps) => void
   * @returns {Promise<Object>} 生成结果
   */
  async generateDirectorPackage(project, onThinkingUpdate) {
    // 严格 Agent 模式：一键生成必须走 LLM，未配置或失败时明确报错，不再回退 Mock。
    if (!await ensureCanvasLlmAvailable()) {
      throw new Error("一键生成需要先在画布设置中配置「LLM 独立 API Key」，并在 AI 助手中选择模型");
    }
    return await relayGenerateDirectorPackage(project, onThinkingUpdate);
  },

  /**
   * 多步 Agent · 运行当前创意策划步骤（超级编剧大师 / TVC 广告导演）
   * @param {Object} project - 当前项目数据
   * @param {Object} options - { agentId, stepId, userInput, preferences }
   * @returns {Promise<{ content: string, agentId: string, stepId: string }>}
   */
  async runCreativeAgentStep(project, options = {}) {
    if (!await ensureCanvasLlmAvailable()) {
      throw new Error("创意策划 Agent 需要先在画布设置中配置「LLM 独立 API Key」，并在 AI 助手中选择模型");
    }
    const { agentId, stepId, userInput = "", preferences = "" } = options;
    const results = project.creativeAgent?.results || {};
    const systemPrompt = await buildAgentStepSystemPrompt(agentId, stepId, results);
    const userPrompt = buildAgentStepUserPrompt(agentId, project, userInput, preferences);
    const result = await relayChat({ systemPrompt, userPrompt, temperature: 0.85, maxTokens: 4000 });
    const content = (result?.content || "").trim();
    if (!content) throw new Error("创意策划 Agent 返回内容为空，请重试或切换模型");
    return { agentId, stepId, content };
  },

  /**
   * 多步 Agent · 对当前步骤成果执行自检
   * @param {Object} project
   * @param {Object} options - { agentId, stepId, content }
   * @returns {Promise<{ report: string }>}
   */
  async runCreativeAgentSelfCheck(project, options = {}) {
    if (!await ensureCanvasLlmAvailable()) {
      throw new Error("自检需要先在画布设置中配置「LLM 独立 API Key」，并在 AI 助手中选择模型");
    }
    const { agentId, stepId, content = "" } = options;
    const systemPrompt = await buildAgentSelfCheckSystemPrompt(agentId, stepId, content);
    const result = await relayChat({ systemPrompt, userPrompt: "请开始自检。", temperature: 0.3, maxTokens: 2000 });
    const report = (result?.content || "").trim();
    if (!report) throw new Error("自检返回内容为空，请重试");
    return { report };
  },

  /**
   * 多步 Agent · 生成记忆检查点（长内容防丢失）
   * @param {Object} project
   * @param {Object} options - { agentId }
   * @returns {Promise<{ checkpoint: string }>}
   */
  async runCreativeAgentCheckpoint(project, options = {}) {
    if (!await ensureCanvasLlmAvailable()) {
      throw new Error("记忆检查点需要先在画布设置中配置「LLM 独立 API Key」，并在 AI 助手中选择模型");
    }
    const results = project.creativeAgent?.results || {};
    const systemPrompt = await buildAgentCheckpointSystemPrompt(options.agentId, results);
    const result = await relayChat({ systemPrompt, userPrompt: "请生成记忆检查点。", temperature: 0.4, maxTokens: 2500 });
    const checkpoint = (result?.content || "").trim();
    if (!checkpoint) throw new Error("记忆检查点返回为空，请重试");
    return { checkpoint };
  },

  /**
   * 用超级编剧大师 Skill：把「创意想法」扩写成完整标准剧本，或把「已有剧本」按写作红线优化为标准剧本。
   * 输入来源为创意描述框（可写想法，也可直接粘贴整段剧本）；系统自动判断输入形态。
   * @param {Object} project - 当前项目数据
   * @param {Object} options - { text }：待优化文本（缺省用 project.logline / idea）
   * @returns {Promise<{ content: string, isScript: boolean }>}
   */
  async generateScriptWithSkill(project, options = {}) {
    if (!await ensureCanvasLlmAvailable()) {
      throw new Error("用超级编剧大师优化成剧本需要先在画布设置中配置「LLM 独立 API Key」，并在 AI 助手中选择模型");
    }
    const text = String(options.text || project.logline || project.idea || "").trim();
    if (!text) throw new Error("请先在「创意描述」中输入想法或粘贴要优化的剧本");
    const creativeAgent = resolveCreativeAgent("剧情短片") || resolveCreativeAgent(project.videoType);
    const skillContext = (await loadCreativeAgentSkillContext(creativeAgent?.id || "storyShort").catch((error) => {
      console.warn("[超级编剧大师] Skill 读取失败，已跳过注入", error?.message || error);
      return "";
    })) || "";
    const isScript = looksLikeScript(text);
    const systemPrompt = [
      skillContext,
      `你是一位资深编剧。请严格遵循上方 Skill 的写作红线与结构规范。`,
      isScript
        ? `【任务】对用户提供的剧本做「红线级」重写优化：保留核心情节、人物关系与戏剧动作；消除心理描写、括号暗示、说教、直白对白与 AI 腔；对白口语化、用动作代替解释；补齐四段式结构与前 15 秒开场钩子；按标准剧本格式【场景X：地点 / 时间 / 视觉描述】+ 对白输出完整标准剧本。`
        : `【任务】把用户的创意想法扩写成一个 5-10 分钟叙事短片的完整标准剧本：遵循单一核心事件、目标+阻碍、人物 Want/Need/弧光、四段式（起因→发展→高潮→结局）、前 15 秒开场钩子；按标准剧本格式【场景X：地点 / 时间 / 视觉描述】+ 对白输出完整标准剧本。`,
      `【输出要求】只输出标准剧本正文，不要输出任何解释或代码块标记。`,
    ].filter(Boolean).join("\n\n");
    const userPrompt = isScript
      ? `待优化剧本：\n${text}\n\n请按写作红线重写优化为完整标准剧本。`
      : `创意想法：\n${text}\n\n请扩写成完整标准剧本。`;
    let result = await relayChat({ systemPrompt, userPrompt, temperature: 0.8, maxTokens: 8000 });
    // 输出被截断时以更大额度重试一次
    if (!result?.content?.trim() && result?.finishReason === "length") {
      console.warn("[超级编剧大师] 首次输出被截断，正在以更大额度自动重试");
      result = await relayChat({ systemPrompt, userPrompt, temperature: 0.8, maxTokens: 16000 });
    }
    const content = (result?.content || "").trim();
    if (!content) throw new Error("超级编剧大师返回内容为空，请重试或切换模型");
    return { content, isScript };
  },

  /**
   * 与超级编剧大师对话（对话式打磨剧本）。按多轮消息历史推进，
   * 每次先给分析 + 方向建议 + 选项并反问，而不是一次直接出最终剧本。
   * @param {Object} project - 当前项目数据
   * @param {Object} options - { messages: [{role,content}] }
   * @returns {Promise<{ content: string }>}
   */
  async chatWithScreenwriter(project, options = {}) {
    if (!await ensureCanvasLlmAvailable()) {
      throw new Error("与超级编剧大师对话需要在画布设置中配置「LLM 独立 API Key」，并在 AI 助手中选择模型");
    }
    const messages = Array.isArray(options.messages) ? options.messages : [];
    if (!messages.length) throw new Error("对话内容为空");
    const creativeAgent = resolveCreativeAgent("剧情短片") || resolveCreativeAgent(project.videoType);
    const skillContext = (await loadCreativeAgentSkillContext(creativeAgent?.id || "storyShort").catch((error) => {
      console.warn("[超级编剧大师] Skill 读取失败，已跳过注入", error?.message || error);
      return "";
    })) || "";
    const systemPrompt = [
      skillContext,
      `你是「超级编剧大师」，以一种对话的方式与用户打磨一个 5-10 分钟叙事短片的剧本。请严格遵循上方 Skill 的写作红线与结构规范。`,
      `【工作方式】不要一次直接给出最终剧本。先分析用户的输入，然后给出简明诊断 + 具体方向选项（如调性 / 角度 / 结构取向 / 人物取舍），并反问用户偏好；经过多轮确认后，再生产或修订标准剧本。`,
      `【起点】用户输入可能是「创意想法」（需扩写成剧本），也可能是「已有剧本/草稿」（需按红线优化重写）。请自行判断，并在第一轮明确告诉用户你把它当作哪一种。`,
      `【话术】用中文，口语化、简洁，一次只推进一小步，避免一次输出长篇大论。`,
      `【产出】当用户要求“产出剧本/给出最终剧本”或双方达成一致时，用标准剧本格式输出：【场景X：地点 / 时间 / 视觉描述】，动作直接写、不标心理，对白口语化、避免说教。`,
    ].filter(Boolean).join("\n\n");
    const fullMessages = [{ role: "system", content: systemPrompt }, ...messages];
    const result = await relayChat({ messages: fullMessages, temperature: 0.85, maxTokens: 4000 });
    const content = (result?.content || "").trim();
    if (!content) throw new Error("超级编剧大师返回内容为空，请重试或切换模型");
    return { content };
  },

  /**
   * 基于对话上下文，产出最终的标准剧本（供预览并写入项目）。
   * @param {Object} project - 当前项目数据
   * @param {Object} options - { messages, isScript }
   * @returns {Promise<{ content: string }>}
   */
  async generateFinalScriptFromChat(project, options = {}) {
    if (!await ensureCanvasLlmAvailable()) {
      throw new Error("产出最终剧本需要在画布设置中配置「LLM 独立 API Key」，并在 AI 助手中选择模型");
    }
    const messages = Array.isArray(options.messages) ? options.messages : [];
    const isScript = Boolean(options.isScript);
    const creativeAgent = resolveCreativeAgent("剧情短片") || resolveCreativeAgent(project.videoType);
    const skillContext = (await loadCreativeAgentSkillContext(creativeAgent?.id || "storyShort").catch((error) => {
      console.warn("[超级编剧大师] Skill 读取失败，已跳过注入", error?.message || error);
      return "";
    })) || "";
    const systemPrompt = [
      skillContext,
      `你是「超级编剧大师」。请基于下方对话与用户已确认的方向，产出最终标准剧本。`,
      isScript
        ? `【起点】原始输入是「已有剧本」。请按写作红线优化重写：保留核心情节、人物关系与戏剧动作；消除心理描写、括号暗示、说教、直白对白与 AI 腔；对白口语化、用动作代替解释；补齐四段式结构与前 15 秒开场钩子。`
        : `【起点】原始输入是「创意想法」。请扩写成一个 5-10 分钟叙事短片的完整标准剧本：遵循单一核心事件、目标+阻碍、人物 Want/Need/弧光、四段式（起因→发展→高潮→结局）、前 15 秒开场钩子。`,
      `【输出要求】只输出标准剧本正文，用【场景X：地点 / 时间 / 视觉描述】格式，动作不含心理描写，对白口语化；不要输出解释或代码块标记。`,
    ].filter(Boolean).join("\n\n");
    const fullMessages = [
      { role: "system", content: systemPrompt },
      ...messages,
      { role: "user", content: "请基于我们的讨论，产出最终的标准剧本。" },
    ];
    let result = await relayChat({ messages: fullMessages, temperature: 0.8, maxTokens: 8000 });
    if (!result?.content?.trim() && result?.finishReason === "length") {
      console.warn("[超级编剧大师] 最终剧本输出被截断，正在以更大额度自动重试");
      result = await relayChat({ messages: fullMessages, temperature: 0.8, maxTokens: 16000 });
    }
    const content = (result?.content || "").trim();
    if (!content) throw new Error("超级编剧大师返回内容为空，请重试或切换模型");
    return { content };
  },

  /**
   * 根据分镜和参数重新生成所有 Prompt
   * @param {Object} project - 当前项目数据
   * @returns {Promise<Array>} Prompt 列表
   */
  async regeneratePrompts(project) {
    // 严格 Agent 模式：重新生成 Prompt 必须走 LLM，未配置或失败时明确报错，不再回退 Mock。
    if (!await ensureCanvasLlmAvailable()) {
      throw new Error("重新生成 Prompt 需要先在画布设置中配置「LLM 独立 API Key」，并在 AI 助手中选择模型");
    }
    return await relayRegeneratePrompts(project);
  },

  /**
   * 为单个镜头生成 Prompt
   * @param {Object} shot - 镜头数据
   * @param {Object} project - 当前项目数据
   * @returns {Promise<Object>} 单个 Prompt
   */
  async generateSingleShotPrompt(shot, project) {
    // 严格 Agent 模式：单镜头 Prompt 必须走 LLM，未配置或失败时明确报错，不再回退 Mock。
    if (!await ensureCanvasLlmAvailable()) {
      throw new Error("生成单镜头 Prompt 需要先在画布设置中配置「LLM 独立 API Key」，并在 AI 助手中选择模型");
    }
    const prompts = await relayRegeneratePrompts({ ...project, shots: [shot] });
    if (!prompts?.length) throw new Error("LLM 未返回单镜头 Prompt");
    return prompts[0];
  },

  /**
   * 生成图片（分镜图/资产图/参考图）
   * 优先使用中转站生图模型，未配置时返回 null
   */
  async generateImage(prompt, size = "1024x1024") {
    if (shouldUseRelayImage()) {
      const url = await relayGenerateImage(prompt, size);
      if (url) return { url, mode: "relay" };
    }
    return { url: null, mode: "mock" };
  },

  /**
   * 生成视频（真实 API 调用入口）
   * 当 API 已配置时调用真实视频生成接口，否则返回 Mock 状态
   * @param {Object} params - { prompt, modelId, duration, resolution, ... }
   * @returns {Promise<Object>} 视频生成任务状态
   */
  async generateVideo(params) {
    const { modelId } = params;
    if (!shouldUseRealApi(modelId)) {
      return {
        mode: "mock",
        status: "mock_only",
        message: "当前为 Mock 模式，请在设置中心配置 API Key 后使用真实视频生成",
        taskId: `mock-${Date.now()}`,
      };
    }
    const cfg = getActiveApiConfig(modelId);
    // TODO: 替换为真实视频生成 API 调用
    return {
      mode: "real",
      status: "pending",
      message: `已提交到 ${cfg.model}，视频生成中...`,
      taskId: `real-${Date.now()}`,
      config: { baseUrl: cfg.baseUrl, model: cfg.model },
    };
  },

  /** 获取当前模型的 API 配置状态 */
  getApiStatus(modelId) {
    const cfg = getActiveApiConfig(modelId);
    return {
      configured: Boolean(cfg),
      mode: cfg ? "real" : "mock",
      model: cfg?.model || null,
      baseUrl: cfg?.baseUrl || null,
    };
  },

  /** 创建空的思考步骤列表 */
  createThinkingSteps,
};

export default aiService;
