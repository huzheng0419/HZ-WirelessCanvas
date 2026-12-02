import { exportScenesToJSON, exportScenesToTXT, exportScenesToMarkdown, exportScenesToCSV, computeSceneStats } from "../src/features/directorWorkbench/app/services/sceneExportService.js";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const scenes = [
  {
    id: "scene-1",
    title: "第1场 废弃影院 内景 夜",
    location: "废弃影院",
    time: "夜",
    intExt: "int",
    beat: "林墨（紧张，呼吸不稳）说：（你到底把胶片藏在哪里？）苏遥（克制，气息平缓）说：（银幕背后。）",
    notes: "手持摄影，红色安全灯作为主光源",
  },
  {
    id: "scene-2",
    title: "第2场 放映厅 内景 夜",
    location: "放映厅",
    time: "夜",
    intExt: "int",
    beat: "放映机突然启动，尘埃在光束中翻涌。",
    notes: "",
  },
];

const json = exportScenesToJSON(scenes);
const parsed = JSON.parse(json);
assert(parsed.length === 2, "JSON 应包含 2 场");
assert(parsed[0].location === "废弃影院", "JSON 第一场地点错误");
assert(parsed[0].characters.includes("林墨"), "JSON 第一场人物应包含林墨");
console.log("✅ JSON 导出测试通过");

const txt = exportScenesToTXT(scenes);
assert(txt.includes("第 01 场"), "TXT 应包含第 01 场");
assert(txt.includes("地点：废弃影院"), "TXT 应包含地点");
assert(txt.includes("人物：林墨、苏遥"), "TXT 应包含人物");
console.log("✅ TXT 导出测试通过");

const md = exportScenesToMarkdown(scenes);
assert(md.includes("# 分场表"), "Markdown 应包含标题");
assert(md.includes("## 第 01 场"), "Markdown 应包含场次标题");
assert(md.includes("**地点**：废弃影院"), "Markdown 应包含地点");
assert(md.includes("**导演备注**：手持摄影"), "Markdown 应包含导演备注");
console.log("✅ Markdown 导出测试通过");

const csv = exportScenesToCSV(scenes);
assert(csv.includes("场次号,场景标题,内/外景,地点,时间,人物,正文,导演备注"), "CSV 应包含表头");
assert(csv.includes("废弃影院"), "CSV 应包含地点");
assert(csv.includes("手持摄影"), "CSV 应包含导演备注");
console.log("✅ CSV 导出测试通过");

const stats = computeSceneStats(scenes);
assert(stats.total === 2, "统计总场次错误");
assert(stats.intExtCounts.int === 2, "内景统计错误");
assert(stats.locationTop[0].name === "废弃影院", "地点统计错误");
assert(stats.timeTop[0].name === "夜", "时间统计错误");
assert(stats.characterTop.some((c) => c.name === "林墨"), "人物统计应包含林墨");
console.log("✅ 场次统计测试通过");

console.log("\n📄 全部导出与统计测试通过");
