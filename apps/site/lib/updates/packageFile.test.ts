import { afterEach, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectPackageFile } from "./packageFile";
const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "gravity-package-test-")); dirs.push(dir);
  const root = join(dir, "releases"); await mkdir(root);
  return { dir, root };
}
it("streams a multi-chunk package with exact size and checksum", async () => {
  const { root } = await fixture();
  const bytes = Buffer.alloc(1024 * 1024 + 17, 91);
  const path = join(root, "setup.exe"); await writeFile(path, bytes);
  const result = await inspectPackageFile(root, path);
  expect(result.sizeBytes).toBe(bytes.length);
  expect(result.sha512).toBe(createHash("sha512").update(bytes).digest("base64"));
});
it("rejects traversal and similarly prefixed sibling directories", async () => {
  const { dir, root } = await fixture();
  const sibling = join(dir, "releases-private"); await mkdir(sibling);
  const file = join(sibling, "secret"); await writeFile(file, "secret");
  await expect(inspectPackageFile(root, file)).rejects.toThrow("目录之内");
  await expect(inspectPackageFile(root, root)).rejects.toThrow("目录之内");
});
it.skipIf(process.platform === "win32")("rejects a symlink escaping the release root", async () => {
  const { dir, root } = await fixture();
  const outside = join(dir, "secret"); await writeFile(outside, "secret");
  const link = join(root, "setup.zip"); await symlink(outside, link);
  await expect(inspectPackageFile(root, link)).rejects.toThrow("实际指向");
});
it("rejects directories rather than hashing them as packages", async () => {
  const { root } = await fixture(); const nested = join(root, "folder"); await mkdir(nested);
  await expect(inspectPackageFile(root, nested)).rejects.toThrow();
});
