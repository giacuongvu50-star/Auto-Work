import { readFile, stat, mkdir, writeFile, unlink } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import type { Asset } from '@gravity/core';

export const documentExtensions = ['pptx', 'docx', 'pdf', 'txt', 'md'];
export interface DocumentImportResult { name: string; id?: string; warnings?: string[]; error?: string }
interface ExtractedDocument { text: string; warnings: string[] }

export async function extractDocument(bytes: Buffer, ext: string, workerPath: string): Promise<ExtractedDocument> {
  if (!documentExtensions.includes(ext)) throw Error('暂不支持此格式；旧版 PPT/DOC 请先另存为 PPTX/DOCX。');
  if (bytes.length > 30 * 1024 * 1024) throw Error('文件超过 30 MB，请拆分后重试。');
  if (!bytes.length) throw Error('文件为空，请选择有内容的文档。');
  if (ext === 'txt' || ext === 'md') {
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { throw Error('文本编码无法识别，请另存为 UTF-8 后重试。'); }
    if (text.includes('\0')) throw Error('文件不是可读取的文本，请检查格式。');
    if (!text.trim()) throw Error('文档没有可读取的文字。');
    return { text: text.slice(0, 80000), warnings: text.length > 80000 ? ['正文超过 80,000 字，已截断'] : [] };
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerPath, { workerData: { bytes, ext }, resourceLimits: { maxOldGenerationSizeMb: 256 } });
    const timer = setTimeout(() => { void worker.terminate(); reject(Error('文档读取超时，请拆分文档后重试。')); }, 30000);
    worker.once('message', (result: ExtractedDocument & { error?: string }) => {
      clearTimeout(timer); void worker.terminate();
      if (result.error) reject(Error(result.error));
      else resolve({ text: result.text, warnings: [...result.warnings, '仅提取文档文字，未识别图片内容、版式和动画'] });
    });
    worker.once('error', () => { clearTimeout(timer); reject(Error('文档读取失败，请另存为新版格式后重试。')); });
    worker.once('exit', () => { clearTimeout(timer); reject(Error('文档读取中断，请拆分后重试。')); });
  });
}

/** 逐文件提交，局部失败不会掩盖已成功保存的素材。调用方锁定会话与工作空间。 */
export async function importDocumentAssets(paths: string[], dir: string, workerPath: string,
  save: (asset: Asset) => Promise<unknown>, assertCurrent: () => void): Promise<DocumentImportResult[]> {
  if (paths.length > 10) throw Error('每次最多导入 10 个文档，请分批选择。');
  const results: DocumentImportResult[] = [];
  for (const path of paths) {
    let dest: string | undefined;
    try {
      assertCurrent();
      const info = await stat(path);
      if (!info.isFile()) throw Error('请选择常规文档文件。');
      if (info.size > 30 * 1024 * 1024) throw Error('文件超过 30 MB，请拆分后重试。');
      const ext = extname(path).slice(1).toLowerCase();
      const bytes = await readFile(path);
      const result = await extractDocument(bytes, ext, workerPath);
      if (!result.text.trim()) result.warnings.push('未提取到文字；扫描件请先识别文字后重新导入');
      assertCurrent();
      const id = `asset_${randomUUID()}`;
      await mkdir(dir, { recursive: true });
      dest = join(dir, `${id}.${ext}`);
      await writeFile(dest, bytes, { flag: 'wx' });
      assertCurrent();
      await save({ id, kind: 'real', type: 'text', title: basename(path), filePath: dest,
        body: result.text || undefined, tags: ['导入文档', ext.toUpperCase(), ...result.warnings], createdAt: Date.now() });
      results.push({ name: basename(path), id, warnings: result.warnings });
    } catch (error) {
      if (dest) await unlink(dest).catch(() => {});
      results.push({ name: basename(path), error: error instanceof Error ? error.message : '导入失败，请重试。' });
    }
  }
  return results;
}
