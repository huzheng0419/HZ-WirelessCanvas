import { create } from 'zustand';

/**
 * 全局生图模型选择 store（与画布拓展 API 平台联动）
 *
 * 用户在导演工作台左侧「AI 助手」tab 中选择生图平台和模型，
 * 资产卡片的 ImageGenerationControls 默认使用此全局选择，
 * 也支持逐卡片覆盖。
 *
 * localStorage 持久化，key: director-selected-image-model
 */

const STORAGE_KEY = "director-selected-image-model";

interface ImageModelState {
  selectedProviderId: string;
  selectedModel: string;
  setSelectedProvider: (providerId: string) => void;
  setSelectedModel: (model: string) => void;
  setSelection: (providerId: string, model: string) => void;
}

function loadFromStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        selectedProviderId: parsed.selectedProviderId || "",
        selectedModel: parsed.selectedModel || "",
      };
    }
  } catch {
    // ignore
  }
  return { selectedProviderId: "", selectedModel: "" };
}

const initial = loadFromStorage();

export const useImageModelStore = create<ImageModelState>((set, get) => ({
  selectedProviderId: initial.selectedProviderId,
  selectedModel: initial.selectedModel,

  setSelectedProvider(providerId: string) {
    set({ selectedProviderId: providerId, selectedModel: "" });
    persist(get());
  },

  setSelectedModel(model: string) {
    set({ selectedModel: model });
    persist(get());
  },

  setSelection(providerId: string, model: string) {
    set({ selectedProviderId: providerId, selectedModel: model });
    persist(get());
  },
}));

function persist(state: ImageModelState) {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        selectedProviderId: state.selectedProviderId,
        selectedModel: state.selectedModel,
      }),
    );
  } catch {
    // storage full or unavailable
  }
}

export function getSelectedImageModel() {
  return useImageModelStore.getState().selectedModel;
}

export function getSelectedImageProvider() {
  return useImageModelStore.getState().selectedProviderId;
}
