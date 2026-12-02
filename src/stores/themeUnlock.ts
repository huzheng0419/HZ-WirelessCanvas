import { create } from 'zustand';
import * as api from '../services/api';
import { GATED_THEME_TEMPLATE_IDS, isGatedThemeTemplate } from '../theme/defaultTemplates';
import type { ThemeUnlockRecord } from '../services/api';

interface ThemeUnlockState {
  // 各门控主题的解锁记录(仅记录门控主题, 未加载到的不存在)
  unlocks: Record<string, ThemeUnlockRecord>;
  loaded: boolean;
  loadUnlockState: () => Promise<void>;
  reportUsage: (deltaSeconds: number) => Promise<void>;
  isUnlocked: (templateId: string) => boolean;
  isGated: (templateId: string) => boolean;
  remainingSeconds: (templateId: string) => number;
}

export const useThemeUnlockStore = create<ThemeUnlockState>((set, get) => ({
  unlocks: {},
  loaded: false,

  async loadUnlockState() {
    const res = await api.getThemeUnlockState();
    if (!res.success) {
      set({ loaded: true });
      return;
    }
    // 只保留门控主题 id
    const unlocks: Record<string, ThemeUnlockRecord> = {};
    for (const id of GATED_THEME_TEMPLATE_IDS) {
      const rec = res.data?.[id];
      if (rec) unlocks[id] = rec;
    }
    set({ unlocks, loaded: true });
  },

  // 汇报"应用前台"累计增量秒数, 累计到阈值后由后端标记永久解锁
  async reportUsage(deltaSeconds: number) {
    if (!deltaSeconds || deltaSeconds <= 0) return;
    for (const id of GATED_THEME_TEMPLATE_IDS) {
      const res = await api.reportThemeUnlockUsage(id, deltaSeconds);
      if (res.success && res.data) {
        set((state) => ({ unlocks: { ...state.unlocks, [id]: res.data! } }));
      }
    }
  },

  isUnlocked(templateId) {
    const rec = get().unlocks[templateId];
    return Boolean(rec?.unlocked);
  },

  isGated(templateId) {
    return isGatedThemeTemplate(templateId);
  },

  remainingSeconds(templateId) {
    const rec = get().unlocks[templateId];
    return rec?.unlocked ? 0 : (rec?.remainingSeconds ?? 0);
  },
}));
