import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { assertWindowsAssetName } from "./assets/library/assetOpen";

export const ALLOWED_LOCAL_MEDIA_EXT =
  /\.(png|jpe?g|webp|gif|svg|avif|mp3|wav|m4a|aac|ogg|mp4|mov|webm)$/i;

function stripWindowsLongPrefix(value: string): string {
  return value
    .replace(/^\\\\\?\\UNC\\/i, "\\\\")
    .replace(/^\\\\\?\\(?=[a-z]:[\\/])/i, "");
}

/**
 * 纯路径边界校验（支持显式注入 win32 / posix，方便在任意平台跑 Windows 回归测试）：
 * 仅放行严格落在 assetsRoot 目录内、符合扩展名白名单且不含 Windows 非法设备名/ADS 的媒体文件路径。
 */
export function validateLocalMediaPathLexical(
  assetsRoot: string,
  candidatePath: string,
  platform: NodeJS.Platform = process.platform
): string | null {
  if (!assetsRoot || !candidatePath || candidatePath.includes("\0")) return null;
  const isWin = platform === "win32";
  const p = isWin ? path.win32 : path.posix;

  const cleanRoot = isWin ? stripWindowsLongPrefix(assetsRoot) : assetsRoot;
  const cleanTarget = isWin ? stripWindowsLongPrefix(candidatePath) : candidatePath;
  if (!p.isAbsolute(cleanRoot) || !p.isAbsolute(cleanTarget)) return null;

  const resolvedRoot = p.resolve(cleanRoot);
  const resolvedTarget = p.resolve(cleanTarget);

  // Windows 盘符与路径大小写不敏感，统一小写后判包含关系，同时返回原始大小写路径
  const cmpRoot = isWin ? resolvedRoot.toLowerCase() : resolvedRoot;
  const cmpTarget = isWin ? resolvedTarget.toLowerCase() : resolvedTarget;
  const rel = p.relative(cmpRoot, cmpTarget);
  if (!rel || rel === ".." || rel.startsWith(`..${p.sep}`) || p.isAbsolute(rel)) {
    return null;
  }

  if (isWin) {
    try {
      assertWindowsAssetName(rel);
    } catch {
      return null;
    }
  }

  if (!ALLOWED_LOCAL_MEDIA_EXT.test(resolvedTarget)) {
    return null;
  }
  return resolvedTarget;
}

/** 运行时解析并校验本地媒体文件的真实磁盘路径（通过 realpathSync 抵御软链接/目录联接逃逸）。 */
export function resolveSafeLocalMediaPath(rawRoot: string, rawPath: string): string | null {
  if (!rawRoot || !rawPath || rawPath.includes("\0")) return null;
  if (!existsSync(rawRoot) || !existsSync(rawPath)) return null;
  try {
    const actualRoot = realpathSync(rawRoot);
    const actualTarget = realpathSync(rawPath);
    return validateLocalMediaPathLexical(actualRoot, actualTarget, process.platform);
  } catch {
    return null;
  }
}
