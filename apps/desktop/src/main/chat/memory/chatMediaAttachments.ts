import { copyFileSync, mkdirSync, statSync, unlinkSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { genId, type ChatAttachment } from '@gravity/core';

export const CHAT_MEDIA_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'mp4', 'mov', 'webm', 'm4v'];
/** Validate the entire selection before copying; a partial import never looks like a complete one. */
export function copyChatMedia(paths: string[], dir: string): ChatAttachment[] {
  if (paths.length > 4) throw new Error('一次最多添加 4 个参考文件，请少选一些。');
  const prepared = paths.map(src => {
    const ext = extname(src).slice(1).toLowerCase();
    if (!CHAT_MEDIA_EXTENSIONS.includes(ext)) throw new Error('请选择 PNG、JPG、WebP、GIF 图片或 MP4、MOV、WebM、M4V 视频。');
    const stat = statSync(src);
    if (!stat.isFile() || stat.size === 0) throw new Error(`${basename(src)} 无法读取，请选择有效文件。`);
    if (stat.size > 200 * 1024 * 1024) throw new Error(`${basename(src)} 超过 200 MB，请先截取一小段再添加。`);
    return { src, ext, size: stat.size };
  });
  mkdirSync(dir, { recursive: true });
  const copied: string[] = [];
  try {
    return prepared.map(({ src, ext, size }) => {
      const id = genId('att'), filePath = join(dir, `${id}.${ext}`);
      copied.push(filePath);
      copyFileSync(src, filePath);
      return { id, name: basename(src), size, ext, filePath };
    });
  } catch (error) {
    copied.forEach(path => { try { unlinkSync(path); } catch {} });
    throw error;
  }
}
