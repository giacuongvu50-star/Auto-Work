import { expect, it, vi } from "vitest";
import { readDouyinCreatorIdentity } from "./douyin-creator-identity-read";
import { waitForDouyinCreatorId } from "./douyin-identity";

vi.mock("./douyin-identity", () => ({ waitForDouyinCreatorId: vi.fn(async () => "MS4wLjABAAAAabcdefghijklmnop") }));

it("只用本轮创作者首页的本人请求确认身份，并关闭临时标签", async () => {
  const remove = vi.fn(async () => {});
  vi.stubGlobal("chrome", { tabs: { create: vi.fn(async () => ({ id: 42 })), remove } });
  expect(await readDouyinCreatorIdentity()).toBe("MS4wLjABAAAAabcdefghijklmnop");
  expect(waitForDouyinCreatorId).toHaveBeenCalledWith(42, expect.any(Number), 12_000);
  expect(remove).toHaveBeenCalledWith(42);
  vi.unstubAllGlobals();
});

it.each(['missing', 'error'])('前台身份核对失败也关闭自建页：%s', async outcome => {
  const remove = vi.fn(async () => {});
  vi.stubGlobal('chrome', { tabs: { create: vi.fn(async () => ({ id: 43 })), remove } });
  if (outcome === 'error') vi.mocked(waitForDouyinCreatorId).mockRejectedValueOnce(Error('断开'));
  else vi.mocked(waitForDouyinCreatorId).mockResolvedValueOnce(null);
  expect(await readDouyinCreatorIdentity(100, true)).toBeNull();
  expect(remove).toHaveBeenCalledExactlyOnceWith(43);
  vi.unstubAllGlobals();
});
