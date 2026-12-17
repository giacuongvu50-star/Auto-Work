import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
vi.mock("electron", () => ({ app: { getPath: () => "" } }));
import { deleteManagedAsset } from "./assetDelete";

describe("素材安全删除", () => {
  let dir: string, root: string, outside: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "gravity-delete-"));
    root = join(dir, "素材 空格"); mkdirSync(root);
    outside = join(dir, "重要.txt"); writeFileSync(outside, "保留");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  it("删除受管文件，重复清理缺失文件无副作用", () => {
    const file = join(root, "图片.png"); writeFileSync(file, "image");
    deleteManagedAsset(root, file); deleteManagedAsset(root, file);
    expect(existsSync(file)).toBe(false);
  });
  it("拒绝越界、目录、相邻前缀及非绝对路径", () => {
    const adjacent = root + "-other"; mkdirSync(adjacent);
    const file = join(adjacent, "a"); writeFileSync(file, "keep");
    for (const target of [outside, root, file, "relative.png", join(root, "..", "重要.txt")]) {
      expect(() => deleteManagedAsset(root, target)).toThrow();
    }
    expect(existsSync(outside)).toBe(true); expect(existsSync(file)).toBe(true);
  });
  it("拒绝中间目录链接，目标文件保持原样", () => {
    const nested = join(root, "linked"); symlinkSync(dir, nested, "junction");
    expect(() => deleteManagedAsset(root, join(nested, "重要.txt"))).toThrow();
    expect(existsSync(outside)).toBe(true);
  });
  it("拒绝硬链接", () => {
    const file = join(root, "linked.png"); linkSync(outside, file);
    expect(() => deleteManagedAsset(root, file)).toThrow();
    expect(existsSync(file)).toBe(true); expect(existsSync(outside)).toBe(true);
  });
  it("拒绝 Windows ADS、设备名和尾随空格", () => {
    for (const name of ["a.png:stream", "CON.png", "LPT1", "a.png ", "a.png."]) {
      expect(() => deleteManagedAsset(root, join(root, name))).toThrow();
    }
  });
});
