const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]);

function fileBaseName(name = "素材") {
  return name.replace(/\.[^.]+$/, "").trim() || "素材";
}

export async function uploadDirectorAsset(file, kind) {
  if (!file) throw new Error("请选择素材文件");
  if (!IMAGE_TYPES.has(file.type)) throw new Error("角色和场景资产仅支持 JPG、PNG、WebP、GIF 或 AVIF 图片");
  const form = new FormData();
  form.append("file", file);
  const response = await fetch("/api/files/upload", { method: "POST", body: form });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.success || !result?.data?.url) {
    throw new Error(result?.error || `素材上传失败（HTTP ${response.status}）`);
  }
  const now = new Date().toISOString();
  const name = fileBaseName(file.name);
  const common = {
    id: `${kind}-import-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    referenceImage: result.data.url,
    image: result.data.url,
    fileName: file.name,
    mime: file.type,
    size: file.size,
    origin: "import",
    importedAt: now,
    skillId: "seedance-script-director3",
  };
  if (kind === "character") {
    return {
      ...common,
      kind,
      role: "导入角色",
      description: "用户导入的单人角色参考资产；后续 Prompt 将引用该角色的一致性信息。",
      status: "已导入",
      consistency: 100,
    };
  }
  if (kind === "prop") {
    return {
      ...common,
      kind,
      category: "导入道具",
      function: "按剧本中的明确出现位置和使用方式自动匹配。",
      description: "用户导入的单体道具参考资产；后续 Prompt、Prompt 优化和分镜将引用其造型、材质与状态一致性。",
      status: "已导入",
      consistency: 100,
    };
  }
  return {
    ...common,
    kind: "scene",
    location: name,
    description: "用户导入的无人场景参考资产；后续 Prompt 将引用该场景的空间与视觉信息。",
    status: "已导入",
    consistency: 100,
  };
}

export async function uploadDirectorAssets(files, kind) {
  const selected = Array.from(files || []);
  if (!selected.length) return [];
  const uploaded = [];
  for (const file of selected) uploaded.push(await uploadDirectorAsset(file, kind));
  return uploaded;
}
