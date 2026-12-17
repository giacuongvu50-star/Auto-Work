import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Asset } from '@gravity/core';
import { exportImageAsset } from './assetExport';

let dir: string, root: string, downloads: string, asset: Asset;
const png = Buffer.from([137,80,78,71,13,10,26,10,12,34,56]);
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'gravity-image-export-'));
  root = join(dir, '中文 素材 #1'); downloads = join(dir, '下载 原图 #1');
  await mkdir(root); await mkdir(downloads);
  asset = { id: 'asset-test', kind: 'generated', type: 'image', title: '自拍/测试.png', filePath: join(root, 'original.png'), tags: ['generated'], createdAt: 1 };
  await writeFile(asset.filePath!, png);
});
afterEach(async () => { await rm(dir, {recursive: true, force: true}); });
function deps() {
  return { assetRoot: root, downloadsPath: downloads, readAssets: vi.fn(async () => [asset]), assertContext: vi.fn(),
    chooseDestination: vi.fn(async (_options: { title: string; defaultPath: string; filters: { name: string; extensions: string[] }[] }) => ({canceled: false, filePath: join(downloads, 'saved.png')})) };
}
it('导出原始字节，使用安全的中文文件名并保留素材原件', async () => {
  const d = deps();
  await writeFile(join(downloads, 'saved.png'), 'old destination');
  expect(await exportImageAsset(asset.id, d)).toEqual({canceled: false});
  expect(d.chooseDestination.mock.calls[0][0]).toMatchObject({defaultPath: join(downloads, '自拍_测试.png'), filters: [{extensions: ['png']}]});
  expect(await readFile(join(downloads, 'saved.png'))).toEqual(png);
  expect(await readFile(asset.filePath!)).toEqual(png);
  expect(await readdir(downloads)).toEqual(['saved.png']);
});
it('取消保存不写入文件', async () => {
  const d = deps(); d.chooseDestination.mockResolvedValue({canceled: true, filePath: ''});
  expect(await exportImageAsset(asset.id, d)).toEqual({canceled: true});
  expect(await readdir(downloads)).toEqual([]);
});
it('只接受当前可见素材编号，不接受路径、占位图和视频', async () => {
  const d = deps();
  await expect(exportImageAsset(asset.filePath, d)).rejects.toThrow('不在当前工作空间');
  asset.tags.push('placeholder'); await expect(exportImageAsset(asset.id, d)).rejects.toThrow('没有可下载');
  asset.tags = []; asset.type = 'video'; await expect(exportImageAsset(asset.id, d)).rejects.toThrow('没有可下载');
  expect(d.chooseDestination).not.toHaveBeenCalled();
});
it('素材文件丢失或移到素材目录外时不打开保存窗口', async () => {
  const d = deps(); await rm(asset.filePath!);
  await expect(exportImageAsset(asset.id, d)).rejects.toThrow('找不到原图');
  asset.filePath = join(dir, 'outside.png'); await writeFile(asset.filePath, png);
  await expect(exportImageAsset(asset.id, d)).rejects.toThrow('素材目录');
  expect(d.chooseDestination).not.toHaveBeenCalled();
});
it('保存对话框打开期间切换会话或删除素材，不落盘', async () => {
  const d = deps();
  d.chooseDestination.mockImplementation(async () => { d.assertContext.mockImplementation(() => {throw Error('工作空间已切换');}); return {canceled: false, filePath: join(downloads, 'saved.png')}; });
  await expect(exportImageAsset(asset.id, d)).rejects.toThrow('工作空间已切换');
  expect(await readdir(downloads)).toEqual([]);
  const second = deps(); second.readAssets.mockResolvedValueOnce([asset]).mockResolvedValueOnce([]);
  await expect(exportImageAsset(asset.id, second)).rejects.toThrow('图片已删除');
  expect(await readdir(downloads)).toEqual([]);
});
it('不允许覆盖素材库原件，包括指向素材目录的别名', async () => {
  const d = deps(); d.chooseDestination.mockResolvedValue({canceled: false, filePath: asset.filePath!});
  await expect(exportImageAsset(asset.id, d)).rejects.toThrow('素材库目录以外');
  const alias = join(dir, 'alias'); await symlink(root, alias, 'junction');
  d.chooseDestination.mockResolvedValue({canceled: false, filePath: join(alias, 'original.png')});
  await expect(exportImageAsset(asset.id, d)).rejects.toThrow('素材库目录以外');
  expect(await readFile(asset.filePath!)).toEqual(png);
});
it('GIF 原图保留格式，Windows 设备名不用于默认文件名', async () => {
  const d = deps(); asset.filePath = join(root, 'animation.gif'); asset.title = 'CON.gif';
  const gif = Buffer.from('GIF89a-original-animation'); await writeFile(asset.filePath, gif);
  d.chooseDestination.mockResolvedValue({canceled: false, filePath: join(downloads, 'saved.gif')});
  await exportImageAsset(asset.id, d);
  expect(d.chooseDestination.mock.calls[0][0]).toMatchObject({defaultPath: join(downloads, 'Gravity图片.gif')});
  expect(await readFile(join(downloads, 'saved.gif'))).toEqual(gif);
});
it.each(['CON', 'nul.png', 'LPT¹', 'COM9.jpg', 'AUX.backup'])('Windows 设备名 %s 使用可保存的默认名称', async title => {
  const d = deps(); asset.title = title;
  await exportImageAsset(asset.id, d);
  expect(d.chooseDestination.mock.calls[0][0].defaultPath).toBe(join(downloads, 'Gravity图片.png'));
});
it('长标题截断后也不保留 Windows 尾随空格或点', async () => {
  const d = deps(); asset.title = '图'.repeat(98) + ' .更多内容';
  await exportImageAsset(asset.id, d);
  expect(d.chooseDestination.mock.calls[0][0].defaultPath).toBe(join(downloads, '图'.repeat(98) + '.png'));
});
