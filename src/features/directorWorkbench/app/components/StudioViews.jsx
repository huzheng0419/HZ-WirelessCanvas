import {
  ArrowRight,
  ArrowUp,
  ArrowDown,
  Check,
  Clipboard,
  Copy,
  FileText,
  Image,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Film,
  Camera,
  Clock,
  Palette,
  Play,
  Upload,
  UserRound,
  MapPinned,
  Package,
  Edit3,
  X,
  Split,
  Merge,
  Download,
  Search,
  Undo2,
  Redo2,
  Sun,
  Moon,
  Sunrise,
  Sunset,
  ShieldCheck,
  AlertTriangle,
  AlertOctagon,
  Info,
  ChevronDown,
  Wand2,
  Eye,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { videoTypes, videoModels, cinemaMasterDetails, getCinemaMasterLabel } from "../data/initialProject";
import { DirectorComparisonView } from "./DirectorComparison";
import { SettingsView } from "./SettingsView";
import { HelpView } from "./HelpView";
import { tvcArtStyles, tvcPlacementStrategies, isTvcType } from "../data/tvcDirector";
import { readScriptFile, scriptImportConfig } from "../services/scriptImportService";
import { exportScenes, computeSceneStats, extractCharacters } from "../services/sceneExportService";
import { checkSceneConsistency, summarizeIssues } from "../services/sceneCheckService";
import { uploadDirectorAsset, uploadDirectorAssets } from "../services/directorAssetService";
import { listCanvases } from "../../../../services/api";
import { matchPromptAssets } from "../services/promptAssetContext";
import {
  assetImagePrompt,
  directorImageModels,
  directorImageProviders,
  directorProviderLabel,
  generateDirectorImage,
  storyboardShotContext,
  storyboardGridImageGeneration,
  storyboardGridLayout,
} from "../services/directorImageService";
import { useApiKeysStore } from "../../../../stores/apiKeys";
import { useImageModelStore } from "../../../../stores/imageModel";
import { resolveDirectorStyleContext } from "../services/seedanceSkillService";
import { isStoryShortFilmType } from "../services/screenwritingMasterService";
import { resolveCreativeAgent } from "../services/creativeAgentService";
import { CreativePlanner } from "./CreativePlanner";
import { ScreenwriterChat } from "./ScreenwriterChat";
import { PromptOptimizeView } from "./PromptOptimizeView";
import ErrorBoundary from "../../../../components/ErrorBoundary";

const PROJECT_CANVAS_OPTION = "__project_canvas__";
const NEW_CANVAS_OPTION = "__new_canvas__";

export function ViewTabs({ activeView, onChange }) {
  const tabs = [
    ["idea", "创意策划"],
    ["script", "剧本"],
    ["assets", "角色/场景/道具"],
    ["prompt", "Prompt"],
    ["promptOptimize", "Prompt 优化"],
    ["storyboard", "分镜"],
    ["model", "导入画布"],
    ["director-comparison", "大师对比"],
    ["edit", "剪辑建议"],
    ["settings", "设置"],
  ];

  return (
    <div className="view-tabs">
      {tabs.map(([id, label]) => (
        <button
          key={id}
          className={activeView === id ? "is-active" : ""}
          type="button"
          onClick={() => onChange(id)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function CentralWorkspace({
  project,
  actions,
  history,
  onGenerate,
  onExtractAssets,
  onRegeneratePrompts,
  onCancelPromptGeneration,
  onCopyPrompt,
  onUpdatePrompt,
  onGoToDirectorPanel,
  settings,
  updateApiConfig,
  updateRelayConfig,
  updateGeneral,
  resetSettings,
  onToast,
  onOpenCanvas,
}) {
  const activeView = project.activeView;

  return (
    <main className="central-workspace">
      <ViewTabs activeView={activeView} onChange={actions.setActiveView} />
      <div className="workspace-body">
        {activeView === "idea" && (
          <IdeaPlanner project={project} actions={actions} onGenerate={onGenerate} onToast={onToast} />
        )}
        {activeView === "script" && <ScriptView project={project} actions={actions} history={history} onGenerate={onGenerate} onExtractAssets={onExtractAssets} scriptAnalysis={project.scriptAnalysis} onExtractScriptStats={actions.extractScriptStatsWithSkill} />}
        {activeView === "assets" && <AssetLibrary project={project} actions={actions} onExtractAssets={onExtractAssets} />}
        {activeView === "storyboard" && (
          <StoryboardView project={project} actions={actions} onGenerate={onRegeneratePrompts} />
        )}
        {activeView === "prompt" && (
          <PromptStudio
            project={project}
            onRegeneratePrompts={onRegeneratePrompts}
            onCancelPromptGeneration={onCancelPromptGeneration}
            onCopyPrompt={onCopyPrompt}
            onUpdatePrompt={onUpdatePrompt}
          />
        )}
        {activeView === "promptOptimize" && (
          <ErrorBoundary fallbackTitle="Prompt 优化卡片出错了" resetKey={`prompt-optimize-${project?.id || "none"}`}>
            <PromptOptimizeView
              project={project}
              actions={actions}
              onCopyPrompt={onCopyPrompt}
              onToast={onToast}
              onGoToStep={actions.setActiveView}
            />
          </ErrorBoundary>
        )}
        {activeView === "model" && <CanvasProductionEntry project={project} onOpenCanvas={onOpenCanvas} />}
        {activeView === "director-comparison" && (
          <DirectorComparisonView
            project={project}
            actions={actions}
            onCopyPrompt={onCopyPrompt}
            onGoToDirectorPanel={onGoToDirectorPanel}
            onGoToStoryboard={() => actions.setActiveView("storyboard")}
          />
        )}
        {activeView === "edit" && <EditSuggestions project={project} actions={actions} />}
        {activeView === "help" && <HelpView />}
        {activeView === "settings" && (
          <SettingsView
            settings={settings}
            updateApiConfig={updateApiConfig}
            updateRelayConfig={updateRelayConfig}
            updateGeneral={updateGeneral}
            resetSettings={resetSettings}
            onToast={onToast}
          />
        )}
        {activeView === "export" && <ExportView project={project} />}
      </div>
    </main>
  );
}

function CanvasProductionEntry({ project, onOpenCanvas }) {
  const [selectedShotId, setSelectedShotId] = useState(project.shots?.[0]?.id || null);
  const [canvasOptions, setCanvasOptions] = useState([]);
  const [selectedCanvasId, setSelectedCanvasId] = useState("");
  const [canvasLoading, setCanvasLoading] = useState(false);
  const [canvasError, setCanvasError] = useState("");
  const selectedShot = project.shots?.find((shot) => shot.id === selectedShotId) || project.shots?.[0];
  const matchingPrompt = project.prompts?.find((prompt) => (
    prompt.shotIds?.includes(selectedShot?.id) || String(prompt.shot) === String(selectedShot?.code)
  ));
  const projectCanvasRun = Object.values(project.canvasRuns || {})
    .filter((run) => run?.canvasId)
    .sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0))[0];

  async function refreshCanvasOptions() {
    setCanvasLoading(true);
    setCanvasError("");
    try {
      const next = [...await listCanvases()].sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
      setCanvasOptions(next);
      setSelectedCanvasId((current) => {
        if (current && (current === PROJECT_CANVAS_OPTION || current === NEW_CANVAS_OPTION || next.some((item) => item.id === current))) return current;
        const boundCanvasId = project.canvasRuns?.[selectedShot?.id]?.canvasId || projectCanvasRun?.canvasId;
        return boundCanvasId && next.some((item) => item.id === boundCanvasId) ? boundCanvasId : PROJECT_CANVAS_OPTION;
      });
    } catch (error) {
      setCanvasError(error?.message || "读取已有画布失败，请检查后端连接后重试。");
    } finally {
      setCanvasLoading(false);
    }
  }

  useEffect(() => {
    setSelectedShotId(project.shots?.[0]?.id || null);
    setSelectedCanvasId("");
  }, [project.id]);

  useEffect(() => { void refreshCanvasOptions(); }, [project.id, selectedShot?.id]);

  if (!selectedShot) {
    return <section className="canvas-production-entry">
      <div className="section-title full">
        <span>S07 · Import To Canvas</span>
        <h2>导入画布</h2>
        <p>选择一个镜头并导入当前项目画布；新项目首次导入时会创建项目画布。</p>
      </div>
      <div className="empty-state">
        <Film size={28} />
        <h2>请先完成分镜设计</h2>
        <p>生成或添加分镜后，S07 会将镜头参数和 Prompt 带入制作画布。</p>
      </div>
    </section>;
  }

  const promptText = matchingPrompt?.text || selectedShot.description || "";
  const canvasRun = project.canvasRuns?.[selectedShot.id];
  return <section className="canvas-production-entry">
    <div className="section-title full">
      <span>S07 · Import To Canvas</span>
      <h2>导入画布</h2>
      <p>当前项目优先使用已绑定画布；如果还没有项目画布，首次导入会自动新建。你也可以选择已有画布或主动新建一张。</p>
    </div>
    <div className="canvas-entry-layout">
      <div className="canvas-shot-picker">
        {project.shots.map((shot) => <button key={shot.id} type="button" className={`canvas-shot-option ${shot.id === selectedShot.id ? "is-active" : ""}`} onClick={() => setSelectedShotId(shot.id)}>
          <img src={shot.image} alt={`镜头 ${shot.code}`} />
          <span><strong>镜头 {shot.code}</strong><small>{shot.size} · {shot.lens} · {shot.duration}s</small></span>
        </button>)}
      </div>
      <article className="canvas-entry-card">
        <img className="canvas-entry-preview" src={selectedShot.image} alt={`镜头 ${selectedShot.code}`} />
        <div className="canvas-entry-meta"><span>当前镜头</span><strong>{selectedShot.code} · {selectedShot.description}</strong><small>{selectedShot.size} · {selectedShot.lens} · {selectedShot.movement} · {selectedShot.duration}s</small></div>
        <div className="canvas-entry-prompt"><span>将带入画布的 Prompt</span><p>{promptText}</p></div>
        <label className="canvas-target-picker">
          <span>目标画布</span>
          <div className="canvas-target-picker-row">
            <select value={selectedCanvasId || PROJECT_CANVAS_OPTION} onChange={(event) => setSelectedCanvasId(event.target.value)} disabled={canvasLoading}>
              <option value={PROJECT_CANVAS_OPTION}>
                {projectCanvasRun?.canvasName ? `当前项目画布：${projectCanvasRun.canvasName}` : "创建当前项目画布"}
              </option>
              <option value={NEW_CANVAS_OPTION}>新建一张画布并绑定当前项目</option>
              {canvasOptions.map((canvas) => <option key={canvas.id} value={canvas.id}>{canvas.name || "未命名画布"}</option>)}
            </select>
            <button type="button" className="ghost-button" onClick={refreshCanvasOptions} disabled={canvasLoading}>
              <RefreshCw size={14} className={canvasLoading ? "spin" : ""} />刷新列表
            </button>
          </div>
          <small>会放入：最终 Prompt 文本节点、Seedance 节点，以及本镜已确认的角色/场景/道具参考图并自动连线。</small>
        </label>
        {canvasError && <p className="canvas-target-error">{canvasError}</p>}
        {canvasRun?.status === "ready" && <div className="canvas-run-state">已关联画布：{canvasRun.canvasName}</div>}
        {canvasRun?.status === "error" && <div className="canvas-run-state is-error">上次进入失败：{canvasRun.error || "未知错误"}</div>}
        <button className="hero-action canvas-open-action" type="button" disabled={canvasLoading} onClick={() => {
          const selectedTarget = selectedCanvasId || PROJECT_CANVAS_OPTION;
          const boundCanvasId = project.canvasRuns?.[selectedShot.id]?.canvasId || projectCanvasRun?.canvasId;
          const targetCanvas = selectedTarget === PROJECT_CANVAS_OPTION
            ? canvasOptions.find((canvas) => canvas.id === boundCanvasId)
            : canvasOptions.find((canvas) => canvas.id === selectedTarget);
          const createCanvasMode = selectedTarget === NEW_CANVAS_OPTION
            ? "new"
            : targetCanvas ? undefined : "project";
          const matched = matchPromptAssets(project, [selectedShot.description, selectedShot.title, selectedShot.intent, selectedShot.beat, promptText].filter(Boolean).join("\n"));
          const assetRefs = [...matched.characters, ...matched.scenes, ...matched.props]
            .map((asset) => ({ id: asset.id, name: asset.name || asset.location || "未命名资产", kind: asset.kind, image: asset.referenceImage || asset.image || asset.generatedImage || "" }))
            .filter((asset) => asset.id && asset.image)
            .slice(0, 9);
          onOpenCanvas?.({ projectId: project.id, projectTitle: project.title, shotId: selectedShot.id, shotCode: selectedShot.code, shotTitle: selectedShot.description, prompt: promptText, model: project.parameters?.model || "seedance", aspectRatio: project.parameters?.aspectRatio || "16:9", resolution: project.parameters?.resolution || "4K", duration: selectedShot.duration || 5, targetCanvasId: targetCanvas?.id, targetCanvasName: targetCanvas?.name || "未命名画布", createCanvasMode, assetRefs });
        }}>
          <Play size={18} />{canvasRun?.status === "ready" ? "继续画布制作" : "导入当前镜头到画布"}
        </button>
      </article>
    </div>
  </section>;
}

/* ==================== 01 创意策划 ==================== */
function IdeaPlanner({ project, actions, onGenerate, onToast }) {
  const isLoading = project.ai.status === "loading";
  const fileRef = useRef(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState("");
  // 「快速生成 / 步骤式创作」模式持久化在项目里，切走再回来仍在原模式与步骤。
  const agentMode = project.creativeAgent?.mode || "quick";
  const creativeAgent = resolveCreativeAgent(project.videoType);
  const skillAgentActive = Boolean(creativeAgent);

  async function handleScriptFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!project.title?.trim()) {
      setImportError("请先输入项目名");
      return;
    }
    setImporting(true);
    setImportError("");
    try {
      actions.importScript(await readScriptFile(file));
    } catch (error) {
      setImportError(error?.message || "剧本导入失败");
    } finally {
      setImporting(false);
    }
  }

  function pickMode(mode) {
    actions.updateCreativeAgent({ mode });
  }

  return (
    <section className="idea-stage">
      <div className="stage-heading">
        <span className="eyebrow">Creative Agent</span>
        <h1>把一个想法变成可拍摄的 AI 视频方案</h1>
        <p>选择视频类型，创意策划 Agent 自动分派对应 Skill（超级编剧大师 / TVC 广告导演）。可一键出全包，也可按步骤精写；整个过程可观察、可干预、可编辑。</p>
      </div>

      <div className="idea-card">
        <input ref={fileRef} type="file" accept={scriptImportConfig.accept} hidden onChange={handleScriptFile} />
        <label>
          <span>项目名称 *</span>
          <input
            value={project.title}
            onChange={(event) => actions.updateProject({ title: event.target.value })}
            placeholder="例如：Echoes of the City"
          />
        </label>
        <label>
          <span>创意描述（从创意生成时使用）</span>
          <textarea
            value={project.logline}
            onChange={(event) => actions.updateProject({ logline: event.target.value })}
            placeholder="描述一个画面、故事或广告目标。&#10;例如：一位年轻导演深夜坐在高层公寓里，看着城市灯光决定重新开始。窗外的霓虹与室内的暖灯形成对比，最终他拿起外套走向门口。"
          />
        </label>

        <div className="type-picker" role="radiogroup" aria-label="视频类型">
          {videoTypes.map((type) => (
            <button
              key={type}
              className={project.videoType === type ? "is-selected" : ""}
              type="button"
              onClick={() => { actions.updateProject({ videoType: type }); pickMode("quick"); }}
            >
              {type}
            </button>
          ))}
        </div>

        {!project.logline.trim() && (
          <p className="input-hint">提示：创意描述越具体，AI 生成的剧本、分镜和 Prompt 越精准。</p>
        )}
      </div>

      {/* 专属 Skill Agent：提供「快速生成 / 步骤式创作」两种模式 */}
      {skillAgentActive && (
        <div className="agent-mode-switch full">
          <div className="agent-mode-info">
            <span className="agent-mode-skill">已启用 Skill：{creativeAgent.label}</span>
          </div>
          <div className="agent-mode-picker" role="tablist" aria-label="创作模式">
            <button type="button" className={agentMode === "quick" ? "is-active" : ""} onClick={() => pickMode("quick")}>快速生成</button>
            <button type="button" className={agentMode === "steps" ? "is-active" : ""} onClick={() => pickMode("steps")}>步骤式创作</button>
          </div>
        </div>
      )}

      {/* 超级编剧大师：对话式打磨剧本 */}
      {isStoryShortFilmType(project.videoType) && (
        <ScreenwriterChat
          project={project}
          actions={actions}
          onToast={onToast}
          onGenerate={onGenerate}
          onImportScript={() => fileRef.current?.click()}
          isGenerating={isLoading}
          importing={importing}
          importError={importError}
        />
      )}

      {/* 快速生成：一键出全包 + 专属参数 */}
      {(agentMode === "quick" || !skillAgentActive) && !isStoryShortFilmType(project.videoType) && (
        <div className="idea-card quick-mode full">
          <div className="idea-start-actions">
            <button className="primary-button" type="button" disabled={isLoading || !project.title?.trim()} onClick={onGenerate}>
              {isLoading ? <Loader2 size={16} className="spin" /> : <Sparkles size={16} />}
              从创意生成剧本
            </button>
            <button className="ghost-button" type="button" disabled={importing || !project.title?.trim()} onClick={() => fileRef.current?.click()}>
              {importing ? <Loader2 size={16} className="spin" /> : <Upload size={16} />}
              导入已有剧本
            </button>
            {project.scriptSource && <span className="import-file-meta">{project.scriptSource.fileName} · {project.scriptSource.charCount} 字 · {project.script.length} 场</span>}
            {importError && <span className="import-error">{importError}</span>}
          </div>

          {/* 剧情短片：超级编剧大师已启用 */}
          {isStoryShortFilmType(project.videoType) && (
            <div className="tvc-params-section">
              <div className="tvc-params-header">
                <Film size={14} />
                <span>超级编剧大师 Skill 已启用</span>
              </div>
              <p className="tvc-hint">
                已按超级编剧大师的编剧方法论工作：写作红线（禁心理描写/括号暗示/说教）、戏剧动作（目标+阻碍）、
                人物弧光（Want/Need/Arc）、四段式结构（起因→发展→高潮→结局）、前 15 秒开场钩子、视听化写作与潜台词、
                双轨节奏与时长估算。可主动补充受众、风格标签与适配平台以提升剧本精准度。
              </p>
            </div>
          )}

          {/* TVC 广告片：专属参数 */}
          {isTvcType(project.videoType) && (
            <div className="tvc-params-section">
              <div className="tvc-params-header">
                <Film size={14} />
                <span>TVC 广告导演 Skill 已启用</span>
              </div>

              <div className="tvc-param-row">
                <label className="tvc-param-label">画风方向</label>
                <div className="tvc-style-picker">
                  {tvcArtStyles.map((style) => (
                    <button
                      key={style.id}
                      className={`tvc-style-btn ${(project.parameters?.tvcArtStyle || "A") === style.id ? "is-active" : ""}`}
                      type="button"
                      onClick={() => actions.updateParameter("tvcArtStyle", style.id)}
                      title={style.description}
                    >
                      <strong>{style.id}</strong>
                      <span>{style.name}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="tvc-param-row">
                <label className="tvc-param-label">产品植入策略</label>
                <div className="tvc-strategy-picker">
                  {tvcPlacementStrategies.map((strategy) => (
                    <button
                      key={strategy.id}
                      className={`tvc-strategy-btn ${(project.parameters?.tvcStrategy || "brand-world-crosscut") === strategy.id ? "is-active" : ""}`}
                      type="button"
                      onClick={() => actions.updateParameter("tvcStrategy", strategy.id)}
                      title={strategy.description}
                    >
                      <strong>{strategy.name}</strong>
                      <span>{strategy.worldType}</span>
                    </button>
                  ))}
                </div>
              </div>

              <p className="tvc-hint">
                选择广告片后，将自动使用 TVC 导演 Skill：产品世界/品牌世界交替分镜、6 层 Prompt 结构、Multi-Phase 视频脚本、产品出镜率验证、End Frame 系统。
              </p>
            </div>
          )}
        </div>
      )}

      {/* 步骤式创作：调用超级编剧大师 / TVC 导演的多步 Agent 工作流 */}
      {agentMode === "steps" && skillAgentActive && (
        <CreativePlanner project={project} actions={actions} showToast={onToast} compact />
      )}
    </section>
  );
}

/* ==================== Empty ==================== */
function EmptyProduction({ title, body, onGenerate, actionLabel = "先生成导演方案" }) {
  return (
    <div className="empty-state">
      <Sparkles size={28} />
      <h2>{title}</h2>
      <p>{body}</p>
      <button className="primary-button" type="button" onClick={onGenerate}>
        {actionLabel}
        <ArrowRight size={16} />
      </button>
    </div>
  );
}

function DotMatrixWaveLoader() {
  return (
    <div className="dotmatrix-wave-loader" aria-hidden="true">
      {Array.from({ length: 30 }).map((_, index) => {
        const x = index % 5;
        const y = Math.floor(index / 5);
        const distance = Math.abs(x - 2) + Math.abs(y - 2.5);
        return (
          <span
            key={index}
            style={{ "--dot-delay": `${distance * 72}ms` }}
          />
        );
      })}
    </div>
  );
}

function SceneStatsPanel({ scenes, scriptAnalysis, onExtractScriptStats }) {
  const stats = computeSceneStats(scenes, scriptAnalysis);
  if (!scenes.length) return null;
  const intPercent = Math.round(((stats.intExtCounts.int || 0) / stats.total) * 100);
  const extPercent = Math.round(((stats.intExtCounts.ext || 0) / stats.total) * 100);
  const unknownPercent = Math.round(((stats.intExtCounts[""] || 0) / stats.total) * 100);
  const isSkillExtracted = scriptAnalysis?.status === "success" && (scriptAnalysis.characters?.length || scriptAnalysis.locations?.length);
  const isLoading = scriptAnalysis?.status === "loading";
  const hasError = scriptAnalysis?.status === "error";
  const skillLocations = isSkillExtracted ? stats.locationTop : [];
  const skillCharacters = isSkillExtracted ? stats.characterTop : [];
  const extraction = scriptAnalysis?.extraction || {};
  const extractionTotal = Number(extraction.total || extraction.chunkCount || 0);
  const extractionCompleted = Number(extraction.completed || 0);
  const extractionPercent = extractionTotal ? Math.max(4, Math.min(100, Math.round((extractionCompleted / extractionTotal) * 100))) : 0;
  const extractionModeLabel = extraction.mode === "quick" ? "快速扫描" : extraction.precise ? "精提取完成" : "精提取";

  return (
    <div className="scene-stats-panel full">
      <div className="scene-stats-header">
        <h3>📊 场次概览 {isLoading && <Loader2 size={14} className="spin" style={{ display: "inline-block", verticalAlign: "middle", marginLeft: 6 }} />}</h3>
        <div className="scene-stats-actions">
          {isSkillExtracted && <span className="skill-extracted-badge" title="人物与地点由 Seedance Script Director 3 Skill 提取">Skill 提取</span>}
          {isLoading && <span className="skill-extracted-badge" style={{ color: "#a0a0a0", background: "rgba(255,255,255,0.05)", borderColor: "rgba(255,255,255,0.1)" }}>Skill 提取中…</span>}
          {(isSkillExtracted || hasError) && (
            <button
              className="ghost-button scene-stats-extract-btn"
              type="button"
              disabled={isLoading}
              onClick={onExtractScriptStats}
              title="重新让 Seedance Script Director 3 Agent 从剧本提取完整资产"
            >
              {isLoading ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
              {isLoading ? "提取中…" : "重新提取资产"}
            </button>
          )}
        </div>
      </div>
      {hasError && (
        <div className="skill-extract-error">
          <AlertTriangle size={14} />
          <span>Skill 提取失败：{scriptAnalysis.error || "未知错误"}</span>
          <button type="button" className="skill-extract-retry-btn" onClick={onExtractScriptStats}>重试</button>
        </div>
      )}
      {(isLoading || extractionTotal > 0 || extraction.mode === "quick") && (
        <div className="asset-extraction-progress">
          <div>
            <strong>{extractionModeLabel}</strong>
            <span>
              {extractionTotal > 0
                ? `${extractionCompleted}/${extractionTotal} 片 · 并发 ${extraction.concurrency || 1}`
                : "已先生成可用资产雏形"}
            </span>
          </div>
          {extractionTotal > 0 && <div className="asset-extraction-bar"><i style={{ width: `${extractionPercent}%` }} /></div>}
          {extraction.warning && <small>{extraction.warning}</small>}
        </div>
      )}
      <div className="scene-stats-grid">
        <div className="scene-stat-card">
          <strong>{stats.total}</strong>
          <span>总场次</span>
        </div>
        <div className="scene-stat-card">
          <strong>{stats.intExtCounts.int || 0}</strong>
          <span>内景 {intPercent}%</span>
        </div>
        <div className="scene-stat-card">
          <strong>{stats.intExtCounts.ext || 0}</strong>
          <span>外景 {extPercent}%</span>
        </div>
        <div className="scene-stat-card">
          <strong>{stats.intExtCounts["int/ext"] || 0}</strong>
          <span>内外景</span>
        </div>
        {unknownPercent > 0 && (
          <div className="scene-stat-card">
            <strong>{stats.intExtCounts[""] || 0}</strong>
            <span>未识别 {unknownPercent}%</span>
          </div>
        )}
      </div>
      <div className="scene-stats-lists">
        {skillLocations.length > 0 && (
          <div className="scene-stats-list">
            <h4>主要地点 {isSkillExtracted && <span className="list-source-tag">Skill</span>}</h4>
            <ul>
              {skillLocations.map((item) => (
                <li key={item.name}><span>{item.name}</span><em>{item.count} 场</em></li>
              ))}
            </ul>
          </div>
        )}
        {stats.timeTop.length > 0 && (
          <div className="scene-stats-list">
            <h4>时间分布</h4>
            <ul>
              {stats.timeTop.map((item) => (
                <li key={item.name}><span>{item.name}</span><em>{item.count} 场</em></li>
              ))}
            </ul>
          </div>
        )}
        {skillCharacters.length > 0 && (
          <div className="scene-stats-list">
            <h4>人物出场 {isSkillExtracted && <span className="list-source-tag">Skill</span>}</h4>
            <ul>
              {skillCharacters.map((item) => (
                <li key={item.name}><span>{item.name}</span><em>{item.count} 场</em></li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

/* ==================== 02 剧本 ==================== */
/* 一致性检查面板：可折叠，按严重度分组，点击可定位到对应卡片 */
function SceneCheckPanel({ issues, onJump }) {
  const [collapsed, setCollapsed] = useState(true);
  const summary = summarizeIssues(issues);
  const levelIcon = (level) => (
    level === "error" ? <AlertOctagon size={13} />
      : level === "warning" ? <AlertTriangle size={13} />
        : <Info size={13} />
  );

  return (
    <div className="scene-check-panel full">
      <button className="scene-check-header" type="button" onClick={() => setCollapsed(!collapsed)}>
        <ShieldCheck size={15} />
        <span className="scene-check-title">一致性检查</span>
        {summary.total > 0 ? (
          <span className="scene-check-counts">
            {summary.error > 0 && <em className="level-error">{summary.error} 错误</em>}
            {summary.warning > 0 && <em className="level-warning">{summary.warning} 警告</em>}
            {summary.info > 0 && <em className="level-info">{summary.info} 提示</em>}
          </span>
        ) : (
          <span className="scene-check-ok">未发现问题</span>
        )}
        <ChevronDown size={14} className={`scene-check-chevron ${collapsed ? "is-collapsed" : ""}`} />
      </button>
      {!collapsed && summary.total > 0 && (
        <ul className="scene-check-list">
          {issues.map((issue, index) => (
            <li key={index} className={`scene-check-item level-${issue.level}`}>
              {levelIcon(issue.level)}
              <span className="scene-check-message">{issue.message}</span>
              {issue.sceneId && (
                <button className="scene-check-jump" type="button" onClick={() => onJump(issue.sceneId)}>定位</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* 场次时间线：横向概览整条剧本的地点流动与日夜节奏 */
function sceneTimeIcon(time) {
  const t = String(time || "").toUpperCase();
  if (/(夜|晚|午夜|凌晨|NIGHT)/.test(t)) return <Moon size={11} />;
  if (/(黄昏|傍晚|DUSK|EVENING)/.test(t)) return <Sunset size={11} />;
  if (/(清晨|早晨|黎明|拂晓|DAWN)/.test(t)) return <Sunrise size={11} />;
  if (/(日|白天|晌午|午后|白昼|DAY|MORNING|NOON|AFTERNOON)/.test(t)) return <Sun size={11} />;
  return <Clock size={11} />;
}

function SceneTimeline({ scenes, visibleIds, onSelect }) {
  if (!scenes.length) return null;
  return (
    <div className="scene-timeline full">
      <div className="scene-timeline-track">
        {scenes.map((scene, index) => {
          const dimmed = visibleIds && !visibleIds.has(scene.id);
          const intExtClass = `intext-${(scene.intExt || "unknown").replace("/", "-")}`;
          return (
            <button
              key={scene.id}
              type="button"
              className={`scene-timeline-item ${intExtClass} ${dimmed ? "is-dimmed" : ""}`}
              onClick={() => onSelect(scene.id)}
              title={[scene.title, scene.location, scene.time].filter(Boolean).join(" · ")}
            >
              <span className="timeline-scene-no">场 {String(index + 1).padStart(2, "0")}</span>
              <span className="timeline-scene-loc">{scene.location || "未指定地点"}</span>
              {scene.time && <span className="timeline-scene-time">{sceneTimeIcon(scene.time)}{scene.time}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ScriptView({ project, actions, history, onGenerate, onExtractAssets, scriptAnalysis, onExtractScriptStats }) {
  const fileRef = useRef(null);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");
  const [editorText, setEditorText] = useState(project.scriptSource?.text || "");
  const [editingId, setEditingId] = useState(null);
  const [splittingId, setSplittingId] = useState(null);
  const [splitAt, setSplitAt] = useState(0);
  const [draft, setDraft] = useState({});
  // 搜索与筛选
  const [searchQuery, setSearchQuery] = useState("");
  const [filterLocation, setFilterLocation] = useState("");
  const [filterTime, setFilterTime] = useState("");
  const [filterCharacter, setFilterCharacter] = useState("");

  useEffect(() => setEditorText(project.scriptSource?.text || ""), [project.scriptSource?.text]);

  // 筛选选项：从当前场次动态提取（去重、保持出现顺序）
  const locationOptions = [...new Set(project.script.map((s) => s.location).filter(Boolean))];
  const timeOptions = [...new Set(project.script.map((s) => s.time).filter(Boolean))];
  const characterOptions = [...new Set(
    project.script.flatMap((s) => extractCharacters(s.beat || s.rawText || "")),
  )];

  const query = searchQuery.trim().toLowerCase();
  const visibleScenes = project.script.filter((scene) => {
    if (filterLocation && scene.location !== filterLocation) return false;
    if (filterTime && scene.time !== filterTime) return false;
    if (filterCharacter && !extractCharacters(scene.beat || scene.rawText || "").includes(filterCharacter)) return false;
    if (query) {
      const haystack = [scene.title, scene.beat, scene.notes, scene.location, scene.time]
        .filter(Boolean).join("\n").toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
  const isFiltering = Boolean(query || filterLocation || filterTime || filterCharacter);
  const sceneIssues = checkSceneConsistency(project.script);

  function clearFilters() {
    setSearchQuery("");
    setFilterLocation("");
    setFilterTime("");
    setFilterCharacter("");
  }

  // 时间线点击跳转：若目标场次被筛选隐藏，先清除筛选再定位
  function jumpToScene(sceneId) {
    const el = document.getElementById(`scene-card-${sceneId}`);
    if (!el) {
      if (isFiltering) {
        clearFilters();
        window.setTimeout(() => jumpToScene(sceneId), 60);
      }
      return;
    }
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.add("is-flash");
    window.setTimeout(() => el.classList.remove("is-flash"), 1200);
  }

  async function handleScriptFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setImporting(true);
    setError("");
    try {
      actions.importScript(await readScriptFile(file));
    } catch (importError) {
      setError(importError.message || "剧本导入失败");
    } finally {
      setImporting(false);
    }
  }

  function startEdit(scene) {
    setEditingId(scene.id);
    setSplittingId(null);
    setDraft({
      title: scene.title || "",
      location: scene.location || "",
      time: scene.time || "",
      intExt: scene.intExt || "",
      beat: scene.beat || "",
      notes: scene.notes || "",
    });
  }

  function cancelEdit() {
    setEditingId(null);
    setDraft({});
  }

  function saveEdit(sceneId) {
    actions.updateScene(sceneId, {
      ...draft,
      // 保持 rawText 与 beat 一致，便于后续流程读取
      rawText: [draft.title, draft.beat].filter(Boolean).join("\n"),
    });
    setEditingId(null);
    setDraft({});
  }

  function startSplit(scene) {
    setSplittingId(scene.id);
    setEditingId(null);
    const half = Math.floor((scene.beat || "").length / 2);
    setSplitAt(half);
  }

  function confirmSplit(sceneId) {
    actions.splitScene(sceneId, splitAt);
    setSplittingId(null);
    setSplitAt(0);
  }

  function cancelSplit() {
    setSplittingId(null);
    setSplitAt(0);
  }

  const isBusy = editingId || splittingId;

  return (
    <section className="script-grid">
      <div className="section-title full">
        <span>Script Development</span>
        <h2>剧本开发 · {project.script.length || 0} 场</h2>
        <p>支持 TXT、Markdown、JSON、Fountain、FDX、SRT 和 Word（.docx）。导入后可继续编辑，修改会清空旧 Prompt 与分镜。</p>
        <p className="breakdown-hint">
          拆解逻辑：优先识别“第 N 场 / 场 N / SCENE N / scene01 / 【场景一】 / INT. / EXT. / 内景 / 外景 / 切至 / CUT TO”等场景标题；
          并提取标题中的地点、时间、内/外景信息；无标题时按段落回退切分。点击卡片右上角可编辑、拆分、合并或调整场次顺序。
        </p>
      </div>
      <SceneStatsPanel scenes={project.script} scriptAnalysis={scriptAnalysis || project.scriptAnalysis} onExtractScriptStats={onExtractScriptStats} />
      <SceneCheckPanel issues={sceneIssues} onJump={jumpToScene} />
      <div className="script-import-panel full">
        <button className="ghost-button" type="button" onClick={onGenerate}><Sparkles size={16} />从创意生成剧本</button>
        {project.script.length > 0 && (
          <button className="ghost-button" type="button" disabled={project.ai.status === "loading"} onClick={onExtractAssets} title="按 Seedance Script Director 3 Skill 提取角色卡与场景资产">
            {project.ai.status === "loading" ? <Loader2 size={16} className="spin" /> : <Wand2 size={16} />}
            提取角色、场景与道具
          </button>
        )}
        <button className="ghost-button" type="button" disabled={!history?.canUndo} onClick={actions.undo} title="撤销剧本操作"><Undo2 size={14} />撤销</button>
        <button className="ghost-button" type="button" disabled={!history?.canRedo} onClick={actions.redo} title="重做"><Redo2 size={14} />重做</button>
        {project.script.length > 0 && (
          <>
            <button className="ghost-button" type="button" onClick={() => exportScenes(isFiltering ? visibleScenes : project.script, "csv")}><Download size={14} />CSV</button>
            <button className="ghost-button" type="button" onClick={() => exportScenes(isFiltering ? visibleScenes : project.script, "txt")}><Download size={14} />TXT</button>
            <button className="ghost-button" type="button" onClick={() => exportScenes(isFiltering ? visibleScenes : project.script, "md")}><Download size={14} />Markdown</button>
            <button className="ghost-button" type="button" onClick={() => exportScenes(isFiltering ? visibleScenes : project.script, "json")}><Download size={14} />JSON</button>
          </>
        )}
        {isFiltering && <span className="import-file-meta">导出范围：当前筛选结果 {visibleScenes.length} 场</span>}
        {project.scriptSource && <span className="import-file-meta">{project.scriptSource.fileName} · {project.scriptSource.charCount} 字 · {project.script.length} 场</span>}
        {error && <span className="import-error">{error}</span>}
      </div>
      {project.scriptSource && (
        <label className="script-source-editor full">
          <span>剧本原文（可编辑）</span>
          <textarea value={editorText} onChange={(event) => setEditorText(event.target.value)} onBlur={() => editorText !== project.scriptSource?.text && actions.updateScriptSourceText(editorText)} />
          <small>离开编辑框后自动保存并重新解析场次。重新解析会覆盖手动编辑的卡片内容。</small>
        </label>
      )}
      {project.script.length > 0 && (
        <div className="scene-filter-bar full">
          <div className="scene-filter-search">
            <Search size={14} />
            <input
              type="text"
              value={searchQuery}
              placeholder="搜索标题 / 正文 / 备注…"
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <select value={filterLocation} onChange={(e) => setFilterLocation(e.target.value)}>
            <option value="">全部地点</option>
            {locationOptions.map((loc) => <option key={loc} value={loc}>{loc}</option>)}
          </select>
          <select value={filterTime} onChange={(e) => setFilterTime(e.target.value)}>
            <option value="">全部时间</option>
            {timeOptions.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <select value={filterCharacter} onChange={(e) => setFilterCharacter(e.target.value)}>
            <option value="">全部人物</option>
            {characterOptions.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          {isFiltering && (
            <>
              <span className="scene-filter-count">匹配 {visibleScenes.length} / {project.script.length} 场</span>
              <button className="ghost-button sm" type="button" onClick={clearFilters}><X size={13} />清除</button>
            </>
          )}
        </div>
      )}
      {!project.script.length && <div className="empty-state full"><FileText size={28} /><h2>等待剧本</h2><p>导入剧本文件，或先在创意策划中让 AI 生成剧本。</p></div>}
      {project.script.length > 0 && !visibleScenes.length && (
        <div className="empty-state full"><Search size={28} /><h2>没有匹配的场次</h2><p>调整关键词或清除筛选条件。</p></div>
      )}
      <SceneTimeline
        scenes={project.script}
        visibleIds={isFiltering ? new Set(visibleScenes.map((s) => s.id)) : null}
        onSelect={jumpToScene}
      />
      {visibleScenes.map((scene) => {
        const index = project.script.indexOf(scene);
        return (
        <article id={`scene-card-${scene.id}`} className={`script-card ${editingId === scene.id || splittingId === scene.id ? "is-editing" : ""}`} key={scene.id}>
          <div className="card-kicker">
            <span><FileText size={15} />场 {String(index + 1).padStart(2, "0")} · {scene.title}</span>
            {!isBusy && (
              <div className="scene-card-actions">
                <button className="icon-button edit-scene-button" type="button" onClick={() => startEdit(scene)} title="编辑场次"><Edit3 size={13} /></button>
                <button className="icon-button edit-scene-button" type="button" onClick={() => startSplit(scene)} title="拆分场次"><Split size={13} /></button>
                <button className="icon-button edit-scene-button" type="button" disabled={index >= project.script.length - 1} onClick={() => actions.mergeSceneWithNext(scene.id)} title="与下场合并"><Merge size={13} /></button>
                <button className="icon-button edit-scene-button" type="button" disabled={index === 0} onClick={() => actions.moveScene(scene.id, -1)} title="上移"><ArrowUp size={13} /></button>
                <button className="icon-button edit-scene-button" type="button" disabled={index === project.script.length - 1} onClick={() => actions.moveScene(scene.id, 1)} title="下移"><ArrowDown size={13} /></button>
                <button className="icon-button edit-scene-button is-danger" type="button" onClick={() => confirm("确定删除这场吗？") && actions.deleteScene(scene.id)} title="删除场次"><Trash2 size={13} /></button>
              </div>
            )}
          </div>
          {editingId === scene.id ? (
            <div className="scene-edit-form">
              <label>
                <span>场景标题</span>
                <input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
              </label>
              <div className="scene-edit-row">
                <label>
                  <span>地点</span>
                  <input value={draft.location} onChange={(e) => setDraft({ ...draft, location: e.target.value })} />
                </label>
                <label>
                  <span>时间</span>
                  <input value={draft.time} onChange={(e) => setDraft({ ...draft, time: e.target.value })} />
                </label>
                <label>
                  <span>内/外景</span>
                  <select value={draft.intExt} onChange={(e) => setDraft({ ...draft, intExt: e.target.value })}>
                    <option value="">未指定</option>
                    <option value="int">内景 INT</option>
                    <option value="ext">外景 EXT</option>
                    <option value="int/ext">内外景 INT/EXT</option>
                  </select>
                </label>
              </div>
              <label>
                <span>场次正文</span>
                <textarea value={draft.beat} onChange={(e) => setDraft({ ...draft, beat: e.target.value })} rows={5} />
              </label>
              <label>
                <span>导演备注（机位、情绪、特殊要求等）</span>
                <textarea value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} rows={2} />
              </label>
              <div className="scene-edit-actions">
                <button className="primary-button" type="button" onClick={() => saveEdit(scene.id)}><Check size={14} />保存</button>
                <button className="ghost-button" type="button" onClick={cancelEdit}><X size={14} />取消</button>
              </div>
            </div>
          ) : splittingId === scene.id ? (
            <div className="scene-edit-form">
              <label>
                <span>拆分位置（字符数）</span>
                <input
                  type="number"
                  min={1}
                  max={(scene.beat || "").length - 1}
                  value={splitAt}
                  onChange={(e) => setSplitAt(Number(e.target.value))}
                />
              </label>
              <div className="scene-split-preview">
                <div><strong>上半场：</strong>{(scene.beat || "").slice(0, splitAt)}</div>
                <div><strong>下半场：</strong>{(scene.beat || "").slice(splitAt)}</div>
              </div>
              <div className="scene-edit-actions">
                <button className="primary-button" type="button" onClick={() => confirmSplit(scene.id)}><Check size={14} />确认拆分</button>
                <button className="ghost-button" type="button" onClick={cancelSplit}><X size={14} />取消</button>
              </div>
            </div>
          ) : (
            <>
              {(scene.intExt || scene.location || scene.time) && (
                <div className="scene-meta-badges">
                  {scene.intExt && <span className="scene-badge intext">{scene.intExt.toUpperCase()}</span>}
                  {scene.location && <span className="scene-badge location"><MapPinned size={11} />{scene.location}</span>}
                  {scene.time && <span className="scene-badge time"><Clock size={11} />{scene.time}</span>}
                </div>
              )}
              <p>{scene.beat}</p>
              {scene.notes && <small className="scene-notes">📝 导演备注：{scene.notes}</small>}
              <small>{scene.intent}</small>
            </>
          )}
        </article>
        );
      })}
    </section>
  );
}

function ImageGenerationControls({ item, prompt, aspectRatio, onUpdate, references = [], compact = false }) {
  const settings = useApiKeysStore((state) => state.settings);
  const providers = directorImageProviders(settings);
  // 统一使用右侧 AI 助手当前选择的生图平台和模型。
  const globalProviderId = useImageModelStore((s) => s.selectedProviderId);
  const globalModel = useImageModelStore((s) => s.selectedModel);
  const selectedProvider = providers.find((provider) => provider.id === globalProviderId) || providers[0] || null;
  const models = directorImageModels(selectedProvider);
  const selectedModel = models.includes(globalModel) ? globalModel : (models[0] || "");
  const [running, setRunning] = useState(false);

  async function runImageGeneration() {
    if (!selectedProvider || !selectedModel) {
      onUpdate({ imageStatus: "error", imageError: "请先在右侧 AI 助手中选择可用的生图平台和模型" });
      return;
    }
    setRunning(true);
    onUpdate({
      imageStatus: "generating",
      imageError: "",
      imageProviderId: selectedProvider.id,
      imageProviderModel: selectedModel,
    });
    try {
      const generated = await generateDirectorImage({
        providerId: selectedProvider.id,
        providerModel: selectedModel,
        prompt,
        aspectRatio,
        images: references,
      });
      onUpdate({
        image: generated.url,
        referenceImage: generated.url,
        imageStatus: "success",
        imageError: "",
        imageProviderId: generated.providerId,
        imageProviderModel: generated.providerModel,
        imageGeneratedAt: generated.generatedAt,
        status: "图片已生成",
      });
    } catch (generationError) {
      onUpdate({
        imageStatus: "error",
        imageError: generationError.message || "图片生成失败",
        status: "图片生成失败",
      });
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className={`image-generation-controls ${compact ? "is-compact" : ""}`}>
      {providers.length ? (
        <>
          <div className="image-generation-selected-model">
            <span>AI 助手生图</span>
            <strong>{selectedProvider ? `${directorProviderLabel(selectedProvider)} · ${selectedModel || "未选择模型"}` : "未选择平台"}</strong>
          </div>
          <button type="button" onClick={runImageGeneration} disabled={running || !selectedModel}>
            {running ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />}
            {running ? "正在生成" : item.imageStatus === "success" ? "重新生成" : "生成图片"}
          </button>
        </>
      ) : (
        <p className="image-provider-empty">AI 助手尚未选择可用的生图平台和模型，请先在右侧 AI 助手中配置。</p>
      )}
      {item.imageError && <p className="image-generation-error">{item.imageError}</p>}
      {item.imageStatus === "success" && item.imageProviderModel && (
        <small className="image-generation-meta">由 {item.imageProviderModel} 生成</small>
      )}
    </div>
  );
}

/* ==================== 03 资产库 ==================== */
function AssetLibrary({ project, actions, onExtractAssets }) {
  const characterInputRef = useRef(null);
  const sceneInputRef = useRef(null);
  const propInputRef = useRef(null);
  const replaceInputRef = useRef(null);
  const replaceTargetRef = useRef(null);
  const [uploading, setUploading] = useState("");
  const [error, setError] = useState("");
  const [generatingAll, setGeneratingAll] = useState(false);
  const [previewImage, setPreviewImage] = useState(null);
  const extraction = project.scriptAnalysis?.extraction || {};
  const extractionTotal = Number(extraction.total || extraction.chunkCount || 0);
  const extractionCompleted = Number(extraction.completed || 0);

  async function generateAllImages() {
    const settings = useApiKeysStore.getState().settings;
    const providers = directorImageProviders(settings);
    const globalProviderId = useImageModelStore.getState().selectedProviderId;
    const globalModel = useImageModelStore.getState().selectedModel;
    const provider = providers.find((p) => p.id === globalProviderId) || providers[0];
    if (!provider) {
      setError("请先在 AI 助手中选择生图平台和模型");
      return;
    }
    const models = directorImageModels(provider);
    const model = models.includes(globalModel) ? globalModel : models[0];
    if (!model) {
      setError("当前生图平台没有可用模型");
      return;
    }
    const pendingAssets = project.assets.filter((asset) => asset.imageStatus !== "success" && assetImagePrompt(asset));
    if (!pendingAssets.length) {
      setError("所有资产都已有图片");
      return;
    }
    setGeneratingAll(true);
    setError("");
    for (const asset of pendingAssets) {
      actions.updateAsset(asset.id, { imageStatus: "generating", imageError: "", imageProviderId: provider.id, imageProviderModel: model });
      try {
        const generated = await generateDirectorImage({
          providerId: provider.id,
          providerModel: model,
          prompt: assetImagePrompt(asset),
          aspectRatio: asset.kind === "character" || asset.type === "角色" ? "9:16" : asset.kind === "prop" || asset.type === "道具" ? "1:1" : (project.parameters?.aspectRatio || "16:9"),
          images: asset.origin === "import" && asset.image ? [asset.image] : [],
        });
        actions.updateAsset(asset.id, {
          image: generated.url,
          referenceImage: generated.url,
          imageStatus: "success",
          imageError: "",
          imageProviderId: generated.providerId,
          imageProviderModel: generated.providerModel,
          imageGeneratedAt: generated.generatedAt,
          status: "图片已生成",
        });
      } catch (genError) {
        actions.updateAsset(asset.id, { imageStatus: "error", imageError: genError.message || "图片生成失败", status: "图片生成失败" });
      }
    }
    setGeneratingAll(false);
  }

  async function handleAssetFiles(event, kind) {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    if (!files.length) return;
    setUploading(kind);
    setError("");
    try {
      actions.addImportedAssets(await uploadDirectorAssets(files, kind));
    } catch (uploadError) {
      setError(uploadError.message || "资产导入失败");
    } finally {
      setUploading("");
    }
  }

  async function handleReplaceFiles(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    const assetId = replaceTargetRef.current;
    replaceTargetRef.current = null;
    if (!file || !assetId) return;
    const asset = project.assets.find((item) => item.id === assetId);
    if (!asset) return;
    const kind = asset.kind || (asset.type === "角色" ? "character" : asset.type === "道具" ? "prop" : "scene");
    setUploading("replace");
    setError("");
    try {
      const uploaded = await uploadDirectorAsset(file, kind);
      actions.updateAsset(assetId, {
        image: uploaded.image,
        referenceImage: uploaded.referenceImage,
        origin: "import",
        status: "已替换",
        fileName: uploaded.fileName,
        mime: uploaded.mime,
        size: uploaded.size,
        consistency: 100,
      });
    } catch (uploadError) {
      setError(uploadError.message || "替换失败");
    } finally {
      setUploading("");
    }
  }

  return (
    <section className="asset-grid">
      <div className="section-title full">
        <span>Seedance Script Director 3 · seedance-script-director3</span>
        <h2>角色、场景与道具提取 · {project.assets.length} 项</h2>
        <p>从剧本按内置 Skill 提取角色卡、无人场景和关键道具资产，也可以导入本地参考图；三类资产都会自动匹配到 Prompt、Prompt 优化与分镜。</p>
      </div>
      {(project.scriptAnalysis?.status === "loading" || extraction.mode === "quick" || extractionTotal > 0) && (
        <div className="asset-library-progress full">
          <span>{extraction.mode === "quick" ? "快速扫描资产已可先用" : extraction.precise ? "精提取完成" : "正在并发精提取"}</span>
          <strong>{extractionTotal > 0 ? `${extractionCompleted}/${extractionTotal} 片` : "准备中"}</strong>
          {extraction.concurrency && <em>并发 {extraction.concurrency}</em>}
          {extraction.warning && <small>{extraction.warning}</small>}
        </div>
      )}
      <div className="asset-import-actions full">
        <input ref={characterInputRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" multiple hidden onChange={(event) => handleAssetFiles(event, "character")} />
        <input ref={sceneInputRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" multiple hidden onChange={(event) => handleAssetFiles(event, "scene")} />
        <input ref={propInputRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" multiple hidden onChange={(event) => handleAssetFiles(event, "prop")} />
        <input ref={replaceInputRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" hidden onChange={(event) => handleReplaceFiles(event)} />
        <button className="primary-button" type="button" disabled={project.ai.status === "loading"} onClick={onExtractAssets}><Sparkles size={16} />从剧本提取</button>
        <button className="ghost-button" type="button" disabled={Boolean(uploading)} onClick={() => characterInputRef.current?.click()}>{uploading === "character" ? <Loader2 size={16} className="spin" /> : <UserRound size={16} />}导入角色资产</button>
        <button className="ghost-button" type="button" disabled={Boolean(uploading)} onClick={() => sceneInputRef.current?.click()}>{uploading === "scene" ? <Loader2 size={16} className="spin" /> : <MapPinned size={16} />}导入场景资产</button>
        <button className="ghost-button" type="button" disabled={Boolean(uploading)} onClick={() => propInputRef.current?.click()}>{uploading === "prop" ? <Loader2 size={16} className="spin" /> : <Package size={16} />}导入道具资产</button>
        <button className="ghost-button" type="button" disabled={Boolean(uploading) || generatingAll || !project.assets.length} onClick={generateAllImages}>
          {generatingAll ? <Loader2 size={16} className="spin" /> : <Image size={16} />}
          {generatingAll ? "生成中…" : "生成全部图片"}
        </button>
        {error && <span className="import-error">{error}</span>}
      </div>
      {!project.assets.length && <div className="empty-state full"><Image size={28} /><h2>等待角色、场景与道具</h2><p>先导入剧本，再执行提取或导入本地角色、场景、道具图片。</p></div>}
      {project.assets.map((asset) => (
        <article className="asset-card" key={asset.id}>
          <div className="asset-card-image-wrap">
            <img src={asset.image} alt={asset.name} />
            <div className="asset-card-actions">
              <button type="button" className="icon-button-sm" title="预览图片" onClick={() => setPreviewImage({ url: asset.image, name: asset.name, type: asset.type })}>
                <Eye size={14} />
              </button>
              <button type="button" className="icon-button-sm asset-action-replace" title="替换图片" disabled={Boolean(uploading)} onClick={() => { replaceTargetRef.current = asset.id; replaceInputRef.current?.click(); }}>
                <Upload size={14} />
              </button>
              <button type="button" className="icon-button-sm" title="删除" onClick={() => { if (confirm(`删除${asset.type}「${asset.name}」？`)) actions.removeAsset(asset.id); }}>
                <Trash2 size={14} />
              </button>
            </div>
          </div>
          <div className="asset-card-body">
            <span className="asset-type">{asset.type}</span>
            <input
              className="asset-name-input"
              value={asset.name}
              onChange={(event) => actions.updateAsset(asset.id, { name: event.target.value })}
              title="点击修改名称"
            />
            <p className="asset-status">{asset.status}</p>
            {asset.origin && <small>{asset.origin === "import" ? "本地导入" : "Skill 提取"}</small>}
            <div className="meter"><span style={{ width: `${asset.consistency}%` }} /></div>
            <small>一致性 {asset.consistency}%</small>
            <ImageGenerationControls
              item={asset}
              prompt={assetImagePrompt(asset)}
              aspectRatio={asset.kind === "character" || asset.type === "角色" ? "3:4" : asset.kind === "prop" || asset.type === "道具" ? "1:1" : (project.parameters?.aspectRatio || "16:9")}
              references={asset.origin === "import" && asset.image ? [asset.image] : []}
              onUpdate={(patch) => actions.updateAsset(asset.id, patch)}
            />
          </div>
        </article>
      ))}
      {previewImage && (
        <div className="asset-preview-overlay" onClick={() => setPreviewImage(null)}>
          <div className="asset-preview-modal" onClick={(e) => e.stopPropagation()}>
            <div className="asset-preview-header">
              <span className="asset-preview-type">{previewImage.type}</span>
              <span className="asset-preview-name">{previewImage.name}</span>
              <button type="button" className="icon-button-sm" title="关闭" onClick={() => setPreviewImage(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="asset-preview-body">
              <img src={previewImage.url} alt={previewImage.name} />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

/* ==================== 04 分镜 ==================== */
function StoryboardGridControls({ project, actions }) {
  const [running, setRunning] = useState(false);
  const settings = useApiKeysStore((state) => state.settings);
  const providerId = useImageModelStore((state) => state.selectedProviderId);
  const modelId = useImageModelStore((state) => state.selectedModel);
  const providers = directorImageProviders(settings);
  const provider = providers.find((item) => item.id === providerId) || providers[0] || null;
  const models = directorImageModels(provider);
  const model = models.includes(modelId) ? modelId : (models[0] || "");
  const layout = storyboardGridLayout(project.shots.length);
  const grid = project.storyboardGrid || {};

  async function generateGrid() {
    if (!layout || !provider || !model) return;
    setRunning(true);
    actions.updateProject({ storyboardGrid: { ...grid, status: "generating", error: "", layout, shotIds: project.shots.map((shot) => shot.id) } });
    try {
      const { prompt, references } = storyboardGridImageGeneration(project, project.shots);
      const generated = await generateDirectorImage({ providerId: provider.id, providerModel: model, prompt, aspectRatio: project.parameters?.aspectRatio || "16:9", images: references });
      actions.updateProject({ storyboardGrid: { status: "success", image: generated.url, layout, shotIds: project.shots.map((shot) => shot.id), generatedAt: generated.generatedAt, providerModel: generated.providerModel, error: "" } });
    } catch (error) {
      actions.updateProject({ storyboardGrid: { ...grid, status: "error", error: error?.message || "多宫格生成失败", layout } });
    } finally {
      setRunning(false);
    }
  }

  if (!layout) {
    return <div className="storyboard-grid-card is-unavailable"><strong>自动多宫格</strong><span>当前共有 {project.shots.length} 镜。4 镜生成四宫格，5–6 镜生成六宫格，7–9 镜生成九宫格；其他数量请使用左侧的单镜头生成。</span></div>;
  }

  return <section className="storyboard-grid-card">
    <div><strong>自动多宫格 · {layout.label}</strong><span>本组共 {project.shots.length} 镜，按镜头顺序生成；会自动带入已匹配角色、场景、道具与优化后 Prompt。</span></div>
    <button type="button" className="primary-button" disabled={running || !provider || !model} onClick={generateGrid}>
      {running ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />}{running ? "正在生成多宫格" : (grid.status === "success" ? `重新生成${layout.label}` : `生成${layout.label}`)}
    </button>
    {!provider && <small className="image-generation-error">请先在右侧 AI 助手中选择可用生图平台和模型。</small>}
    {grid.error && <small className="image-generation-error">{grid.error}</small>}
    {grid.status === "success" && grid.image && <img className="storyboard-grid-preview" src={grid.image} alt={`${layout.label}分镜图`} />}
  </section>;
}

function StoryboardView({ project, actions, onGenerate }) {
  const [selectedShotId, setSelectedShotId] = useState(null);
  const isGenerating = project.ai.status === "loading";
  const activeShot = project.shots.find((shot) => shot.id === selectedShotId) || project.shots[0];
  const activeShotGen = activeShot ? storyboardShotContext(project, activeShot) : { prompt: "", references: [] };

  if (!project.shots.length) {
    if (isGenerating) {
      return (
        <div className="empty-state">
          <Loader2 size={28} className="spin" />
          <h2>AI 正在生成分镜…</h2>
          <p>正在根据剧本和导演参数设计镜头语言，请稍候。</p>
        </div>
      );
    }
    return <EmptyProduction title="分镜板为空" body="先完成第 4 步 Prompt 生成（可再到第 5 步对话优化），系统会按 00-15 秒组同步生成可编辑分镜。" onGenerate={onGenerate} actionLabel="生成 Prompt 与分镜" />;
  }

  return (
    <section className="storyboard-layout">
      <StoryboardGridControls project={project} actions={actions} />
      <div className="shot-list">
        <div className="shot-list-header">
          <span>镜头列表 · {project.shots.length}</span>
          <button type="button" onClick={actions.addShot}><Plus size={15} /> 添加镜头</button>
        </div>
        {project.shots.map((shot) => (
          <button
            key={shot.id}
            className={`shot-card ${activeShot && shot.id === activeShot.id ? "is-active" : ""}`}
            type="button"
            onClick={() => setSelectedShotId(shot.id)}
          >
            <div className="shot-thumb">
              <img src={shot.image} alt={`镜头 ${shot.code}`} />
              <span className="shot-code-badge">{shot.code}</span>
            </div>
            <div>
              <strong>镜头 {shot.code}</strong>
              <span>{shot.size} · {shot.lens} · {shot.duration}s</span>
              <p>{shot.description}</p>
            </div>
          </button>
        ))}
      </div>

      {activeShot && (
        <div className="shot-detail">
          <div className="shot-meta-row">
            <span>镜头 {activeShot.code}</span>
            <b>{activeShot.size}</b>
            <b>{activeShot.lens}</b>
            <b>{activeShot.movement}</b>
            <b className="status-badge">{activeShot.status}</b>
            <button
              type="button"
              className="icon-button-sm"
              onClick={() => { if (confirm(`删除镜头 ${activeShot.code}？`)) actions.removeShot(activeShot.id); }}
              title="删除镜头"
            >
              <Trash2 size={14} />
            </button>
          </div>
          <img className="hero-frame" src={activeShot.image} alt="当前镜头预览" />
          <ImageGenerationControls
            item={activeShot}
            prompt={activeShotGen.prompt}
            aspectRatio={project.parameters?.aspectRatio || "16:9"}
            references={activeShotGen.references}
            onUpdate={(patch) => actions.updateShot(activeShot.id, patch)}
            compact
          />
          <label className="shot-description">
            <span>镜头描述（可编辑）</span>
            <textarea
              value={activeShot.description}
              onChange={(event) => actions.updateShot(activeShot.id, { description: event.target.value })}
            />
          </label>
          <div className="shot-edit-row">
            <div className="shot-edit-field">
              <span>景别</span>
              <select value={activeShot.size} onChange={(e) => actions.updateShot(activeShot.id, { size: e.target.value })}>
                {["远景", "全景", "中景", "近景", "特写"].map((s) => <option key={s}>{s}</option>)}
              </select>
            </div>
            <div className="shot-edit-field">
              <span>镜头</span>
              <select value={activeShot.lens} onChange={(e) => actions.updateShot(activeShot.id, { lens: e.target.value })}>
                {["14mm", "24mm", "35mm", "50mm", "85mm", "135mm"].map((s) => <option key={s}>{s}</option>)}
              </select>
            </div>
            <div className="shot-edit-field">
              <span>运动</span>
              <select value={activeShot.movement} onChange={(e) => actions.updateShot(activeShot.id, { movement: e.target.value })}>
                {["固定机位", "缓慢推进", "横移", "手持", "背后跟拍", "环绕"].map((s) => <option key={s}>{s}</option>)}
              </select>
            </div>
            <div className="shot-edit-field">
              <span>时长(s)</span>
              <input
                type="number"
                min="1"
                max="60"
                value={activeShot.duration}
                onChange={(e) => actions.updateShot(activeShot.id, { duration: Number(e.target.value) })}
              />
            </div>
          </div>
          <div className="generation-row">
            <span>生成状态</span>
            <div className="generation-meter"><span style={{ width: "100%" }} /></div>
            <strong>{project.shots.length}/{project.shots.length}</strong>
            <button type="button" onClick={onGenerate}>
              <RefreshCw size={15} />
              重新生成
            </button>
          </div>
        </div>
      )}

      <Timeline shots={project.shots} />
    </section>
  );
}

function Timeline({ shots }) {
  const totalDuration = shots.reduce((sum, s) => sum + (Number(s.duration) || 0), 0);
  return (
    <div className="timeline">
      <div className="timeline-header">
        <strong>时间线</strong>
        <span>总时长 {totalDuration}s · {shots.length} 个镜头</span>
      </div>
      <div className="timeline-track">
        {shots.map((shot) => (
          <div className="timeline-shot" key={shot.id} style={{ flex: Number(shot.duration) || 1 }}>
            <img src={shot.image} alt="" />
            <span>{shot.code}</span>
            <b>{shot.duration}s</b>
          </div>
        ))}
      </div>
      <div className="audio-wave" aria-label="背景音乐轨道">
        {Array.from({ length: 56 }).map((_, index) => (
          <span key={index} style={{ height: `${18 + ((index * 17) % 42)}%` }} />
        ))}
      </div>
    </div>
  );
}

/* ==================== 04 Prompt 生成 / 05 Prompt 优化（独立组件见 PromptOptimizeView.jsx） ==================== */
function PromptStudio({ project, onRegeneratePrompts, onCancelPromptGeneration, onCopyPrompt, onUpdatePrompt }) {
  const directorStyle = resolveDirectorStyleContext(project);
  const isGenerating = project.ai.status === "loading";

  if (!project.prompts.length) {
    if (isGenerating) {
      console.warn("[PROMPT-UI] empty-state render: isGenerating=true (ai.status=loading)");
      return (
        <div className="empty-state prompt-generating-state">
          <DotMatrixWaveLoader />
          <h2>AI 正在生成 Prompt…</h2>
          <p>正在按内置 Seedance Script Director 快速模式生成 Prompt。</p>
          <button className="ghost-button" type="button" onClick={() => { console.warn("[PROMPT-UI] 终止生成 button onClick fired"); onCancelPromptGeneration(); }}>
            <X size={15} />
            终止生成
          </button>
        </div>
      );
    }
    return (
      <EmptyProduction
        title="Prompt 尚未生成"
        body="完成剧本与角色/场景提取后，内置 Seedance Script Director 快速模式会生成可复制、可编辑的 00-15 秒 Prompt。"
        onGenerate={onRegeneratePrompts}
        actionLabel="生成 Prompt"
      />
    );
  }

  return (
    <section className="prompt-list">
      <div className="section-title full with-action">
        <div>
          <span>Seedance Script Director · seedance-script-director3 · 快速模式</span>
          <h2>00-15 秒 Prompt · {project.prompts.length} 组</h2>
          <p className={`prompt-master-status ${project.promptStyleDirty ? "is-dirty" : ""}`}>
            导演视觉参考：{directorStyle?.name || "未指定"}{directorStyle?.source === "director-mode" ? "（大师模式）" : ""}
            {project.promptStyleDirty ? " · 已变更，重新生成后生效" : " · 已作用于摄影语言，不改剧情"}
          </p>
        </div>
        <button type="button" onClick={isGenerating ? onCancelPromptGeneration : onRegeneratePrompts}>
          {isGenerating ? <X size={15} /> : <RefreshCw size={15} />}
          {isGenerating ? "终止生成" : "重新生成 Prompt"}
        </button>
      </div>
      {project.prompts.map((prompt) => (
        <article className="prompt-card" key={prompt.id}>
          <div className="prompt-card-top">
            <span className="prompt-shot">镜头 {prompt.shot}</span>
            <strong className="prompt-target">{prompt.target}</strong>
            {prompt.edited && <span className="edited-badge">已编辑</span>}
            <button type="button" className="copy-btn" onClick={() => onCopyPrompt(prompt.text)}>
              <Copy size={15} />
              复制
            </button>
          </div>
          <textarea
            className="prompt-textarea"
            value={prompt.text}
            onChange={(event) => onUpdatePrompt(prompt.id, { text: event.target.value })}
            placeholder="编辑 Prompt…"
          />
        </article>
      ))}
    </section>
  );
}

/* ==================== 06 视频模型 ==================== */
function ModelAdaptation({ project }) {
  const currentModel = videoModels.find((m) => m.id === project.parameters.model);
  const master = cinemaMasterDetails[project.parameters.master];

  return (
    <section className="model-matrix">
      <div className="section-title full">
        <span>Model Adaptation</span>
        <h2>视频模型适配</h2>
      </div>

      {/* Current model highlight */}
      {currentModel && (
        <div className="model-highlight">
          <div className="model-highlight-header">
            <Film size={20} />
            <div>
              <h3>{currentModel.name}</h3>
              <p>{currentModel.meta}</p>
            </div>
            <span className="model-badge">当前模型</span>
          </div>
          <div className="model-specs">
            <div className="spec-item"><Clock size={14} /><span>最长 {currentModel.maxDuration}s</span></div>
            <div className="spec-item"><Camera size={14} /><span>{currentModel.language}</span></div>
            <div className="spec-item"><Palette size={14} /><span>一致性 {currentModel.consistency}</span></div>
          </div>
          <div className="model-strengths">
            {currentModel.strengths.map((s) => (
              <span key={s} className="strength-tag">{s}</span>
            ))}
          </div>
        </div>
      )}

      {/* Model comparison */}
      <div className="model-comparison">
        <h3 className="comparison-title">模型对比</h3>
        <div className="comparison-grid">
          {videoModels.map((model) => (
            <div
              key={model.id}
              className={`comparison-card ${model.id === project.parameters.model ? "is-current" : ""}`}
            >
              <div className="comparison-card-header">
                <strong>{model.name}</strong>
                {model.id === project.parameters.model && <span className="current-dot" />}
              </div>
              <p className="comparison-meta">{model.meta}</p>
              <div className="comparison-specs">
                <span>最长 {model.maxDuration}s</span>
                <span>{model.language}</span>
                <span>一致性 {model.consistency}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Film master reference */}
      {master && (
        <div className="master-reference">
          <h3 className="comparison-title">电影大师参考 · {getCinemaMasterLabel(project.parameters.master)}</h3>
          <div className="master-grid">
            <div className="master-field">
              <span>视觉风格</span>
              <p>{master.style}</p>
            </div>
            <div className="master-field">
              <span>签名手法</span>
              <p>{master.signature}</p>
            </div>
            <div className="master-field">
              <span>色彩 palette</span>
              <p>{master.palette}</p>
            </div>
            <div className="master-field">
              <span>摄影机</span>
              <p>{master.camera}</p>
            </div>
            <div className="master-field full">
              <span>推荐场景</span>
              <p>{master.recommend}</p>
            </div>
          </div>
        </div>
      )}

      {/* Adaptation matrix */}
      <div className="adaptation-list">
        <h3 className="comparison-title">适配建议</h3>
        {["运动控制", "人物一致性", "语义理解", "镜头时长", "首尾帧策略", "Prompt 语言"].map((item, index) => {
          const values = ["高", "高", "中", "中", "高", currentModel?.language === "中文友好" ? "中文" : "英文"];
          const tips = [
            "使用明确的镜头运动描述词（缓慢推进/横移/手持）",
            "在每个 Prompt 中重复角色特征描述，使用参考图约束",
            currentModel?.language === "中文友好" ? "可直接使用中文描述场景和情绪" : "建议使用英文 Prompt，保持描述简洁精准",
            `单镜头不超过 ${currentModel?.maxDuration || 15}s，长镜头拆分为多段`,
            "关键转场使用首尾帧图，保证视觉连贯性",
            currentModel?.language === "中文友好" ? "中文 Prompt 效果更佳" : "英文 Prompt，避免复杂从句",
          ];
          return (
            <div className="matrix-row" key={item}>
              <span>{item}</span>
              <strong>{values[index]}</strong>
              <p>{tips[index]}</p>
              <Check size={16} />
            </div>
          );
        })}
      </div>
    </section>
  );
}

/* ==================== 07 剪辑建议 ==================== */
function EditSuggestions({ project, actions }) {
  const suggestions = project.plan
    ? [
        "开场镜头可停留 5-7 秒，保留环境声建立空间感，让观众进入情绪。",
        "镜头 02 与 03 之间建议做 J-cut，让下一个镜头的声音提前进入，增强连贯性。",
        "特写镜头（手部）建议缩短至 3-4 秒，避免节奏拖沓，保持情绪张力。",
        "结尾镜头减少音乐低频，让角色离开时的脚步声或环境声成为情绪落点。",
        "整体节奏建议：慢-慢-快-慢，在第 3 镜形成情绪高潮后回落。",
      ]
    : ["生成导演方案后，AI 会给出节奏、声音和转场建议。"];

  return (
    <section className="edit-board">
      <div className="section-title full">
        <span>Post Production</span>
        <h2>剪辑建议 · {project.plan ? `${suggestions.length} 条` : "待生成"}</h2>
      </div>
      {suggestions.map((text, i) => (
        <article className="script-card" key={i}>
          <div className="card-kicker">
            <Clipboard size={15} />
            剪辑点 {String(i + 1).padStart(2, "0")}
          </div>
          <p>{text}</p>
        </article>
      ))}
      {project.plan && (
        <button
          type="button"
          className="hero-action"
          onClick={() => actions.updateProject({ editCompletedAt: new Date().toISOString() })}
        >
          <Check size={17} />{project.editCompletedAt ? "后期方案已确认" : "确认后期方案"}
        </button>
      )}
    </section>
  );
}

/* ==================== 08 导出 ==================== */
function ExportView({ project }) {
  return (
    <div className="empty-state">
      <Check size={28} />
      <h2>{project.plan ? "影片包已准备导出" : "还没有可导出的影片包"}</h2>
      <p>{project.plan
        ? `当前项目包含：策划、${project.script.length} 场剧本、${project.assets.length} 项资产、${project.shots.length} 个分镜、${project.prompts.length} 条 Prompt。点击右上角「导出项目」下载完整 JSON。`
        : "先完成导演工程，再导出项目资产包。"}</p>
    </div>
  );
}
