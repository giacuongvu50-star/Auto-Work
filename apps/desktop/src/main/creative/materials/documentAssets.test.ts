import { describe, it, expect, vi } from 'vitest';
import { readFile, mkdtemp, writeFile, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { extractDocument, importDocumentAssets } from './documentAssets';

const worker = resolve('apps/desktop/scripts/document-text-worker.cjs');
const fixture = (ext: string) => readFile(resolve(`apps/desktop/src/main/__fixtures__/documents/sample.${ext}`));
describe('文档素材导入', () => {
  it('按演示顺序提取 PPT，保留空白页提示', async () => {
    const result = await extractDocument(await fixture('pptx'), 'pptx', worker);
    expect(result.text).toContain('产品功能介绍');
    expect(result.text.indexOf('产品功能介绍')).toBeLessThan(result.text.indexOf('生成路演PPT'));
    expect(result.text).toContain('第 3 页');
    expect(result.warnings.join(' ')).toContain('空白或纯图片页面');
  });
  it('读取 DOCX 中文', async () => {
    const result = await extractDocument(await fixture('docx'), 'docx', worker);
    expect(result.text).toContain('把计划拆成执行步骤');
  });
  it('读取 PDF 两页文字', async () => {
    const result = await extractDocument(await fixture('pdf'), 'pdf', worker);
    expect(result.text).toContain('Product feature reference');
    expect(result.text).toContain('第 2 页');
    expect(result.text).toContain('Create a presentation');
  });
  it('拒绝损坏文件、旧版格式和过大文件', async () => {
    await expect(extractDocument(Buffer.from('broken'), 'pptx', worker)).rejects.toThrow('无法读取');
    await expect(extractDocument(Buffer.from('old'), 'ppt', worker)).rejects.toThrow('另存');
    await expect(extractDocument(Buffer.alloc(31 * 1024 * 1024), 'txt', worker)).rejects.toThrow('30 MB');
  });
  it('拒绝空文本和非法编码，并标记截断', async () => {
    await expect(extractDocument(Buffer.from('  '), 'txt', worker)).rejects.toThrow('没有');
    await expect(extractDocument(Buffer.from([255]), 'txt', worker)).rejects.toThrow('UTF-8');
    const result = await extractDocument(Buffer.from('字'.repeat(80001)), 'md', worker);
    expect(result.text.length).toBe(80000);
    expect(result.warnings[0]).toContain('截断');
  });
  it('批量部分失败保留成功项；保存失败清理副本', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gravity-document-test-'));
    try {
      const good = join(dir, '说明.txt'), bad = join(dir, '旧版.ppt');
      await writeFile(good, '真实产品功能'); await writeFile(bad, 'broken');
      const save = vi.fn().mockResolvedValue({ inserted: true });
      const result = await importDocumentAssets([good, bad], join(dir, 'assets'), worker, save, () => {});
      expect(result[0].id).toBeTruthy(); expect(result[1].error).toContain('另存');
      expect(save.mock.calls[0][0]).toMatchObject({ type: 'text', body: '真实产品功能' });
      expect(await readFile(save.mock.calls[0][0].filePath, 'utf8')).toBe('真实产品功能');
      await importDocumentAssets([good], join(dir, 'failed'), worker, async () => { throw Error('保存失败'); }, () => {});
      expect(await readdir(join(dir, 'failed'))).toEqual([]);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  it('会话撤销不写入其他档案', async () => {
    const save = vi.fn();
    const result = await importDocumentAssets(['any.txt'], '/unused', worker, save, () => { throw Error('会话已变化'); });
    expect(result[0].error).toContain('会话已变化'); expect(save).not.toHaveBeenCalled();
  });
});
