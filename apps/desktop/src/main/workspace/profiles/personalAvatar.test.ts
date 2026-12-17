import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  dialog: vi.fn(), stat: vi.fn(), read: vi.fn(), session: vi.fn(), base: vi.fn(), decode: vi.fn(),
  values: new Map<string, string>(),
}));
vi.mock('electron', () => ({ dialog: { showOpenDialog: mocks.dialog }, nativeImage: { createFromBuffer: mocks.decode }, ipcMain: { handle: vi.fn() } }));
vi.mock('node:fs/promises', () => ({ stat: mocks.stat, readFile: mocks.read }));
vi.mock('../../auth', () => ({ resolveSession: mocks.session }));
vi.mock('../../apiClient', () => ({ apiBaseUrl: mocks.base }));
vi.mock('../../storage', () => ({ getSetting: (key: string) => mocks.values.get(key) ?? null, setSetting: (key: string, value: string) => mocks.values.set(key, value), deleteSetting: (key: string) => mocks.values.delete(key) }));
import { clearPersonalAvatar, getPersonalAvatar, pickPersonalAvatar } from './personalAvatar';
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const crop = vi.fn();
const resize = vi.fn();
beforeEach(() => {
  vi.clearAllMocks(); mocks.values.clear();
  mocks.session.mockResolvedValue({ email: 'user@example.com' });
  mocks.base.mockReturnValue('https://gravity.example');
  mocks.dialog.mockResolvedValue({ canceled: false, filePaths: ['C:\\Users\\创作者\\Pictures\\头像.png'] });
  mocks.stat.mockResolvedValue({ isFile: () => true, size: png.length }); mocks.read.mockResolvedValue(png);
  resize.mockReturnValue({ toDataURL: () => 'data:image/png;base64,c2F2ZWQ=' });
  crop.mockReturnValue({ resize });
  mocks.decode.mockReturnValue({ isEmpty: () => false, getSize: () => ({ width: 800, height: 400 }), crop });
});
it('Windows 本地选择生成独立居中头像，再次读取不依赖原文件', async () => {
  const saved = await pickPersonalAvatar();
  expect(mocks.read).toHaveBeenCalledWith('C:\\Users\\创作者\\Pictures\\头像.png');
  expect(crop).toHaveBeenCalledWith({ x: 200, y: 0, width: 400, height: 400 });
  expect(resize).toHaveBeenCalledWith({ width: 256, height: 256, quality: 'best' });
  mocks.read.mockRejectedValue(new Error('原文件已删除'));
  expect(await getPersonalAvatar()).toEqual(saved);
});
it('账号与云端隔离，恢复默认只清除当前账号', async () => {
  await pickPersonalAvatar();
  mocks.session.mockResolvedValue({ email: 'other@example.com' });
  expect(await getPersonalAvatar()).toEqual({ dataUrl: null });
  await clearPersonalAvatar();
  mocks.session.mockResolvedValue({ email: 'user@example.com' });
  mocks.base.mockReturnValue('https://other.example');
  expect(await getPersonalAvatar()).toEqual({ dataUrl: null });
  mocks.base.mockReturnValue('https://gravity.example');
  expect((await getPersonalAvatar()).dataUrl).toBeTruthy();
  await clearPersonalAvatar(); expect((await getPersonalAvatar()).dataUrl).toBeNull();
});
it('取消文件选择保留原头像，不读取文件', async () => {
  const saved = await pickPersonalAvatar(); mocks.read.mockClear();
  mocks.dialog.mockResolvedValue({ canceled: true, filePaths: [] });
  expect(await pickPersonalAvatar()).toBeNull(); expect(mocks.read).not.toHaveBeenCalled();
  expect(await getPersonalAvatar()).toEqual(saved);
});
it('超限、伪装格式和损坏图片都不覆盖原头像', async () => {
  const saved = await pickPersonalAvatar();
  mocks.stat.mockResolvedValueOnce({ isFile: () => true, size: 6 * 1024 * 1024 });
  await expect(pickPersonalAvatar()).rejects.toThrow('5 MB');
  mocks.read.mockResolvedValueOnce(Buffer.from('<svg>'));
  await expect(pickPersonalAvatar()).rejects.toThrow('格式不支持');
  mocks.decode.mockReturnValueOnce({ isEmpty: () => true });
  await expect(pickPersonalAvatar()).rejects.toThrow('无法读取');
  expect(await getPersonalAvatar()).toEqual(saved);
});
it('选择期间退出或换号不保存到任何账号', async () => {
  mocks.session.mockResolvedValueOnce({ email: 'user@example.com' }).mockResolvedValueOnce({ email: 'other@example.com' });
  await expect(pickPersonalAvatar()).rejects.toThrow('登录账号已变化');
  expect(mocks.values.size).toBe(0);
  mocks.session.mockResolvedValue({ email: null });
  await expect(pickPersonalAvatar()).rejects.toThrow('请先登录');
});
