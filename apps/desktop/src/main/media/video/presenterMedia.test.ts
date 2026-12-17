import { afterEach, expect, it, vi } from "vitest";
const fixtures = vi.hoisted(() => ({ dialog: vi.fn(), dimensions: { width: 512, height: 512 } }));
vi.mock("electron", () => ({ dialog: { showOpenDialog: fixtures.dialog }, nativeImage: {
  createFromPath: () => ({ getSize: () => fixtures.dimensions, isEmpty: () => false }),
  createFromBuffer: () => ({ toPNG: () => Buffer.from("converted png"), isEmpty: () => false }),
} }));
vi.mock("node:fs", () => ({ statSync: () => ({ size: 1024 }), readFileSync: () => Buffer.from("photo") }));
import { pickPresenterMedia, presenterMediaBytes } from "./presenterMedia";
afterEach(() => { fixtures.dimensions = { width: 512, height: 512 }; });
it("素材只允许通过文件选择器指定，并绑定素材用途和当前档案", async () => {
  fixtures.dialog.mockResolvedValue({ canceled: false, filePaths: ["/test/me.jpg"] });
  const files = await pickPresenterMedia("portrait", "p");
  expect(files[0].name).toBe("me.jpg");
  expect(presenterMediaBytes(files[0].id, "portrait", "p").toString()).toBe("converted png");
  expect(() => presenterMediaBytes("/private/file", "portrait", "p")).toThrow(/重新选择/);
  expect(() => presenterMediaBytes(files[0].id, "portrait", "other")).toThrow(/重新选择/);
  expect(() => presenterMediaBytes(files[0].id, "cutaway", "p")).toThrow(/重新选择/);
});
it("取消选择不替换已有素材，超出供应商尺寸限制提前拒绝", async () => {
  fixtures.dialog.mockResolvedValue({ canceled: true, filePaths: [] });
  expect(await pickPresenterMedia("portrait", "p")).toEqual([]);
  fixtures.dialog.mockResolvedValue({ canceled: false, filePaths: ["/test/tiny.jpg"] });
  fixtures.dimensions = { width: 100, height: 100 };
  await expect(pickPresenterMedia("portrait", "p")).rejects.toThrow(/256/);
});
