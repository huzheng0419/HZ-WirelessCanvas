import { useEffect, useRef, useState } from "react";
import { Loader2, Send, Wand2, Check, RefreshCw, X, Sparkles, Upload, Film } from "lucide-react";
import { aiService, looksLikeScript } from "../services/aiService";

/**
 * 与「超级编剧大师」对话式打磨剧本。
 * 你提交想法或粘贴剧本后，它先给分析 + 方向建议 + 选项让你选，多轮确认后再产出标准剧本。
 * 会话保存在 project.creativeAgent.optimize，切走再回来仍在。
 */
export function ScreenwriterChat({
  project,
  actions,
  onToast,
  onGenerate,
  onImportScript,
  isGenerating = false,
  importing = false,
  importError = "",
}) {
  const saved = project.creativeAgent?.optimize || {};
  const [messages, setMessages] = useState(saved.messages || []);
  const [isScript, setIsScript] = useState(saved.isScript ?? null);
  const [finalScript, setFinalScript] = useState(saved.finalScript || "");
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [finalBusy, setFinalBusy] = useState(false);
  const listRef = useRef(null);
  const stateRef = useRef({ messages, isScript, finalScript });
  stateRef.current = { messages, isScript, finalScript };

  function persist(next) {
    actions.updateCreativeAgent({ optimize: next });
  }

  function commit(patch) {
    const next = { ...stateRef.current, ...patch };
    stateRef.current = next;
    setMessages(next.messages);
    setIsScript(next.isScript);
    setFinalScript(next.finalScript);
    persist(next);
  }

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, finalScript]);

  async function submit(text = input) {
    const trimmed = (text || "").trim();
    if (!trimmed || sending) return;
    const isFirst = stateRef.current.messages.length === 0;
    const nextMessages = [...stateRef.current.messages, { role: "user", content: trimmed }];
    const detectedScript = isFirst ? looksLikeScript(trimmed) : stateRef.current.isScript;
    setInput("");
    commit({ messages: nextMessages, isScript: detectedScript });
    setSending(true);
    try {
      const { content } = await aiService.chatWithScreenwriter(project, { messages: nextMessages });
      commit({ messages: [...nextMessages, { role: "assistant", content }], isScript: detectedScript });
    } catch (error) {
      onToast(error?.message || "对话失败，请重试");
    } finally {
      setSending(false);
    }
  }

  async function generateFinal() {
    if (finalBusy || !stateRef.current.messages.length) return;
    setFinalBusy(true);
    try {
      const { content } = await aiService.generateFinalScriptFromChat(project, {
        messages: stateRef.current.messages,
        isScript: stateRef.current.isScript,
      });
      commit({ finalScript: content });
    } catch (error) {
      onToast(error?.message || "生成最终剧本失败");
    } finally {
      setFinalBusy(false);
    }
  }

  function writeToProject() {
    if (!stateRef.current.finalScript.trim()) return;
    try {
      actions.applyCreativeAgentToScript(stateRef.current.finalScript);
      onToast("剧本已写入项目，可继续编辑并提取资产");
    } catch (error) {
      onToast(error?.message || "写入剧本失败");
    }
  }

  function resetChat() {
    commit({ messages: [], isScript: null, finalScript: "" });
  }

  return (
    <div className="idea-card screenwriter-chat full">
      <div className="script-optimize-head">
        <span className="agent-mode-skill"><Wand2 size={14} />与超级编剧大师对话</span>
        <small>写下想法或粘贴整段剧本，发送后它会先给你建议、让你选方向，再产出标准剧本。</small>
      </div>

      <div className="screenwriter-start-actions">
        <button className="primary-button" type="button" disabled={isGenerating || !project.title?.trim()} onClick={onGenerate}>
          {isGenerating ? <Loader2 size={16} className="spin" /> : <Sparkles size={16} />}
          从创意生成剧本
        </button>
        <button className="ghost-button" type="button" disabled={importing || !project.title?.trim()} onClick={onImportScript}>
          {importing ? <Loader2 size={16} className="spin" /> : <Upload size={16} />}
          导入已有剧本
        </button>
        {project.scriptSource && <span className="import-file-meta">{project.scriptSource.fileName} · {project.scriptSource.charCount} 字 · {project.script.length} 场</span>}
        {importError && <span className="import-error">{importError}</span>}
      </div>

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

      {isScript !== null && (
        <div className="screenwriter-mode-badge">
          <Sparkles size={13} />
          已识别为：{isScript ? "已有剧本（按红线优化）" : "创意想法（扩写成剧本）"}
          <button type="button" className="ghost-button" onClick={resetChat}>重新开始</button>
        </div>
      )}

      <div className="screenwriter-messages" ref={listRef}>
        {messages.length === 0 && !finalScript && (
          <p className="screenwriting-muted">发送你的想法或剧本，开始与超级编剧大师对话。</p>
        )}
        {messages.map((msg, i) => (
          <div key={i} className={`screenwriter-message ${msg.role}`}>
            <div className="screenwriter-msg-author">{msg.role === "user" ? "你" : "超级编剧大师"}</div>
            <div className="screenwriter-msg-bubble">{msg.content}</div>
          </div>
        ))}
        {sending && (
          <div className="screenwriter-message assistant">
            <div className="screenwriter-msg-author">超级编剧大师</div>
            <div className="screenwriter-msg-bubble typing"><Loader2 size={14} className="spin" />正在思考…</div>
          </div>
        )}
      </div>

      <div className="screenwriter-input">
        {messages.length === 0 && project.logline.trim() && (
          <div className="screenwriting-actions">
            <button className="ghost-button" type="button" disabled={sending} onClick={() => submit(project.logline)}>
              <Sparkles size={14} />用「创意描述」内容开始对话
            </button>
          </div>
        )}
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          rows={2}
          placeholder="补充方向、回答问题，或粘贴剧本…"
        />
        <div className="screenwriting-actions">
          <button className="primary-button" type="button" disabled={sending || !input.trim()} onClick={() => submit()}>
            {sending ? <Loader2 size={16} className="spin" /> : <Send size={16} />}
            {sending ? "发送中…" : "发送"}
          </button>
          <button className="ghost-button" type="button" disabled={finalBusy || !messages.length} onClick={generateFinal}>
            {finalBusy ? <Loader2 size={16} className="spin" /> : <Wand2 size={16} />}
            {finalBusy ? "正在产出…" : "产出标准剧本"}
          </button>
        </div>
      </div>

      {finalScript && (
        <div className="screenwriting-content">
          <h4>标准剧本（预览）</h4>
          <pre>{finalScript}</pre>
          <div className="screenwriting-actions">
            <button className="primary-button" type="button" onClick={writeToProject}><Check size={14} />确认写入项目</button>
            <button className="ghost-button" type="button" disabled={finalBusy} onClick={generateFinal}><RefreshCw size={14} />重新生成</button>
            <button className="ghost-button" type="button" onClick={() => commit({ finalScript: "" })}><X size={14} />收起</button>
          </div>
        </div>
      )}
    </div>
  );
}

export default ScreenwriterChat;
