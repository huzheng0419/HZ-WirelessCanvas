import { create } from 'zustand';

/**
 * 全局共享的 LLM 模型选择 store。
 *
 * 画布右侧 AI 助手（AgentPanel）和导演工作台（directorWorkbench）
 * 共用同一份模型选择：用户在 AI 助手中选择的模型会自动同步到导演台的所有 LLM 调用。
 *
 * 持久化到 localStorage，刷新后保持选择。
 */

const STORAGE_KEY = 'canvas-selected-llm-model';
const DEFAULT_MODEL = 'gpt-4.1';

function loadSelectedModel(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

interface LlmModelState {
  selectedModel: string;
  setSelectedModel: (model: string) => void;
}

export const useLlmModelStore = create<LlmModelState>((set) => ({
  selectedModel: loadSelectedModel(),
  setSelectedModel: (model: string) => {
    try {
      localStorage.setItem(STORAGE_KEY, model);
    } catch {
      // ignore storage errors
    }
    set({ selectedModel: model });
  },
}));

/** 非 hook 方式读取当前选中的模型（供 service 层使用） */
export function getSelectedLlmModel(): string {
  return useLlmModelStore.getState().selectedModel || DEFAULT_MODEL;
}

/** 非 hook 方式设置模型（供 service 层使用） */
export function setSelectedLlmModel(model: string): void {
  useLlmModelStore.getState().setSelectedModel(model);
}
