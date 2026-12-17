import { describe, expect, it } from "vitest";
import { listReferences } from "./referenceManager";
import { XhsReferenceAdapter } from "./adapters/xhs";

describe("ReferenceAdapter 抽象(评审 §17 reference videos Phase 1)", () => {
  it("XhsReferenceAdapter.healthcheck Phase 1 stub 返 ok", async () => {
    const adapter = new XhsReferenceAdapter();
    const r = await adapter.healthcheck("mock-account");
    expect(r.ok).toBe(true);
  });

  it("listReferences 走默认 mock xhs adapter(Phase 1 stub)", async () => {
    const items = await listReferences("xiaohongshu", "mock-account");
    expect(items.items.length).toBeGreaterThan(0);
    expect(items.nextCursor).toBeNull();
    // 每条都满足 CollectedItem 形状
    for (const it of items.items) {
      expect(it.platformNoteId).toMatch(/^[a-f0-9]{24}$/);
      expect(it.platformUrl).toMatch(/^https:\/\/www\.xiaohongshu\.com\/explore\/[a-f0-9]{24}$/);
      expect(it.title.length).toBeGreaterThan(0);
      expect(typeof it.collectedAt).toBe("number");
      expect(it.collectedAt).toBeLessThanOrEqual(Date.now());
    }
  });

  it("listReferences 不支持的平台返空 list", async () => {
    const items = await listReferences("zhihu", "mock-account");
    expect(items.items).toEqual([]);
    expect(items.nextCursor).toBeNull();
  });

  it("XhsReferenceAdapter.getDetail 返已存在 note 的完整数据", async () => {
    const adapter = new XhsReferenceAdapter();
    const list = await adapter.listCollected("mock-account");
    const first = list.items[0];
    const detail = await adapter.getDetail("mock-account", first.platformNoteId);
    expect(detail?.platformNoteId).toBe(first.platformNoteId);
    expect(detail?.title).toBe(first.title);
  });

  it("XhsReferenceAdapter.getDetail 不存在 note 返 null", async () => {
    const adapter = new XhsReferenceAdapter();
    const detail = await adapter.getDetail("mock-account", "f".repeat(24));
    expect(detail).toBeNull();
  });
});
