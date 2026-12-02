import { AlertTriangle, CheckCircle2, Loader2, Sparkles, X, ChevronDown, ChevronUp } from "lucide-react";
import { useState } from "react";

export function StatusPanel({ ai, thinkingSteps, onAcceptSuggestion, onDismissSuggestion, onClearError }) {
  const isLoading = ai.status === "loading";
  const hasThinking = thinkingSteps && thinkingSteps.length > 0;
  const [thinkingExpanded, setThinkingExpanded] = useState(true);

  return (
    <div className={`status-panel ${isLoading ? "is-thinking" : ""}`}>
      <div className="ai-status-line">
        <span className="ai-orb">
          {isLoading ? <Loader2 size={16} /> : ai.status === "success" ? <CheckCircle2 size={16} /> : ai.status === "error" ? <AlertTriangle size={16} /> : <Sparkles size={16} />}
        </span>
        <div>
          <strong>
            {isLoading ? "AI Director 正在工作" : ai.status === "success" ? "AI Director 已完成" : ai.status === "error" ? "AI Director 遇到问题" : "AI Director 待命"}
          </strong>
          <p>{ai.message}</p>
        </div>
        <div className="ai-progress">
          <span style={{ width: `${ai.progress || 0}%` }} />
        </div>
      </div>

      {/* AI Thinking Flow */}
      {isLoading && hasThinking && (
        <div className="ai-thinking-panel">
          <button
            type="button"
            className="ai-thinking-header"
            onClick={() => setThinkingExpanded((v) => !v)}
          >
            <span className="ai-thinking-label">
              <Sparkles size={13} />
              AI 思考过程
            </span>
            {thinkingExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
          {thinkingExpanded && (
            <div className="ai-thinking-steps">
              {thinkingSteps.map((step) => (
                <div key={step.id} className={`ai-thinking-step ${step.status}`}>
                  <span className="ai-thinking-dot">
                    {step.status === "done" ? <CheckCircle2 size={12} /> : step.status === "thinking" ? <Loader2 size={12} className="spin" /> : <span className="pending-dot" />}
                  </span>
                  <span className="ai-thinking-text">{step.text}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {ai.error && (
        <div className="notice error-notice">
          <AlertTriangle size={16} />
          <span>{ai.error}</span>
          <button type="button" onClick={onClearError} aria-label="关闭错误">
            <X size={14} />
          </button>
        </div>
      )}

      {ai.suggestion && (
        <div className="notice suggestion-notice">
          <Sparkles size={16} />
          <div>
            <strong>{ai.suggestion.title}</strong>
            <p>{ai.suggestion.body}</p>
          </div>
          <button type="button" className="suggestion-btn accept" onClick={onAcceptSuggestion}>采纳</button>
          <button type="button" className="suggestion-btn dismiss" onClick={onDismissSuggestion}>忽略</button>
        </div>
      )}
    </div>
  );
}
