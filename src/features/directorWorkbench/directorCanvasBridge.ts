import { saveDirectorProject, updateDirectorCanvasRun } from '../../services/api';

export const DIRECTOR_PROJECT_STORAGE_KEY = 'ai-director-project-v2';

export type DirectorCanvasRun = {
  projectId: string;
  shotId: string;
  shotCode: string;
  canvasId: string;
  canvasName: string;
  status: 'preparing' | 'ready' | 'error';
  initialized: boolean;
  error?: string | null;
  createdAt: string;
  updatedAt: string;
};

type StoredDirectorProject = {
  id?: string;
  canvasRuns?: Record<string, DirectorCanvasRun>;
  [key: string]: unknown;
};

export function readDirectorCanvasRun(projectId: string, shotId: string) {
  try {
    const raw = localStorage.getItem(DIRECTOR_PROJECT_STORAGE_KEY);
    if (!raw) return null;
    const project = JSON.parse(raw) as StoredDirectorProject;
    if (project.id !== projectId) return null;
    return project.canvasRuns?.[shotId] || null;
  } catch {
    return null;
  }
}

export function writeDirectorCanvasRun(run: DirectorCanvasRun) {
  try {
    const raw = localStorage.getItem(DIRECTOR_PROJECT_STORAGE_KEY);
    if (!raw) return;
    const project = JSON.parse(raw) as StoredDirectorProject;
    if (project.id !== run.projectId) return;
    project.canvasRuns = {
      ...(project.canvasRuns || {}),
      [run.shotId]: run,
    };
    localStorage.setItem(DIRECTOR_PROJECT_STORAGE_KEY, JSON.stringify(project));
    // 画布映射是正式项目的一部分；本地缓存用于同步过程中的立即读取与离线兜底。
    // 首次迁移还未完成时，PATCH 可能先于项目记录到达。此时回退为整份
    // 项目保存，保证刚导入画布的映射不会丢失。
    void updateDirectorCanvasRun(run.projectId, run.shotId, run).catch(() =>
      saveDirectorProject(run.projectId, project).catch(() => {}),
    );
  } catch {
    // The canvas still works if browser storage is unavailable; the run simply
    // cannot be resumed automatically after a refresh.
  }
}

/**
 * 读取当前导演项目中最近一次使用的画布记录（按 updatedAt 倒序）。
 * 用于「进入画布」按钮：直接进入上一次画布，不新建画布。
 * @param projectId 导演项目 ID
 * @returns 最近的画布记录，或 null
 */
export function readLastDirectorCanvasRun(projectId: string): DirectorCanvasRun | null {
  try {
    const raw = localStorage.getItem(DIRECTOR_PROJECT_STORAGE_KEY);
    if (!raw) return null;
    const project = JSON.parse(raw) as StoredDirectorProject;
    if (project.id !== projectId) return null;
    const runs = Object.values(project.canvasRuns || {});
    if (!runs.length) return null;
    return runs.reduce((latest, current) => {
      if (!latest) return current;
      return new Date(current.updatedAt || 0) > new Date(latest.updatedAt || 0)
        ? current
        : latest;
    }, null as DirectorCanvasRun | null);
  } catch {
    return null;
  }
}
