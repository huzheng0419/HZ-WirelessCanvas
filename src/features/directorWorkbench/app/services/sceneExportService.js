export function extractCharacters(beat) {
  if (!beat) return [];
  const nameBlockRegex = /([\p{Script=Han}A-Za-z][\p{Script=Han}A-Za-z0-9_·]{0,11}?)\s*(?:[（(][^）)]*[）)])?\s*(?:说(?:道)?|道|问|喊|答|低语|呢喃)?\s*[：:]/gu;
  const matches = [...String(beat).matchAll(nameBlockRegex)].map((match) => match[1]);
  return [...new Set(matches.filter((name) => !/^(内景|外景|场景|时间|地点|镜头|旁白|画外音)$/.test(name)))].slice(0, 12);
}

function formatScene(scene, index) {
  return {
    sceneNo: index + 1,
    title: scene.title || `场景 ${String(index + 1).padStart(2, "0")}`,
    location: scene.location || "",
    time: scene.time || "",
    intExt: scene.intExt || "",
    characters: extractCharacters(scene.beat || scene.rawText),
    beat: scene.beat || scene.rawText || "",
    notes: scene.notes || "",
    intent: scene.intent || "",
  };
}

export function exportScenesToJSON(scenes) {
  const payload = scenes.map((scene, index) => formatScene(scene, index));
  return JSON.stringify(payload, null, 2);
}

export function exportScenesToTXT(scenes) {
  return scenes.map((scene, index) => {
    const { title, location, time, intExt, characters, beat, notes } = formatScene(scene, index);
    const metaParts = [
      intExt && `${intExt.toUpperCase()}`,
      location,
      time,
    ].filter(Boolean);
    return [
      `第 ${String(index + 1).padStart(2, "0")} 场：${title}`,
      metaParts.length ? `【${metaParts.join(" / ")}】` : null,
      location ? `地点：${location}` : null,
      time ? `时间：${time}` : null,
      characters.length ? `人物：${characters.join("、")}` : null,
      notes ? `导演备注：${notes}` : null,
      "",
      beat,
      "",
      "-".repeat(40),
    ].filter((line) => line !== null).join("\n");
  }).join("\n\n");
}

export function exportScenesToMarkdown(scenes) {
  const lines = [
    "# 分场表",
    "",
    `总场次：${scenes.length} 场`,
    "",
  ];
  scenes.forEach((scene, index) => {
    const { title, location, time, intExt, characters, beat, notes } = formatScene(scene, index);
    const metaParts = [
      intExt && `${intExt.toUpperCase()}`,
      location,
      time,
    ].filter(Boolean);
    lines.push(`## 第 ${String(index + 1).padStart(2, "0")} 场：${title}`);
    if (metaParts.length) lines.push(`> ${metaParts.join(" / ")}`);
    if (location) lines.push(`- **地点**：${location}`);
    if (time) lines.push(`- **时间**：${time}`);
    if (characters.length) lines.push(`- **人物**：${characters.join("、")}`);
    if (notes) lines.push(`- **导演备注**：${notes}`);
    lines.push("");
    lines.push(beat);
    lines.push("");
  });
  return lines.join("\n");
}

function escapeCsvCell(value) {
  const str = String(value ?? "").replace(/"/g, '""');
  if (/[",\n\r]/.test(str)) return `"${str}"`;
  return str;
}

export function exportScenesToCSV(scenes) {
  const headers = ["场次号", "场景标题", "内/外景", "地点", "时间", "人物", "正文", "导演备注"];
  const rows = scenes.map((scene, index) => {
    const { title, location, time, intExt, characters, beat, notes } = formatScene(scene, index);
    return [
      index + 1,
      title,
      intExt.toUpperCase(),
      location,
      time,
      characters.join("、"),
      beat,
      notes,
    ].map(escapeCsvCell).join(",");
  });
  return [headers.join(","), ...rows].join("\n");
}

export function downloadBlob(content, filename, type = "text/plain") {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function computeSceneStats(scenes, scriptAnalysis) {
  const total = scenes.length;
  const intExtCounts = { int: 0, ext: 0, "int/ext": 0, "": 0 };
  const locationCounts = {};
  const timeCounts = {};
  const characterCounts = {};

  scenes.forEach((scene) => {
    const key = scene.intExt || "";
    intExtCounts[key] = (intExtCounts[key] || 0) + 1;

    if (scene.location) {
      locationCounts[scene.location] = (locationCounts[scene.location] || 0) + 1;
    }
    if (scene.time) {
      timeCounts[scene.time] = (timeCounts[scene.time] || 0) + 1;
    }

    const names = extractCharacters(scene.beat || scene.rawText);
    for (const name of names) {
      characterCounts[name] = (characterCounts[name] || 0) + 1;
    }
  });

  const sortByCount = (obj) => Object.entries(obj)
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => ({ name, count }));

  // 优先使用 Skill（LLM）提取的人物和地点，避免正则误判
  const characterTop = scriptAnalysis?.characters?.length
    ? scriptAnalysis.characters
    : sortByCount(characterCounts).slice(0, 12);
  const locationTop = scriptAnalysis?.locations?.length
    ? scriptAnalysis.locations
    : sortByCount(locationCounts).slice(0, 8);

  return {
    total,
    intExtCounts,
    locationTop,
    timeTop: sortByCount(timeCounts).slice(0, 8),
    characterTop,
  };
}

export function exportScenes(scenes, format = "txt") {
  const timestamp = new Date().toISOString().slice(0, 10);
  const filenameBase = `分场表_${timestamp}`;
  switch (format) {
    case "json":
      downloadBlob(exportScenesToJSON(scenes), `${filenameBase}.json`, "application/json");
      break;
    case "csv":
      downloadBlob(exportScenesToCSV(scenes), `${filenameBase}.csv`, "text/csv;charset=utf-8");
      break;
    case "md":
      downloadBlob(exportScenesToMarkdown(scenes), `${filenameBase}.md`, "text/markdown");
      break;
    case "txt":
    default:
      downloadBlob(exportScenesToTXT(scenes), `${filenameBase}.txt`, "text/plain");
      break;
  }
}
