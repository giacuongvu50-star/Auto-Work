import { rm } from 'node:fs/promises';

/** Chromium / 杀毒软件可能短暂占用 Windows 文件，清理失败不能覆盖制作结果。 */
export async function cleanupReferenceFiles(paths: string[]): Promise<void> {
  await Promise.all(paths.map(async path => {
    for (let attempt = 0; ; attempt++) {
      try { await rm(path, { recursive: true, force: true }); return; }
      catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (attempt < 4 && ['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'].includes(code ?? '')) {
          await new Promise(resolve => setTimeout(resolve, 100 * (attempt + 1)));
          continue;
        }
        console.warn('[gravity] 参考临时文件未能清理', path, error);
        return;
      }
    }
  }));
}
