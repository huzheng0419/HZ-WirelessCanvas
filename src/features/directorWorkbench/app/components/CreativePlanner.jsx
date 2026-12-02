import { useEffect, useRef, useState } from "react";
import { Check, Loader2, Sparkles, FileText, ArrowRight, RefreshCw, BookOpenCheck, Copy, Clapperboard } from "lucide-react";
import { resolveCreativeAgent } from "../services/creativeAgentService";
import { aiService } from "../services/aiService";

function defaultState() {
  return { enabled: false, agentId: null, stepIndex: 0, results: {}, checkpoint: "" };
}

export function CreativePlanner({ project, actions, showToast, compact = false }) {
  const agent = resolveCreativeAgent(project?.videoType);
  const sw = project.creativeAgent || defaultState();
  const steps = agent?.steps || [];
  const active = Boolean(agent) && sw.enabled && sw.agentId === agent.id;
  const currentIndex = Math.max(0, Math.min(sw.stepIndex || 0, steps.length - 1));
  const currentStep = steps[currentIndex] || null;
  const [notes, setNotes] = useState("");
  const [selectedOptions, setSelectedOptions] = useState({});
  const [draft, setDraft] = useState("");
  const [check, setCheck] = useState("");
  const [running, setRunning] = useState(false);
  const [selfRunning, setSelfRunning] = useState(false);
  const [checkpointLoading, setCheckpointLoading] = useState(false);
  const draftRef = useRef("");
  draftRef.current = draft;

  useEffect(() => {
    setDraft(sw.results?.[currentStep?.id]?.content || "");
    setCheck("");
    setNotes("");
    setSelectedOptions({});
  }, [currentStep?.id, sw.stepIndex, sw.agentId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!agent) {
    return (
      <section className="script-grid screenwriting-planner">
        <p className="screenwriting-muted full">当前视频类型没有专属创意策划 Agent，请使用上方「从创意生成剧本」一键生成。</p>
      </section>
    );
  }

  function saveResult(stepId, patch) {
    const nextResults = { ...(sw.results || {}), [stepId]: { ...(sw.results?.[stepId] || {}), ...patch } };
    actions.updateCreativeAgent({ results: nextResults });
  }

  function toggleOption(groupLabel, option) {
    setSelectedOptions((prev) => {
      const current = prev[groupLabel] || [];
      const has = current.includes(option);
      return {
        ...prev,
        [groupLabel]: has ? current.filter((x) => x !== option) : [...current, option],
      };
    });
  }

  function buildPreferences() {
    const lines = Object.entries(selectedOptions)
      .filter(([, opts]) => opts.length)
      .map(([label, opts]) => `- ${label}：${opts.join("、")}`);
    return lines.join("\n");
  }

  async function runStep() {
    if (!currentStep) return;
    setRunning(true);
    setCheck("");
    try {
      const { content } = await aiService.runCreativeAgentStep(project, { agentId: agent.id, stepId: currentStep.id, userInput: notes, preferences: buildPreferences() });
      setDraft(content);
      saveResult(currentStep.id, { status: "generated", content });
    } catch (error) {
      showToast(error?.message || "生成失败，请重试");
    } finally {
      setRunning(false);
    }
  }

  async function runSelfCheck() {
    if (!currentStep) return;
    const content = draftRef.current || sw.results?.[currentStep.id]?.content || "";
    if (!content) { showToast("请先生成本步骤再自检"); return; }
    setSelfRunning(true);
    try {
      const { report } = await aiService.runCreativeAgentSelfCheck(project, { agentId: agent.id, stepId: currentStep.id, content });
      setCheck(report);
    } catch (error) {
      showToast(error?.message || "自检失败，请重试");
    } finally {
      setSelfRunning(false);
    }
  }

  async function runCheckpoint() {
    setCheckpointLoading(true);
    try {
      const { checkpoint } = await aiService.runCreativeAgentCheckpoint(project, { agentId: agent.id });
      actions.updateCreativeAgent({ checkpoint });
      showToast("记忆检查点已生成");
    } catch (error) {
      showToast(error?.message || "记忆检查点生成失败");
    } finally {
      setCheckpointLoading(false);
    }
  }

  function approve() {
    if (!currentStep) return;
    const content = draftRef.current || sw.results?.[currentStep.id]?.content;
    if (!content) { showToast("请先生成本步骤再通过"); return; }
    saveResult(currentStep.id, { status: "done", content });
    const nextIndex = Math.min(currentIndex + 1, steps.length - 1);
    actions.updateCreativeAgent({ stepIndex: nextIndex });
    showToast(`「${currentStep.title}」已通过`);
  }

  function jumpTo(index) {
    actions.updateCreativeAgent({ stepIndex: Math.max(0, Math.min(index, steps.length - 1)) });
  }

  function start() {
    actions.startCreativeAgent(agent.id);
    showToast(`已启动「${agent.label}」步骤`);
  }

  function restart() {
    actions.startCreativeAgent(agent.id);
    showToast("已重新开始");
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      showToast("已复制到剪贴板");
    } catch {
      showToast("复制失败");
    }
  }

  function writeToProject() {
    if (agent.writeMode === "screenplay") {
      const screenplay = sw.results?.["screenplay"]?.content || "";
      if (!screenplay) { showToast("请先完成「场景写作」步骤再写入剧本"); return; }
      try {
        actions.applyCreativeAgentToScript(screenplay);
        showToast("剧本已写入项目，可继续提取资产 / 生成分镜 / Prompt");
      } catch (error) {
        showToast(error?.message || "写入剧本失败");
      }
    } else {
      const all = Object.values(sw.results || {}).filter((r) => r?.content).map((r) => r.content).join("\n\n");
      if (!all) { showToast("请先完成 TVC 步骤再复制产出"); return; }
      void copyText(all);
    }
  }

  const screenplayDone = Boolean(sw.results?.["screenplay"]?.content);
  const finalStepDone = Boolean(sw.results?.[steps[steps.length - 1]?.id]?.content);

  return (
    <section className="script-grid screenwriting-planner">
      {compact ? (
        <div className="ca-compact-header full">
          <span>步骤式创作 · {agent.label}</span>
          <small>{agent.id === "tvc" ? "5 步：简报 → 画风 → 分镜/Phase → 出镜率验证 → End Frame" : "8 步：破题 → 梗概 → 人物 → 前史 → 结构 → 场景 → 写作 → 剧本医生"}</small>
        </div>
      ) : (
        <div className="section-title full">
          <span>Creative Agent · {agent.steps.length} Steps</span>
          <h2>创意策划 Agent · {agent.label}</h2>
          <p>
            {agent.id === "storyShort"
              ? "按 8 步逐步推进：破题 → 梗概 → 人物 → 前史 → 结构 → 场景列表 → 场景写作 → 剧本医生。每步生成后暂停，等你【通过 / 修改 / 自检】；建议在第 7 步前生成一次记忆检查点。"
              : "按 5 步逐步推进：简报 → 画风 → 分镜/Phase → 出镜率验证 → End Frame。每步生成后暂停，等你【通过 / 修改 / 自检】。"}
          </p>
        </div>
      )}

      {!active ? (
        <div className="empty-state full">
          <BookOpenCheck size={28} />
          <h2>启动 {agent.label}</h2>
          <p>以多步工作流打磨你的{agent.id === "tvc" ? "广告片 / TVC" : "5-10 分钟剧情短片"}。</p>
          <button className="primary-button" type="button" onClick={start}><Sparkles size={16} />启动步骤式创作</button>
        </div>
      ) : (
        <>
          {/* 步骤进度 */}
          <div className="screenwriting-steps full">
            {steps.map((step, i) => {
              const done = sw.results?.[step.id]?.status === "done";
              const isActive = i === currentIndex;
              return (
                <button key={step.id} type="button" className={`screenwriting-step-chip ${isActive ? "is-active" : ""} ${done ? "is-done" : ""}`} onClick={() => jumpTo(i)}>
                  <strong>{done ? <Check size={12} /> : i + 1}</strong>
                  <span>{step.title}</span>
                </button>
              );
            })}
          </div>

          {/* 当前步骤 */}
          {currentStep && (
            <div className="script-card full screenwriting-step-card">
              <div className="card-kicker">
                <span><FileText size={15} />步骤 {currentStep.index} · {currentStep.title}</span>
                {currentStep.outputLabel && <span className="scene-badge">{currentStep.outputLabel}</span>}
              </div>
              {!currentStep.selfCheck?.length && <small className="screenwriting-hint">（该步骤无专属检查项，自检按写作规则评估）</small>}

              {currentStep.optionGroups?.length > 0 && (
                <div className="screenwriting-options">
                  {currentStep.optionGroups.map((group) => (
                    <div key={group.label} className="screenwriting-option-group">
                      <span className="screenwriting-option-label">{group.label}</span>
                      <div className="screenwriting-option-chips">
                        {group.options.map((option) => {
                          const active = (selectedOptions[group.label] || []).includes(option);
                          return (
                            <button
                              key={option}
                              type="button"
                              className={`screenwriting-option-chip ${active ? "is-active" : ""}`}
                              onClick={() => toggleOption(group.label, option)}
                            >
                              {option}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                  <small className="screenwriting-hint">选中即作为本步的「方向偏好」注入 AI；可多选，也可不选。</small>
                </div>
              )}

              <label>
                <span>补充 / 修改意见（可选）</span>
                <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="补充说明或修改方向，例如：主角改成中年女性、把结局改得更含蓄…" />
              </label>

              <div className="screenwriting-actions">
                <button className="primary-button" type="button" disabled={running} onClick={runStep}>
                  {running ? <Loader2 size={16} className="spin" /> : <Sparkles size={16} />}
                  {running ? "正在生成…" : "生成本步"}
                </button>
                {draft && (
                  <>
                    <button className="primary-button" type="button" onClick={approve}><Check size={16} />通过 → 下一步</button>
                    <button className="ghost-button" type="button" disabled={selfRunning} onClick={runSelfCheck}>
                      {selfRunning ? <Loader2 size={16} className="spin" /> : <RefreshCw size={16} />}自检
                    </button>
                  </>
                )}
                {running && <span className="screenwriting-running">按规则自检后输出…</span>}
              </div>

              {!draft && !running && <p className="screenwriting-muted">点击「生成本步」让 AI 基于前文步骤生成这一步的成果。</p>}
              {draft && (
                <div className="screenwriting-content">
                  <h4>本步成果</h4>
                  <pre>{draft}</pre>
                  <div className="screenwriting-actions">
                    <button className="ghost-button" type="button" onClick={() => void copyText(draft)}><Copy size={14} />复制</button>
                    <button className="ghost-button" type="button" onClick={() => setNotes(draft)}><RefreshCw size={14} />按此结果修改</button>
                    <button className="ghost-button" type="button" onClick={runStep}>重新生成</button>
                  </div>
                </div>
              )}

              {check && (
                <div className="screenwriting-check">
                  <h4>自检报告</h4>
                  <pre>{check}</pre>
                </div>
              )}
            </div>
          )}

          {/* 记忆检查点（仅剧本类需要） */}
          {agent.id === "storyShort" && (
            <div className="screenwriting-checkpoint full">
              <div className="screenwriting-actions">
                <button className="ghost-button" type="button" disabled={checkpointLoading} onClick={runCheckpoint}>
                  {checkpointLoading ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
                  {checkpointLoading ? "正在生成…" : "生成记忆检查点"}
                </button>
              </div>
              {sw.checkpoint && (
                <div className="screenwriting-content">
                  <h4>📌 记忆检查点</h4>
                  <pre>{sw.checkpoint}</pre>
                </div>
              )}
            </div>
          )}

          {/* 完成并写入 */}
          {active && finalStepDone && (
            <div className="screenwriting-finish full">
              <h3><Clapperboard size={16} /> {steps.length} 步已完成</h3>
              <p>{agent.id === "tvc"
                ? "TVC 分镜与 Phase 已整理。复制产出后，可继续在剧本/分镜中生成镜头与 Prompt；或用上方「从创意生成剧本」一键产出导演工程包。"
                : "剧本医生已给出诊断。把第 7 步「场景写作」产出的标准剧本写入项目，继续提取资产、生成分镜与 Prompt。"}</p>
              <button className="primary-button" type="button" onClick={writeToProject}>
                {agent.id === "tvc" ? <Copy size={16} /> : <ArrowRight size={16} />}
                {agent.id === "tvc" ? "复制最终的 TVC 产出" : "把剧本写入项目"}
              </button>
            </div>
          )}
          {active && !finalStepDone && agent.writeMode === "screenplay" && screenplayDone && (
            <div className="screenwriting-finish full">
              <p>剧本主体已完成。若已认可，可提前把剧本写入项目；或继续第 8 步「剧本医生」做诊断。</p>
              <button className="ghost-button" type="button" onClick={writeToProject}><ArrowRight size={16} />把剧本写入项目</button>
            </div>
          )}

          <div className="screenwriting-actions full">
            <button className="ghost-button" type="button" onClick={restart}><RefreshCw size={15} />重新开始</button>
          </div>
        </>
      )}
    </section>
  );
}
