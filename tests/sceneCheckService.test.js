// 场景一致性检查测试
// 运行：node tests/sceneCheckService.test.js

import { checkSceneConsistency, summarizeIssues } from "../src/features/directorWorkbench/app/services/sceneCheckService.js";

let passed = 0;
function assert(condition, message) {
  if (!condition) {
    console.error("❌ 失败:", message);
    process.exit(1);
  }
  passed++;
  console.log("✅", message);
}

const hasRule = (issues, ruleId) => issues.some((i) => i.ruleId === ruleId);

// ---------- 测试 1：完整健康的场次，无 error/warning ----------
{
  const scenes = [
    { id: "s1", title: "第1场 废弃影院 内景 夜", location: "废弃影院", time: "夜", intExt: "int", beat: "林墨（紧张）说：（你来了。）" },
    { id: "s2", title: "第2场 放映厅 内景 夜", location: "放映厅", time: "夜", intExt: "int", beat: "苏遥说：（胶片在银幕背后。）林墨点头。" },
  ];
  const issues = checkSceneConsistency(scenes);
  assert(!issues.some((i) => i.level === "error"), "健康剧本不应有 error");
  assert(!issues.some((i) => i.level === "warning"), "健康剧本不应有 warning");
}

// ---------- 测试 2：空正文 → error ----------
{
  const scenes = [{ id: "s1", title: "第1场 空场", location: "某地", time: "日", intExt: "int", beat: "" }];
  const issues = checkSceneConsistency(scenes);
  assert(hasRule(issues, "empty-beat"), "空正文应报 empty-beat error");
  assert(issues[0].level === "error", "error 应排在最前");
}

// ---------- 测试 3：缺地点/时间/内外景 → warning ----------
{
  const scenes = [{ id: "s1", title: "第1场", location: "", time: "", intExt: "", beat: "林墨说：（测试。）" }];
  const issues = checkSceneConsistency(scenes);
  assert(hasRule(issues, "no-location"), "缺地点应报 no-location");
  assert(hasRule(issues, "no-time"), "缺时间应报 no-time");
  assert(hasRule(issues, "no-intext"), "缺内外景应报 no-intext");
  assert(hasRule(issues, "character-first-no-location"), "角色首次出场无地点应报 character-first-no-location");
}

// ---------- 测试 4：近似地点名 → warning ----------
{
  const scenes = [
    { id: "s1", title: "第1场 废弃影院", location: "废弃影院", time: "夜", intExt: "int", beat: "林墨说：（到了。）" },
    { id: "s2", title: "第2场 废弃电影院", location: "废弃电影院", time: "夜", intExt: "int", beat: "林墨说：（还在这里。）" },
  ];
  const issues = checkSceneConsistency(scenes);
  assert(hasRule(issues, "similar-location"), "「废弃影院」与「废弃电影院」应报 similar-location");
}

// ---------- 测试 5：编辑距离 ≤1 的地点名 ----------
{
  const scenes = [
    { id: "s1", title: "第1场", location: "公司会议室", time: "日", intExt: "int", beat: "甲说：（开会。）" },
    { id: "s2", title: "第2场", location: "公司会议厅", time: "日", intExt: "int", beat: "甲说：（继续。）" },
  ];
  const issues = checkSceneConsistency(scenes);
  assert(hasRule(issues, "similar-location"), "「公司会议室」与「公司会议厅」应报 similar-location");
}

// ---------- 测试 6：日夜时间线反复 → info ----------
{
  const scenes = [
    { id: "s1", title: "第1场", location: "A", time: "日", intExt: "ext", beat: "甲说：（白天。）" },
    { id: "s2", title: "第2场", location: "B", time: "夜", intExt: "int", beat: "甲说：（夜里。）" },
    { id: "s3", title: "第3场", location: "C", time: "日", intExt: "ext", beat: "甲说：（又白天。）" },
  ];
  const issues = checkSceneConsistency(scenes);
  assert(hasRule(issues, "day-night-flip"), "日→夜→日 应报 day-night-flip info");
}

// ---------- 测试 7：黄昏过渡期不触发日夜反复 ----------
{
  const scenes = [
    { id: "s1", title: "第1场", location: "A", time: "日", intExt: "ext", beat: "甲说：（白天。）" },
    { id: "s2", title: "第2场", location: "B", time: "黄昏", intExt: "ext", beat: "甲说：（黄昏。）" },
    { id: "s3", title: "第3场", location: "C", time: "夜", intExt: "int", beat: "甲说：（夜晚。）" },
  ];
  const issues = checkSceneConsistency(scenes);
  assert(!hasRule(issues, "day-night-flip"), "日→黄昏→夜 是自然过渡，不应报 day-night-flip");
}

// ---------- 测试 8：拆分残留 + 单场角色 → info ----------
{
  const scenes = [
    { id: "s1", title: "第1场（上） 影院", location: "影院", time: "夜", intExt: "int", beat: "林墨说：（上段。）" },
    { id: "s2", title: "第1场（下） 影院", location: "影院", time: "夜", intExt: "int", beat: "路人甲说：（路过。）" },
  ];
  const issues = checkSceneConsistency(scenes);
  assert(hasRule(issues, "split-marker"), "（上）/（下）标题应报 split-marker");
  assert(hasRule(issues, "single-scene-character"), "只出现一场的角色应报 single-scene-character");
}

// ---------- 测试 9：排序 error > warning > info ----------
{
  const scenes = [
    { id: "s1", title: "第1场（上）", location: "", time: "", intExt: "", beat: "" },
  ];
  const issues = checkSceneConsistency(scenes);
  const summary = summarizeIssues(issues);
  assert(summary.error === 1 && summary.warning === 3 && summary.info === 1, `统计应为 1错3警1提示，实际 ${summary.error}/${summary.warning}/${summary.info}`);
  assert(issues[0].level === "error" && issues[issues.length - 1].level === "info", "排序应为 error 在前 info 在后");
}

console.log(`\n🎬 全部 ${passed} 项一致性检查测试通过`);
