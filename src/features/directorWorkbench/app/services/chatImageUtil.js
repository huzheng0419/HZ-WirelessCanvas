/**
 * Prompt 优化对话的图片附件工具（05）
 *
 * - 选择的图片先等比压缩成 JPEG data URL，控制 localStorage 与请求体积；
 * - 发送前把「文字 + 图片」的用户消息转换成 OpenAI 多模态 content 数组。
 */

const DEFAULT_MAX_DIM = 1024;
const DEFAULT_QUALITY = 0.72;
const MAX_ATTACHMENTS_PER_MESSAGE = 9;
// 单张原图大小上限：5MB（超过则拒绝，不进入压缩与上传）
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function loadBitmap(file) {
  if (typeof createImageBitmap === "function") {
    return createImageBitmap(file).then((bitmap) => ({
      width: bitmap.width,
      height: bitmap.height,
      draw(ctx, w, h) { ctx.drawImage(bitmap, 0, 0, w, h); },
    }));
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({
      width: img.naturalWidth,
      height: img.naturalHeight,
      draw(ctx, w, h) { ctx.drawImage(img, 0, 0, w, h); },
    });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("图片读取失败")); };
    img.src = url;
  });
}

/**
 * 把图片文件等比压缩为 JPEG data URL。
 * @returns {Promise<{dataUrl:string, width:number, height:number}>}
 */
export async function compressImageFile(file, maxDim = DEFAULT_MAX_DIM, quality = DEFAULT_QUALITY) {
  if (!file || !/^image\//.test(file.type || "")) {
    throw new Error("只能添加图片文件");
  }
  const bitmap = await loadBitmap(file);
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  // JPEG 无透明通道，先铺深色底（导演台为深色界面）
  ctx.fillStyle = "#101318";
  ctx.fillRect(0, 0, width, height);
  bitmap.draw(ctx, width, height);
  const dataUrl = canvas.toDataURL("image/jpeg", quality);
  return { dataUrl, width, height };
}

/** 批量读取并压缩输入框选择的图片；拒绝超过 5MB 的原图，并限制单条最多 9 张 */
export async function filesToAttachments(fileList, existingCount = 0) {
  const allFiles = Array.from(fileList || []).filter((file) => /^image\//.test(file.type || ""));
  const oversized = [];
  const allowed = allFiles.filter((file) => {
    if (file.size && file.size > MAX_IMAGE_BYTES) {
      oversized.push(file.name || "图片");
      return false;
    }
    return true;
  });
  const room = Math.max(0, MAX_ATTACHMENTS_PER_MESSAGE - existingCount);
  const picked = allowed.slice(0, room);
  const attachments = [];
  for (const file of picked) {
    // eslint-disable-next-line no-await-in-loop
    const { dataUrl } = await compressImageFile(file);
    attachments.push({
      id: `attach-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: file.name || "图片",
      dataUrl,
    });
  }
  return { attachments, skipped: allowed.length - picked.length, oversized };
}

/**
 * 把应用内消息（content 文本 + 可选 images dataURL 数组）转成发给 LLM 的消息。
 * 带图片的用户消息转成 OpenAI 视觉 content 数组；其余消息原样透传。
 */
export function toLlmWireMessages(messages = []) {
  return messages.map((message) => {
    if (message?.role === "user" && Array.isArray(message.images) && message.images.length) {
      return {
        role: "user",
        content: [
          { type: "text", text: String(message.content || "请结合图片优化这组 Prompt。") },
          ...message.images.map((url) => ({ type: "image_url", image_url: { url } })),
        ],
      };
    }
    const { images, ...rest } = message || {};
    return rest;
  });
}

export { MAX_ATTACHMENTS_PER_MESSAGE };

export default { compressImageFile, filesToAttachments, toLlmWireMessages, MAX_ATTACHMENTS_PER_MESSAGE };
