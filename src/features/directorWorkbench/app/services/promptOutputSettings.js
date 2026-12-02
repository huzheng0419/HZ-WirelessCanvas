export function isAutoProjectDuration(value) {
  return String(value ?? "").trim().toLowerCase() === "auto";
}

export function normalizeProjectDuration(value) {
  if (isAutoProjectDuration(value)) return "auto";
  const duration = Number(value);
  if (!Number.isFinite(duration)) return 45;
  return Math.min(300, Math.max(5, Math.round(duration)));
}

export function promptGroupDurations(project) {
  const totalDuration = normalizeProjectDuration(project?.parameters?.duration);
  if (totalDuration === "auto") return [];
  const groupCount = Math.max(1, Math.ceil(totalDuration / 15));
  return Array.from({ length: groupCount }, (_, index) => (
    Math.min(15, totalDuration - index * 15)
  ));
}

export function applyPromptOutputSettings(promptText, project, groupIndex = 0) {
  const totalDuration = normalizeProjectDuration(project?.parameters?.duration);
  const groupDurations = promptGroupDurations(project);
  const groupDuration = groupDurations[groupIndex] || 15;
  const aspectRatio = project?.parameters?.aspectRatio || "16:9";

  if (totalDuration === "auto") {
    const outputSpec = `输出规格：项目总时长 auto；当前组时长由剧情节奏自动决定；画幅 ${aspectRatio}。`;
    const content = String(promptText || "");
    if (content.includes("【氛围与画质】")) {
      return content.replace("【氛围与画质】", `【氛围与画质】\n${outputSpec}`);
    }
    return `${outputSpec}\n${content}`.trim();
  }

  const outputSpec = `输出规格：项目总时长 ${totalDuration} 秒；当前组时长 00-${groupDuration} 秒；画幅 ${aspectRatio}。`;
  const normalized = String(promptText || "").replace(
    /[（(]00\s*[-–—至]\s*\d{1,3}\s*秒[）)]/,
    `（00-${groupDuration}秒）`,
  );
  if (normalized.includes("【氛围与画质】")) {
    return normalized.replace("【氛围与画质】", `【氛围与画质】\n${outputSpec}`);
  }
  return `${outputSpec}\n${normalized}`.trim();
}
