import { useEffect, useMemo, useRef, useState } from "react";
import { createFreshProject, defaultProject, videoModels } from "../data/initialProject";
import { parseScriptText } from "../services/scriptImportService";
import { aiService } from "../services/aiService";
import { directorStyleReference } from "../services/seedanceSkillService";
import { deleteDirectorProject, getDirectorProject, listDirectorProjects, saveDirectorProject } from "../../../../services/api";

const STORAGE_KEY = "ai-director-project-v2";
const SHOT_FALLBACK_IMAGES = [
  "/assets/frame-city-wide.jpg",
  "/assets/frame-close-face.jpg",
  "/assets/frame-hands.jpg",
  "/assets/frame-silhouette.jpg",
  "/assets/frame-city-room.jpg",
];

function normalizeShots(shots = []) {
  return shots.map((shot, index) => ({
    ...shot,
    image: shot.image || SHOT_FALLBACK_IMAGES[index % SHOT_FALLBACK_IMAGES.length],
  }));
}

function normalizeModelId(modelId) {
  return videoModels.some((m) => m.id === modelId) ? modelId : "seedance";
}

function restoreStepView(value, fallback) {
  const saved = value || fallback;
  // 旧版本曾把导演台内部的 'canvas' 视图持久化，该视图已移除，回退到 model；
  // 其余步骤一律原样保留，刷新/重启后回到用户上次所在的卡片。
  return saved === "canvas" ? "model" : saved;
}

/**
 * 恢复时清理「仅存在于运行期」的瞬态状态。
 * status === "loading" 只在同会话请求进行中有效；刷新/重启后该请求已不存在，
 * 绝不能把这个瞬态随项目落盘再恢复，否则界面会永远卡在「Skill 提取中…」。
 * 这里统一把中断的提取标记为失败并提示重试，避免静默卡死或误显示为已完成。
 */
function restoreTransientStates(parsed = {}) {
  const scriptAnalysis = parsed.scriptAnalysis;
  const ai = parsed.ai;
  const interrupted = scriptAnalysis?.status === "loading";
  const interruptMessage = "上次 Skill 提取因中断未完成，请重新提取资产";
  return {
    scriptAnalysis: {
      status: interrupted ? "error" : (scriptAnalysis?.status || "idle"),
      characters: scriptAnalysis?.characters || [],
      locations: scriptAnalysis?.locations || [],
      error: interrupted ? interruptMessage : (scriptAnalysis?.error || null),
      extractedAt: scriptAnalysis?.extractedAt || null,
      // 中断后丢弃分片进度，避免误显示为仍在处理中。
      extraction: interrupted ? null : (scriptAnalysis?.extraction || null),
    },
    ai: {
      ...defaultProject.ai,
      ...(ai || {}),
      status: interrupted ? "error" : (ai?.status === "loading" ? "idle" : (ai?.status || defaultProject.ai.status || "idle")),
      error: interrupted ? interruptMessage : (ai?.error ?? defaultProject.ai.error ?? null),
      progress: interrupted ? 0 : (ai?.progress ?? defaultProject.ai.progress ?? 0),
    },
  };
}

function loadProject() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const parameters = { ...defaultProject.parameters, ...(parsed.parameters || {}) };
      // 迁移：旧项目若保存了已下架的模型（runway/veo/kling），强制切到 Seedance 2.0
      parameters.model = normalizeModelId(parameters.model);
      // 风格参考推导若抛错，绝不能拖垮整份项目加载（否则已生成 prompts / 优化对话会被整体清空）。
      let promptStyleDirty = Boolean(parsed.promptStyleDirty);
      try {
        promptStyleDirty = promptStyleDirty || Boolean(
          (parsed.prompts || []).length
          && parsed.promptStyleReference !== directorStyleReference({
            ...defaultProject,
            ...parsed,
            parameters,
          }),
        );
      } catch {
        // 保留已保存的 promptStyleDirty，不影响其余字段
      }
      // Ensure new fields exist (backward compat)
      return {
        ...defaultProject,
        ...parsed,
        activeView: restoreStepView(parsed.activeView, defaultProject.activeView),
        activeStep: restoreStepView(parsed.activeStep, defaultProject.activeStep),
        thinkingSteps: parsed.thinkingSteps || [],
        directorMode: parsed.directorMode || { enabled: false, directorId: null, directorName: null, customName: null, appliedAt: null },
        directorPrompts: parsed.directorPrompts || [],
        characters: parsed.characters || [],
        scenes: parsed.scenes || [],
        props: parsed.props || [],
        scriptSource: parsed.scriptSource || null,
        canvasRuns: parsed.canvasRuns || {},
        shots: normalizeShots(parsed.shots || []),
        // 已生成的 Prompt 与 05「Prompt 优化」对话必须原样保留，刷新/重启后不丢失。
        prompts: Array.isArray(parsed.prompts) ? parsed.prompts : [],
        promptOptimize: parsed.promptOptimize && parsed.promptOptimize.sessions
          ? parsed.promptOptimize
          : { sessions: {} },
        parameters,
        promptStyleReference: parsed.promptStyleReference || null,
        promptStyleDirty,
        ...restoreTransientStates(parsed),
      };
    }
    return createFreshProject();
  } catch {
    return createFreshProject();
  }
}

