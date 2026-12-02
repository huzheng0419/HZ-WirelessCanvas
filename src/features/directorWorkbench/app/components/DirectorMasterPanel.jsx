import { useState, useMemo } from "react";
import {
  Search,
  X,
  Sparkles,
  ChevronDown,
  ChevronUp,
  User,
  ImagePlus,
  Wand2,
  RotateCcw,
  Info,
} from "lucide-react";
import { directors, directorDimensions } from "../data/directors";
import { generateDirectorLanguage } from "../services/directorService";

function matchesDirectorQuery(director, query) {
  const q = query.toLowerCase().trim();
  if (!q) return true;
  return [director.name, director.nameEn, director.era, ...(director.keywords || [])]
    .filter(Boolean)
    .some((value) => String(value).toLowerCase().includes(q));
}

export function DirectorMasterPanel({
  project,
  onApplyDirector,
  onResetDirector,
}) {
  const [searchQuery, setSearchQuery] = useState("");
  const [customName, setCustomName] = useState("");
  const [showCustomInput, setShowCustomInput] = useState(false);
  const [generatingDirector, setGeneratingDirector] = useState(false);
  const [genError, setGenError] = useState("");
  const [expandedDimensions, setExpandedDimensions] = useState({});
  const [selectedPreviewId, setSelectedPreviewId] = useState(null);

  const directorMode = project.directorMode || { enabled: false };
  const availableDirectors = useMemo(() => {
    const customDirector = directorMode.customDirector;
    if (!customDirector?.id || directors.some((director) => director.id === customDirector.id)) {
      return directors;
    }
    return [customDirector, ...directors];
  }, [directorMode.customDirector]);
  const filteredDirectors = useMemo(
    () => availableDirectors.filter((director) => matchesDirectorQuery(director, searchQuery)),
    [availableDirectors, searchQuery],
  );
  const selectedDirector = useMemo(() => {
    if (selectedPreviewId) return availableDirectors.find((d) => d.id === selectedPreviewId);
    if (directorMode.enabled && directorMode.directorId) {
      return availableDirectors.find((d) => d.id === directorMode.directorId);
    }
    return null;
  }, [selectedPreviewId, directorMode, availableDirectors]);

  const isApplying = project.ai?.status === "loading" && project.ai?.message?.includes("导演");

  function toggleDimension(dimId) {
    setExpandedDimensions((prev) => ({ ...prev, [dimId]: !prev[dimId] }));
  }

  function handleApply(directorId, customNameVal = null, customDirector = null) {
    onApplyDirector(directorId, customNameVal, customDirector);
  }

  // 通过 LLM 联网生成一位导演的真实风格语言，并直接添加/应用（无需先生成分镜）。
  async function handleAiGenerate() {
    const name = customName.trim();
    if (!name) return;
    setGeneratingDirector(true);
    setGenError("");
    try {
      const director = await generateDirectorLanguage(name);
      setShowCustomInput(false);
      setCustomName("");
      handleApply(director.id, name, director);
    } catch (error) {
      setGenError(error?.message || "AI 生成导演失败，请重试");
    } finally {
      setGeneratingDirector(false);
    }
  }

  return (
    <div className="director-master-panel">
      {/* Header */}
      <div className="dmp-header">
        <div className="dmp-title">
          <Wand2 size={16} />
          <span>Director Master</span>
          {directorMode.enabled && (
            <span className="dmp-active-badge">{directorMode.directorName || "已启用"}</span>
          )}
        </div>
        {directorMode.enabled && (
          <button
            type="button"
            className="dmp-reset-btn"
            onClick={onResetDirector}
            title="关闭大师模式，恢复原始版本"
          >
            <RotateCcw size={13} />
            关闭
          </button>
        )}
      </div>

      <p className="dmp-desc">
        选择一位电影大师，AI 将用他的创作方法重新设计每个镜头的摄影语言——不是表面滤镜，而是构图、机位、调度、光线、色彩和节奏的全面重译。
      </p>

      {/* Search */}
      <div className="dmp-search">
        <Search size={14} />
        <input
          type="text"
          placeholder="搜索导演…"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
        {searchQuery && (
          <button type="button" onClick={() => setSearchQuery("")} className="dmp-search-clear">
            <X size={12} />
          </button>
        )}
      </div>

      {/* Preset directors list */}
      <div className="dmp-list">
        {filteredDirectors.map((director) => {
          const isActive = directorMode.enabled && directorMode.directorId === director.id;
          const isPreview = selectedPreviewId === director.id;
          const isCustomDirector = !directors.some((item) => item.id === director.id);
          return (
            <div
              key={director.id}
              className={`dmp-director-item ${isActive ? "is-active" : ""} ${isPreview ? "is-preview" : ""}`}
            >
              <button
                type="button"
                className="dmp-director-main"
                onClick={() => setSelectedPreviewId(isPreview ? null : director.id)}
              >
                <div className="dmp-director-avatar">
                  <User size={16} />
                </div>
                <div className="dmp-director-info">
                  <strong>{director.name}</strong>
                  <span>{director.nameEn} · {director.era}</span>
                </div>
                {isActive && <span className="dmp-check"><Sparkles size={12} /></span>}
                <ChevronDown size={14} className={`dmp-chevron ${isPreview ? "rotated" : ""}`} />
              </button>
              <button
                type="button"
                className="dmp-director-quick-apply"
                onClick={() => handleApply(director.id, director.name, isCustomDirector ? director : null)}
                disabled={isApplying || isActive}
                title={isActive ? "已添加到大师模式" : "添加到导演列表和大师模式"}
              >
                {isActive ? "已添加" : "添加"}
              </button>
            </div>
          );
        })}
        {filteredDirectors.length === 0 && (
          <p className="dmp-empty">未找到匹配的导演，可尝试手动输入</p>
        )}
      </div>

      {/* Custom director */}
      <div className="dmp-custom">
        {!showCustomInput ? (
          <button type="button" className="dmp-custom-btn" onClick={() => setShowCustomInput(true)}>
            <User size={14} />
            手动输入其他导演
          </button>
        ) : (
          <div className="dmp-custom-input">
            <input
              type="text"
              placeholder="输入导演名字，如：Quentin Tarantino"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              onKeyDown={(e) => (e.key === "Enter" && !generatingDirector ? handleAiGenerate() : null)}
            />
            <div className="dmp-custom-actions">
              <button
                type="button"
                className="dmp-apply-btn-sm"
                onClick={handleAiGenerate}
                disabled={generatingDirector || !customName.trim()}
                title="用 LLM 联网生成该导演的真实风格语言并应用"
              >
                {generatingDirector ? <><span className="spin-icon" /> 生成中…</> : <><Wand2 size={13} /> AI 生成导演</>}
              </button>
              <button type="button" className="dmp-cancel-btn" onClick={() => { setShowCustomInput(false); setCustomName(""); setGenError(""); }}>
                取消
              </button>
            </div>
            <div className="dmp-custom-hint">AI 联网分析该导演作品，自动生成构图/焦段/运镜/光影/色彩等 12 维语言，并直接应用。</div>
            {genError && <div className="dmp-custom-error">{genError}</div>}
          </div>
        )}
      </div>

      {/* Director style card (preview or active) */}
      {selectedDirector && (
        <div className="dmp-style-card">
          <div className="dmp-style-header">
            <div>
              <h3>{selectedDirector.name}</h3>
              <span>{selectedDirector.nameEn}</span>
            </div>
          </div>

          <p className="dmp-style-intro">{selectedDirector.intro}</p>

          {/* Keywords */}
          <div className="dmp-keywords">
            {selectedDirector.keywords.map((kw) => (
              <span key={kw} className="dmp-keyword">{kw}</span>
            ))}
          </div>

          {/* Characteristics */}
          <div className="dmp-characteristics">
            <div className="dmp-section-label"><Info size={12} /> 代表性创作特点</div>
            <ul>
              {selectedDirector.characteristics.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          </div>

          {/* Visual refs */}
          <div className="dmp-visual-refs">
            <div className="dmp-section-label"><ImagePlus size={12} /> 视觉参考</div>
            <div className="dmp-ref-grid">
              {selectedDirector.visualRefs.map((ref, i) => (
                <div key={i} className="dmp-ref-placeholder">
                  <ImagePlus size={20} />
                  <span>{ref.label}</span>
                </div>
              ))}
            </div>
            <p className="dmp-ref-hint">正式上线时可使用：用户上传图片 / 获得授权的素材 / 公开允许使用的图片</p>
          </div>

          {/* 12 dimensions */}
          <div className="dmp-dimensions">
            <div className="dmp-section-label">导演语言 · 12 维度</div>
            {directorDimensions.map((dim) => {
              const langData = selectedDirector.language[dim.id];
              const isExpanded = expandedDimensions[dim.id];
              return (
                <div key={dim.id} className="dmp-dimension">
                  <button
                    type="button"
                    className="dmp-dimension-header"
                    onClick={() => toggleDimension(dim.id)}
                  >
                    <span className="dmp-dim-num">{dim.num}</span>
                    <span className="dmp-dim-label">{dim.label}</span>
                    <span className="dmp-dim-en">{dim.labelEn}</span>
                    {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                  </button>
                  {isExpanded && langData && (
                    <div className="dmp-dimension-body">
                      <p className="dmp-dim-desc">{langData.description}</p>
                      <div className="dmp-dim-prompt">
                        <span>Prompt 语言：</span>
                        <code>{langData.prompt}</code>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Apply button */}
          {!directorMode.enabled || directorMode.directorId !== selectedDirector.id ? (
            <button
              type="button"
              className="dmp-apply-btn"
              onClick={() => handleApply(selectedDirector.id)}
              disabled={isApplying}
            >
              {isApplying ? (
                <><span className="spin-icon" /> AI 正在用 {selectedDirector.name} 的方法重译镜头…</>
              ) : (
                <><Sparkles size={15} /> 用 {selectedDirector.name} 模式重新导演</>
              )}
            </button>
          ) : (
            <div className="dmp-applied-note">
              <Sparkles size={14} />
              当前项目已应用 {selectedDirector.name} 模式
            </div>
          )}
        </div>
      )}

      {/* Active mode summary (when no preview selected) */}
      {directorMode.enabled && !selectedDirector && (
        <div className="dmp-active-summary">
          <Sparkles size={16} />
          <div>
            <strong>{directorMode.directorName || "大师模式"}</strong>
            <p>已应用到 {project.shots?.length || 0} 个镜头。切换到「大师对比」视图查看原始版本与大师版本的差异。</p>
          </div>
        </div>
      )}
    </div>
  );
}
