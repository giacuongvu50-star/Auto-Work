import { readFile, stat } from 'node:fs/promises';
import sharp from 'sharp';

const maxInput = 32 * 1024 * 1024;
const maxPng = 5 * 1024 * 1024;

async function readReference(source: string) {
  if (source.startsWith('data:')) {
    if (source.length > 4 * Math.ceil(maxInput / 3) + 64) throw Error('参考图过大，请换用 32 MB 以内的图片');
    const header = /^data:image\/(?:png|jpe?g|webp);base64,/i.exec(source);
    if (!header) throw Error('请使用 PNG、JPEG 或 WebP 参考图');
    return Buffer.from(source.slice(header[0].length), 'base64');
  }
  const info = await stat(source).catch(() => null);
  if (!info?.isFile()) throw Error('找不到参考图，请重新连接上游图片节点');
  if (info.size > maxInput) throw Error('参考图过大，请换用 32 MB 以内的图片');
  return readFile(source).catch(() => { throw Error('无法读取参考图，请检查文件权限'); });
}

async function encodeReference(source: string) {
  const bytes = await readReference(source);
  const image = sharp(bytes, { limitInputPixels: 48000000 });
  const meta = await image.metadata().catch(() => null);
  if (!meta || !['jpeg', 'webp', 'png'].includes(meta.format)) throw Error('参考图已损坏或不支持，请换用 PNG、JPEG 或 WebP');
  if (meta.width / meta.height < 0.4 || meta.width / meta.height > 2.5)
    throw Error('参考图过宽或过高，请将宽高比调整到 2:5 至 5:2 之间');
  if (Math.min(meta.width, meta.height) < 256) throw Error('参考图短边不足 256 像素，请换用清晰图片');
  // Keep the original files untouched. Check raw bytes before base64 expansion.
  for (const edge of [5760, 2048, 1536, 1280, 1024]) {
    const png = await image.clone().rotate().resize(edge, edge, { fit: 'inside', withoutEnlargement: true })
      .png().toBuffer().catch(() => { throw Error('参考图转码失败，请检查图片是否完整'); });
    if (png.length <= maxPng) return 'data:image/png;base64,' + png.toString('base64');
  }
  throw Error('参考图压缩后仍超过 5 MB，请更换图片');
}

export async function canvasH3References(sources: string[]) {
  const refs: string[] = [];
  // The first frame takes precedence over other upstream references.
  for (const source of new Set(sources)) {
    const ref = await encodeReference(source);
    if (!refs.includes(ref)) refs.push(ref);
    if (refs.length === 2) break;
  }
  return refs;
}
