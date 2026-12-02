import { useState } from "react";
import {
  ArrowRight,
  Sparkles,
  Camera,
  Layers,
  Sun,
  Palette,
  Move,
  Clock,
  Eye,
  Copy,
  ChevronLeft,
  ChevronRight,
  Film,
  Loader2,
} from "lucide-react";
import { useApiKeysStore } from "../../../../stores/apiKeys";
import { useImageModelStore } from "../../../../stores/imageModel";
import { directorImageModels, directorImageProviders, generateDirectorImage } from "../services/directorImageService";
import { matchReferenceAssets } from "../services/promptAssetContext";

/**
 * Original VS Director Master 对比视图
 *
 * 左边：普通版本
 * 右边：大师重新导演后的版本
 * 明确告诉用户：大师模式具体修改了哪些地方
 */
export function DirectorComparisonView({ project, actions, onCopyPrompt, onGoToDirectorPanel, onGoToStoryboard }) {
  const [selectedShotIndex, setSelectedShotIndex] = useState(0);
  const [showPromptDiff, setShowPromptDiff] = useState(false);
  const [generatingImage, setGeneratingImage] = useState(false);
  const [imageError, setImageError] = useState("");
  const settings = useApiKeysStore((state) => state.settings);
  const providerId = useImageModelStore((state) => state.selectedProviderId);
  const modelId = useImageModelStore((state) => state.selectedModel);

  const directorMode = project.directorMode || { enabled: false };
  const shots = project.shots || [];
  const currentShot = shots[selectedShotIndex];

  if (!directorMode.enabled) {
    return (
      <div className="empty-state">
        <Film size={28} />
        <h2>大师对比未启用</h2>
        <p>在右侧「Director Master」面板选择一位电影大师并应用后，这里将显示原始版本与大师版本的逐镜头对比。</p>
        <button className="primary-button" type="button" onClick={onGoToDirectorPanel}>
          去选择导演大师
          <ArrowRight size={16} />
        </button>
      </div>
    );
  }

  if (!shots.length) {
    return (
      <div className="empty-state">
        <Film size={28} />
        <h2>暂无分镜</h2>
        <p>请先生成分镜，再查看大师对比。</p>
      </div>
    );
  }

  const interp = currentShot?.directorInterpretation;
  const directorPrompt = (project.directorPrompts || []).find((p) => p.shot === currentShot?.code);
  const providers = directorImageProviders(settings);
  const provider = providers.find((item) => item.id === providerId) || providers[0] || null;
  const models = directorImageModels(provider);
  const model = models.includes(modelId) ? modelId : (models[0] || "");

  const originalPrompt = `Cinematic shot, ${currentShot?.size || "中景"}, ${currentShot?.lens || "35mm"}, ${currentShot?.movement || "固定机位"}. ${currentShot?.description || ""}. Character consistent, film grain, production-ready AI video prompt.`;

  async function generateMasterImage() {
    if (!currentShot || !provider || !model) {
      setImageError("请先在右侧 AI 助手中选择可用的生图平台和模型。");
      return;
    }
    setGeneratingImage(true);
    setImageError("");
    actions?.updateShot(currentShot.id, { directorImageStatus: "generating", directorImageError: "" });
    try {
      const prompt = directorPrompt?.text || interp?.reDescription || originalPrompt;
      const references = matchReferenceAssets(project, [currentShot?.description, currentShot?.title, currentShot?.intent, currentShot?.beat, prompt].filter(Boolean).join("\n")).urls;
      const generated = await generateDirectorImage({
        providerId: provider.id,
        providerModel: model,
        prompt: `以${directorMode.directorName || "当前导演大师"}的摄影语言重新生成这张影视分镜静帧。\n${prompt}\n\n必须保留原剧情、角色、场景和已匹配资产；只改变构图、机位、调度、光线、色彩与节奏。无字幕、无水印、无界面文字。`,
        aspectRatio: project.parameters?.aspectRatio || "16:9",
        images: references,
      });
      actions?.updateShot(currentShot.id, { directorImage: generated.url, directorImageStatus: "success", directorImageError: "", directorImageGeneratedAt: generated.generatedAt });
    } catch (error) {
      const message = error?.message || "大师版分镜图生成失败";
      setImageError(message);
      actions?.updateShot(currentShot.id, { directorImageStatus: "error", directorImageError: message });
    } finally {
      setGeneratingImage(false);
    }
  }

  return (
    <div className="director-comparison">
      {/* Header */}
      <div className="comparison-header">
        <div className="comparison-title">
          <span className="eyebrow">Director Comparison</span>
          <h2>Original VS {directorMode.directorName || "Director Master"}</h2>
        </div>

        {/* Shot navigator */}
        <div className="shot-navigator">
          <button
            type="button"
            className="shot-nav-btn"
            onClick={() => setSelectedShotIndex((i) => Math.max(0, i - 1))}
            disabled={selectedShotIndex === 0}
          >
            <ChevronLeft size={16} />
          </button>
          <div className="shot-nav-info">
            <strong>镜头 {currentShot?.code}</strong>
            <span>{selectedShotIndex + 1} / {shots.length}</span>
          </div>
          <button
            type="button"
            className="shot-nav-btn"
            onClick={() => setSelectedShotIndex((i) => Math.min(shots.length - 1, i + 1))}
            disabled={selectedShotIndex === shots.length - 1}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      {/* Shot dots */}
      <div className="shot-dots">
        {shots.map((shot, i) => (
          <button
            key={shot.id}
            type="button"
            className={`shot-dot ${i === selectedShotIndex ? "is-active" : ""}`}
            onClick={() => setSelectedShotIndex(i)}
            title={`镜头 ${shot.code}`}
          />
        ))}
      </div>

      {/* Two-column comparison */}
      <div className="comparison-grid">
        {/* Original */}
        <div className="comparison-col original-col">
          <div className="comparison-col-header">
            <Camera size={16} />
            <span>原始版本</span>
          </div>

          <div className="comparison-frame">
            <img src={currentShot?.image} alt="原始镜头" />
            <div className="frame-overlay">Original</div>
          </div>

          <div className="comparison-params">
            <div className="param-row">
              <span className="param-label">景别</span>
              <span className="param-value">{currentShot?.size}</span>
            </div>
            <div className="param-row">
              <span className="param-label">焦段</span>
              <span className="param-value">{currentShot?.lens}</span>
            </div>
            <div className="param-row">
              <span className="param-label">运动</span>
              <span className="param-value">{currentShot?.movement}</span>
            </div>
            <div className="param-row">
              <span className="param-label">时长</span>
              <span className="param-value">{currentShot?.duration}s</span>
            </div>
          </div>

          <div className="comparison-desc">
            <h4>镜头描述</h4>
            <p>{currentShot?.description}</p>
          </div>

          <div className="comparison-prompt">
            <div className="prompt-header">
              <span>原始 Prompt</span>
              <button type="button" className="copy-btn-sm" onClick={() => onCopyPrompt(originalPrompt)}>
                <Copy size={12} /> 复制
              </button>
            </div>
            <textarea readOnly value={originalPrompt} />
          </div>
        </div>

        {/* Director Master */}
        <div className="comparison-col director-col">
          <div className="comparison-col-header director-header">
            <Sparkles size={16} />
            <span>{directorMode.directorName || "大师"}版本</span>
          </div>

          <div className="comparison-frame director-frame">
            <img src={currentShot?.directorImage || currentShot?.image} alt="大师版本" />
            <div className="frame-overlay director-overlay">{directorMode.directorName}</div>
          </div>

          <div className="director-image-actions">
            <button type="button" className="primary-button" onClick={generateMasterImage} disabled={generatingImage}>
              {generatingImage ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
              {generatingImage ? "正在生成大师版" : (currentShot?.directorImage ? "重新生成大师版分镜" : "生成大师版分镜")}
            </button>
            <button type="button" className="ghost-button" onClick={onGoToStoryboard}>去分镜页重生成多宫格</button>
            {imageError && <small className="director-image-error">{imageError}</small>}
          </div>

          {interp ? (
            <>
              <div className="director-dims-grid">
                <div className="dim-item">
                  <Layers size={13} />
                  <div>
                    <span className="dim-label">构图</span>
                    <p>{interp.composition}</p>
                  </div>
                </div>
                <div className="dim-item">
                  <Eye size={13} />
                  <div>
                    <span className="dim-label">机位</span>
                    <p>{interp.cameraPosition}</p>
                  </div>
                </div>
                <div className="dim-item">
                  <Move size={13} />
                  <div>
                    <span className="dim-label">摄影机运动</span>
                    <p>{interp.cameraMotion}</p>
                  </div>
                </div>
                <div className="dim-item">
                  <Sun size={13} />
                  <div>
                    <span className="dim-label">光线</span>
                    <p>{interp.lightSource}</p>
                  </div>
                </div>
                <div className="dim-item">
                  <Palette size={13} />
                  <div>
                    <span className="dim-label">色彩</span>
                    <p>{interp.colorNote}</p>
                  </div>
                </div>
                <div className="dim-item">
                  <Clock size={13} />
                  <div>
                    <span className="dim-label">时间感</span>
                    <p>{interp.timeSense}</p>
                  </div>
                </div>
              </div>

              <div className="director-foreground-bg">
                <div className="fg-bg-item">
                  <span className="fg-bg-label">前景</span>
                  <p>{interp.foreground}</p>
                </div>
                <div className="fg-bg-item">
                  <span className="fg-bg-label">背景</span>
                  <p>{interp.background}</p>
                </div>
                <div className="fg-bg-item">
                  <span className="fg-bg-label">主体运动</span>
                  <p>{interp.subjectMovement}</p>
                </div>
                <div className="fg-bg-item">
                  <span className="fg-bg-label">情绪节奏</span>
                  <p>{interp.emotionalNote}</p>
                </div>
              </div>

              <div className="comparison-prompt">
                <div className="prompt-header director-prompt-header">
                  <span>大师版 Prompt（含真实摄影指令）</span>
                  {directorPrompt && (
                    <button type="button" className="copy-btn-sm" onClick={() => onCopyPrompt(directorPrompt.text)}>
                      <Copy size={12} /> 复制
                    </button>
                  )}
                </div>
                <textarea
                  readOnly
                  className="director-prompt-text"
                  value={directorPrompt?.text || interp.reDescription || ""}
                />
              </div>
            </>
          ) : (
            <div className="no-interp">
              <p>该镜头暂无大师重译数据</p>
            </div>
          )}
        </div>
      </div>

      {/* Changes summary */}
      {interp?.changes && (
        <div className="changes-summary">
          <h3>
            <Sparkles size={16} />
            大师模式具体修改了这些地方
          </h3>
          <div className="changes-grid">
            {interp.changes.map((change, i) => (
              <div key={i} className="change-item">
                <span className="change-field">{change.field}</span>
                <div className="change-flow">
                  <span className="change-original">{change.original}</span>
                  <ArrowRight size={14} />
                  <span className="change-director">{change.director}</span>
                </div>
              </div>
            ))}
          </div>
          <p className="changes-note">
            注意：大师模式<strong>不改变</strong>原故事、角色、剧情逻辑和核心信息，只重新设计摄影语言——构图、机位、调度、光线、色彩、运动和节奏。
          </p>
        </div>
      )}
    </div>
  );
}
