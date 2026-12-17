import { existsSync } from "node:fs";
import { readdir, rm, rmdir, stat, unlink } from "node:fs/promises";
import { join, resolve, sep } from "node:path";

/** Windows NTFS 路径不区分盘符与大小写，统一归一化用于安全边界与受保护文件比对 */
function normPathKey(p: string): string {
  const abs = resolve(p);
  return process.platform === "win32" ? abs.toLowerCase() : abs;
}

export interface LocalStorageStats {
  dataDir: string;
  assetsBytes: number;
  canvasBytes: number;
  cacheBytes: number;
}

export interface StorageCleanupResult {
  removedFiles: number;
  freedBytes: number;
}

async function measureDirBytes(dir: string): Promise<number> {
  if (!existsSync(dir)) return 0;
  let total = 0;
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      total += await measureDirBytes(full);
    } else if (entry.isFile()) {
      const st = await stat(full).catch(() => null);
      if (st) total += st.size;
    }
  }
  return total;
}

/**
 * 删除画布后清理其磁盘目录中未被素材库/审核中心引用的孤立文件，
 * 避免长期使用导致视频和缩略图缓存无限制占用磁盘，同时绝不误删已引用成片。
 */
export async function cleanupCanvasDiskDirectory(opts: {
  assetsRoot: string;
  profileId: string;
  canvasId: string;
  protectedPaths?: Iterable<string>;
}): Promise<StorageCleanupResult> {
  const safeProfile = opts.profileId || "default";
  const targetDir = resolve(opts.assetsRoot, safeProfile, "canvas", opts.canvasId);
  const rootKey = normPathKey(opts.assetsRoot);
  const rootPrefix = rootKey.endsWith(sep) ? rootKey : `${rootKey}${sep}`;
  if (!normPathKey(targetDir).startsWith(rootPrefix) || !existsSync(targetDir)) {
    return { removedFiles: 0, freedBytes: 0 };
  }

  const protectedSet = new Set<string>();
  if (opts.protectedPaths) {
    for (const p of opts.protectedPaths) {
      if (typeof p === "string" && p.trim()) {
        protectedSet.add(normPathKey(p));
      }
    }
  }

  let removedFiles = 0;
  let freedBytes = 0;

  async function walk(dir: string): Promise<boolean> {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    let keptAny = false;
    for (const entry of entries) {
      const full = resolve(dir, entry.name);
      if (entry.isDirectory()) {
        const subKept = await walk(full);
        if (subKept) {
          keptAny = true;
        } else {
          await rmdir(full).catch(() => {});
        }
      } else if (entry.isFile()) {
        if (protectedSet.has(normPathKey(full))) {
          keptAny = true;
          continue;
        }
        const st = await stat(full).catch(() => null);
        try {
          await unlink(full);
          removedFiles += 1;
          if (st) freedBytes += st.size;
        } catch {
          // Windows 文件被占用时跳过，不阻塞删除流程
          keptAny = true;
        }
      }
    }
    return keptAny;
  }

  const keptAny = await walk(targetDir);
  if (!keptAny) {
    await rmdir(targetDir).catch(() => {});
  }

  return { removedFiles, freedBytes };
}

/** 统计本机素材目录、画布媒体及可安全清理的临时缩略图缓存体积 */
export async function inspectLocalStorageStats(
  userDataDir: string,
  tempDir?: string,
): Promise<LocalStorageStats> {
  const assetsRoot = join(userDataDir, "assets");
  const assetsBytes = await measureDirBytes(assetsRoot);
  let canvasBytes = 0;
  let cacheBytes = 0;

  if (existsSync(assetsRoot)) {
    const profiles = await readdir(assetsRoot, { withFileTypes: true }).catch(() => []);
    for (const prof of profiles) {
      if (!prof.isDirectory()) continue;
      const canvasRoot = join(assetsRoot, prof.name, "canvas");
      if (!existsSync(canvasRoot)) continue;
      canvasBytes += await measureDirBytes(canvasRoot);
      const canvases = await readdir(canvasRoot, { withFileTypes: true }).catch(() => []);
      for (const cv of canvases) {
        if (!cv.isDirectory()) continue;
        cacheBytes += await measureDirBytes(join(canvasRoot, cv.name, "filmstrip"));
      }
    }
  }

  if (tempDir && existsSync(tempDir)) {
    const tmpEntries = await readdir(tempDir, { withFileTypes: true }).catch(() => []);
    for (const entry of tmpEntries) {
      if (entry.isDirectory() && entry.name.startsWith("gravity-canvas-reel-")) {
        cacheBytes += await measureDirBytes(join(tempDir, entry.name));
      }
    }
  }

  return {
    dataDir: userDataDir,
    assetsBytes,
    canvasBytes,
    cacheBytes,
  };
}

/** 一键清理可再生的胶片条缩略图缓存与残留的 FFmpeg 临时合片目录 */
export async function clearLocalTempCache(
  userDataDir: string,
  tempDir?: string,
): Promise<StorageCleanupResult> {
  let removedFiles = 0;
  let freedBytes = 0;
  const assetsRoot = join(userDataDir, "assets");

  async function removeDirTree(dir: string): Promise<void> {
    if (!existsSync(dir)) return;
    const bytes = await measureDirBytes(dir);
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
    if (!existsSync(dir)) {
      removedFiles += 1;
      freedBytes += bytes;
    }
  }

  if (existsSync(assetsRoot)) {
    const profiles = await readdir(assetsRoot, { withFileTypes: true }).catch(() => []);
    for (const prof of profiles) {
      if (!prof.isDirectory()) continue;
      const canvasRoot = join(assetsRoot, prof.name, "canvas");
      if (!existsSync(canvasRoot)) continue;
      const canvases = await readdir(canvasRoot, { withFileTypes: true }).catch(() => []);
      for (const cv of canvases) {
        if (!cv.isDirectory()) continue;
        await removeDirTree(join(canvasRoot, cv.name, "filmstrip"));
      }
    }
  }

  if (tempDir && existsSync(tempDir)) {
    const tmpEntries = await readdir(tempDir, { withFileTypes: true }).catch(() => []);
    for (const entry of tmpEntries) {
      if (entry.isDirectory() && entry.name.startsWith("gravity-canvas-reel-")) {
        await removeDirTree(join(tempDir, entry.name));
      }
    }
  }

  return { removedFiles, freedBytes };
}
