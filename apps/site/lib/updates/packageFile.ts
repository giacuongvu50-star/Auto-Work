import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";

function inside(root: string, file: string): boolean {
  const path = relative(root, file);
  return !!path && path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

/** Read runtime-managed release packages in bounded chunks, never into one large Buffer. */
export async function inspectPackageFile(rootPath: string, filePath: string) {
  const root = resolve(rootPath);
  const full = resolve(filePath);
  if (!inside(root, full)) throw new Error("filePath 必须位于更新包目录之内");
  const [actualRoot, actualFile] = await Promise.all([realpath(root), realpath(full)]);
  if (!inside(actualRoot, actualFile)) throw new Error("filePath 实际指向更新包目录之外");
  const file = await open(actualFile, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const before = await file.stat();
    if (!before.isFile()) throw new Error("filePath 不是文件");
    const hash = createHash("sha512");
    let sizeBytes = 0;
    for await (const chunk of file.createReadStream({ autoClose: false, highWaterMark: 256 * 1024 })) {
      sizeBytes += chunk.length;
      hash.update(chunk);
    }
    const after = await file.stat();
    if (before.size !== sizeBytes || after.size !== sizeBytes || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) {
      throw new Error("校验期间安装包发生变化，请上传完成后重新登记");
    }
    return { filePath: actualFile, sizeBytes, sha512: hash.digest("base64") };
  } finally { await file.close(); }
}
