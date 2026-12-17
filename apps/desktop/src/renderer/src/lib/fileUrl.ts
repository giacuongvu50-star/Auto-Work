/**
 * 绝对路径 → 可加载的 `file://` URL(本地素材预览用)。
 *
 * 必须**逐段编码**:本机 userData 是 `…/Application Support/@gravity/…`,路径里有空格 ——
 * 裸拼的 `file://…/Application Support/…` 是非法 URL,Chromium 会静默加载失败(不报错、
 * 就是个空框)。`@` 也会被编码成 `%40`,合法且无害;关键是空格不能裸奔。
 *
 * 抽成共用函数而不是各写一份(2026-09-22):图片创作面板与素材库都要把素材显示出来,
 * 而这段编码 + 它踩过的坑复制第二遍,迟早有一处漏掉。
 */
export function fileUrl(path: string): string {
  // 本地开发模式（http://localhost:5173）下，Chromium 默认拦截 http 页面加载 file:// 本地文件；
  // 改走主进程白名单限定的 gravity-media:// 协议（仅放行 userData/assets 下媒体文件），
  // 保证 dev 与打包正式版都能稳定预览本地图片、胶片条缩略帧与音频。
  if (
    typeof window !== "undefined" &&
    /^https?:$/i.test(window.location?.protocol || "") &&
    typeof navigator !== "undefined" &&
    /\bElectron\//i.test(navigator.userAgent || "")
  ) {
    return `gravity-media://local?path=${encodeURIComponent(path)}`;
  }
  const encodePath = (value: string) => value.split("/").map(encodeURIComponent).join("/");
  // Windows extended-length paths use the same file URL as their ordinary form.
  const localPath = path.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\(?=[a-z]:[\\/])/i, "");
  if (/^[a-z]:[\\/]/i.test(localPath)) {
    const normalized = localPath.replace(/\\/g, "/");
    // Keep the drive colon literal: file:///C:/Users/...
    return `file:///${normalized.slice(0, 2)}${encodePath(normalized.slice(2))}`;
  }
  if (/^(?:\\\\|\/\/)[^\\/]/.test(localPath)) {
    const normalized = localPath.replace(/\\/g, "/").slice(2);
    const separator = normalized.indexOf("/");
    const host = separator < 0 ? normalized : normalized.slice(0, separator);
    const sharePath = separator < 0 ? "/" : normalized.slice(separator);
    return `file://${host}${encodePath(sharePath)}`;
  }
  // POSIX filenames may contain literal backslashes; do not normalize those.
  return `file://${encodePath(localPath)}`;
}

/** 占位产物的 tag —— 生成时还没接上真实模型(或没配 Key),文件是 1×1 图 / 1KB 桩视频 */
export const PLACEHOLDER_TAG = "placeholder";
