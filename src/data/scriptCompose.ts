/**
 * 剧本 Copilot —— 前端编译调用层
 *
 * 分工：本文件只负责「把 UI 状态翻成结构化 payload」+「发请求拿 prompt_block」，
 * 不持有任何 prompt 措辞。措辞全在后端 `backend/src/prompts/scriptCopilot.js`。
 *
 * 这样做的原因：此前 `AgentPanel` 里的 `formatPresetContext()` 把设定拼成
 * 「【剧本设定】题材：…｜集数：20」一行中文塞进 user message，字段语义全靠模型猜，
 * 换模型/调 prompt 都无处下手。现在前端只传 key。
 */

import type { PresetSettingRow, ScriptPresetDraft } from './scriptPreset';
import type { AdaptDirection } from './scriptAdapt';
import type { DirectorAction, DirectorRole } from './scriptDirector';

export interface ComposePresetPayload {
  genre_key: string | null;
  fusion_genre_key: string | null;
  structure_key: string | null;
  episode_count: number;
  /** 稀疏表：空字段不进数组（与站点实测契约一致） */
  setting_list: PresetSettingRow[];
}

export interface ComposeAdaptPayload {
  direction_key: string;
  episode_count: number;
}

export interface ComposeDirectPayload {
  role_key: string;
  action_key: string;
}

export interface ScriptComposePayload {
  preset?: ComposePresetPayload;
  adapt?: ComposeAdaptPayload;
  direct?: ComposeDirectPayload;
}

export interface UnknownKey {
  bucket: 'genre' | 'structure' | 'field' | 'option' | 'adapt_direction' | 'director_role' | 'director_action' | string;
  key: string;
}

export interface ScriptComposeResult {
  success: boolean;
  agent_name: string;
  schema_version: number;
  modes: string[];
  summary: string;
  prompt_block: string;
  unknown_keys: UnknownKey[];
}

/** 设定器草稿 → 提交 payload（key 命名与站点实测契约对齐） */
export const buildPresetPayload = (draft: ScriptPresetDraft, settingList: PresetSettingRow[]): ComposePresetPayload => ({
  genre_key: draft.genreKey,
  fusion_genre_key: draft.fusionGenreKey,
  structure_key: draft.structureKey,
  episode_count: draft.episodeCount,
  setting_list: settingList,
});

/**
 * 叫后端编译。
 * 失败时返回 `{ ok:false, error }` 而不是抛异常——调用方需要决定怎么降级，
 * 编译层不替调用方做决定。
 */
export const requestScriptPrompt = async (
  payload: ScriptComposePayload
): Promise<{ ok: true; result: ScriptComposeResult } | { ok: false; error: string }> => {
  const hasAny = Boolean(payload.preset || payload.adapt || payload.direct);
  if (!hasAny) return { ok: false, error: '没有可编译的剧本设定' };
  try {
    const response = await fetch('/api/script/compose', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await response.json().catch(() => ({}))) as Partial<ScriptComposeResult> & { error?: string };
    if (!response.ok || data.success !== true) {
      return { ok: false, error: data.error || `HTTP ${response.status}` };
    }
    if (!data.prompt_block) return { ok: false, error: '后端返回了空 prompt_block' };
    return { ok: true, result: data as ScriptComposeResult };
  } catch (error: any) {
    return { ok: false, error: error?.message || String(error) };
  }
};

/** 便捷构造函数：把三个 chip 的当前状态收成一个 payload */
export const buildComposePayload = (parts: {
  preset?: ComposePresetPayload | null;
  adapt?: { direction: AdaptDirection; episodes: number } | null;
  direct?: { role: DirectorRole; action: DirectorAction } | null;
}): ScriptComposePayload => {
  const payload: ScriptComposePayload = {};
  if (parts.preset) payload.preset = parts.preset;
  if (parts.adapt) {
    payload.adapt = { direction_key: parts.adapt.direction.key, episode_count: parts.adapt.episodes };
  }
  if (parts.direct) {
    payload.direct = { role_key: parts.direct.role.key, action_key: parts.direct.action.key };
  }
  return payload;
};
