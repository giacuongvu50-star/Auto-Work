import { secureHandle } from "../../ipcSecurity";
import { dialog, nativeImage } from 'electron';
import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolveSession } from '../../auth';
import { apiBaseUrl } from '../../apiClient';
import { deleteSetting, getSetting, setSetting } from '../../storage';

const MAX_BYTES = 5 * 1024 * 1024;

async function accountKey(): Promise<string> {
  const { email } = await resolveSession();
  if (!email) throw new Error('请先登录，再修改头像');
  const identity = JSON.stringify([apiBaseUrl() ?? 'local', email.trim().toLowerCase()]);
  return `personal_avatar:${createHash('sha256').update(identity).digest('hex')}`;
}

export async function getPersonalAvatar() {
  return { dataUrl: getSetting(await accountKey()) };
}

/** 只读取系统选择器选中的文件，保存独立缩略图，不依赖原文件路径。 */
export async function pickPersonalAvatar() {
  const key = await accountKey();
  const selection = await dialog.showOpenDialog({
    title: '选择头像', properties: ['openFile'],
    filters: [{ name: '头像图片', extensions: ['jpg', 'jpeg', 'png'] }],
  });
  if (selection.canceled || !selection.filePaths[0]) return null;
  const path = selection.filePaths[0];
  const info = await stat(path);
  if (!info.isFile() || info.size > MAX_BYTES) throw new Error('请选择不超过 5 MB 的 JPG 或 PNG 图片');
  const bytes = await readFile(path);
  if (bytes.length > MAX_BYTES) throw new Error('头像图片超过 5 MB，请缩小后重试');
  const png = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (!png && !jpeg) throw new Error('头像格式不支持，请选择 JPG 或 PNG 图片');
  const image = nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) throw new Error('无法读取这张图片，请换一张图片重试');
  const { width, height } = image.getSize();
  const side = Math.min(width, height);
  const dataUrl = image.crop({ x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), width: side, height: side })
    .resize({ width: 256, height: 256, quality: 'best' }).toDataURL();
  // 文件选择期间退出或更换账号时，不把头像保存到另一个账号。
  if (await accountKey() !== key) throw new Error('登录账号已变化，请重新选择头像');
  setSetting(key, dataUrl);
  return { dataUrl };
}

export async function clearPersonalAvatar() {
  deleteSetting(await accountKey());
  return { dataUrl: null };
}

export function registerPersonalAvatarIpc() {
  secureHandle('settings:get-avatar', getPersonalAvatar);
  secureHandle('settings:pick-avatar', pickPersonalAvatar);
  secureHandle('settings:clear-avatar', clearPersonalAvatar);
}
