import Compressor from "compressorjs";
export interface CompressConfig {
  convertSize?: number;
  quality?: number;
  maxWidth?: number;
  maxHeight?: number;
}
export function getExtName(fileName: string | null | undefined): string {
  // 无文件名的附件（退信的 delivery-status / rfc822 部分 filename 为 null）：
  // 直接 lastIndexOf 会抛错，表格行渲染中断、后面几列整体左移重叠（2026-12-28 用户截图）
  if (!fileName) return "";
  const index = fileName.lastIndexOf(".");
  return index !== -1 ? fileName.slice(index + 1).toLowerCase() : "";
}
export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes) return "0 B";
  if (bytes === 0) return "0 B";
  const k = 1024,
    units = ["B", "KB", "MB", "GB", "TB"],
    i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(2)} ${units[i]}`;
}
export function fileToBase64(file: Blob, type = false): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => {
      const value = String(reader.result);
      resolve(type ? value : value.split(",")[1] || "");
    };
    reader.onerror = reject;
  });
}
export function base64Size(base64String: string): number {
  const padding = (base64String.match(/=*$/) || [""])[0].length;
  return (base64String.length * 3) / 4 - padding;
}
// 动图检测：GIF 一律视为动图；WebP 搜 ANMF 块、PNG 搜 acTL 块（文件头 1MB 内）
async function isAnimatedImage(file: File): Promise<boolean> {
  if (file.type === "image/gif") return true;
  if (file.type !== "image/webp" && file.type !== "image/png") return false;
  try {
    const buf = new Uint8Array(
      await file.slice(0, 1024 * 1024).arrayBuffer(),
    );
    const marker = file.type === "image/webp" ? "ANMF" : "acTL";
    for (let i = 0; i + 4 <= buf.length; i++) {
      if (
        buf[i] === marker.charCodeAt(0) &&
        buf[i + 1] === marker.charCodeAt(1) &&
        buf[i + 2] === marker.charCodeAt(2) &&
        buf[i + 3] === marker.charCodeAt(3)
      )
        return true;
    }
  } catch (e) {
    // 读失败就按静态图处理
  }
  return false;
}

export async function compressImage(
  file: File,
  config: CompressConfig = {},
): Promise<Blob> {
  // 动图不压缩：转 JPEG 会丢掉动画，只剩第一帧
  if (await isAnimatedImage(file)) return file;

  if (file.size < (config.convertSize || 1024 * 1024)) {
    return file;
  }

  return new Promise((resolve, reject) => {
    new Compressor(file, {
      quality: config.quality || 0.8,
      maxWidth: config.maxWidth,
      maxHeight: config.maxHeight,
      mimeType: "image/jpeg",
      success: (result) => resolve(result),
      error: reject,
    });
  });
}