// 后端项目可能来自旧桌面版本；加载时复用与本地缓存一致的兼容字段与默认值。
function normalizeServerProject(parsed = {}) {
  const parameters = { ...defaultProject.parameters, ...(parsed.parameters || {}) };
  parameters.model = normalizeModelId(parameters.model);
  let promptStyleDirty = Boolean(parsed.promptStyleDirty);
  try {
    promptStyleDirty = promptStyleDirty || Boolean(
      (parsed.prompts || []).length
      && parsed.promptStyleReference !== directorStyleReference({ ...defaultProject, ...parsed, parameters }),
    );
  } catch {
    // 风格推导失败不应阻断已保存项目的恢复。
  }
  return {
    ...defaultProject,
    ...parsed,
    activeView: restoreStepView(parsed.activeView, defaultProject.activeView),
    activeStep: restoreStepView(parsed.activeStep, defaultProject.activeStep),
    thinkingSteps: parsed.thinkingSteps || [],
    directorMode: parsed.directorMode || { enabled: false, directorId: null, directorName: null, customName: null, appliedAt: null },
    directorPrompts: parsed.directorPrompts || [],
    characters: parsed.characters || [],
    scenes: parsed.scenes || [],
    props: parsed.props || [],
    scriptSource: parsed.scriptSource || null,
    canvasRuns: parsed.canvasRuns || {},
    shots: normalizeShots(parsed.shots || []),
    prompts: Array.isArray(parsed.prompts) ? parsed.prompts : [],
    promptOptimize: parsed.promptOptimize?.sessions ? parsed.promptOptimize : { sessions: {} },
    parameters,
    promptStyleReference: parsed.promptStyleReference || null,
    promptStyleDirty,
    ...restoreTransientStates(parsed),
  };
}

const HISTORY_LIMIT = 50;

/** 写入 localStorage，成功返回 true；配额不足等异常返回 false（不抛错）。 */
function writeProjectStorage(value) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** 深拷贝一份可 JSON 序列化的项目（项目本身就是纯数据）。 */
function cloneProjectData(value) {
  return JSON.parse(JSON.stringify(value));
}

/** 丢弃 05 优化对话里的图片（base64 体积最大），保留文字对话。 */
function stripOptimizeChatImages(project) {
  const sessions = project?.promptOptimize?.sessions;
  if (!sessions) return project;
  const nextSessions = {};
  for (const [id, session] of Object.entries(sessions)) {
    nextSessions[id] = {
      ...session,
      messages: (session?.messages || []).map(({ images, ...rest }) => rest),
    };
  }
  return { ...project, promptOptimize: { ...project.promptOptimize, sessions: nextSessions } };
}

/**
 * 合并后端与本地快照的 05「Prompt 优化」对话：以消息更多的一方为准，后端缺失的会话不覆盖。
 * 避免刷新时被旧后端快照覆盖掉本地已保存的优化对话。
 */
function mergeLocalOptimizeSessions(serverProject, localProject) {
  const serverSessions = serverProject?.promptOptimize?.sessions || {};
  const localSessions = localProject?.promptOptimize?.sessions || {};
  const merged = { ...serverSessions };
  for (const [id, localSession] of Object.entries(localSessions)) {
    if (!merged[id]) {
      merged[id] = localSession;
    } else {
      const localLength = (localSession?.messages || []).length;
      const serverLength = (merged[id]?.messages || []).length;
      if (localLength > serverLength) merged[id] = localSession;
    }
  }
  return {
    ...serverProject,
    promptOptimize: {
      ...(serverProject?.promptOptimize || {}),
      sessions: merged,
    },
  };
}

