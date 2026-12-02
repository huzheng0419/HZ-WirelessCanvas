import { useState, useRef, useEffect } from "react";
import {
  ChevronDown,
  Download,
  Film,
  Plus,
  Save,
  Check,
  Loader2,
  RefreshCw,
  X,
} from "lucide-react";

export function TopBar({
  project,
  projectList = [],
  projectListStatus,
  onCreateProject,
  onSwitchProject,
  onRefreshProjects,
  onExport,
  onUpdateTitle,
  onUtilityAction,
}) {
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(project.title || "");
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const inputRef = useRef(null);
  const newTitleRef = useRef(null);
  const switcherRef = useRef(null);

  useEffect(() => {
    setTitleDraft(project.title || "");
  }, [project.title]);

  // 点击项目名下拉外部自动关闭（兼容 Shadow DOM 的 composedPath 判定）。
  useEffect(() => {
    if (!switcherOpen) return undefined;
    const handlePointerDown = (event) => {
      const path = typeof event.composedPath === "function" ? event.composedPath() : [];
      if (switcherRef.current && !path.includes(switcherRef.current)) {
        setSwitcherOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown, true);
    return () => document.removeEventListener("mousedown", handlePointerDown, true);
  }, [switcherOpen]);

  useEffect(() => {
    if (editingTitle && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editingTitle]);

  useEffect(() => {
    if (createOpen && newTitleRef.current) {
      newTitleRef.current.focus();
    }
  }, [createOpen]);

  const savedLabel = project.savedAt
    ? `保存于 ${new Date(project.savedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`
    : "正在保存";

  function commitTitle() {
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== project.title) {
      onUpdateTitle(trimmed);
    } else {
      setTitleDraft(project.title || "");
    }
    setEditingTitle(false);
  }

  function handleKeyDown(e) {
    if (e.key === "Enter") commitTitle();
    if (e.key === "Escape") {
      setTitleDraft(project.title || "");
      setEditingTitle(false);
    }
  }

  async function createProject() {
    const title = newTitle.trim();
    if (!title) {
      setError("请先输入项目名");
      return;
    }
    setBusy("create");
    setError("");
    try {
      await onCreateProject?.(title);
      setNewTitle("");
      setCreateOpen(false);
      setSwitcherOpen(false);
      onUtilityAction?.("新项目已创建");
    } catch (createError) {
      setError(createError?.message || "新建项目失败");
    } finally {
      setBusy("");
    }
  }

  async function switchProject(projectId) {
    setBusy(projectId);
    setError("");
    try {
      await onSwitchProject?.(projectId);
      setSwitcherOpen(false);
      onUtilityAction?.("已切换导演项目");
    } catch (switchError) {
      setError(switchError?.message || "切换项目失败");
    } finally {
      setBusy("");
    }
  }

  return (
    <header className="top-bar">
      <div className="brand">
        <div className="brand-mark">
          <Film size={18} />
        </div>
        <span>AI Director</span>
      </div>

      <div className="project-switcher">
        <button className="ghost-button" type="button" onClick={() => setCreateOpen(true)} title="新建项目">
          <Plus size={16} />
          新建项目
        </button>

        <div className="project-title" ref={switcherRef}>
          {editingTitle ? (
            <div className="title-editor">
              <input
                ref={inputRef}
                aria-label="项目名称"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onKeyDown={handleKeyDown}
                onBlur={commitTitle}
                maxLength={60}
              />
              <button type="button" className="title-edit-btn" onClick={commitTitle} title="确认">
                <Check size={14} />
              </button>
              <button
                type="button"
                className="title-edit-btn"
                onClick={() => { setTitleDraft(project.title); setEditingTitle(false); }}
                title="取消"
              >
                <X size={14} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="title-display"
              onClick={() => setSwitcherOpen((open) => !open)}
              title="切换或编辑项目"
            >
              <span>{project.title || "未命名项目"}</span>
              <ChevronDown size={15} />
            </button>
          )}
          {switcherOpen && !editingTitle && (
            <div className="project-menu">
              <div className="project-menu-head">
                <span>导演项目</span>
                <button type="button" onClick={() => onRefreshProjects?.()} disabled={projectListStatus?.loading} title="刷新项目列表">
                  <RefreshCw size={13} className={projectListStatus?.loading ? "spin" : ""} />
                </button>
              </div>
              <button type="button" className="project-menu-edit" onClick={() => { setSwitcherOpen(false); setEditingTitle(true); }}>
                编辑当前项目名
              </button>
              <div className="project-list">
                {projectList.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={item.id === project.id ? "is-current" : ""}
                    disabled={busy === item.id}
                    onClick={() => switchProject(item.id)}
                  >
                    <span>{item.title || "未命名导演项目"}</span>
                    <small>{item.shotCount || 0} 个分镜 · {item.updatedAt ? new Date(item.updatedAt).toLocaleString("zh-CN") : "未保存"}</small>
                    {busy === item.id && <Loader2 size={13} className="spin" />}
                  </button>
                ))}
                {!projectList.length && <p>暂无其它项目</p>}
              </div>
              {projectListStatus?.error && <div className="project-menu-error">{projectListStatus.error}</div>}
              {error && <div className="project-menu-error">{error}</div>}
            </div>
          )}
        </div>

        <span className="save-state">
          <Save size={14} />
          {savedLabel}
        </span>
      </div>

      <div className="top-actions">
        <div className="status-chip">
          <span className={`live-dot ${project.status === "active" ? "is-live" : ""}`} />
          项目状态：{project.status === "active" ? "进行中" : "草稿"}
        </div>
        <button className="primary-button" type="button" onClick={onExport}>
          <Download size={16} />
          导出项目
        </button>
      </div>
      {createOpen && (
        <div className="project-create-modal" role="dialog" aria-modal="true" aria-label="新建导演项目">
          <div className="project-create-card">
            <div className="project-create-head">
              <h2>新建导演项目</h2>
              <button type="button" onClick={() => setCreateOpen(false)} title="关闭"><X size={16} /></button>
            </div>
            <label>
              <span>项目名 *</span>
              <input
                ref={newTitleRef}
                value={newTitle}
                onChange={(event) => setNewTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void createProject();
                  if (event.key === "Escape") setCreateOpen(false);
                }}
                placeholder="例如：雨巷重逢"
                maxLength={60}
              />
            </label>
            {error && <div className="project-menu-error">{error}</div>}
            <div className="project-create-actions">
              <button className="ghost-button" type="button" onClick={() => setCreateOpen(false)}>取消</button>
              <button className="primary-button" type="button" disabled={busy === "create"} onClick={createProject}>
                {busy === "create" ? <Loader2 size={15} className="spin" /> : <Plus size={15} />}
                创建项目
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
