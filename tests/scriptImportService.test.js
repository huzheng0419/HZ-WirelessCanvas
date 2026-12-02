import { parseScriptText } from "../src/features/directorWorkbench/app/services/scriptImportService.js";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

// 测试 1：中文场次号 + 地点 + 内景 + 时间
const sample1 = `第1场 废弃影院 内景 夜

林墨（紧张，呼吸不稳）说：（你到底把胶片藏在哪里？）
苏遥（克制，气息平缓）说：（银幕背后。）
林墨穿过积水的走廊，红色安全灯在墙面闪烁。

第2场 放映厅 内景 夜

苏遥停在旧银幕前，缓慢抬眼。
林墨（压低声音）说：（我们只剩十五秒。）
放映机突然启动，尘埃在光束中翻涌。`;

const scenes1 = parseScriptText(sample1, { source: "test" });
assert(scenes1.length === 2, "sample1 应拆出 2 场，实际 " + scenes1.length);
assert(scenes1[0].location === "废弃影院", "sample1[0] 地点错误: " + scenes1[0].location);
assert(scenes1[0].time === "夜", "sample1[0] 时间错误: " + scenes1[0].time);
assert(scenes1[0].intExt === "int", "sample1[0] 内外景错误: " + scenes1[0].intExt);
assert(scenes1[1].location === "放映厅", "sample1[1] 地点错误: " + scenes1[1].location);
console.log("✅ 测试 1 通过：中文场次号格式");

// 测试 2：标准英文剧本格式
const sample2 = `EXT. CITY ROOFTOP - DUSK

Lin stands at the edge, wind in her hair.

LIN
(quiet)
I'm here.

INT. OLD APARTMENT - NIGHT

Chen opens the door. Lin walks in.`;

const scenes2 = parseScriptText(sample2, { source: "test" });
assert(scenes2.length === 2, "sample2 应拆出 2 场，实际 " + scenes2.length);
assert(scenes2[0].intExt === "ext", "sample2[0] 内外景错误: " + scenes2[0].intExt);
assert(scenes2[0].location === "CITY ROOFTOP", "sample2[0] 地点错误: " + scenes2[0].location);
assert(scenes2[0].time === "DUSK", "sample2[0] 时间错误: " + scenes2[0].time);
assert(scenes2[1].intExt === "int", "sample2[1] 内外景错误: " + scenes2[1].intExt);
assert(scenes2[1].time === "NIGHT", "sample2[1] 时间错误: " + scenes2[1].time);
console.log("✅ 测试 2 通过：标准英文剧本格式");

// 测试 3：无标题段落回退
const sample3 = `清晨，老巷口的豆浆铺升起白烟。老板擦拭着木桌。

太阳升高后，女孩背着书包跑过石板路，在转角处停下。

夜里，同一盏路灯下，男孩独自站着，手里攥着一封信。`;

const scenes3 = parseScriptText(sample3, { source: "test" });
assert(scenes3.length === 3, "sample3 应拆出 3 场，实际 " + scenes3.length);
console.log("✅ 测试 3 通过：无标题段落回退");

// 测试 4：内景/外景在行首
const sample4 = `内景：公司会议室 - 日

众人围坐，投影上是 Q3 数据。

外景 公司大楼门口 夜

雨夜，行人匆匆。`;

const scenes4 = parseScriptText(sample4, { source: "test" });
assert(scenes4.length === 2, "sample4 应拆出 2 场，实际 " + scenes4.length);
assert(scenes4[0].intExt === "int", "sample4[0] 内外景错误: " + scenes4[0].intExt);
assert(scenes4[0].location === "公司会议室", "sample4[0] 地点错误: " + scenes4[0].location);
assert(scenes4[0].time === "日", "sample4[0] 时间错误: " + scenes4[0].time);
assert(scenes4[1].intExt === "ext", "sample4[1] 内外景错误: " + scenes4[1].intExt);
assert(scenes4[1].location === "公司大楼门口", "sample4[1] 地点错误: " + scenes4[1].location);
console.log("✅ 测试 4 通过：内景/外景在行首");

// 测试 5："场1" 简写
const sample5 = `场1 废弃影院 内景 夜

林墨走进影院。

场2 放映厅 内景 夜

放映机启动。`;

const scenes5 = parseScriptText(sample5, { source: "test" });
assert(scenes5.length === 2, "sample5 应拆出 2 场，实际 " + scenes5.length);
assert(scenes5[0].location === "废弃影院", "sample5[0] 地点错误: " + scenes5[0].location);
assert(scenes5[1].location === "放映厅", "sample5[1] 地点错误: " + scenes5[1].location);
console.log("✅ 测试 5 通过：场1 / 场2 简写");

// 测试 6：scene01 / SCENE 01
const sample6 = `scene01 废弃影院 内景 夜

林墨走进影院。

SCENE 02 放映厅 内景 夜

放映机启动。`;

const scenes6 = parseScriptText(sample6, { source: "test" });
assert(scenes6.length === 2, "sample6 应拆出 2 场，实际 " + scenes6.length);
assert(scenes6[0].location === "废弃影院", "sample6[0] 地点错误: " + scenes6[0].location);
assert(scenes6[1].location === "放映厅", "sample6[1] 地点错误: " + scenes6[1].location);
console.log("✅ 测试 6 通过：scene01 / SCENE 02 编号");

// 测试 7：【场景一】/（场景2）
const sample7 = `【场景一】废弃影院 内景 夜

林墨走进影院。

（场景2）放映厅 内景 夜

放映机启动。`;

const scenes7 = parseScriptText(sample7, { source: "test" });
assert(scenes7.length === 2, "sample7 应拆出 2 场，实际 " + scenes7.length);
assert(scenes7[0].location === "废弃影院", "sample7[0] 地点错误: " + scenes7[0].location);
assert(scenes7[1].location === "放映厅", "sample7[1] 地点错误: " + scenes7[1].location);
console.log("✅ 测试 7 通过：【场景一】/（场景2）括号格式");

// 测试 8：转场标记 + 场景
const sample8 = `FADE IN:

切至：废弃影院 内景 夜

林墨走进影院。

CUT TO: 放映厅 内景 夜

放映机启动。`;

const scenes8 = parseScriptText(sample8, { source: "test" });
assert(scenes8.length === 2, "sample8 应拆出 2 场，实际 " + scenes8.length);
assert(scenes8[0].location === "废弃影院", "sample8[0] 地点错误: " + scenes8[0].location);
assert(scenes8[1].location === "放映厅", "sample8[1] 地点错误: " + scenes8[1].location);
console.log("✅ 测试 8 通过：转场标记 + 场景");

console.log("\n🎬 全部场次拆解测试通过");
