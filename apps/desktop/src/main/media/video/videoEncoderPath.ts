import { existsSync } from 'node:fs';
import { win32 } from 'node:path';

/** Windows 包显式携带 x64 编码器，避免 ARM64 在模块导入时被依赖拒绝。 */
export function resolveVideoEncoderPath(options: {
 platform: string; arch: string; resourcesPath?: string;
 exists: (path: string) => boolean; loadInstaller: () => { path: string };
}): string {
 if (options.platform === 'win32' && options.resourcesPath) {
  const bundled = win32.join(options.resourcesPath, 'ffmpeg', 'ffmpeg.exe');
  if (options.exists(bundled)) return bundled;
 }
 if (options.platform === 'win32' && options.arch === 'arm64') {
  throw new Error('未找到 Windows 视频编码器，请重新安装完整版本后再制作视频。');
 }
 const path = options.loadInstaller().path;
 if (!options.exists(path)) throw new Error('视频编码器文件缺失，请重新安装完整版本。');
 return path;
}

export function videoEncoderPath(): string {
 return resolveVideoEncoderPath({ platform: process.platform, arch: process.arch,
  resourcesPath: process.resourcesPath, exists: existsSync,
  // 延迟读取：视频工具缺失不能阻止工作空间启动。
  loadInstaller: () => require('@ffmpeg-installer/ffmpeg'),
 });
}
