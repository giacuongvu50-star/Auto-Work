import { runVideoEncoder } from './explainerRender';

export async function checkLocalMedia(): Promise<string> {
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 10000);
  try {
    const { default: sharp } = await import('sharp');
    await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } }).png().toBuffer();
  } catch {
    clearTimeout(timeout);
    return '图片处理不可用，请重新安装 Sharp';
  }
  try {
    await runVideoEncoder(['-f','lavfi','-i','color=s=64x64:d=0.2','-f','lavfi','-i','anullsrc',
      '-vf','scale=32:32:force_original_aspect_ratio=decrease,crop=trunc(iw/2)*2:trunc(ih/2)*2,pad=32:32',
      '-t','0.2','-c:v','libx264','-c:a','aac','-f','null','-'], process.cwd(), abort.signal);
    return '就绪';
  } catch {
    return '视频编码不可用，请检查 FFmpeg 安装';
  } finally {
    clearTimeout(timeout);
  }
}
