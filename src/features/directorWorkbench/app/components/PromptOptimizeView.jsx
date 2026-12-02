import { Bot, Check, CircleStop, Copy, ImagePlus, Loader2, Send, Sparkles, Trash2, UserRound, Wand2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { isCanvasLlmAvailable as isRelayAvailable } from "../services/canvasLlmService";
import { buildOptimizeIntroMessage, validateSinglePromptGroup } from "../services/seedanceDirectorSkillService";
import { filesToAttachments } from "../services/chatImageUtil";
import {
  BUILTIN_OPTIMIZE_SKILLS,
  MICRO_EXPRESSION_ID,
  addCustomSkill,
  buildDirectorContextForSkill,
  buildFreeChatDirectorContext,
  chatFreeStream,
  chatOptimize,
  extractOptimizedForSkill,
  isBuiltinSkill,
  isSeedanceSkill,
  loadCustomSkills,
  loadSelectedSkillId,
  loadSkillContext,
  parseSkillFiles,
  persistSelectedSkillId,
  removeCustomSkill,
} from "../services/optimizeSkillService";
import { OptimizeSkillPicker } from "./OptimizeSkillPicker";

const emptySession = { messages: [], appliedAt: null };

// 无 Prompt 的「发起对话」自由对话持久化：按项目 id 存 localStorage，刷新/重启后不丢。
const FREE_CHAT_STORAGE_PREFIX = "ai-director-free-chat-v1";
function loadFreeChat(projectId) {
  if (!projectId || typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(`${FREE_CHAT_STORAGE_PREFIX}:${projectId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((m) => m && typeof m.content === "string" && (m.role === "user" || m.role === "assistant"))
      : [];
  } catch {
    return [];
  }
}
function saveFreeChat(projectId, messages) {
  if (!projectId || typeof window === "undefined") return;
  try {
    // 只持久化文字对话（丢弃 base64 图片，体积最大）。
    const durable = (messages || []).map(({ images, ...rest }) => rest);
    window.localStorage.setItem(`${FREE_CHAT_STORAGE_PREFIX}:${projectId}`, JSON.stringify(durable));
  } catch {
    // localStorage 配额不足时忽略，不阻塞发送。
  }
}

// 安全渲染消息文本：只接受字符串/文本片段数组，避免“object 作为 React child”导致渲染崩溃。
function renderMessageText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((part) => (part && typeof part.text === "string" ? part.text : "")).join("");
  }
  return "";
}

function fallbackCopyText(text) {
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  try { document.execCommand("copy"); } catch { /* ignore */ }
  document.body.removeChild(textarea);
}

// 新手向导与自由对话共用同一段会话：每个按钮只是替用户写好一条明确的导演指令。
const GUIDE_ACTIONS = [
  { id: "polish", label: "① 整体润色", instruction: "请整体润色这组 Prompt：不改变剧情事实、人物身份和已确认资产，只提升清晰度、电影感、可执行性与 SD2.0 兼容性。请输出完整可应用的 ```prompt``` 代码块。" },
  { id: "mood", label: "② 情绪/氛围", instruction: "请强化这组镜头的情绪、氛围、真实光源、色温、色彩和节奏；保持角色、场景、道具和故事事件不变。请输出完整可应用的 ```prompt``` 代码块。" },
  { id: "camera", label: "③ 镜头与运镜", instruction: "请检查并优化每个镜头的景别、机位、焦段、构图、人物站位和运镜，丰富镜头语言。使镜头语言服务剧情且适合 SD2.0。请输出完整可应用的 ```prompt``` 代码块。" },
  { id: "characters", label: "④ 人物查漏", instruction: "请检查人物一致性和调度：确认本镜出现的人物、服装、朝向、前中后景站位、视线关系、动作连续性，以及道具的持握和状态。检查一下是否有人物丢失，并且注意一些镜头不一定每个人物都会出现也许是虚影也许是肩膀也许是头，也许是某武器/某个道具/某场景的前景遮挡。补足遗漏后输出完整可应用的 ```prompt``` 代码块。" },
  { id: "sound", label: "⑤ 声音/台词", instruction: "请补足适合该镜头的环境声、人物台词/口型约束、声音节奏和静默空间；不要虚构会改变剧情的新对白。请输出完整可应用的 ```prompt``` 代码块。" },
  { id: "final", label: "⑥ 生成最终版", instruction: "请汇总前面的优化，进行最后一致性检查，并输出唯一一份可直接用于 SD2.0 的最终完整 Prompt。必须使用 ```prompt``` 代码块，包含镜头、人物站位、资产一致性、动作、光影、声音和负面约束。" },
  {
    id: "micro-expression",
    label: "⑦ 微表情调节",
    skillId: MICRO_EXPRESSION_ID,
    instruction: "请用电影感微表情导演 Skill 调整这组 Prompt 的人物微表情：为镜头角色设计一条克制、自然的微表情弧，把抽象情绪翻译成视线、眼睑、眉间、嘴角、呼吸、泪液等镜头可捕捉的细微动作与节奏，保持人物身份、构图、运镜与焦点稳定，不破坏剧情事实。请按原 prompt 格式输出完整可应用的 ```prompt``` 代码块。",
  },
];

function sessionMatchesPrompt(session, promptText, skill) {
  if (!session?.messages?.length) return true;
  const currentText = String(promptText || "").trim();
  if (!currentText) return false;
  if (session.sourcePromptText) {
    return session.sourcePromptText === currentText
      || session.appliedPromptText === currentText
      || extractOptimizedForSkill(skill, session.messages) === currentText;
  }
  const firstUserMessage = session.messages.find((message) => message?.role === "user")?.content || "";
  return firstUserMessage.includes(currentText)
    || extractOptimizedForSkill(skill, session.messages) === currentText;
}

/* ==================== 05 Prompt 优化 ==================== */
export function PromptOptimizeView({ project, actions, onCopyPrompt, onToast, onGoToStep }) {
  const [selectedId, setSelectedId] = useState(project.prompts?.[0]?.id || null);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [skillContext, setSkillContext] = useState(null);
  const [skillError, setSkillError] = useState("");
  const [customSkills, setCustomSkills] = useState(() => loadCustomSkills());
  const [selectedSkillId, setSelectedSkillId] = useState(() => loadSelectedSkillId());
  const [attachments, setAttachments] = useState([]);
  const [processingImages, setProcessingImages] = useState(false);
  // 没有 Prompt 组时的「发起对话」自由对话模式：可直接与导演对话，无需先选一个具体组。
  // 若该项目没有 Prompt 组且此前有自由对话记录，则刷新后自动恢复该对话窗口。
  const [freeChat, setFreeChat] = useState(() => !project?.prompts?.length && loadFreeChat(project?.id).length > 0);
  const [freeChatMessages, setFreeChatMessages] = useState(() => loadFreeChat(project?.id));
  // 「导演正在思考…」的已等待秒数。
  const [thinkingSeconds, setThinkingSeconds] = useState(0);
  // 自由对话流式输出的累积文本（边生成边显示）。
  const [streamText, setStreamText] = useState("");
  const messagesEndRef = useRef(null);
  const imageInputRef = useRef(null);
  const abortRef = useRef(null);

  const relayReady = isRelayAvailable();
  const prompts = project?.prompts || [];
  const selectedPrompt = prompts.find((prompt) => prompt.id === selectedId) || prompts[0];

  const skills = useMemo(
    () => [...BUILTIN_OPTIMIZE_SKILLS, ...customSkills],
    [customSkills],
  );
  const selectedSkill = useMemo(
    () => skills.find((item) => item.id === selectedSkillId) || BUILTIN_OPTIMIZE_SKILLS[0],
    [skills, selectedSkillId],
  );
  const isBuiltin = isBuiltinSkill(selectedSkill);
  const isSeedance = isSeedanceSkill(selectedSkill);

  const hasPrompt = Boolean(selectedPrompt);
  const isFreeChat = !hasPrompt;
  const storedSession = project.promptOptimize?.sessions?.[selectedPrompt?.id];
  const session = sessionMatchesPrompt(storedSession, selectedPrompt?.text, selectedSkill)
    ? (storedSession || emptySession)
    : emptySession;
  // 有 Prompt 组时走该组的会话；没有时走「发起对话」自由会话。
  const activeMessages = hasPrompt ? (session.messages || []) : freeChatMessages;
  const optimizedDraft = extractOptimizedForSkill(selectedSkill, activeMessages);

  // 加载当前所选 Skill 的完整上下文（内置走静态文件，自定义走内联内容）
  useEffect(() => {
    let cancelled = false;
    setSkillContext(null);
    setSkillError("");
    loadSkillContext(selectedSkill)
      .then((context) => { if (!cancelled) setSkillContext(context); })
      .catch((loadError) => { if (!cancelled) setSkillError(loadError.message || "Skill 加载失败"); });
    return () => { cancelled = true; };
  }, [selectedSkill]);

  // 切换 Prompt 组时清空错误
  useEffect(() => { setError(""); }, [selectedPrompt?.id]);

  // 消息更新/流式输出时自动滚到底部（无需手动拖滚动栏）。
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [activeMessages.length, sending, streamText]);

  // 发送中持续刷新「导演正在思考…」的已等待秒数，结束或离开时归零。
  useEffect(() => {
    if (!sending) {
      setThinkingSeconds(0);
      return undefined;
    }
    const startedAt = Date.now();
    setThinkingSeconds(0);
    const timer = setInterval(() => setThinkingSeconds(Math.floor((Date.now() - startedAt) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [sending]);

  // 自由对话持久化：会话变化时写回 localStorage（项目切换由下方载入 effect 负责重载）。
  useEffect(() => {
    saveFreeChat(project?.id, freeChatMessages);
  }, [freeChatMessages]);

  useEffect(() => {
    setFreeChatMessages(loadFreeChat(project?.id));
  }, [project?.id]);

  function handleSelectSkill(skill) {
    if (!skill?.id) return;
    setSelectedSkillId(skill.id);
    persistSelectedSkillId(skill.id);
    setError("");
  }

  async function handleImportFiles(files) {
    const { skills: parsed, errors } = await parseSkillFiles(files);
    if (!parsed.length) {
      onToast?.(errors[0] || "未解析到有效 Skill（支持 .md/.txt/.json/.zip）");
      return;
    }
    const imported = parsed.map((item) => addCustomSkill(item));
    setCustomSkills(loadCustomSkills());
    if (imported[0]) {
      setSelectedSkillId(imported[0].id);
      persistSelectedSkillId(imported[0].id);
    }
    onToast?.(`已导入 ${imported.length} 个 Skill${errors.length ? `，${errors.length} 个失败` : ""}`);
  }

  function handleDeleteSkill(skill) {
    if (!skill?.id || isBuiltinSkill(skill)) return;
    if (!confirm(`删除自定义 Skill「${skill.name}」？`)) return;
    removeCustomSkill(skill.id);
    setCustomSkills(loadCustomSkills());
    if (selectedSkillId === skill.id) {
      setSelectedSkillId(BUILTIN_OPTIMIZE_SKILLS[0].id);
      persistSelectedSkillId(BUILTIN_OPTIMIZE_SKILLS[0].id);
    }
  }

  if (!project.prompts?.length && !freeChat) {
    return (
      <div className="empty-state">
        <Wand2 size={28} />
        <h2>还没有可优化的 Prompt</h2>
        <p>先在第 4 步生成 00-15 秒 Prompt 组，再回到这里用所选 Skill 完整模式对话式优化；也可以先「发起对话」直接与导演自由对话。</p>
        <div className="empty-state-actions">
          <button type="button" className="ghost-button" onClick={() => setFreeChat(true)}>
            发起对话
          </button>
          <button type="button" className="primary-button" onClick={() => onGoToStep?.("prompt")}>
            去生成 Prompt
          </button>
        </div>
      </div>
    );
  }

  function openImagePicker() {
    imageInputRef.current?.click();
  }

  async function handleImageFiles(fileList) {
    if (!fileList?.length) return;
    setProcessingImages(true);
    try {
      const { attachments: added, skipped, oversized } = await filesToAttachments(fileList, attachments.length);
      if (added.length) setAttachments((prev) => [...prev, ...added]);
      if (oversized.length) {
        onToast?.(`图片「${oversized.slice(0, 2).join("、")}${oversized.length > 2 ? " 等" : ""}」超过 5MB，已跳过`, "warning");
      } else if (skipped > 0) {
        onToast?.("单条消息最多附带 9 张图片，已忽略多余图片", "warning");
      }
    } catch (error) {
      onToast?.(error?.message || "图片读取失败", "error");
    } finally {
      setProcessingImages(false);
      if (imageInputRef.current) imageInputRef.current.value = "";
    }
  }

  function removeAttachment(id) {
    setAttachments((prev) => prev.filter((item) => item.id !== id));
  }

  async function sendMessage(requestOverride = null, options = {}) {
    // 只有传入字符串指令（新手向导按钮）才视为 requestOverride；
    // 直接用按钮 onClick={sendMessage} 时 React 会传入事件对象，这里忽略，改回输入框内容。
    const isGuideAction = typeof requestOverride === "string";
    const request = String(isGuideAction ? requestOverride : input).trim();
    if ((!request && !attachments.length) || sending) return;
    if (!relayReady) {
      setError("中转站未配置，请先在「设置 → 中转站」中配置并启用 LLM");
      return;
    }
    if (skillError) {
      setError(skillError);
      return;
    }

    // 新手向导可能指定要启用的 Skill（如「微表情调节」）；未指定时用当前所选 Skill。
    const targetSkill = options.skill || selectedSkill;
    const targetIsSeedance = isSeedanceSkill(targetSkill);

    // 目标 Skill 与当前所选不同时，需要现取它的上下文；相同时复用已加载的 skillContext。
    let ctx = skillContext;
    if (options.skill && options.skill.id !== selectedSkill.id) {
      try {
        ctx = await loadSkillContext(targetSkill);
      } catch (loadError) {
        setError(loadError.message || `${targetSkill.name} 加载失败`);
        return;
      }
    } else if (!ctx) {
      setError(`${targetSkill.name} 正在加载，请稍候重试`);
      return;
    }

    const history = hasPrompt ? (session.messages || []) : freeChatMessages;
    // 切换 Skill 时保留上文：微表情导演等 Skill 需要基于之前 seedance 生成的 prompt 继续优化。
    const isFirstTurn = !history.length;
    const defaultInstruction = attachments.length
      ? (hasPrompt ? "请结合我发送的参考图优化这组 Prompt。" : "请结合我发送的参考图，按所选 Skill 的方法分析。")
      : "";
    const instruction = request || defaultInstruction;
    const userContent = isFirstTurn
      ? (hasPrompt ? buildOptimizeIntroMessage(selectedPrompt.text, instruction) : instruction)
      : (instruction || "请继续。");
    const pendingImages = attachments.map((item) => item.dataUrl);

    // 没有 Prompt 组时的自由对话：只注入所选 Skill 上下文，不套优化模式/导演上下文，直接多轮对话。
    const nextMessages = isFreeChat
      ? [
          ...history,
          {
            role: "user",
            content: userContent,
            ...(pendingImages.length ? { images: pendingImages } : {}),
          },
        ]
      : [
          // Seedance 完整模式需丢弃不符合单组结构的历史；其他 Skill 保留完整多轮上下文。
          ...(targetIsSeedance
            ? history.filter((message) => (
              message?.role !== "assistant" || validateSinglePromptGroup(message.content).valid
            ))
            : history),
          {
            role: "user",
            content: userContent,
            ...(pendingImages.length ? { images: pendingImages } : {}),
          },
        ];

    setSending(true);
    setError("");
    // 每个请求都持有独立 AbortController，支持「终止发送」按钮直接中断本轮生成。
    const abortController = new AbortController();
    abortRef.current = abortController;
    try {
      if (isFreeChat) {
        // 自由对话：流式生成，边生成边显示。流式服务已做终止保护与异常兜底。
        const userMessage = {
          role: "user",
          content: userContent,
          ...(pendingImages.length ? { images: pendingImages } : {}),
        };
        // 把本轮用户消息先放进会话（显示 + 供下一轮作历史）。
        setFreeChatMessages((prev) => [...prev, userMessage]);
        setStreamText("");
        let streamed = "";
        const result = await chatFreeStream({
          skill: targetSkill,
          skillContext: ctx,
          directorContext: buildFreeChatDirectorContext(targetSkill, project),
          messages: [...history, userMessage],
          signal: abortController.signal,
          onToken: (delta) => {
            streamed += delta;
            setStreamText(streamed);
          },
        });
        // 写入最终的 assistant 消息并清空流式缓存。
        setFreeChatMessages((prev) => [...prev, { role: "assistant", content: result.content, model: result.model }]);
        setStreamText("");
      } else {
        // 有 Prompt 组：走完整优化流程（含单组校验/纠偏），把结果写回该组会话。
        const reply = await chatOptimize({
          skill: targetSkill,
          skillContext: ctx,
          directorContext: buildDirectorContextForSkill(targetSkill, project, selectedPrompt),
          messages: nextMessages,
          targetLabel: selectedPrompt.shot || selectedPrompt.id,
          signal: abortController.signal,
        });
        nextMessages.push({ role: "assistant", content: reply.content, model: reply.model });
        actions.updatePromptOptimizeSession(selectedPrompt.id, {
          messages: nextMessages,
          // 每次产生新优化稿都需要重新应用，不能沿用上一稿的“已应用”状态。
          appliedAt: null,
          sourcePromptText: session.sourcePromptText || selectedPrompt.text,
          appliedPromptText: session.appliedPromptText || null,
        });
      }
      if (!isGuideAction) {
        setInput("");
        setAttachments([]);
      }
    } catch (sendError) {
      // 用户主动「终止发送」：不当作失败报错，仅提示已停止。
      if (sendError?.name === "AbortError" || abortController.signal.aborted) {
        onToast?.("已停止本次对话");
        setStreamText("");
      } else {
        setError(sendError.message || "对话失败，请重试");
      }
    } finally {
      setSending(false);
      if (abortRef.current === abortController) abortRef.current = null;
    }
  }

  // 终止当前正在生成/发送的对话。
  function handleStopSending() {
    const controller = abortRef.current;
    if (controller) controller.abort();
  }

  // 新手向导按钮：普通步骤直接发送；指定 Skill 的步骤（如微表情调节）先切换 Skill 再以其为定向对话。
  async function handleGuideAction(action) {
    if (action.skillId) {
      const targetSkill = skills.find((item) => item.id === action.skillId);
      if (targetSkill) {
        if (targetSkill.id !== selectedSkill.id) {
          setSelectedSkillId(targetSkill.id);
          persistSelectedSkillId(targetSkill.id);
        }
        await sendMessage(action.instruction, { skill: targetSkill });
        return;
      }
    }
    await sendMessage(action.instruction);
  }

  function applyOptimizedPrompt() {
    if (!selectedPrompt) return;
    const draft = optimizedDraft || extractOptimizedForSkill(selectedSkill, activeMessages);
    if (!draft) {
      onToast?.("对话中还没有可应用的优化结果（```prompt 代码块）");
      return;
    }
    actions.updatePrompt(selectedPrompt.id, { text: draft, edited: true });
    actions.updatePromptOptimizeSession(selectedPrompt.id, {
      messages: activeMessages,
      appliedAt: new Date().toISOString(),
      sourcePromptText: session.sourcePromptText || selectedPrompt.text,
      appliedPromptText: draft,
    });
    onToast?.(`已应用优化结果到 ${selectedPrompt.shot || "该 Prompt 组"}`);
  }

  function clearConversation() {
    if (hasPrompt) {
      if (session.messages?.length && !confirm("清空该 Prompt 组的优化对话？应用过的结果不受影响。")) return;
      actions.updatePromptOptimizeSession(selectedPrompt.id, { messages: [], appliedAt: null });
    } else {
      setFreeChatMessages([]);
    }
    setError("");
  }

  function copyMessageText(text) {
    const content = renderMessageText(text);
    if (!content) {
      onToast?.("这条消息没有可复制的文字");
      return;
    }
    const done = () => onToast?.("已复制这条消息");
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(content).then(done).catch(() => { fallbackCopyText(content); done(); });
    } else {
      fallbackCopyText(content);
      done();
    }
  }

  return (
    <section className="prompt-optimize-layout">
      <div className="section-title full">
        <span>{selectedSkill.name} · {selectedSkill.id} · {isSeedance ? "完整模式" : isBuiltin ? "内置 Skill" : "自定义 Skill"}</span>
        <h2>Prompt 优化 · 对话式润色</h2>
        <p>
          {isSeedance
            ? "使用内置 seedance-script-director3 Skill 完整模式与导演多轮对话，当前导演参数与大师模式会随每轮请求一并提交；「应用」后结果写回该组，分镜与导入画布同步使用。"
            : `使用${isBuiltin ? "内置" : "自定义"} Skill「${selectedSkill.name}」与导演多轮对话，按该 Skill 的方法优化当前 Prompt 组；「应用」后结果写回该组，分镜与导入画布同步使用。`}
          {skillError ? <b className="po-skill-error"> Skill 加载失败：{skillError}</b> : null}
        </p>
      </div>

      <div className="prompt-optimize-body">
        <div className="po-prompt-list">
          <div className="po-prompt-list-header">
            <span>Prompt 组 · {prompts.length}</span>
          </div>
          {prompts.length ? prompts.map((prompt) => {
            const promptSession = project.promptOptimize?.sessions?.[prompt.id];
            const isActive = prompt.id === selectedPrompt?.id;
            return (
              <button
                key={prompt.id}
                type="button"
                className={`po-prompt-item ${isActive ? "is-active" : ""}`}
                onClick={() => setSelectedId(prompt.id)}
              >
                <strong>镜头 {prompt.shot}</strong>
                <span>{prompt.target}</span>
                <div className="po-prompt-item-badges">
                  {prompt.edited && <i>已编辑</i>}
                  {promptSession?.messages?.length > 0 && <i>{promptSession.messages.length} 条对话</i>}
                  {promptSession?.appliedAt && <i className="is-applied">已应用优化</i>}
                </div>
              </button>
            );
          }) : (
            <div className="po-prompt-list-empty">
              <span>尚未生成 Prompt 组</span>
              <p>当前为「发起对话」自由模式，可直接与导演对话；生成 Prompt 组后可选择具体组进行定向优化。</p>
              <div className="po-prompt-list-empty-actions">
                <button type="button" className="ghost-button sm" onClick={() => setFreeChat(false)}>返回</button>
                <button type="button" className="primary-button sm" onClick={() => onGoToStep?.("prompt")}>去生成 Prompt</button>
              </div>
            </div>
          )}
        </div>

        <div className="po-chat-panel">
          <div className="po-chat-header">
            <div className="po-chat-title">
              <Bot size={16} />
                  <span>{hasPrompt
                    ? `${selectedSkill.name} · ${isSeedance ? "完整模式优化" : isBuiltin ? "内置优化" : "自定义优化"} ${selectedPrompt?.shot || ""}`
                    : `${selectedSkill.name} · 自由对话`}</span>
            </div>
            <div className="po-chat-actions">
              <button type="button" className="ghost-button" onClick={clearConversation} disabled={!activeMessages.length}>
                <Trash2 size={14} />清空对话
              </button>
            </div>
          </div>

          <div className="po-guide-actions" aria-label="Prompt 优化新手向导">
            <div className="po-guide-actions-title">新手向导：从左到右点，也可随时自由对话</div>
            <div className="po-guide-actions-list">
              {GUIDE_ACTIONS.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  className="po-guide-action"
                  onClick={() => handleGuideAction(action)}
                  disabled={sending || processingImages}
                  title={action.instruction}
                >
                  {action.label}
                </button>
              ))}
              <button
                type="button"
                className="po-guide-action is-apply"
                onClick={applyOptimizedPrompt}
                disabled={!hasPrompt || !optimizedDraft || session.appliedAt}
              >
                ⑧ 应用结果
              </button>
            </div>
          </div>

          <div className="po-chat-messages">
            {!activeMessages.length && (
              <div className="po-chat-empty">
                <Sparkles size={20} />
                <p>{hasPrompt
                  ? "向导演描述你的优化要求（例如：情绪更克制、运镜更稳、补足环境声），导演会按所选 Skill 返回完整优化版 Prompt。"
                  : "当前为自由对话：可直接与导演就任意话题交流，导演会按所选 Skill 的方法回答；先生成 Prompt 组后，也能切换为针对性优化。"}</p>
                {!relayReady && <b className="po-relay-warning">中转站未配置，请先在「设置 → 中转站」中启用 LLM。</b>}
              </div>
            )}
            {activeMessages.map((message, index) => (
              <div key={index} className={`po-message ${message.role === "user" ? "is-user" : "is-assistant"}`}>
                <div className="po-message-avatar">
                  {message.role === "user" ? <UserRound size={14} /> : <Bot size={14} />}
                </div>
                <div className="po-message-body">
                  <div className="po-message-bubble">
                    {Array.isArray(message.images) && message.images.length > 0 && (
                      <div className="po-message-images">
                        {message.images.map((src, imgIndex) => (
                          <img key={imgIndex} src={src} alt="优化参考图" loading="lazy" />
                        ))}
                      </div>
                    )}
                    {message.content ? renderMessageText(message.content) : null}
                  </div>
                  <button
                    type="button"
                    className="po-message-copy"
                    onClick={() => copyMessageText(message.content)}
                    title="复制这条消息"
                  >
                    <Copy size={11} />
                    复制
                  </button>
                </div>
              </div>
            ))}
            {sending && (
              <div className="po-message is-assistant">
                <div className="po-message-avatar"><Bot size={14} /></div>
                {isFreeChat && streamText ? (
                  <div className="po-message-bubble">{streamText}</div>
                ) : (
                  <div className="po-message-bubble is-typing">
                    <Loader2 size={14} className="spin" /> 导演正在思考… {thinkingSeconds} 秒
                  </div>
                )}
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {error && <p className="po-chat-error">{error}</p>}

          {hasPrompt ? (
            <div className="po-apply-row">
              <button
                type="button"
                className="primary-button"
                onClick={applyOptimizedPrompt}
                disabled={!optimizedDraft || session.appliedAt}
                title={optimizedDraft ? "把最近一次优化结果写回该 Prompt 组" : "对话产生 ```prompt 代码块后可应用"}
              >
                {session.appliedAt ? <Check size={15} /> : <Wand2 size={15} />}
                {session.appliedAt ? "优化已应用" : "应用优化结果"}
              </button>
              {optimizedDraft && !session.appliedAt && (
                <button type="button" className="ghost-button" onClick={() => onCopyPrompt?.(optimizedDraft)}>
                  <Copy size={14} />复制优化版
                </button>
              )}
              <span className="po-apply-hint">
                {optimizedDraft
                  ? "检测到可应用的优化版 Prompt"
                  : "对话中还没有完整优化版（```prompt 代码块）"}
              </span>
            </div>
          ) : (
            <div className="po-apply-hint po-free-chat-hint">自由对话模式下不直接应用；生成 Prompt 组后可回到对应组应用优化结果。</div>
          )}

          <div className="po-skill-bar">
            <OptimizeSkillPicker
              skills={skills}
              activeId={selectedSkill.id}
              onSelect={handleSelectSkill}
              onImportFiles={handleImportFiles}
              onDeleteSkill={handleDeleteSkill}
              disabled={sending}
            />
            <span className="po-skill-bar-hint">{isSeedance ? "内置完整模式" : isBuiltin ? "内置 Skill" : "自定义 Skill"}</span>
          </div>

          <div className="po-chat-input">
            {attachments.length > 0 && (
              <div className="po-attach-strip">
                {attachments.map((item) => (
                  <div key={item.id} className="po-attach-thumb" title={item.name}>
                    <img src={item.dataUrl} alt={item.name} />
                    <button
                      type="button"
                      className="po-attach-remove"
                      onClick={() => removeAttachment(item.id)}
                      title="移除图片"
                    >
                      <X size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="po-chat-input-row">
              <button
                type="button"
                className="po-attach-btn"
                onClick={openImagePicker}
                disabled={sending || processingImages || attachments.length >= 9}
                title="添加参考图片（单张≤5MB，单条最多 9 张）"
              >
                {processingImages ? <Loader2 size={16} className="spin" /> : <ImagePlus size={16} />}
              </button>
              <textarea
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                    event.preventDefault();
                    event.stopPropagation();
                    sendMessage();
                  }
                }}
                placeholder={
                  activeMessages.length
                    ? "继续提出优化要求，可附带参考图…（Ctrl+Enter 发送）"
                    : "例如：情绪再克制一点，把第 2 镜换成缓推，环境声更具体；可附带参考图…（Ctrl+Enter 发送）"
                }
                rows={3}
                disabled={sending}
              />
              {sending ? (
                <button
                  type="button"
                  className="hero-action is-stop"
                  onClick={handleStopSending}
                  title="终止本次对话生成"
                >
                  <CircleStop size={16} />
                  终止发送
                </button>
              ) : (
                <button
                  type="button"
                  className="hero-action"
                  onClick={(event) => { event.preventDefault(); event.stopPropagation(); sendMessage(); }}
                  disabled={processingImages || (!input.trim() && !attachments.length)}
                >
                  <Send size={16} />
                  发送给导演
                </button>
              )}
            </div>
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(event) => handleImageFiles(event.target.files)}
            />
          </div>
        </div>

        {(hasPrompt || freeChat) && (
          <div className="po-current-prompt">
            {hasPrompt ? (
              <>
                <div className="po-current-prompt-header">
                  <span>当前 Prompt · 镜头 {selectedPrompt?.shot}</span>
                  <button type="button" className="icon-button-sm" onClick={() => onCopyPrompt?.(selectedPrompt?.text || "")} title="复制当前 Prompt">
                    <Copy size={14} />
                  </button>
                </div>
                <pre className="po-current-prompt-text">{selectedPrompt?.text}</pre>
              </>
            ) : (
              <div className="po-current-prompt-empty">当前为自由对话，没有待应用的当前 Prompt；生成 Prompt 组后可在此查看与复制。</div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

export default PromptOptimizeView;
