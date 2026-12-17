import { lstatSync, realpathSync, unlinkSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { app } from "electron";
import { assertWindowsAssetName } from "./assetOpen";

function inside(root: string, target: string): boolean {
  const part = relative(root, target);
  return part !== "" && part !== ".." && !part.startsWith(`..${sep}`) && !isAbsolute(part);
}

/** 删除仅限应用管理的常规素材文件；路径来自数据库也必须重新验证。 */
export function deleteManagedAsset(root: string, input: unknown): void {
  if (typeof input !== "string" || !isAbsolute(input) || input.includes("\0")) throw new Error("素材删除路径无效");
  const base = resolve(root), target = resolve(input);
  if (!inside(base, target)) throw new Error("不能删除素材目录外的文件");
  // 所有平台拒绝不便于跨设备解释的 Windows 名称，包含 ADS 和设备名。
  assertWindowsAssetName(relative(base, target));
  try {
    let cursor = target;
    for (;;) {
      const stat = lstatSync(cursor);
      if (stat.isSymbolicLink()) throw new Error("不能删除链接指向的素材");
      // Windows 路径比较不区分大小写，不能靠原始字符串判断已到根目录。
      if (relative(base, cursor) === "") break;
      const parent = dirname(cursor);
      if (parent === cursor) throw new Error("素材目录检查未能到达允许的根目录");
      cursor = parent;
    }
    const actualRoot = realpathSync(base), actual = realpathSync(target);
    if (!inside(actualRoot, actual)) throw new Error("素材删除路径超出允许范围");
    const before = lstatSync(target);
    if (!before.isFile() || before.nlink !== 1) throw new Error("只能删除独立的常规素材文件");
    const after = lstatSync(target);
    if (after.isSymbolicLink() || after.dev !== before.dev || after.ino !== before.ino || realpathSync(target) !== actual) {
      throw new Error("素材在删除检查时发生变化");
    }
    unlinkSync(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
}

/** 元数据删除后尽力清理；不把路径或用户文件内容写入日志。 */
export function cleanupAssetFile(input: unknown): void {
  if (input === null || input === undefined) return;
  try {
    deleteManagedAsset(resolve(app.getPath("userData"), "assets"), input);
  } catch {
    console.warn("[gravity] 素材文件未清理：路径不安全或文件被占用，文件已保留");
  }
}
