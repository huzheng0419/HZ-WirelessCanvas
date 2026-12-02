import { useCallback, useRef, useState } from "react";
import { CentralWorkspace } from "./components/StudioViews";
import { DirectorControls } from "./components/DirectorControls";
import { StatusPanel } from "./components/StatusPanel";
import { TopBar } from "./components/TopBar";
import { WorkflowSidebar } from "./components/WorkflowSidebar";
import { usePersistentProject } from "./hooks/usePersistentProject";
import { useSettings } from "./hooks/useSettings";
import { aiService } from "./services/aiService";
import { applyDirectorToProject } from "./services/directorService";
import { getDirectorById } from "./data/directors";
import { cinemaMasters } from "./data/initialProject";
import { directorStyleReference } from "./services/seedanceSkillService";

function normalizeDirectorName(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[\s·.\-_'’]/g, "");
}

function resolveCinemaMasterId(directorId, customDirector = null) {
  const director = customDirector || getDirectorById(directorId);
  const candidates = [
    directorId,
    director?.id,
    director?.name,
    director?.nameEn,
  ].map(normalizeDirectorName).filter(Boolean);
  const match = cinemaMasters.find((master) => {
    const masterCandidates = [master.id, master.label].map(normalizeDirectorName);
    return masterCandidates.some((candidate) => candidates.includes(candidate));
  });
  return match?.id || null;
}

export function App({ onOpenCanvas, onEnterLastCanvas }) {
  const { project, actions, projectList, projectListStatus, history } = usePersistentProject();
  const { settings, updateApiConfig, updateRelayConfig, updateGeneral, resetSettings } = useSettings();
  const [toast, setToast] = useState("");
  const promptGenerationAbortRef = useRef(null);

  const showToast = useCallback((message) => {
    setToast(message);
    window.clearTimeout(showToast._timer);
    showToast._timer = window.setTimeout(() => setToast(""), 3200);
  }, []);

  async function runGeneration() {
    if (!project.title.trim()) {
      actions.updateAi({
        status: "error",
        message: "需要项目名",
        progress: 0,
        error: "请先输入项目名，再生成或导入剧本。",
        suggestion: null,
      });
      showToast("请先输入项目名");
      return;
    }
    if (!project.logline.trim()) {
      actions.updateAi({
        status: "error",
        message: "需要创意输入",
        progress: 0,
        error: "请先在创意描述中输入你的想法，AI Director 才能开始拆解。",
        suggestion: null,
      });
      showToast("请先输入创意描述");
      return;
    }

    actions.updateAi({
      status: "loading",
      message: "正在拆解创意意图、资产约束与镜头节奏",
      progress: 8,
      error: null,
      suggestion: null,
    });
    actions.updateThinkingSteps(aiService.createThinkingSteps());

    try {
      const payload = await aiService.generateDirectorPackage(project, (steps) => {
        actions.updateThinkingSteps(steps);
        const doneCount = steps.filter((step) => step.status === "done").length;
        const progress = Math.round((doneCount / steps.length) * 85) + 8;
        actions.updateAi({ progress: Math.min(progress, 95) });
      });
      const generatedScenes = Array.isArray(payload.script)
        ? payload.script
        : Array.isArray(payload.script?.scenes)
          ? payload.script.scenes.map((scene, index) => ({
              id: scene.id || `scene-${index + 1}`,
              title: scene.title || scene.heading || `场景 ${index + 1}`,
              beat: scene.beat || scene.description || "",
              intent: scene.intent || "AI 生成剧本场景",
              rawText: [scene.heading, scene.description, scene.dialogue].filter(Boolean).join("\n"),
              dialogue: scene.dialogue || "",
            }))
          : [];
      const generatedText = generatedScenes.map((scene) => scene.rawText || `${scene.title}\n${scene.beat}`).join("\n\n");
      actions.updateAi({ ...payload.ai, progress: 100 });
      actions.mergeGenerated({
        ...payload,
        script: generatedScenes,
        scriptSource: {
          fileName: "AI生成剧本.txt",
          format: "generated",
          text: generatedText,
          importedAt: new Date().toISOString(),
          charCount: generatedText.length,
          sceneCount: generatedScenes.length,
        },
        assets: (project.assets || []).filter((item) => item.origin === "import"),
        characters: (project.characters || []).filter((item) => item.origin === "import"),
        scenes: (project.scenes || []).filter((item) => item.origin === "import"),
        props: (project.props || []).filter((item) => item.origin === "import"),
        prompts: [],
        shots: [],
        activeStep: "script",
        activeView: "script",
      });
      showToast("创意已生成剧本，可继续编辑或重新导入");
    } catch (error) {
      actions.updateAi({
        status: "error",
        message: "生成被暂停",
        progress: 0,
        error: error.message || "未知错误，请重试",
      });
      showToast(`生成失败：${error.message || "未知错误"}`);
    }
  }

  async function runAssetExtraction() {
    if (!project.scriptSource?.text?.trim() && !project.script?.length) {
      actions.updateAi({
        status: "error",
        message: "缺少剧本",
        progress: 0,
        error: "请先在剧本开发中生成或导入剧本。",
      });
      showToast("请先生成或导入剧本");
      return;
    }
    actions.updateAi({
      status: "loading",
      message: "Seedance Script Director 3 正在提取角色、场景与道具",
      progress: 35,
      error: null,
    });

    try {
      const payload = await aiService.extractAssetsWithSeedanceSkill(project, (event = {}) => {
        const { message, progress } = event;
        if (event.payload) actions.replaceSkillAssets(event.payload);
        actions.updateAssetExtractionProgress(event);
        actions.updateAi({ status: "loading", message, progress, error: null });
      });
      actions.replaceSkillAssets(payload);
      actions.updateAi({
        status: "success",
        message: `已提取 ${payload.characters.length} 个角色、${payload.scenes.length} 个场景与 ${(payload.props || []).length} 个道具`,
        progress: 100,
        error: null,
      });
      showToast("角色、场景与道具提取完成");
    } catch (error) {
      actions.updateAi({
        status: "error",
        message: "角色、场景与道具提取失败",
        progress: 0,
        error: error.message || "未知错误",
      });
      // 提取失败必须同时把 scriptAnalysis 移出 "loading"，否则界面会一直卡在
      // 「Skill 提取中…」，且该瞬态还会被落盘、重启后再次恢复为卡死状态。
      actions.updateProject({
        scriptAnalysis: {
          ...(project.scriptAnalysis || {}),
          status: "error",
          error: error.message || "未知错误",
        },
      });
      showToast(`提取失败：${error.message || "未知错误"}`);
    }
  }

  async function runPromptGeneration() {
    if (promptGenerationAbortRef.current) {
      promptGenerationAbortRef.current.abort();
    }
    if (!project.scriptSource?.text?.trim() && !project.script?.length) {
      actions.updateAi({
        status: "error",
        message: "缺少剧本",
        progress: 0,
        error: "请先生成或导入剧本。",
      });
      showToast("请先生成或导入剧本");
      return;
    }
    if (!(project.characters?.length || project.scenes?.length || project.props?.length)) {
      actions.updateAi({
        status: "error",
        message: "角色、场景与道具尚未提取",
        progress: 0,
        error: "请先完成第 3 步资产提取，或导入角色/场景/道具资产。",
      });
      showToast("请先完成角色、场景与道具提取");
      return;
    }

    const isAutoDuration = String(project.parameters?.duration ?? "").trim().toLowerCase() === "auto";
    actions.updateAi({
      status: "loading",
      message: isAutoDuration
        ? "Seedance Script Director 正在按 Auto 时长生成 Prompt"
        : "Seedance Script Director 正在生成 00-15 秒 Prompt",
      progress: 30,
      error: null,
    });

    const abortController = new AbortController();
    promptGenerationAbortRef.current = abortController;
    console.warn("[PROMPT-GEN] runPromptGeneration start, awaiting generateSeedancePrompts…");

    try {
      const result = await aiService.generateSeedancePrompts(project, { signal: abortController.signal });
      // 已被「终止生成」取消时丢弃迟到结果，避免把刚复位的界面重新写成成功。
      if (abortController.signal.aborted) {
        console.warn("[PROMPT-GEN] resolved but signal.aborted -> discard result, status stays idle.");
        return;
      }
      console.warn("[PROMPT-GEN] resolved ok -> mergeGenerated success, status=success");
      actions.mergeGenerated({
        prompts: result.prompts,
        shots: result.shots,
        promptStyleDirty: false,
        promptStyleReference: directorStyleReference(project),
        skillRun: { id: result.skillId, completedAt: new Date().toISOString() },
        activeStep: "prompt",
        activeView: "prompt",
        ai: {
          status: "success",
          message: `已生成 ${result.prompts.length} 组 Prompt 与 ${result.shots.length} 个分镜`,
          progress: 100,
          suggestion: null,
          error: null,
        },
      });
      showToast("Seedance Prompt 与分镜已生成");
    } catch (error) {
      if (error?.name === "AbortError" || abortController.signal.aborted) {
        console.warn("[PROMPT-GEN] caught Cancel/Abort -> updateAi(status=idle). err=", error?.name, "signal.aborted=", abortController.signal.aborted);
        actions.updateAi({
          status: "idle",
          message: "Prompt 生成已终止",
          progress: 0,
          error: null,
        });
        showToast("Prompt 生成已终止");
        return;
      }
      console.warn("[PROMPT-GEN] caught non-abort error -> status=error. msg=", error?.message);
      const errorMessage = error?.message || "未知错误";
      actions.updateAi({
        status: "error",
        message: "Prompt 生成失败",
        progress: 0,
        error: errorMessage,
      });
      showToast(`Prompt 生成失败：${errorMessage}`);
    } finally {
      if (promptGenerationAbortRef.current === abortController) {
        promptGenerationAbortRef.current = null;
      }
    }
  }

  function cancelPromptGeneration() {
    // 无论是否存在进行中的请求，都要把界面从「生成中」复位：
    // 刷新 / 切换标签 / 重挂载后，内存里的 AbortController 会丢失，但持久化的 loading 状态仍在，
    // 这种情况下也必须能靠该按钮退出，否则会一直卡在「AI 正在生成 Prompt」、按钮看似无效。
    const controller = promptGenerationAbortRef.current;
    console.warn("[PROMPT-CANCEL] cancelPromptGeneration called. hasController=", Boolean(controller));
    if (controller) controller.abort();
    promptGenerationAbortRef.current = null;
    actions.updateAi({
      status: "idle",
      message: "Prompt 生成已终止",
      progress: 0,
      error: null,
    });
    console.warn("[PROMPT-CANCEL] updateAi(status=idle) dispatched.");
    showToast("Prompt 生成已终止");
  }

  async function copyPrompt(text) {
    try {
      await navigator.clipboard.writeText(text);
      showToast("Prompt 已复制到剪贴板");
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
      showToast("Prompt 已复制");
    }
  }

  function exportPackage() {
    if (!project.plan) {
      showToast("请先生成导演工程再导出");
      actions.setActiveView("idea");
      return;
    }
    actions.exportProject();
    showToast("项目 JSON 已下载");
  }

  function applyAll() {
    showToast("导演参数已应用到所有镜头");
    actions.updateAi({
      status: "success",
      message: "导演参数已同步到分镜与 Prompt 生成策略",
      progress: 100,
      error: null,
    });
  }

  async function applyDirectorMode(directorId, customName = null, customDirector = null) {
    const directorName = customDirector?.name || customName || getDirectorById(directorId)?.name || "导演大师";
    const cinemaMasterId = resolveCinemaMasterId(directorId, customDirector);
    const masterId = cinemaMasterId || directorId;
    const hasShots = Array.isArray(project.shots) && project.shots.length > 0;

    // 尚未生成分镜：先直接添加/启用大师模式，生成分镜时会自动套用该导演语言。
    if (!hasShots) {
      if (masterId) actions.updateParameter("master", masterId);
      actions.setDirectorMode({ enabled: true, directorId, directorName, customName, customDirector });
      actions.updateAi({
        status: "success",
        message: `已添加 ${directorName} 大师模式。生成分镜后，将自动用该导演语言重译每个镜头。`,
        progress: 100,
        error: null,
        suggestion: {
          level: "info",
          title: "大师模式已添加",
          body: `已添加 ${directorName} 大师模式。先生成分镜，系统会自动套用该导演的摄影语言（构图／机位／调度／光线／色彩／节奏）。切换「大师对比」可查看已应用镜头的差异。`,
        },
      });
      showToast(`已添加 ${directorName} 大师模式，生成分镜后自动应用`);
      return;
    }

    actions.updateAi({
      status: "loading",
      message: `正在用 ${directorName} 的创作方法重读 ${project.shots.length} 个镜头`,
      progress: 10,
      error: null,
      suggestion: null,
    });
    if (masterId) actions.updateParameter("master", masterId);
    actions.setDirectorMode({ enabled: true, directorId, directorName, customName, customDirector });

    try {
      const result = await applyDirectorToProject(project, directorId, customName, customDirector);
      actions.applyDirectorResult(result);
      actions.updateAi({
        status: "success",
        message: `已用 ${directorName} 模式重新导演 ${result.reinterpretedShots.length} 个镜头，切换到“大师对比”查看差异`,
        progress: 100,
        error: null,
        suggestion: {
          level: "info",
          title: "导演模式已应用",
          body: `切换到“大师对比”视图，查看原始版本与 ${directorName} 版本的逐镜头差异。大师模式只重新设计摄影语言，不改变原故事和角色。`,
        },
      });
      actions.setActiveView("director-comparison");
      showToast(`${directorName} 模式已应用`);
    } catch (error) {
      actions.updateAi({
        status: "error",
        message: "导演模式应用失败",
        progress: 0,
        error: error.message || "未知错误",
      });
      actions.resetDirectorMode();
      showToast(`导演模式应用失败：${error.message || "未知错误"}`);
    }
  }

  function resetDirectorMode() {
    actions.resetDirectorMode();
    actions.updateAi({
      status: "idle",
      message: "已关闭大师模式，恢复原始镜头版本",
      progress: 0,
      error: null,
      suggestion: null,
    });
    showToast("已关闭大师模式");
  }

  async function selectWorkflowStep(stepId) {
    if (stepId !== "canvas") {
      actions.setActiveView(stepId);
      return;
    }

    if (!onEnterLastCanvas) {
      showToast("进入画布功能暂不可用");
      return;
    }

    showToast("正在进入最近使用的画布...");
    try {
      const result = await onEnterLastCanvas(project.id);
      if (!result?.ok) showToast(result?.message || "暂无可进入的历史画布");
    } catch (error) {
      showToast(error?.message || "进入画布失败，请重试");
    }
  }

  return (
    <div className="app-shell">
      <TopBar
        project={project}
        projectList={projectList}
        projectListStatus={projectListStatus}
        onCreateProject={actions.createProject}
        onSwitchProject={actions.switchProject}
        onRefreshProjects={actions.refreshProjectList}
        onExport={exportPackage}
        onUpdateTitle={(title) => actions.updateProject({ title })}
        onUtilityAction={showToast}
      />
      <div className="studio-grid">
        <WorkflowSidebar project={project} onSelectStep={selectWorkflowStep} onUtilityAction={showToast} />
        <div className="center-column">
          <StatusPanel
            ai={project.ai}
            thinkingSteps={project.thinkingSteps}
            onAcceptSuggestion={actions.acceptSuggestion}
            onDismissSuggestion={() => actions.updateAi({ suggestion: null })}
            onClearError={() => actions.updateAi({ error: null, status: "idle", message: "等待下一步操作" })}
          />
          <CentralWorkspace
            project={project}
            actions={actions}
            history={history}
            onGenerate={runGeneration}
            onExtractAssets={runAssetExtraction}
            onRegeneratePrompts={runPromptGeneration}
            onCancelPromptGeneration={cancelPromptGeneration}
            onCopyPrompt={copyPrompt}
            onUpdatePrompt={actions.updatePrompt}
            onGoToDirectorPanel={() => actions.setActiveView("storyboard")}
            settings={settings}
            updateApiConfig={updateApiConfig}
            updateRelayConfig={updateRelayConfig}
            updateGeneral={updateGeneral}
            resetSettings={resetSettings}
            onToast={showToast}
            onOpenCanvas={onOpenCanvas}
          />
        </div>
        <DirectorControls
          project={project}
          onParameterChange={actions.updateParameter}
          onApplyAll={applyAll}
          onApplyDirector={applyDirectorMode}
          onResetDirector={resetDirectorMode}
        />
      </div>
      {toast && (
        <button className="toast" type="button" onClick={() => setToast("")}>
          {toast}
        </button>
      )}
    </div>
  );
}
