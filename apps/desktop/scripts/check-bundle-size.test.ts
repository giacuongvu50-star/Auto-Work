import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";

const script = fileURLToPath(new URL("./check-bundle-size.ts", import.meta.url));
const directories: string[] = [];
afterEach(() => { for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function fixture(files: Record<string, number>) {
  const dir = mkdtempSync(join(tmpdir(), "gravity 中文 空格-bundle-"));
  directories.push(dir);
  mkdirSync(join(dir, "out"));
  for (const [name, size] of Object.entries(files)) {
    const path = join(dir, "out", name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, Buffer.alloc(size));
  }
  return () => execFileSync(process.execPath, ["--import", import.meta.resolve("tsx"), script], { cwd: dir, encoding: "utf8", stdio: "pipe" });
}
const base = { "main/index.js": 1024, "preload/index.js": 1024, "renderer/assets/index.js": 1024 };
it("统计真实字节及嵌套 JS/CSS，忽略字体和分析报告", () => {
  const run = fixture({ ...base, "renderer/assets/style.css": 1024, "renderer/font.ttf": 2000000, "renderer/bundle.html": 2000000 });
  const output = run();
  expect(output).toMatch(/renderer \(browser\)\s+2\.0 KB/);
  expect(output).toMatch(/main \(Node\)\s+1\.0 KB/);
});
it("目录为空或缺少任一目标产物时失败", () => {
  for (const files of [{}, { "main/index.js": 1024 }]) expect(fixture(files)).toThrow();
});
it("任一分组超过预算均失败，不再把空匹配算作通过", () => {
  for (const [path, bytes] of [["main/index.js", 6 * 1024 * 1024], ["preload/index.js", 201 * 1024], ["renderer/assets/index.js", 3 * 1024 * 1024]] as const) {
    expect(fixture({ ...base, [path]: bytes })).toThrow();
  }
});

it("新版 renderer 预算仍严格限制所有 JS 与 CSS 的总和",()=>{
  const limit=Math.floor(2.75*1024*1024);
  expect(fixture({...base,"renderer/assets/index.js":limit-1024,"renderer/assets/style.css":1024})).not.toThrow();
  expect(fixture({...base,"renderer/assets/index.js":limit-1024,"renderer/assets/style.css":1025})).toThrow();
});
