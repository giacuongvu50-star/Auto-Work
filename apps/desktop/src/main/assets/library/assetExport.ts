import { existsSync } from 'node:fs';
import { copyFile, mkdtemp, realpath, rename, rm } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { Asset } from '@gravity/core';
import { checkedAssetPath } from './assetOpen';

interface ExportImageDeps {
  assetRoot: string;
  downloadsPath: string;
  readAssets: () => Promise<Asset[]>;
  assertContext: () => void;
  chooseDestination: (options: { title: string; defaultPath: string; filters: { name: string; extensions: string[] }[] }) => Promise<{ canceled: boolean; filePath?: string }>;
}

function imageName(title: string, extension: string): string {
  const stem = title.replace(/\.(png|jpe?g|webp|gif)$/i, '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().slice(0, 100).replace(/[. ]+$/, '');
  const safe = !stem || /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(stem) ? 'Gravity图片' : stem;
  return safe + extension;
}

/** 源文件只由当前可见素材确定，目标位置只能来自系统保存对话框。 */
export async function exportImageAsset(id: unknown, deps: ExportImageDeps): Promise<{ canceled: boolean }> {
  if (typeof id !== 'string' || !id.trim() || id.length > 200) throw Error('素材编号无效，请重新打开图片。');
  const find = async () => {
    const asset = (await deps.readAssets()).find(item => item.id === id);
    deps.assertContext();
    if (!asset || asset.deletedAt != null) throw Error('图片已删除或不在当前工作空间，请刷新素材库。');
    if (!['image', 'screenshot'].includes(asset.type) || asset.tags.includes('placeholder') || !asset.filePath) {
      throw Error('这条素材没有可下载的原图。');
    }
    if (!['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(extname(asset.filePath).toLowerCase())) throw Error('这条素材不是支持的本地图片。');
    return asset;
  };
  try {
    const asset = await find();
    const source = await checkedAssetPath(deps.assetRoot, asset.filePath);
    deps.assertContext();
    const extension = extname(source).toLowerCase();
    const selected = await deps.chooseDestination({
      title: '下载原图', defaultPath: join(deps.downloadsPath, imageName(asset.title || basename(source), extension)),
      filters: [{ name: '原始图片', extensions: [extension.slice(1)] }],
    });
    if (selected.canceled || !selected.filePath) return { canceled: true };
    deps.assertContext();
    const current = await find();
    if (current.filePath !== asset.filePath) throw Error('图片已发生变化，请重新打开后下载。');
    const target = resolve(selected.filePath);
    const parent = await realpath(dirname(target));
    const part = relative(await realpath(deps.assetRoot), join(parent, basename(target)));
    if (!part || (!isAbsolute(part) && part !== '..' && !part.startsWith(`..${sep}`))) throw Error('请选择素材库目录以外的位置，保留素材原件。');
    await checkedAssetPath(deps.assetRoot, current.filePath);
    deps.assertContext();
    // 先完成副本再替换目标，避免失败时截断旧文件，也不沿目标符号链接覆盖原件。
    const temporary = await mkdtemp(join(parent, '.gravity-image-'));
    try {
      const staged = join(temporary, basename(target));
      await copyFile(source, staged);
      deps.assertContext();
      await rename(staged, target);
    } finally { await rm(temporary, { recursive: true, force: true }); }
    return { canceled: false };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') throw Error('找不到原图或保存文件夹，请确认文件仍在本机，并重新选择保存位置。');
    if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') throw Error('无法写入所选位置，请选择有写入权限的文件夹。');
    if (code === 'ENOSPC') throw Error('磁盘空间不足，请清理空间或选择其他位置。');
    throw error;
  }
}

interface ExportBatchDeps {
  assetRoot: string;
  downloadsPath: string;
  readAssets: () => Promise<Asset[]>;
  assertContext: () => void;
  chooseDirectory: (options: { title: string; defaultPath: string }) => Promise<{ canceled: boolean; filePaths: string[] }>;
}

const ALLOWED_BATCH_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif',
  '.mp4', '.mov', '.webm', '.mp3', '.wav', '.m4a',
  '.pdf', '.docx', '.pptx', '.txt', '.md',
]);

function safeExportBaseName(title: string, extension: string): string {
  const stem = title
    .replace(/\.[a-z0-9]{1,6}$/i, '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .trim()
    .slice(0, 96)
    .replace(/[. ]+$/, '');
  const safe = !stem || /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(stem)
    ? 'Gravity素材'
    : stem;
  return safe + extension;
}

function uniqueDestPath(dir: string, filename: string, usedKeys: Set<string>): string {
  const ext = extname(filename);
  const stem = ext ? filename.slice(0, -ext.length) : filename;
  for (let i = 0; i < 1000; i += 1) {
    const candidateName = i === 0 ? filename : `${stem} (${i})${ext}`;
    const full = join(dir, candidateName);
    const key = process.platform === 'win32' ? full.toLowerCase() : full;
    if (!usedKeys.has(key) && !existsSync(full)) {
      usedKeys.add(key);
      return full;
    }
  }
  const fallback = join(dir, `${stem}_${Date.now()}${ext}`);
  usedKeys.add(process.platform === 'win32' ? fallback.toLowerCase() : fallback);
  return fallback;
}

/** 批量导出多条素材到用户选定的本地文件夹（Windows/macOS 路径与保留文件名全兼容） */
export async function exportAssetsToDirectory(
  rawIds: unknown,
  deps: ExportBatchDeps,
): Promise<{ canceled: boolean; directory?: string; exportedCount: number; skippedCount: number }> {
  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    throw Error('请先选择至少一条要导出的素材。');
  }
  const ids = Array.from(new Set(rawIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))).slice(0, 100);
  if (ids.length === 0) throw Error('所选素材编号无效。');

  const allAssets = await deps.readAssets();
  deps.assertContext();
  const assetMap = new Map(allAssets.map((a) => [a.id, a]));
  const targets = ids
    .map((id) => assetMap.get(id))
    .filter((a): a is Asset => Boolean(a && a.deletedAt == null && a.filePath && !a.tags.includes('placeholder')));
  if (targets.length === 0) {
    throw Error('所选素材没有可导出的本地文件。');
  }

  const picked = await deps.chooseDirectory({
    title: `选择导出文件夹（共 ${targets.length} 个素材）`,
    defaultPath: deps.downloadsPath,
  });
  if (picked.canceled || !picked.filePaths?.[0]) {
    return { canceled: true, exportedCount: 0, skippedCount: 0 };
  }
  deps.assertContext();

  const destDir = await realpath(resolve(picked.filePaths[0]));
  const rootReal = await realpath(deps.assetRoot).catch(() => resolve(deps.assetRoot));
  const rel = relative(rootReal, destDir);
  const insideRoot =
    rel === '' ||
    (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`));
  if (insideRoot) {
    throw Error('请选择素材库目录以外的文件夹，避免覆盖原件。');
  }

  const usedKeys = new Set<string>();
  let exportedCount = 0;
  let skippedCount = ids.length - targets.length;

  for (const asset of targets) {
    deps.assertContext();
    try {
      const ext = extname(asset.filePath!).toLowerCase();
      if (!ALLOWED_BATCH_EXTS.has(ext)) {
        skippedCount += 1;
        continue;
      }
      const kind = ext === '.pdf' || ext === '.pptx' ? 'document' : 'media';
      const source = await checkedAssetPath(deps.assetRoot, asset.filePath!, kind);
      const fileName = safeExportBaseName(asset.title || basename(source), ext);
      const destPath = uniqueDestPath(destDir, fileName, usedKeys);
      await copyFile(source, destPath);
      exportedCount += 1;
    } catch {
      skippedCount += 1;
    }
  }

  return { canceled: false, directory: destDir, exportedCount, skippedCount };
}
