/**
 * 场景一致性检查（纯前端规则引擎，不依赖 LLM）
 *
 * 基于拆解后的结构化场次数据，检查剧本连贯性问题。
 * 三级严重度：
 * - error：必须处理（如正文为空）
 * - warning：大概率需要处理（如缺地点、命名不统一）
 * - info：提醒确认（如时间线反复、拆分残留）
 *
 * 返回：Array<{ level, ruleId, sceneId|null, sceneNo, message }>
 * 排序：error > warning > info，同级按场号升序。
 */

import { extractCharacters } from "./sceneExportService.js";

/** 编辑距离（DP），用于近似地点名检测 */
function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const curr = [i];
    for (let j = 1; j <= n; j++) {
      curr[j] = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev = curr;
  }
  return prev[n];
}

const DAY_PATTERN = /(日|白天|清晨|早晨|黎明|拂晓|晌午|午后|白昼|DAY|MORNING|NOON|DAWN|AFTERNOON)/i;
// 黄昏/傍晚属过渡时段，不参与日夜反复判定，降低误报
const NIGHT_PATTERN = /(夜|晚上|午夜|凌晨|NIGHT)/i;

export function checkSceneConsistency(scenes = []) {
  const issues = [];
  const push = (level, ruleId, sceneId, sceneNo, message) => {
    issues.push({ level, ruleId, sceneId, sceneNo, message });
  };

  // ---------- 单场规则 ----------
  scenes.forEach((scene, index) => {
    const no = index + 1;
    const beat = (scene.beat || "").trim();
    const title = (scene.title || "").trim();

    if (!beat || beat === title) {
      push("error", "empty-beat", scene.id, no, `场 ${no}：正文为空`);
    }
    if (!scene.location) {
      push("warning", "no-location", scene.id, no, `场 ${no}：未指定地点`);
    }
    if (!scene.time) {
      push("warning", "no-time", scene.id, no, `场 ${no}：未指定时间`);
    }
    if (!scene.intExt) {
      push("warning", "no-intext", scene.id, no, `场 ${no}：未识别内/外景`);
    }
    if (/[（(](上|下)[）)]/.test(title)) {
      push("info", "split-marker", scene.id, no, `场 ${no}：标题含「（上）/（下）」拆分标记，确认拆分位置是否合理`);
    }
  });

  // ---------- 近似地点名（命名不统一） ----------
  const locations = [...new Set(scenes.map((s) => s.location).filter(Boolean))];
  const reportedPairs = new Set();
  for (let i = 0; i < locations.length; i++) {
    for (let j = i + 1; j < locations.length; j++) {
      const a = locations[i];
      const b = locations[j];
      const pairKey = `${a}|${b}`;
      if (reportedPairs.has(pairKey)) continue;
      const contained = a.length >= 2 && b.length >= 2 && (a.includes(b) || b.includes(a));
      const near = a.length >= 3 && b.length >= 3 && levenshtein(a, b) <= 1;
      if (contained || near) {
        reportedPairs.add(pairKey);
        const sceneIndex = scenes.findIndex((s) => s.location === b);
        push(
          "warning",
          "similar-location",
          scenes[sceneIndex]?.id || null,
          sceneIndex + 1,
          `地点命名疑似不统一：「${a}」与「${b}」，建议合并为同一名称`,
        );
      }
    }
  }

  // ---------- 角色规则 ----------
  const firstAppearance = new Map(); // name -> scene index
  const appearanceCount = new Map();
  scenes.forEach((scene, index) => {
    for (const name of extractCharacters(scene.beat || scene.rawText || "")) {
      if (!firstAppearance.has(name)) firstAppearance.set(name, index);
      appearanceCount.set(name, (appearanceCount.get(name) || 0) + 1);
    }
  });

  for (const [name, sceneIndex] of firstAppearance) {
    const scene = scenes[sceneIndex];
    if (scene && !scene.location) {
      push(
        "warning",
        "character-first-no-location",
        scene.id,
        sceneIndex + 1,
        `角色「${name}」首次出场（场 ${sceneIndex + 1}）未交代地点`,
      );
    }
  }
  if (firstAppearance.size > 1) {
    for (const [name, count] of appearanceCount) {
      if (count === 1) {
        const sceneIndex = firstAppearance.get(name);
        push(
          "info",
          "single-scene-character",
          scenes[sceneIndex]?.id || null,
          sceneIndex + 1,
          `角色「${name}」仅在场 ${sceneIndex + 1} 出现，确认是否为过场角色`,
        );
      }
    }
  }

  // ---------- 日夜时间线反复（相邻三场内反转） ----------
  for (let i = 0; i + 2 < scenes.length; i++) {
    const t0 = scenes[i].time || "";
    const t1 = scenes[i + 1].time || "";
    const t2 = scenes[i + 2].time || "";
    const flip =
      (DAY_PATTERN.test(t0) && NIGHT_PATTERN.test(t1) && DAY_PATTERN.test(t2))
      || (NIGHT_PATTERN.test(t0) && DAY_PATTERN.test(t1) && NIGHT_PATTERN.test(t2));
    if (flip) {
      push(
        "info",
        "day-night-flip",
        scenes[i + 1].id,
        i + 2,
        `场 ${i + 1}–${i + 3}：日夜时间线反复（${t0} → ${t1} → ${t2}），如非插叙请确认`,
      );
    }
  }

  const rank = { error: 0, warning: 1, info: 2 };
  return issues.sort((x, y) => rank[x.level] - rank[y.level] || x.sceneNo - y.sceneNo);
}

/** 按级别统计数量 */
export function summarizeIssues(issues = []) {
  return {
    error: issues.filter((i) => i.level === "error").length,
    warning: issues.filter((i) => i.level === "warning").length,
    info: issues.filter((i) => i.level === "info").length,
    total: issues.length,
  };
}
