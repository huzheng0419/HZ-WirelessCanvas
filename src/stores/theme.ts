import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import * as api from '../services/api';
import {
  BUILT_IN_THEME_TEMPLATES,
  NEUMORPHISM_TEMPLATE_ID,
  resolveThemeTemplate,
} from '../theme/defaultTemplates';
import type { LegacyThemeStyle, ThemeMode, ThemeTemplate } from '../theme/types';

export type CanvasTheme = ThemeMode;
export type ThemeStyle = LegacyThemeStyle;

interface ThemeState {
  theme: CanvasTheme;
  style: ThemeStyle;
  templateId: string;
  customTemplates: ThemeTemplate[];
  templatesLoaded: boolean;
  templatesPath: string;
  templatesError: string | null;
  toggleTheme: () => void;
  setTheme: (theme: CanvasTheme) => void;
  toggleStyle: () => void;
  setStyle: (style: ThemeStyle) => void;
  setTemplate: (templateId: string, mode?: CanvasTheme) => void;
  loadCustomTemplates: () => Promise<void>;
  importTemplate: (template: ThemeTemplate) => Promise<ThemeTemplate>;
  saveCustomTemplate: (template: ThemeTemplate) => Promise<ThemeTemplate>;
  deleteCustomTemplate: (templateId: string) => Promise<void>;
}

/**
 * 主题状态管理。
 * - theme: dark | light 明暗模式
 * - style: tech 兼容风格（现为唯一的基础风格）
 * - templateId: 当前模板 ID，新主题体系的主入口（仅 科技风 / RH 风格）
 */
export const useThemeStore = create<ThemeState>()(
  persist(
    (set, get) => ({
      theme: 'dark',
      style: 'tech',
      templateId: NEUMORPHISM_TEMPLATE_ID,
      customTemplates: [],
      templatesLoaded: false,
      templatesPath: '',
      templatesError: null,
      toggleTheme: () => set((state) => ({ theme: state.theme === 'dark' ? 'light' : 'dark' })),
      setTheme: (theme) => set({ theme }),
      toggleStyle: () =>
        set((state) => {
          const current = resolveThemeTemplate(state.templateId, get().customTemplates);
          const builtInIds = BUILT_IN_THEME_TEMPLATES.map((t) => t.id);
          const currentIdx = Math.max(0, builtInIds.indexOf(current.id));
          const nextIdx = (currentIdx + 1) % builtInIds.length;
          const nextId = builtInIds[nextIdx] || NEUMORPHISM_TEMPLATE_ID;
          const tpl = resolveThemeTemplate(nextId, get().customTemplates);
          return {
            templateId: tpl.id,
            style: tpl.legacyStyle,
          };
        }),
      setStyle: () => {
        const tpl = resolveThemeTemplate(NEUMORPHISM_TEMPLATE_ID, get().customTemplates);
        set({ templateId: tpl.id, style: tpl.legacyStyle });
      },
      setTemplate: (templateId, mode) => {
        const tpl = resolveThemeTemplate(templateId, get().customTemplates);
        set({ templateId: tpl.id, style: tpl.legacyStyle, ...(mode ? { theme: mode } : {}) });
      },
      async loadCustomTemplates() {
        const res = await api.getThemeTemplates();
        if (!res.success) {
          set({ templatesLoaded: true, templatesError: res.error || '加载主题模板失败' });
          return;
        }
        const customTemplates = (res.data.templates || []).map((tpl) => ({ ...tpl, builtIn: false }));
        const current = resolveThemeTemplate(get().templateId, customTemplates);
        set({
          customTemplates,
          templatesLoaded: true,
          templatesPath: res.data.path || '',
          templatesError: null,
          templateId: current.id,
          style: current.legacyStyle,
        });
      },
      async importTemplate(template) {
        const res = await api.importThemeTemplate({ ...template, builtIn: false });
        if (!res.success) throw new Error(res.error || '导入主题失败');
        const saved = { ...res.data, builtIn: false };
        set((state) => ({
          customTemplates: [...state.customTemplates.filter((tpl) => tpl.id !== saved.id), saved],
          templateId: saved.id,
          style: saved.legacyStyle,
        }));
        return saved;
      },
      async saveCustomTemplate(template) {
        const res = await api.saveThemeTemplate({ ...template, builtIn: false });
        if (!res.success) throw new Error(res.error || '保存主题失败');
        const saved = { ...res.data, builtIn: false };
        set((state) => ({
          customTemplates: [...state.customTemplates.filter((tpl) => tpl.id !== saved.id), saved],
          templateId: saved.id,
          style: saved.legacyStyle,
        }));
        return saved;
      },
      async deleteCustomTemplate(templateId) {
        if (BUILT_IN_THEME_TEMPLATES.some((tpl) => tpl.id === templateId)) return;
        const res = await api.deleteThemeTemplate(templateId);
        if (!res.success) throw new Error(res.error || '删除主题失败');
        set((state) => {
          const customTemplates = state.customTemplates.filter((tpl) => tpl.id !== templateId);
          const currentDeleted = state.templateId === templateId;
          const fallback = resolveThemeTemplate(NEUMORPHISM_TEMPLATE_ID, customTemplates);
          return {
            customTemplates,
            ...(currentDeleted ? { templateId: fallback.id, style: fallback.legacyStyle, theme: 'dark' as CanvasTheme } : {}),
          };
        });
      },
    }),
    {
      name: 't8-canvas-theme',
      partialize: (state) => ({
        theme: state.theme,
        style: state.style,
        templateId: state.templateId,
      }),
      merge: (persisted, current) => {
        const p = (persisted || {}) as Partial<ThemeState>;
        const supportedIds = BUILT_IN_THEME_TEMPLATES.map((t) => t.id);
        const candidate = p.templateId || NEUMORPHISM_TEMPLATE_ID;
        const templateId = supportedIds.includes(candidate) ? candidate : NEUMORPHISM_TEMPLATE_ID;
        const tpl = BUILT_IN_THEME_TEMPLATES.find((item) => item.id === templateId);
        return {
          ...current,
          ...p,
          templateId,
          style: tpl?.legacyStyle || 'tech',
          theme: p.theme || 'dark',
        };
      },
    }
  ),
);
