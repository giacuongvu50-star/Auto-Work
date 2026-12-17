import { beforeEach, describe, expect, it, vi } from "vitest";

// 在所有测试机上使用 Windows 路径语义；不冒充 Windows 文件系统实机验收。
vi.mock("node:path", async () => (await vi.importActual<typeof import("node:path")>("node:path")).win32);
vi.mock("electron", () => ({ app: { getPath: () => "C:\\Data" } }));
const fs = vi.hoisted(() => ({ lstatSync: vi.fn(), realpathSync: vi.fn(), unlinkSync: vi.fn() }));
vi.mock("node:fs", () => fs);
import { deleteManagedAsset } from "./assetDelete";

describe("Windows 素材删除路径语义", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    let visits = 0;
    fs.lstatSync.mockImplementation(() => {
      if (++visits > 12) throw new Error("路径遍历未终止");
      return { isSymbolicLink: () => false, isFile: () => true, nlink: 1, dev: 1, ino: 2 };
    });
    fs.realpathSync.mockImplementation((path: string) => path.toLowerCase());
  });
  it.each([
    ["C:\\Users\\Owner\\Assets", "c:\\users\\owner\\assets\\中文 空格\\图.png"],
    ["\\\\Server\\Share\\Assets", "\\\\server\\share\\assets\\图.png"],
  ])("大小写不同的受管路径可终止遍历并删除：%s", (root, file) => {
    expect(() => deleteManagedAsset(root, file)).not.toThrow();
    expect(fs.unlinkSync).toHaveBeenCalledWith(file);
    expect(fs.lstatSync.mock.calls.length).toBeLessThan(12);
  });
  it("拒绝其他盘符和其他 UNC 共享", () => {
    expect(() => deleteManagedAsset("C:\\Assets", "D:\\Assets\\图.png")).toThrow();
    expect(() => deleteManagedAsset("\\\\server\\share\\Assets", "\\\\server\\other\\Assets\\图.png")).toThrow();
    expect(fs.unlinkSync).not.toHaveBeenCalled();
  });
});
