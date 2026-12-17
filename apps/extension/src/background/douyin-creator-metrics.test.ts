import { expect, it, vi } from "vitest";
import { readDouyinCreatorMetrics } from "./douyin-creator-metrics";

it("临时激活管理页，等精确指标加载后恢复原标签", async () => {
  const update = vi.fn(async () => {});
  const remove = vi.fn(async () => {});
  const exact = { value: 0, rawText: "0", precision: "exact", missingReason: null };
  const sendMessage = vi.fn()
    .mockResolvedValueOnce({ metrics: null })
    .mockResolvedValue({ metrics: { likes: exact, comments: exact, favorites: exact } });
  vi.stubGlobal("chrome", { tabs: {
    query: vi.fn(async () => [{ id: 7 }]),
    create: vi.fn(async () => ({ id: 8 })), sendMessage, remove, update,
  } });
  const result = await readDouyinCreatorMetrics({ text: "作品", publishedAt: "2026年09月30日 11:29" });
  expect(result?.likes.value).toBe(0);
  expect(chrome.tabs.create).toHaveBeenCalledWith({ url: "https://creator.douyin.com/creator-micro/content/manage", active: true });
  expect(sendMessage).toHaveBeenCalledTimes(2);
  expect(remove).toHaveBeenCalledWith(8);
  expect(update).toHaveBeenCalledWith(7, { active: true });
  vi.unstubAllGlobals();
});
