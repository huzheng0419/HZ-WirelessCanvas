import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Sparkles, Trash2, Upload } from "lucide-react";
import { isBuiltinSkill } from "../services/optimizeSkillService";

const ACCEPT = ".md,.txt,.json,.skill,.markdown,.zip";

/**
 * Prompt 优化卡片的 Skill 选择器（放在对话框输入区上方）。
 * 纯 JSX + styles.css 自有样式，不引入外部 UI 库；兼容导演台 Shadow DOM 的外部点击判定。
 */
export function OptimizeSkillPicker({ skills = [], activeId, onSelect, onImportFiles, onDeleteSkill, disabled = false }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const fileInputRef = useRef(null);
  const activeSkill = skills.find((item) => item.id === activeId) || skills[0] || null;
  const builtinSkills = skills.filter((item) => isBuiltinSkill(item));
  const customSkills = skills.filter((item) => !isBuiltinSkill(item));

  useEffect(() => {
    if (!open) return undefined;
    const handlePointerDown = (event) => {
      // Shadow DOM 下 event.target 会被重定向，必须用 composedPath 判断点击是否在组件内
      const path = typeof event.composedPath === "function" ? event.composedPath() : [];
      if (rootRef.current && !path.includes(rootRef.current)) setOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown, true);
    return () => document.removeEventListener("mousedown", handlePointerDown, true);
  }, [open]);

  const triggerFilePicker = () => {
    setOpen(false);
    fileInputRef.current?.click();
  };

  const handleFileChange = (event) => {
    const files = event.target.files;
    if (files && files.length && onImportFiles) onImportFiles(files);
    event.target.value = "";
  };

  const renderItem = (skill) => {
    const isActive = skill.id === activeId;
    const refsCount = Array.isArray(skill.references) ? skill.references.length : 0;
    return (
      <div
        key={skill.id}
        className={`skill-menu-item${isActive ? " is-active" : ""}`}
        role="button"
        tabIndex={0}
        onClick={() => { onSelect?.(skill); setOpen(false); }}
        onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { onSelect?.(skill); setOpen(false); } }}
        title={skill.description || skill.name}
      >
        <span className="skill-menu-check">{isActive ? <Check size={13} /> : null}</span>
        <span className="skill-menu-text">
          <span className="skill-menu-name">
            {skill.name}
            {refsCount ? <span className="skill-menu-badge">{refsCount} 参考</span> : null}
          </span>
          {skill.description ? <span className="skill-menu-desc">{skill.description}</span> : null}
        </span>
        {!isBuiltinSkill(skill) && onDeleteSkill ? (
          <button
            type="button"
            className="skill-menu-delete"
            title="删除该自定义 Skill"
            onClick={(event) => { event.stopPropagation(); onDeleteSkill(skill); }}
          >
            <Trash2 size={13} />
          </button>
        ) : null}
      </div>
    );
  };

  return (
    <div className="skill-picker" ref={rootRef}>
      <button
        type="button"
        className="skill-picker-trigger"
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
        title="选择用于优化 Prompt 的 Skill"
      >
        <Sparkles size={13} className="skill-picker-icon" />
        <span className="skill-picker-label">{activeSkill ? activeSkill.name : "选择 Skill"}</span>
        <ChevronDown size={13} className={`skill-picker-chevron${open ? " is-open" : ""}`} />
      </button>

      {open ? (
        <div className="skill-menu">
          {builtinSkills.length ? (
            <div className="skill-menu-group">
              <div className="skill-menu-group-title">内置 Skill</div>
              {builtinSkills.map(renderItem)}
            </div>
          ) : null}

          <div className="skill-menu-group">
            <div className="skill-menu-group-title">我的 Skill{customSkills.length ? `（${customSkills.length}）` : ""}</div>
            {customSkills.length ? customSkills.map(renderItem) : (
              <div className="skill-menu-empty">尚未导入自定义 Skill</div>
            )}
          </div>

          <div className="skill-menu-footer">
            <button type="button" className="skill-menu-import" onClick={triggerFilePicker}>
              <Upload size={13} />
              导入 Skill（.md / .txt / .json / .zip）
            </button>
          </div>
        </div>
      ) : null}

      <input
        ref={fileInputRef}
        type="file"
        accept={ACCEPT}
        multiple
        hidden
        onChange={handleFileChange}
      />
    </div>
  );
}

export default OptimizeSkillPicker;
