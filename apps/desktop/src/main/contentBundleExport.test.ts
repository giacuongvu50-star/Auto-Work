import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { exportContentBundleToDirectory, sanitizeBundleName } from './contentBundleExport';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe('contentBundleExport', () => {
  it('sanitizes Windows reserved names and illegal characters', () => {
    expect(sanitizeBundleName('CON')).toBe('_CON');
    expect(sanitizeBundleName('小红书: 3/4 *套图?  ...')).toBe('小红书_ 3_4 _套图_');
    expect(sanitizeBundleName('   ', 'fallback_name')).toBe('fallback_name');
  });

  it('exports sequential media files and UTF-8 BOM copy text while blocking outside paths', async () => {
    const assetRoot = await mkdtemp(join(tmpdir(), 'gravity-assets-'));
    const exportRoot = await mkdtemp(join(tmpdir(), 'gravity-export-'));
    const outsideDir = await mkdtemp(join(tmpdir(), 'gravity-outside-'));
    tempDirs.push(assetRoot, exportRoot, outsideDir);

    const img1 = join(assetRoot, 'cover.jpg');
    const img2 = join(assetRoot, 'slide2.png');
    const outside = join(outsideDir, 'secret.jpg');
    await writeFile(img1, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));
    await writeFile(img2, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0]));
    await writeFile(outside, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));

    const res = await exportContentBundleToDirectory({
      destRoot: exportRoot,
      allowedAssetRoot: assetRoot,
      title: '钳多多｜生活助理套图',
      copyText: '标题\n\n正文内容\n#生活助理',
      mediaItems: [
        { path: img1, label: '封面' },
        { path: img2, label: '内页清单' },
        { path: outside, label: '越权图' },
      ],
      now: new Date(2026, 11, 16, 9, 45),
    });

    expect(res.exportedMediaCount).toBe(2);
    expect(res.hasCopyFile).toBe(true);

    const files = (await readdir(res.folderPath)).sort();
    expect(files).toEqual(['01_封面.jpg', '02_内页清单.png', '发布文案.txt']);

    const copyRaw = await readFile(join(res.folderPath, '发布文案.txt'), 'utf8');
    expect(copyRaw.startsWith('\uFEFF')).toBe(true);
    expect(copyRaw).toContain('#生活助理');
  });
});