export function usePersistentProject() {
  const [project, setProject] = useState(loadProject);
  const projectRef = useRef(project);
  projectRef.current = project;
  const extractionRef = useRef(null);
  const extractionVersionRef = useRef(0);
  const serverReadyProjectIdRef = useRef("");
  const serverLoadingProjectIdRef = useRef("");
  const serverSaveTimerRef = useRef(null);
  // 撤销/重做历史：整份项目快照，仅记录剧本结构相关操作
  const pastRef = useRef([]);
  const futureRef = useRef([]);
  const [, setHistoryTick] = useState(0);
  const [projectList, setProjectList] = useState([]);
  const [projectListStatus, setProjectListStatus] = useState({ loading: false, error: null });

  function commit(mutator) {
    pastRef.current = [...pastRef.current.slice(-(HISTORY_LIMIT - 1)), projectRef.current];
    futureRef.current = [];
    setHistoryTick((v) => v + 1);
    setProject((current) => mutator(current));
  }

  function clearHistory() {
    pastRef.current = [];
    futureRef.current = [];
    setHistoryTick((v) => v + 1);
  }

  async function refreshProjectList() {
    setProjectListStatus({ loading: true, error: null });
    try {
      const summaries = await listDirectorProjects();
      setProjectList(summaries);
      setProjectListStatus({ loading: false, error: null });
      return summaries;
    } catch (error) {
      setProjectListStatus({ loading: false, error: error?.message || "读取项目列表失败" });
      return [];
    }
  }

  // 项目每次变化都落盘；localStorage 配额不足时分级瘦身，优先保住已生成 prompts 与文字对话。
  useEffect(() => {
    const savedAt = new Date().toISOString();
    if (writeProjectStorage({ ...project, savedAt })) return;
    // 第一级：丢弃优化对话中的图片（base64 最大）
    const slim = stripOptimizeChatImages(cloneProjectData(project));
    if (writeProjectStorage({ ...slim, savedAt })) return;
    // 第二级：连优化对话也丢弃，也要保证已生成 prompts / 剧本 / 资产不丢
    const slimmer = { ...slim, promptOptimize: { sessions: {} } };
    writeProjectStorage({ ...slimmer, savedAt });
  }, [project]);

  // B 方案：后端为正式项目主副本。首次启动会优先恢复服务器版本；没有服务器版本时，
  // 将已有 localStorage 项目自动迁移过去。localStorage 仍保留为离线/故障兜底。
  useEffect(() => {
    void refreshProjectList();
  }, []);

  useEffect(() => {
    const projectId = String(project.id || "").trim();
    if (!projectId || serverLoadingProjectIdRef.current === projectId) return;
    serverLoadingProjectIdRef.current = projectId;
    let cancelled = false;
    void (async () => {
      try {
        const record = await getDirectorProject(projectId);
        if (cancelled) return;
        if (record?.project) {
          // 合并而非覆盖：后端可能是旧快照，本地 localStorage 里已有的 05 优化对话不能被覆盖丢。
          const serverProject = normalizeServerProject(record.project);
          const mergedProject = mergeLocalOptimizeSessions(serverProject, projectRef.current);
          setProject(mergedProject);
        } else {
          await saveDirectorProject(projectId, projectRef.current);
        }
        void refreshProjectList();
      } catch (error) {
        // 后端不可用时继续使用本地副本；下次启动会自动补迁移。
        console.warn("[usePersistentProject] 导演项目服务器同步暂不可用:", error?.message || error);
      } finally {
        if (!cancelled) serverReadyProjectIdRef.current = projectId;
      }
    })();
    return () => { cancelled = true; };
  }, [project.id]);

  // 对连续输入进行防抖保存，避免每一个键入字符都产生一个磁盘版本。
  useEffect(() => {
    if (!project.id || serverReadyProjectIdRef.current !== project.id) return undefined;
    if (serverSaveTimerRef.current) window.clearTimeout(serverSaveTimerRef.current);
    const snapshot = cloneProjectData(project);
    serverSaveTimerRef.current = window.setTimeout(() => {
      void saveDirectorProject(snapshot.id, snapshot).catch((error) => {
        console.warn("[usePersistentProject] 保存导演项目失败，已保留本地副本:", error?.message || error);
      }).then(() => {
        void refreshProjectList();
      });
    }, 650);
    return () => {
      if (serverSaveTimerRef.current) window.clearTimeout(serverSaveTimerRef.current);
    };
  }, [project]);

  function mergeSkillAssets(current, { characters = [], scenes = [], props = [], extraction = null }, activateAssets = false) {
    const assetCards = [
      ...characters.map((item) => ({ ...item, type: "角色", image: item.referenceImage || "/assets/frame-close-face.jpg", status: item.status || "已提取", consistency: item.consistency ?? 92 })),
      ...scenes.map((item) => ({ ...item, type: "场景", image: item.referenceImage || "/assets/frame-city-wide.jpg", status: item.status || "已提取", consistency: item.consistency ?? 90 })),
      ...props.map((item) => ({ ...item, kind: "prop", type: "道具", image: item.referenceImage || "/assets/frame-hands.jpg", status: item.status || "已提取", consistency: item.consistency ?? 92 })),
    ];
    return {
      ...current,
      characters,
      scenes,
      props,
      assets: assetCards,
      scriptAnalysis: {
        status: "success",
        characters: characters.map((item) => ({ name: item.name, count: Number(item.sceneCount) || 1 })),
        locations: scenes.map((item) => ({ name: item.location || item.name, count: Number(item.sceneCount) || 1 })),
        error: null,
        extractedAt: new Date().toISOString(),
        extraction: {
          ...(current.scriptAnalysis?.extraction || {}),
          ...(extraction || {}),
        },
      },
      ai: {
        ...current.ai,
        status: "success",
        message: `Seedance Script Director 3 已提取 ${characters.length} 个角色、${scenes.length} 个场景与 ${props.length} 个道具`,
        progress: 100,
        error: null,
      },
      prompts: [],
      shots: [],
      ...(activateAssets ? { activeStep: "assets", activeView: "assets" } : {}),
    };
  }

  function resetScriptDerivedState(current) {
    return {
      ...current,
      characters: [],
      scenes: [],
      props: [],
      assets: [],
      prompts: [],
      shots: [],
      promptOptimize: { sessions: {} },
      promptStyleDirty: false,
      promptStyleReference: null,
      canvasRuns: {},
      directorPrompts: [],
      directorMode: { enabled: false, directorId: null, directorName: null, customName: null, appliedAt: null },
      scriptAnalysis: { status: "idle", characters: [], locations: [], error: null, extractedAt: null },
    };
  }

  // 导入或生成剧本后，直接让 LLM Agent 使用完整 seedance-script-director3 Skill 提取资产。
  async function runSkillAssetExtraction(projectOverride, activateAssets = false) {
    const version = extractionVersionRef.current;
    const projectToUse = projectOverride || projectRef.current;
    if (extractionRef.current?.version === version) return extractionRef.current.promise;
    setProject((current) => ({
      ...current,
      scriptAnalysis: { ...(current.scriptAnalysis || {}), status: "loading", error: null },
      ai: { ...current.ai, status: "loading", message: "Seedance Script Director 3 正在准备长剧本分片", progress: 20, error: null },
    }));
    try {
      const promise = aiService.extractAssetsWithSeedanceSkill(projectToUse, (event = {}) => {
        if (version !== extractionVersionRef.current) return;
        const { message, progress, payload } = event;
        if (payload) {
          setProject((current) => mergeSkillAssets(current, payload, activateAssets));
        }
        setProject((current) => ({
          ...current,
          scriptAnalysis: {
            ...(current.scriptAnalysis || {}),
            status: "loading",
            error: null,
            extraction: {
              ...(current.scriptAnalysis?.extraction || {}),
              status: event.status || "processing",
              current: event.current,
              completed: event.completed,
              total: event.total,
              concurrency: event.concurrency,
              mode: payload?.extraction?.mode || current.scriptAnalysis?.extraction?.mode || "precise",
              precise: false,
            },
          },
          ai: { ...current.ai, status: "loading", message: message || current.ai.message, progress: progress ?? current.ai.progress, error: null },
        }));
      });
      extractionRef.current = { version, promise };
      const result = await promise;
      if (version !== extractionVersionRef.current) return null;
      setProject((current) => mergeSkillAssets(current, result, activateAssets));
      return result;
    } catch (error) {
      if (version !== extractionVersionRef.current) return null;
      console.warn("[usePersistentProject] Seedance Script Director 3 资产提取失败:", error.message);
      setProject((current) => ({
        ...current,
        scriptAnalysis: {
          ...(current.scriptAnalysis || {}),
          status: "error",
          error: error.message || "提取失败",
        },
        ai: { ...current.ai, status: "error", message: "Seedance Script Director 3 资产提取失败", progress: 0, error: error.message || "提取失败" },
      }));
    } finally {
      if (extractionRef.current?.version === version) {
        extractionRef.current = null;
      }
    }
  }

  const actions = useMemo(() => ({
    async createProject(title) {
      const projectTitle = String(title || "").trim();
      if (!projectTitle) throw new Error("请先输入项目名");
      if (serverSaveTimerRef.current) {
        window.clearTimeout(serverSaveTimerRef.current);
        serverSaveTimerRef.current = null;
      }
      await saveDirectorProject(projectRef.current.id, projectRef.current).catch(() => {});
      const next = createFreshProject(projectTitle);
      serverReadyProjectIdRef.current = "";
      serverLoadingProjectIdRef.current = "";
      extractionVersionRef.current += 1;
      clearHistory();
      setProject(next);
      await saveDirectorProject(next.id, next).catch(() => {});
      void refreshProjectList();
    },

    async switchProject(projectId) {
      const targetId = String(projectId || "").trim();
      if (!targetId || targetId === projectRef.current.id) return;
      if (serverSaveTimerRef.current) {
        window.clearTimeout(serverSaveTimerRef.current);
        serverSaveTimerRef.current = null;
      }
      await saveDirectorProject(projectRef.current.id, projectRef.current).catch(() => {});
      const record = await getDirectorProject(targetId);
      if (!record?.project) throw new Error("导演项目不存在或已被删除");
      serverReadyProjectIdRef.current = targetId;
      serverLoadingProjectIdRef.current = targetId;
      extractionVersionRef.current += 1;
      clearHistory();
      setProject(normalizeServerProject(record.project));
      void refreshProjectList();
    },

    refreshProjectList,

    updateProject(patch) {
      setProject((current) => ({ ...current, ...patch }));
    },

    // 创意策划 Agent 多步工作流状态（按视频类型分派到超级编剧大师 / TVC 导演）
    updateCreativeAgent(patch) {
      setProject((current) => ({
        ...current,
        creativeAgent: { ...(current.creativeAgent || {}), ...patch },
      }));
    },

    startCreativeAgent(agentId) {
      setProject((current) => ({
        ...current,
        creativeAgent: { enabled: true, agentId, mode: "steps", stepIndex: 0, results: {}, checkpoint: "" },
      }));
    },

    // 把「剧情短片」步骤 7 产出的标准剧本写入 project.script，接入下游资产 / 分镜 / Prompt。
    applyCreativeAgentToScript(scriptText) {
      const text = String(scriptText || "").trim();
      const scenes = parseScriptText(text, { source: "screenwriting" });
      if (!scenes.length) throw new Error("未能从剧本中解析出场次，请先完善剧本再写入");
      const source = {
        fileName: "AI生成剧本.txt",
        format: "screenwriting",
        text,
        importedAt: new Date().toISOString(),
        charCount: text.length,
        sceneCount: scenes.length,
      };
      setProject((current) => ({
        ...resetScriptDerivedState(current),
        scriptSource: source,
        script: scenes,
        activeStep: "script",
        activeView: "script",
        ai: { ...current.ai, status: "success", message: `已写入剧本：${scenes.length} 场`, progress: 100, error: null },
      }));
      const updatedProject = { ...resetScriptDerivedState(projectRef.current), script: scenes, scriptSource: source };
      setTimeout(() => runSkillAssetExtraction(updatedProject), 50);
    },

    importScript({ source, scenes }) {
      extractionVersionRef.current += 1;
      commit((current) => ({
        ...resetScriptDerivedState(current),
        scriptSource: source,
        script: scenes,
        activeStep: "script",
        activeView: "script",
        ai: { ...current.ai, status: "success", message: `已导入剧本：${source.fileName}`, progress: 100, error: null },
      }));
      // 导入后自动让 Agent 使用完整 Skill 提取角色与场景资产。
      const updatedProject = { ...resetScriptDerivedState(projectRef.current), script: scenes, scriptSource: source };
      setTimeout(() => runSkillAssetExtraction(updatedProject), 50);
    },

    updateScriptSourceText(text) {
      commit((current) => ({
        ...current,
        scriptSource: {
          ...(current.scriptSource || { fileName: "手动剧本.txt", format: "txt", importedAt: new Date().toISOString() }),
          text,
          charCount: text.length,
          sceneCount: parseScriptText(text, { source: "editor" }).length,
          updatedAt: new Date().toISOString(),
        },
        script: parseScriptText(text, { source: "editor" }),
        prompts: [],
        shots: [],
      }));
    },

    splitScene(sceneId, splitAt) {
      commit((current) => {
        const index = (current.script || []).findIndex((scene) => scene.id === sceneId);
        if (index === -1) return current;
        const scene = current.script[index];
        const beat = scene.beat || "";
        const safeSplit = Math.max(1, Math.min(splitAt, beat.length - 1));
        const beforeBeat = beat.slice(0, safeSplit).trim();
        const afterBeat = beat.slice(safeSplit).trim();
        if (!beforeBeat || !afterBeat) return current;
        const stamp = Date.now();
        const beforeScene = {
          ...scene,
          id: `scene-${stamp}-a`,
          title: `${scene.title}（上）`,
          beat: beforeBeat,
          rawText: `${scene.title}（上）\n${beforeBeat}`,
          order: scene.order,
        };
        const afterScene = {
          ...scene,
          id: `scene-${stamp}-b`,
          title: `${scene.title}（下）`,
          beat: afterBeat,
          rawText: `${scene.title}（下）\n${afterBeat}`,
          order: scene.order + 1,
        };
        const nextScript = [...current.script];
        nextScript.splice(index, 1, beforeScene, afterScene);
        nextScript.forEach((s, i) => { s.order = i + 1; });
        return {
          ...current,
          script: nextScript,
          prompts: [],
          shots: [],
        };
      });
    },

    mergeSceneWithNext(sceneId) {
      commit((current) => {
        const index = (current.script || []).findIndex((scene) => scene.id === sceneId);
        if (index === -1 || index >= (current.script || []).length - 1) return current;
        const scene = current.script[index];
        const next = current.script[index + 1];
        const mergedBeat = [scene.beat, next.beat].filter(Boolean).join("\n");
        const mergedScene = {
          ...scene,
          title: scene.title,
          beat: mergedBeat,
          rawText: `${scene.title}\n${mergedBeat}`,
          location: scene.location || next.location,
          time: scene.time || next.time,
          intExt: scene.intExt || next.intExt,
        };
        const nextScript = [...current.script];
        nextScript.splice(index, 2, mergedScene);
        nextScript.forEach((s, i) => { s.order = i + 1; });
        return {
          ...current,
          script: nextScript,
          prompts: [],
          shots: [],
        };
      });
    },

    moveScene(sceneId, direction) {
      commit((current) => {
        const script = current.script || [];
        const index = script.findIndex((scene) => scene.id === sceneId);
        if (index === -1) return current;
        const targetIndex = index + direction;
        if (targetIndex < 0 || targetIndex >= script.length) return current;
        const nextScript = [...script];
        [nextScript[index], nextScript[targetIndex]] = [nextScript[targetIndex], nextScript[index]];
        nextScript.forEach((s, i) => { s.order = i + 1; });
        return {
          ...current,
          script: nextScript,
          prompts: [],
          shots: [],
        };
      });
    },

    deleteScene(sceneId) {
      commit((current) => {
        const nextScript = (current.script || []).filter((scene) => scene.id !== sceneId);
        nextScript.forEach((s, i) => { s.order = i + 1; });
        return {
          ...current,
          script: nextScript,
          prompts: [],
          shots: [],
        };
      });
    },

    undo() {
      const past = pastRef.current;
      if (!past.length) return;
      const previous = past[past.length - 1];
      pastRef.current = past.slice(0, -1);
      futureRef.current = [projectRef.current, ...futureRef.current];
      setHistoryTick((v) => v + 1);
      setProject(previous);
    },

    redo() {
      const future = futureRef.current;
      if (!future.length) return;
      const [next, ...rest] = future;
      futureRef.current = rest;
      pastRef.current = [...pastRef.current, projectRef.current];
      setHistoryTick((v) => v + 1);
      setProject(next);
    },

    replaceSkillAssets(payload) {
      setProject((current) => mergeSkillAssets(current, payload || {}, true));
    },

    updateAssetExtractionProgress(event = {}) {
      setProject((current) => ({
        ...current,
        scriptAnalysis: {
          ...(current.scriptAnalysis || {}),
          status: "loading",
          error: null,
          extraction: {
            ...(current.scriptAnalysis?.extraction || {}),
            status: event.status || "processing",
            current: event.current,
            completed: event.completed,
            total: event.total,
            concurrency: event.concurrency,
            mode: event.payload?.extraction?.mode || current.scriptAnalysis?.extraction?.mode || "precise",
            precise: false,
          },
        },
      }));
    },

    extractScriptStatsWithSkill() {
      runSkillAssetExtraction();
    },

    addImportedAssets(items) {
      setProject((current) => {
        const characters = [...(current.characters || [])];
        const scenes = [...(current.scenes || [])];
        const props = [...(current.props || [])];
        const assets = [...(current.assets || [])];
        for (const item of items) {
          if (item.kind === "character") characters.push(item);
          else if (item.kind === "scene") scenes.push(item);
          else props.push(item);
          assets.push({
            ...item,
            type: item.kind === "character" ? "角色" : item.kind === "scene" ? "场景" : "道具",
            status: "已导入",
            consistency: 100,
          });
        }
        return { ...current, characters, scenes, props, assets, prompts: [], shots: [] };
      });
    },

    updateAsset(assetId, patch) {
      const syncedPatch = patch.image ? { ...patch, referenceImage: patch.image } : patch;
      setProject((current) => ({
        ...current,
        assets: (current.assets || []).map((asset) => (
          asset.id === assetId ? { ...asset, ...patch } : asset
        )),
        characters: (current.characters || []).map((character) => (
          character.id === assetId ? { ...character, ...syncedPatch } : character
        )),
        scenes: (current.scenes || []).map((scene) => (
          scene.id === assetId ? { ...scene, ...syncedPatch } : scene
        )),
        props: (current.props || []).map((prop) => (
          prop.id === assetId ? { ...prop, ...syncedPatch } : prop
        )),
      }));
    },

    removeAsset(assetId) {
      setProject((current) => ({
        ...current,
        assets: (current.assets || []).filter((asset) => asset.id !== assetId),
        characters: (current.characters || []).filter((character) => character.id !== assetId),
        scenes: (current.scenes || []).filter((scene) => scene.id !== assetId),
        props: (current.props || []).filter((prop) => prop.id !== assetId),
      }));
    },

    updateAi(patch) {
      if (patch && Object.prototype.hasOwnProperty.call(patch, "status")) {
        console.warn("[PROMPT-UPDATEAI] updateAi status:", patch.status, "msg:", patch.message || "");
      }
      setProject((current) => ({ ...current, ai: { ...current.ai, ...patch } }));
    },

    updateThinkingSteps(steps) {
      setProject((current) => ({ ...current, thinkingSteps: steps }));
    },

    updateParameter(key, value) {
      setProject((current) => ({
        ...current,
        parameters: { ...current.parameters, [key]: value },
        ...(["master", "duration", "aspectRatio"].includes(key) && current.prompts?.length
          ? { promptStyleDirty: true }
          : {}),
      }));
    },

    setActiveView(view) {
      setProject((current) => ({ ...current, activeView: view, activeStep: view }));
    },

    mergeGenerated(payload) {
      setProject((current) => ({
        ...current,
        ...payload,
        // 新 Prompt 会复用 prompt-skill-1/2/... ID，必须清除旧生成批次的对话，避免串组。
        ...(Object.prototype.hasOwnProperty.call(payload, "prompts")
          ? { promptOptimize: { sessions: {} } }
          : {}),
        scriptAnalysis: payload.script?.length
          ? { status: "idle", characters: [], locations: [], error: null, extractedAt: null }
          : current.scriptAnalysis,
        shots: normalizeShots(payload.shots || current.shots),
        parameters: { ...current.parameters, ...(payload.parameters || {}) },
      }));
      // 从创意生成剧本后，自动让 Agent 使用完整 Skill 提取角色与场景资产。
      if (payload.script?.length) {
        const updatedProject = { ...projectRef.current, ...payload, script: payload.script, scriptSource: payload.scriptSource };
        setTimeout(() => runSkillAssetExtraction(updatedProject), 50);
      }
    },

    updateShot(shotId, patch) {
      setProject((current) => ({
        ...current,
        shots: current.shots.map((shot) => (
          shot.id === shotId ? { ...shot, ...patch } : shot
        )),
      }));
    },

    addShot() {
      setProject((current) => {
        const nextNum = current.shots.length + 1;
        return {
          ...current,
          shots: [
            ...current.shots,
            {
              id: `shot-${Date.now()}`,
              code: String(nextNum).padStart(2, "0"),
              image: "/assets/frame-city-wide.jpg",
              size: "中景",
              lens: "35mm",
              movement: "固定机位",
              duration: 5,
              description: "新的镜头描述，可继续编辑后生成 Prompt。",
              status: "草稿",
            },
          ],
        };
      });
    },

    removeShot(shotId) {
      setProject((current) => ({
        ...current,
        shots: current.shots.filter((shot) => shot.id !== shotId),
      }));
    },

    // 角色库管理
    addCharacter(character) {
      setProject((current) => ({
        ...current,
        characters: [...current.characters, character],
      }));
    },
    updateCharacter(characterId, patch) {
      setProject((current) => ({
        ...current,
        characters: current.characters.map((c) =>
          c.id === characterId ? { ...c, ...patch } : c,
        ),
      }));
    },
    removeCharacter(characterId) {
      setProject((current) => ({
        ...current,
        characters: current.characters.filter((c) => c.id !== characterId),
      }));
    },

    // 场景库管理
    addScene(scene) {
      setProject((current) => ({
        ...current,
        scenes: [...current.scenes, scene],
      }));
    },
    updateScene(sceneId, patch) {
      setProject((current) => ({
        ...current,
        scenes: current.scenes.map((s) =>
          s.id === sceneId ? { ...s, ...patch } : s,
        ),
      }));
    },
    removeScene(sceneId) {
      setProject((current) => ({
        ...current,
        scenes: current.scenes.filter((s) => s.id !== sceneId),
      }));
    },

    updatePrompt(promptId, patch) {
      setProject((current) => ({
        ...current,
        prompts: current.prompts.map((p) => (
          p.id === promptId ? { ...p, ...patch, edited: true } : p
        )),
      }));
    },

    // 05 Prompt 优化：更新某个 Prompt 组的对话会话
    updatePromptOptimizeSession(promptId, session) {
      setProject((current) => ({
        ...current,
        promptOptimize: {
          sessions: {
            ...(current.promptOptimize?.sessions || {}),
            [promptId]: session,
          },
        },
      }));
    },

    resetPromptOptimizeSessions() {
      setProject((current) => ({ ...current, promptOptimize: { sessions: {} } }));
    },

    updateDirectorPrompt(promptId, patch) {
      setProject((current) => ({
        ...current,
        directorPrompts: (current.directorPrompts || []).map((p) => (
          p.id === promptId ? { ...p, ...patch, edited: true } : p
        )),
      }));
    },

    setDirectorMode({ enabled, directorId = null, directorName = null, customName = null, customDirector = null }) {
      setProject((current) => ({
        ...current,
        promptStyleDirty: current.prompts.length ? true : current.promptStyleDirty,
        directorMode: {
          enabled,
          directorId,
          directorName,
          customName,
          customDirector: customDirector || null,
          appliedAt: enabled ? new Date().toISOString() : null,
        },
      }));
    },

    applyDirectorResult(result) {
      setProject((current) => ({
        ...current,
        promptStyleDirty: current.prompts.length ? true : current.promptStyleDirty,
        shots: result.reinterpretedShots || current.shots,
        directorPrompts: result.directorPrompts || [],
        directorMode: {
          ...current.directorMode,
          ...result.director,
          appliedAt: result.appliedAt || new Date().toISOString(),
        },
      }));
    },

    resetDirectorMode() {
      setProject((current) => {
        // 恢复原始镜头（移除 directorInterpretation）
        const restoredShots = current.shots.map((shot) => {
          const { directorInterpretation, ...rest } = shot;
          return rest;
        });
        return {
          ...current,
          promptStyleDirty: current.prompts.length ? true : current.promptStyleDirty,
          shots: restoredShots,
          directorPrompts: [],
          directorMode: { enabled: false, directorId: null, directorName: null, customName: null, appliedAt: null },
        };
      });
    },

    acceptSuggestion() {
      setProject((current) => ({
        ...current,
        ai: {
          ...current.ai,
          suggestion: null,
          message: "已采纳导演建议，镜头节奏已更新",
        },
        parameters: {
          ...current.parameters,
          drama: Math.min(1, current.parameters.drama + 0.08),
          shotDensity: Math.min(1, current.parameters.shotDensity + 0.04),
        },
      }));
    },

    exportProject() {
      const exportedAt = new Date().toISOString();
      const data = { ...projectRef.current, savedAt: exportedAt, lastExportedAt: exportedAt };
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${projectRef.current.title || "ai-director-project"}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setProject((current) => ({ ...current, lastExportedAt: exportedAt }));
    },

    clearAll() {
      const projectId = projectRef.current?.id;
      if (serverSaveTimerRef.current) {
        window.clearTimeout(serverSaveTimerRef.current);
        serverSaveTimerRef.current = null;
      }
      serverReadyProjectIdRef.current = "";
      serverLoadingProjectIdRef.current = "";
      if (projectId) void deleteDirectorProject(projectId).catch(() => {});
      localStorage.removeItem(STORAGE_KEY);
      clearHistory();
      setProject(createFreshProject());
    },
  }), []);

  return {
    project,
    setProject,
    actions,
    projectList,
    projectListStatus,
    history: { canUndo: pastRef.current.length > 0, canRedo: futureRef.current.length > 0 },
  };
}
