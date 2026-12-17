import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  apiMode: vi.fn(() => true), purgeAsset: vi.fn(), localPurge: vi.fn(),
  cleanup: vi.fn(),
}));
vi.mock("./apiClient", () => ({ apiMode: mocks.apiMode, apiV1: { purgeAsset: mocks.purgeAsset } }));
vi.mock("./localRepo", () => ({ purgeAsset: mocks.localPurge }));
vi.mock("./events", () => ({ emitToRenderer: vi.fn() }));
vi.mock("./assets/library/assetDelete", () => ({ cleanupAssetFile: mocks.cleanup }));
import { purgeAsset } from "./repo";

describe("purgeAsset 本地文件清理", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.apiMode.mockReturnValue(true); });

  it("服务端成功后删除返回的本地文件", async () => {
    mocks.purgeAsset.mockResolvedValue({ ok: true, filePath: "/tmp/cover.png" });
    await purgeAsset("a-1");
    expect(mocks.purgeAsset).toHaveBeenCalledWith("a-1");
    expect(mocks.cleanup).toHaveBeenCalledWith("/tmp/cover.png");
  });

  it("服务端失败不删除本地文件", async () => {
    mocks.purgeAsset.mockRejectedValue(new Error("HTTP 404"));
    await expect(purgeAsset("a-1")).rejects.toThrow("HTTP 404");
    expect(mocks.cleanup).not.toHaveBeenCalled();
  });

  it("纯文字素材无需删除文件", async () => {
    mocks.purgeAsset.mockResolvedValue({ ok: true, filePath: null });
    await purgeAsset("a-1");
    expect(mocks.cleanup).toHaveBeenCalledWith(null);
  });

  it("本地模式使用本地仓库", async () => {
    mocks.apiMode.mockReturnValue(false);
    await purgeAsset("a-1");
    expect(mocks.localPurge).toHaveBeenCalledWith("a-1");
    expect(mocks.purgeAsset).not.toHaveBeenCalled();
  });
});
