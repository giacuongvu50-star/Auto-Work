import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { checkedAssetPath } from './assets/library/assetOpen';

const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;
const VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.m4v']);

export interface ExportBundleMediaItem {
  path: string;
  label?: string;
}

export interface ExportBundleResult {
  canceled: boolean;
  folderPath?: string;
  exportedMediaCount?: number;
  hasCopyFile?: boolean;
}

/** Windows / macOS 通用文件夹与文件名清洗 */
export function sanitizeBundleName(raw: string, fallback = 'gravity_export'): string {
  const clean = (value: string) =>
    value
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .replace(/\s+/g, ' ')
      .replace(/[. ]+$/g, '')
      .trim()
      .slice(0, 48);
  const cleaned = clean(raw) || clean(fallback) || 'gravity_export';
  if (WINDOWS_RESERVED_NAME.test(cleaned)) return `_${cleaned}`;
  return cleaned;
}

function formatBundleTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}`;
}

export async function exportContentBundleToDirectory(input: {
  destRoot: string;
  allowedAssetRoot: string;
  title: string;
  copyText?: string;
  mediaItems: ExportBundleMediaItem[];
  now?: Date;
}): Promise<{ folderPath: string; exportedMediaCount: number; hasCopyFile: boolean }> {
  const safeTitle = sanitizeBundleName(input.title, 'gravity_post');
  const folderPath = join(input.destRoot, `${safeTitle}_${formatBundleTimestamp(input.now)}`);
  await mkdir(folderPath, { recursive: true });

  let exportedMediaCount = 0;
  const seenPaths = new Set<string>();
  for (const item of input.mediaItems) {
    if (!item?.path || seenPaths.has(item.path)) continue;
    seenPaths.add(item.path);
    try {
      const safeSrc = await checkedAssetPath(input.allowedAssetRoot, item.path, 'media');
      const ext = extname(safeSrc).toLowerCase() || '.jpg';
      const idx = exportedMediaCount + 1;
      const num = String(idx).padStart(2, '0');
      const defaultTag = VIDEO_EXTS.has(ext)
        ? '成片'
        : idx === 1
          ? '封面'
          : '配图';
      const labelPart = item.label ? sanitizeBundleName(item.label, defaultTag).slice(0, 20) : defaultTag;
      const destFile = join(folderPath, `${num}_${labelPart}${ext}`);
      await copyFile(safeSrc, destFile);
      exportedMediaCount += 1;
    } catch {
      // 单个失效或越权路径跳过，不影响其他已就绪媒体导出
    }
  }

  let hasCopyFile = false;
  const trimmedCopy = (input.copyText ?? '').trim();
  if (trimmedCopy) {
    const payload = trimmedCopy.startsWith('\uFEFF') ? trimmedCopy : `\uFEFF${trimmedCopy}\n`;
    await writeFile(join(folderPath, '发布文案.txt'), payload, 'utf8');
    hasCopyFile = true;
  }

  return { folderPath, exportedMediaCount, hasCopyFile };
}
