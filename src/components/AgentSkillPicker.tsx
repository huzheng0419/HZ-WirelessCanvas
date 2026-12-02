import { useRef, useState, type ChangeEvent } from 'react';
import { BookOpen, ChevronDown, FileUp, FolderOpen, Settings2, Trash2 } from 'lucide-react';
import type { useAgentSkillLibrary } from '../hooks/useAgentSkillLibrary';
import { readAgentSkillImport } from '../skills/agentSkillImport';
import { AGENT_SKILLS, type AgentSkillId } from '../skills/agentSkills';
import type { CustomAgentSkillId } from '../skills/customAgentSkills';

type Props = {
  selected: AgentSkillId;
  description?: string;
  disabled: boolean;
  library: ReturnType<typeof useAgentSkillLibrary>;
  onSelect: (id: AgentSkillId) => void;
};

const buttonStyle = 't8-agent-panel__icon-button inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-xs hover:bg-white/10 disabled:opacity-40';

export default function AgentSkillPicker({ selected, description, disabled, library, onSelect }: Props) {
  const [open, setOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<CustomAgentSkillId | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const locked = disabled || working || library.loading;

  const perform = async (action: () => Promise<void>) => {
    setWorking(true);
    setStatus('');
    setError('');
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '技能管理操作失败。');
    } finally {
      setWorking(false);
    }
  };

  const importFiles = (event: ChangeEvent<HTMLInputElement>, selection: 'file' | 'folder') => {
    const files = Array.from(event.currentTarget.files || []);
    event.currentTarget.value = '';
    if (!files.length || locked) return;
    setPendingDelete(null);
    void perform(async () => {
      const saved = await library.importSkill(await readAgentSkillImport(files, selection));
      onSelect(saved.id);
      setStatus(`已导入并启用「${saved.label}」。`);
    });
  };

  return (
    <>
      <div className="mb-2 flex items-center justify-between gap-2">
        <label htmlFor="t8-agent-skill" className="t8-agent-panel__muted flex shrink-0 items-center gap-1 text-xs text-zinc-400">
          <BookOpen size={13} />
          技能
        </label>
        <div className="flex min-w-0 items-center gap-1">
          <div className="relative min-w-0">
            <select
              id="t8-agent-skill"
              value={selected}
              disabled={disabled}
              onChange={(event) => onSelect(event.target.value as AgentSkillId)}
              className="t8-agent-panel__select w-full appearance-none truncate rounded-lg border border-white/10 bg-white/10 py-1 pl-2 pr-7 text-xs text-zinc-100 outline-none disabled:opacity-40"
              title="选择智能体技能"
            >
              <option value="none" className="t8-agent-panel__select-option bg-zinc-900">通用助手</option>
              {AGENT_SKILLS.map((item) => (
                <option key={item.id} value={item.id} className="t8-agent-panel__select-option bg-zinc-900">{item.label}</option>
              ))}
              {library.skills.length > 0 && (
                <optgroup label="自定义技能">
                  {library.skills.map((item) => (
                    <option key={item.id} value={item.id} className="t8-agent-panel__select-option bg-zinc-900">{item.label}</option>
                  ))}
                </optgroup>
              )}
            </select>
            <ChevronDown size={13} className="t8-agent-panel__muted pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400" />
          </div>
          <button
            type="button"
            className={buttonStyle}
            aria-label="管理技能"
            aria-expanded={open}
            aria-controls="t8-agent-skill-library"
            onClick={() => { setOpen(!open); setPendingDelete(null); }}
          >
            <Settings2 size={14} />管理
          </button>
        </div>
      </div>
      {description && (
        <div className="t8-agent-panel__muted mb-2 break-words rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-2 text-[11px] leading-relaxed text-zinc-400">
          {description}
        </div>
      )}
      {open && (
        <section id="t8-agent-skill-library" aria-label="自定义技能" className="t8-agent-panel__card mb-2 space-y-2 rounded-lg border border-white/10 p-2">
          <input ref={fileInput} type="file" accept=".md,.zip,.skill" hidden onChange={(event) => importFiles(event, 'file')} />
          <input ref={folderInput} type="file" {...{ webkitdirectory: '' }} hidden onChange={(event) => importFiles(event, 'folder')} />
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" className={buttonStyle} disabled={locked} onClick={() => fileInput.current?.click()}>
              <FileUp size={14} />导入文件或 ZIP
            </button>
            <button type="button" className={buttonStyle} disabled={locked} onClick={() => folderInput.current?.click()}>
              <FolderOpen size={14} />导入文件夹
            </button>
          </div>
          {library.loading && <p role="status" className="t8-agent-panel__muted text-xs">正在读取自定义技能…</p>}
          {working && <p role="status" className="t8-agent-panel__muted text-xs">正在处理…</p>}
          {status && <p role="status" className="t8-agent-panel__muted text-xs">{status}</p>}
          {error && <p role="alert" className="break-words text-xs text-amber-400">{error}</p>}
          {library.loadError && (
            <div className="flex items-center justify-between gap-2">
              <p role="alert" className="break-words text-xs text-amber-400">{library.loadError}</p>
              <button type="button" className={buttonStyle} onClick={library.reload}>重新读取</button>
            </div>
          )}
          {!library.skills.length && !library.loading && !library.loadError && (
            <p className="t8-agent-panel__muted text-xs">可导入 Markdown、含 SKILL.md 的文件夹或 ZIP 技能包。</p>
          )}
          {library.skills.map((skill) => (
            <div key={skill.id} className="flex items-center justify-between gap-2 border-t border-white/10 pt-1.5 text-xs">
              <div className="min-w-0">
                <div className="truncate" title={skill.label}>{skill.label}</div>
                <span className="t8-agent-panel__muted text-[11px]">{skill.fileCount} 个 Markdown 文件</span>
              </div>
              {pendingDelete === skill.id ? (
                <div className="flex shrink-0 items-center gap-1">
                  <button type="button" className={buttonStyle} disabled={working} onClick={() => setPendingDelete(null)}>取消</button>
                  <button
                    type="button"
                    className={`${buttonStyle} text-rose-400`}
                    disabled={locked}
                    aria-label={`确认删除技能 ${skill.label}`}
                    onClick={() => void perform(async () => {
                      await library.deleteSkill(skill.id);
                      setPendingDelete(null);
                      setStatus(`已删除「${skill.label}」。`);
                    })}
                  >确认删除</button>
                </div>
              ) : (
                <button type="button" className={buttonStyle} disabled={locked} aria-label={`删除技能 ${skill.label}`} onClick={() => setPendingDelete(skill.id)}>
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          ))}
        </section>
      )}
    </>
  );
}
