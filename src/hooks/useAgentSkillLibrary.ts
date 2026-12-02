import { useEffect, useRef, useState } from 'react';
import type { AgentSkillImport } from '../skills/agentSkillImport';
import { deleteCustomAgentSkill, listCustomAgentSkills, saveCustomAgentSkill, type CustomAgentSkill, type CustomAgentSkillId } from '../skills/customAgentSkills';

export function useAgentSkillLibrary(isOpen: boolean) {
  const [skills, setSkills] = useState<CustomAgentSkill[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [reloadCount, setReloadCount] = useState(0);
  const mutationVersion = useRef(0);

  useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    const version = mutationVersion.current;
    setLoading(true);
    setLoadError('');
    void listCustomAgentSkills(controller.signal).then((items) => {
      if (!controller.signal.aborted && version === mutationVersion.current) setSkills(items);
    }).catch((error) => {
      if (!controller.signal.aborted) setLoadError(error instanceof Error ? error.message : '读取自定义技能失败。');
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [isOpen, reloadCount]);

  const importSkill = async (skill: AgentSkillImport) => {
    const saved = await saveCustomAgentSkill(skill);
    mutationVersion.current += 1;
    setSkills((items) => [...items.filter((item) => item.id !== saved.id), saved]
      .sort((a, b) => a.label.localeCompare(b.label, 'zh-CN')));
    return saved;
  };

  const deleteSkill = async (id: CustomAgentSkillId) => {
    await deleteCustomAgentSkill(id);
    mutationVersion.current += 1;
    setSkills((items) => items.filter((item) => item.id !== id));
  };

  return { skills, loading, loadError, importSkill, deleteSkill, reload: () => setReloadCount((count) => count + 1) };
}
