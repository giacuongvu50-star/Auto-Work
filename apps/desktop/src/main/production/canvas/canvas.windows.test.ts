import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { assertWindowsAssetName, checkedAssetPath } from '../../assets/library/assetOpen';
import { validateLocalMediaPathLexical } from '../../mediaProtocol';
import { fileUrl } from '../../../renderer/src/lib/fileUrl';
import { sanitizeCanvasExportFilename } from './canvasIpc';

const tempDirs: string[] = [];
afterEach(() => {
  for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('Gravity Canvas Windows 跨平台兼容校验', () => {
  it('清洗导出文件名中的 Windows 非法字符、尾随点空格和保留设备名', () => {
    expect(sanitizeCanvasExportFilename('镜 1: 咖啡/特写?.mp4')).toBe('镜 1_ 咖啡_特写_.mp4');
    expect(sanitizeCanvasExportFilename('最终成片 . . ')).toBe('最终成片');
    expect(sanitizeCanvasExportFilename('', 'LPT¹.mp4')).toBe('_LPT¹.mp4');
    expect(sanitizeCanvasExportFilename('CON.mp4')).toBe('_CON.mp4');
    expect(sanitizeCanvasExportFilename('   ', 'reel.mp4')).toBe('reel.mp4');
  });

  it('fileUrl 正确编码 Windows 盘符路径、扩展长度路径与中文空格目录', () => {
    expect(fileUrl('C:\\Users\\张三 空间\\AppData\\Roaming\\@gravity\\desktop\\frame 1.jpg')).toBe(
      'file:///C:/Users/%E5%BC%A0%E4%B8%89%20%E7%A9%BA%E9%97%B4/AppData/Roaming/%40gravity/desktop/frame%201.jpg'
    );
    expect(fileUrl('\\\\?\\D:\\视频素材\\canvas\\poster.jpg')).toBe(
      'file:///D:/%E8%A7%86%E9%A2%91%E7%B4%A0%E6%9D%90/canvas/poster.jpg'
    );
  });

  it('assertWindowsAssetName 拒绝非法路径并放行画布标准路径', () => {
    expect(() => assertWindowsAssetName('canvas\\abc\\tts_node_123.mp3')).not.toThrow();
    expect(() => assertWindowsAssetName('canvas\\abc\\CON.mp4')).toThrow();
    expect(() => assertWindowsAssetName('canvas\\abc\\bad:ads.mp4')).toThrow();
  });

  it('checkedAssetPath 支持校验画布生成的合法 MP3/WAV 配音并拦截伪造音频', async () => {
    const root = mkdtempSync(join(tmpdir(), 'gravity-canvas-win-audio-'));
    tempDirs.push(root);

    const mp3Path = join(root, 'voice.mp3');
    writeFileSync(mp3Path, Buffer.concat([Buffer.from('ID3'), Buffer.alloc(32)]));
    await expect(checkedAssetPath(root, mp3Path, 'media')).resolves.toBeTruthy();

    const wavPath = join(root, 'voice.wav');
    const wavHeader = Buffer.alloc(32);
    wavHeader.write('RIFF', 0, 'ascii');
    wavHeader.write('WAVE', 8, 'ascii');
    writeFileSync(wavPath, wavHeader);
    await expect(checkedAssetPath(root, wavPath, 'media')).resolves.toBeTruthy();

    const fakeMp3 = join(root, 'spoof.mp3');
    writeFileSync(fakeMp3, Buffer.from('not-real-audio-data'));
    await expect(checkedAssetPath(root, fakeMp3, 'media')).rejects.toThrow(/格式与文件类型不符/);
  });

  it('validateLocalMediaPathLexical 在 Windows 下放行合法素材并拦截跨盘/越权/保留名/数据库路径', () => {
    const root = 'C:\\Users\\张三 空间\\AppData\\Roaming\\@gravity\\desktop\\assets';

    // 同盘符大小写混合与 \\?\ 扩展长路径均合法放行
    expect(
      validateLocalMediaPathLexical(root, 'c:\\Users\\张三 空间\\AppData\\Roaming\\@gravity\\desktop\\assets\\default\\canvas\\frame 1.jpg', 'win32')
    ).toBe('c:\\Users\\张三 空间\\AppData\\Roaming\\@gravity\\desktop\\assets\\default\\canvas\\frame 1.jpg');
    expect(
      validateLocalMediaPathLexical(root, '\\\\?\\C:\\Users\\张三 空间\\AppData\\Roaming\\@gravity\\desktop\\assets\\default\\canvas\\voice.m4a', 'win32')
    ).toBe('C:\\Users\\张三 空间\\AppData\\Roaming\\@gravity\\desktop\\assets\\default\\canvas\\voice.m4a');

    // 越权目录、跨盘、非媒体数据库、保留设备名与 ADS 全部拦截
    expect(validateLocalMediaPathLexical(root, 'C:\\Users\\张三 空间\\AppData\\Roaming\\@gravity\\desktop\\gravity.db', 'win32')).toBeNull();
    expect(validateLocalMediaPathLexical(root, `${root}\\..\\gravity.db`, 'win32')).toBeNull();
    expect(validateLocalMediaPathLexical(root, 'D:\\assets\\frame.png', 'win32')).toBeNull();
    expect(validateLocalMediaPathLexical(root, `${root}\\default\\CON.png`, 'win32')).toBeNull();
    expect(validateLocalMediaPathLexical(root, `${root}\\default\\frame.png:ads`, 'win32')).toBeNull();
    expect(validateLocalMediaPathLexical(root, `${root}\\default\\secret.sqlite`, 'win32')).toBeNull();
  });
});
