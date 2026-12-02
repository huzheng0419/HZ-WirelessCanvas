import { create } from 'zustand';
import type { CanvasListItem } from '../types/canvas';
import * as api from '../services/api';
import {
  readActiveCanvasId,
  readCanvasIdFromUrl,
  resolveActiveCanvasId,
  writeActiveCanvasId,
} from '../utils/activeCanvasStorage';

interface CanvasStoreState {
  canvases: CanvasListItem[];
  activeId: string | null;
  loading: boolean;
  error: string | null;

  loadCanvases: () => Promise<void>;
  createCanvas: (name?: string) => Promise<CanvasListItem | null>;
  deleteCanvas: (id: string) => Promise<void>;
  renameCanvas: (id: string, name: string) => Promise<void>;
  setActive: (id: string) => void;
}

export const useCanvasStore = create<CanvasStoreState>((set, get) => ({
  canvases: [],
  activeId: null,
  loading: false,
  error: null,

  async loadCanvases() {
    if (get().loading) return;
    set({ loading: true, error: null });
    try {
      const list = await api.listCanvases();
      const sorted = [...list].sort((a, b) => b.updatedAt - a.updatedAt);
      if (sorted.length === 0) {
        const item = await api.createCanvas('画布1');
        writeActiveCanvasId(item.id);
        set({
          canvases: [item],
          loading: false,
          activeId: item.id,
        });
        return;
      }
      const activeId = resolveActiveCanvasId(sorted, get().activeId, readActiveCanvasId(), readCanvasIdFromUrl());
      writeActiveCanvasId(activeId);
      set({
        canvases: sorted,
        loading: false,
        activeId,
      });
    } catch (e: any) {
      set({ loading: false, error: e?.message || '加载画布列表失败' });
    }
  },

  async createCanvas(name) {
    try {
      const item = await api.createCanvas(name);
      writeActiveCanvasId(item.id);
      set((s) => ({ canvases: [item, ...s.canvases], activeId: item.id }));
      return item;
    } catch (e: any) {
      set({ error: e?.message || '创建画布失败' });
      return null;
    }
  },

  async deleteCanvas(id) {
    try {
      await api.deleteCanvas(id);
      set((s) => {
        const list = s.canvases.filter((x) => x.id !== id);
        const activeId = s.activeId === id ? list[0]?.id || null : s.activeId;
        writeActiveCanvasId(activeId);
        return { canvases: list, activeId };
      });
    } catch (e: any) {
      set({ error: e?.message || '删除失败' });
    }
  },

  async renameCanvas(id, name) {
    try {
      const updated = await api.renameCanvas(id, name);
      set((s) => ({
        canvases: s.canvases.map((x) => (x.id === id ? updated : x)),
      }));
    } catch (e: any) {
      set({ error: e?.message || '重命名失败' });
    }
  },

  setActive(id) {
    writeActiveCanvasId(id);
    set({ activeId: id });
  },
}));
