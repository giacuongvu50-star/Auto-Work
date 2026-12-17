import { execFile } from 'node:child_process';
import { join, win32 } from 'node:path';
import { readFileSync } from 'node:fs';

export class GeneratedImageTextError extends Error {
  constructor() { super('无字画面中仍检测到文字，自动重绘未消除。本次未保存；如需卡片标题或标签，请选择“中文配图”单独排版。'); this.name = 'GeneratedImageTextError'; }
}

export function containsGeneratedText(lines: { text: string; confidence: number }[]): boolean {
  const words = lines.filter(line => /[a-zA-Z\u4e00-\u9fff]{3,}/.test(line.text));
  // Garbled UI labels often receive Vision's low 0.30 confidence even though
  // several labels are visibly present. Aggregate evidence, not just one word.
  return words.some(line => line.confidence >= 0.35)
    || words.filter(line => line.confidence >= 0.2).length >= 3;
}

/** Inspect raw generated art before adding approved Chinese typography. No upload or paid call. */
export async function assertNoGeneratedText(bytes: Uint8Array, hasReference: boolean): Promise<void> {
  if (hasReference || !['darwin', 'win32'].includes(process.platform)) return;
  const windows = process.platform === 'win32';
  const command = windows
    ? win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : join(__dirname, 'image-text-check');
  const args = windows ? ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', readFileSync(join(__dirname, 'image-text-check.ps1'), 'utf8')] : [];
  const lines = await new Promise<{ text: string; confidence: number }[]>((resolve, reject) => {
    const child = execFile(command, args, { timeout: windows ? 30_000 : 15_000, maxBuffer: 1024 * 1024, windowsHide: true }, (error, stdout) => {
      if (error) { reject(new Error(windows ? 'Windows 图片文字检测未完成，本次未保存。请确认系统已安装中文或英文 OCR 语言包后重试。' : '图片文字检测未完成，本次未保存，请重试')); return; }
      try { const result = JSON.parse(stdout); if (!Array.isArray(result)) throw new Error(); resolve(result); }
      catch { reject(new Error('图片文字检测结果无效，本次未保存，请重试')); }
    });
    child.stdin?.on('error', () => {});
    child.stdin?.end(windows ? Buffer.from(bytes).toString('base64') : Buffer.from(bytes));
  });
  if (containsGeneratedText(lines)) throw new GeneratedImageTextError();
}
