import { BrainCircuit, ChevronDown, Lightbulb, SlidersHorizontal, Sparkles, Info, Wand2, Image as ImageIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { cinemaMasters, cinemaMasterDetails, videoModels } from "../data/initialProject";
import { DirectorMasterPanel } from "./DirectorMasterPanel";
import { useApiKeysStore } from "../../../../stores/apiKeys";
import { useLlmModelStore } from "../../../../stores/llmModel";
import { useImageModelStore } from "../../../../stores/imageModel";
import { buildLlmModelOptions } from "../../../../utils/llmModels";
import { directorImageProviders, directorImageModels, directorProviderLabel } from "../services/directorImageService";

function SliderRow({ label, value, onChange, aiRecommended = false }) {
  return (
    <label className="slider-row">
      <span className="slider-label">
        {label}
        {aiRecommended && <span className="ai-rec-tag" title="AI 推荐值">AI</span>}
      </span>
      <input
        type="range"
        min="0"
        max="1"
        step="0.01"
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <output>{Math.round(value * 100)}%</output>
    </label>
  );
}

function SelectField({ label, value, options, onChange, getLabel = (item) => item }) {
  return (
    <label className="select-field">
      <span>{label}</span>
      <div className="select-shell">
        <select value={value} onChange={(event) => onChange(event.target.value)}>
          {options.map((item) => {
            const optionValue = typeof item === "string" ? item : item.id;
            return (
              <option key={optionValue} value={optionValue}>
                {getLabel(item)}
              </option>
            );
          })}
        </select>
        <ChevronDown size={16} />
      </div>
    </label>
  );
}

export function DirectorControls({ project, onParameterChange, onApplyAll, onApplyDirector, onResetDirector }) {
  const [activePanel, setActivePanel] = useState("params");
  const currentModel = videoModels.find((model) => model.id === project.parameters.model);
  const directorMode = project.directorMode || { enabled: false };
  const masterOptions = useMemo(() => {
    if (!project.parameters.master || cinemaMasters.some((master) => master.id === project.parameters.master)) {
      return cinemaMasters;
    }
    return [
      { id: project.parameters.master, label: directorMode.directorName || directorMode.customName || project.parameters.master },
      ...cinemaMasters,
    ];
  }, [project.parameters.master, directorMode]);
  const masterDetail = cinemaMasterDetails[project.parameters.master];

  // LLM 模型选择（与画布共享，API Key 来自画布「LLM 独立 API Key」）
  const apiSettings = useApiKeysStore((s) => s.settings);
  const selectedLlmModel = useLlmModelStore((s) => s.selectedModel);
  const setSelectedLlmModel = useLlmModelStore((s) => s.setSelectedModel);
  const llmModelOptions = useMemo(() => {
    return buildLlmModelOptions(apiSettings, "llm", { includeImageOutput: false });
  }, [apiSettings]);
  const llmApiKeyConfigured = Boolean(apiSettings?.llmApiKey);
  const currentLlmModel = selectedLlmModel || llmModelOptions[0]?.id || "";

  // 生图模型选择（全局，和右侧 AI 助手保持一致；资产与分镜卡片都使用同一选择）
  const imageProviders = useMemo(() => directorImageProviders(apiSettings), [apiSettings]);
  const selectedImageProviderId = useImageModelStore((s) => s.selectedProviderId);
  const selectedImageModel = useImageModelStore((s) => s.selectedModel);
  const setImageSelection = useImageModelStore((s) => s.setSelection);
  const setImageProvider = useImageModelStore((s) => s.setSelectedProvider);
  const setImageModel = useImageModelStore((s) => s.setSelectedModel);
  const currentImageProvider = imageProviders.find((p) => p.id === selectedImageProviderId) || imageProviders[0] || null;
  const imageModels = directorImageModels(currentImageProvider);
  const currentImageModel = imageModels.includes(selectedImageModel) ? selectedImageModel : (imageModels[0] || "");
  const imageApiConfigured = imageProviders.length > 0;
  const durationIsAuto = String(project.parameters.duration ?? "").trim().toLowerCase() === "auto";
  // 总开关：是否参考导演风格/大师模式。关闭时隐藏所有导演风格/参数/一致性子控制。
  const referenceDirector = project.parameters?.directorRef !== false;

  return (
    <aside className="director-controls">
      <div className="panel-tabs">
        <button className={activePanel === "params" ? "is-active" : ""} type="button" onClick={() => setActivePanel("params")}>导演参数</button>
        <button className={activePanel === "master" ? "is-active" : ""} type="button" onClick={() => setActivePanel("master")}>
          大师模式
          {directorMode.enabled && <span className="tab-dot" />}
        </button>
        <button className={activePanel === "assistant" ? "is-active" : ""} type="button" onClick={() => setActivePanel("assistant")}>AI 助手</button>
      </div>

      {activePanel === "master" && (
        <div className="master-panel-scroll">
          <DirectorMasterPanel
            project={project}
            onApplyDirector={onApplyDirector}
            onResetDirector={onResetDirector}
          />
        </div>
      )}

      {activePanel === "params" ? (
        <div className="controls-scroll">
          {/* 视频模型 */}
          <section className="control-group">
            <h3>视频模型</h3>
            <SelectField
              label="生成模型"
              value={project.parameters.model}
              options={videoModels}
              getLabel={(model) => model.name}
              onChange={(value) => onParameterChange("model", value)}
            />
            {currentModel && (
              <div className="model-info">
                <p className="model-meta">{currentModel.meta}</p>
                <div className="model-tags">
                  <span className="mini-tag">{currentModel.language}</span>
                  <span className="mini-tag">最长 {currentModel.maxDuration}s</span>
                  <span className="mini-tag">一致性 {currentModel.consistency}</span>
                </div>
              </div>
            )}
          </section>

          {/* 视觉风格 */}
          <section className="control-group">
            <h3>视觉风格</h3>
            <label className="toggle-row master-toggle">
              <span>
                <BrainCircuit size={16} />
                参考导演风格/大师模式
              </span>
              <input
                type="checkbox"
                checked={referenceDirector}
                onChange={(event) => onParameterChange("directorRef", event.target.checked)}
              />
            </label>
            {referenceDirector && (
              <>
                <SelectField
                  label="电影大师风格"
                  value={project.parameters.master}
                  options={masterOptions}
                  getLabel={(master) => master.label}
                  onChange={(value) => onParameterChange("master", value)}
                />
                {masterDetail && (
                  <div className="master-preview">
                    <div className="master-preview-row">
                      <Info size={12} />
                      <span>{masterDetail.style}</span>
                    </div>
                    <div className="master-palette-preview">
                      {masterDetail.palette.split(" / ").map((c, i) => (
                        <span key={i} className="palette-dot" title={c} />
                      ))}
                    </div>
                  </div>
                )}
                <p className={`master-prompt-note ${project.promptStyleDirty ? "is-dirty" : ""}`}>
                  {project.promptStyleDirty
                    ? "导演风格已变更：请重新生成 Prompt。剧情与对白不会被修改。"
                    : "该选择会影响 Prompt 的摄影、构图、光影和色彩，不会修改剧情。"}
                </p>
                <SliderRow label="风格强度" value={project.parameters.rhythm} onChange={(v) => onParameterChange("rhythm", v)} aiRecommended />
                <SliderRow label="剧情强度" value={project.parameters.drama} onChange={(v) => onParameterChange("drama", v)} aiRecommended />
                <SliderRow label="镜头密度" value={project.parameters.shotDensity} onChange={(v) => onParameterChange("shotDensity", v)} />
                <SliderRow label="运动幅度" value={project.parameters.motion} onChange={(v) => onParameterChange("motion", v)} />
              </>
            )}
          </section>

          {/* 一致性控制 */}
          <section className="control-group">
            <h3>一致性控制</h3>
            {referenceDirector && (
              <>
                <SliderRow label="角色一致性" value={project.parameters.characterConsistency} onChange={(v) => onParameterChange("characterConsistency", v)} aiRecommended />
                <SliderRow label="场景一致性" value={project.parameters.sceneConsistency} onChange={(v) => onParameterChange("sceneConsistency", v)} />
              </>
            )}
            <small className="control-hint">分镜与多宫格生图会自动匹配并带入项目中已命中的角色、场景与道具参考图。</small>
          </section>

          {/* 输出设置 */}
          <section className="control-group">
            <h3>输出设置</h3>
            <div className="output-grid">
              <div className="output-field">
                <span>时长(s)</span>
                <div className="duration-control">
                  <button
                    type="button"
                    className={durationIsAuto ? "is-active" : ""}
                    onClick={() => onParameterChange("duration", "auto")}
                  >
                    Auto
                  </button>
                  <input
                    type="number"
                    min="5"
                    max="300"
                    disabled={durationIsAuto}
                    value={durationIsAuto ? "" : project.parameters.duration}
                    placeholder="Auto"
                    onChange={(e) => onParameterChange("duration", Number(e.target.value))}
                  />
                  <button
                    type="button"
                    className={!durationIsAuto ? "is-active" : ""}
                    onClick={() => onParameterChange("duration", 45)}
                  >
                    手动
                  </button>
                </div>
              </div>
              <div className="output-field">
                <span>画幅</span>
                <select value={project.parameters.aspectRatio} onChange={(e) => onParameterChange("aspectRatio", e.target.value)}>
                  {["16:9", "9:16", "1:1", "2.35:1", "4:3"].map((r) => <option key={r}>{r}</option>)}
                </select>
              </div>
            </div>
            <p className="output-settings-note">手动时按总时长拆 15 秒组；Auto 时不固定总时长，由剧情节奏自然决定 Prompt 组数。画幅会发送给 LLM 并写入每组 Prompt。</p>
          </section>

          <button className="apply-button" type="button" onClick={onApplyAll}>
            <SlidersHorizontal size={16} />
            应用到所有镜头
          </button>
        </div>
      ) : activePanel === "assistant" ? (
        <section className="assistant-panel">
          <Lightbulb size={22} />
          <h3>AI 导演助手</h3>

          {/* LLM 模型选择 */}
          <div className="llm-model-section">
            <div className="llm-model-label">
              <BrainCircuit size={14} />
              <span>LLM 模型</span>
              {llmApiKeyConfigured ? (
                <span className="llm-status llm-status--ok">已连接</span>
              ) : (
                <span className="llm-status llm-status--warn">未配置 API Key</span>
              )}
            </div>
            <div className="select-shell">
              <select
                value={currentLlmModel}
                onChange={(e) => setSelectedLlmModel(e.target.value)}
                disabled={!llmModelOptions.length}
              >
                {llmModelOptions.map((model) => (
                  <option key={model.id} value={model.id}>{model.label}</option>
                ))}
              </select>
              <ChevronDown size={16} />
            </div>
            {!llmApiKeyConfigured && (
              <p className="llm-model-hint">请在画布设置中配置「LLM 独立 API Key」，AI 提取与优化功能才能使用</p>
            )}
          </div>

          {/* 生图模型选择（全局，和右侧 AI 助手保持一致） */}
          <div className="llm-model-section">
            <div className="llm-model-label">
              <ImageIcon size={14} />
              <span>生图模型</span>
              {imageApiConfigured ? (
                <span className="llm-status llm-status--ok">{imageProviders.length} 个平台</span>
              ) : (
                <span className="llm-status llm-status--warn">未配置</span>
              )}
            </div>
            {imageApiConfigured ? (
              <>
                <div className="select-shell">
                  <select
                    value={currentImageProvider?.id || ""}
                    onChange={(e) => {
                      const provider = imageProviders.find((p) => p.id === e.target.value);
                      const models = directorImageModels(provider);
                      setImageSelection(e.target.value, models[0] || "");
                    }}
                  >
                    {imageProviders.map((provider) => (
                      <option key={provider.id} value={provider.id}>{directorProviderLabel(provider)}</option>
                    ))}
                  </select>
                  <ChevronDown size={16} />
                </div>
                <div className="select-shell" style={{ marginTop: 8 }}>
                  <select
                    value={currentImageModel}
                    onChange={(e) => setImageModel(e.target.value)}
                    disabled={!imageModels.length}
                  >
                    {imageModels.map((model) => (
                      <option key={model} value={model}>{model}</option>
                    ))}
                  </select>
                  <ChevronDown size={16} />
                </div>
                <p className="llm-model-hint">角色、场景、道具和分镜卡片都使用此平台和模型生成图片</p>
              </>
            ) : (
                <p className="llm-model-hint">请先在右侧 AI 助手中选择可用的生图平台和模型</p>
            )}
          </div>

          {project.ai.suggestion ? (
            <div className="assistant-suggestion">
              <strong>{project.ai.suggestion.title}</strong>
              <p>{project.ai.suggestion.body}</p>
            </div>
          ) : (
            <p>{project.plan
              ? "当前参数配置合理。AI 建议保持角色一致性在 85% 以上，镜头密度根据节奏调整。"
              : "先输入创意并生成导演工程。生成后，这里会展示一致性、节奏和模型适配建议。"}</p>
          )}
          {project.plan && (
            <div className="assistant-stats">
              <div className="stat-item">
                <span>镜头数</span>
                <strong>{project.shots.length}</strong>
              </div>
              <div className="stat-item">
                <span>资产数</span>
                <strong>{project.assets.length}</strong>
              </div>
              <div className="stat-item">
                <span>Prompt</span>
                <strong>{project.prompts.length}</strong>
              </div>
            </div>
          )}
          <button className="apply-button" type="button" onClick={onApplyAll}>
            <Sparkles size={16} />
            同步 AI 建议
          </button>
        </section>
      ) : null}
    </aside>
  );
}
