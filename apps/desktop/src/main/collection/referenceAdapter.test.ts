import { describe, expect, it, vi } from "vitest";
import type { CollectedItem, ListOptions } from "./referenceAdapter";
import type { ReferenceListCollector } from "./referenceCollector";

/**
 * 评审 §17 reference videos Phase 2:
 * - XhsReferenceAdapter 现在构造时必须传入 ReferenceListCollector(走真 native messaging)
 * - 单测不走真实 IPC:用 mock collector 隔离,只测 adapter 的协 调逻辑
 * - Phase 1 风格(mock 数据)已被 Phase 2 的 fallback adapter 取代,通过 referenceManager 测
 */

/** mock collector:可控的 listCollected + getDetail 返回值 */
function makeMockCollector(items: CollectedItem[]) {
  return {
    list: vi.fn(async (_accountId: string, _opts?: ListOptions) => ({ items, nextCursor: null })),
    status: vi.fn(() => ({ referenceListSupported: true, referenceListPlatforms: ["xiaohongshu", "douyin"] })),
    connect: vi.fn(),
    disconnect: vi.fn(),
    receive: vi.fn(),
  } as unknown as ReferenceListCollector & {
    list: ReturnType<typeof vi.fn>;
  };
}

describe("XhsReferenceAdapter(Phase 2:真 native messaging 集成)", () => {
  it("healthcheck 走 collector.status().referenceListSupported", async () => {
    const { XhsReferenceAdapter } = await import("./adapters/xhs");
    const collector = makeMockCollector([]);
    const adapter = new XhsReferenceAdapter(collector);
    const r = await adapter.healthcheck("acc-1");
    expect(r.ok).toBe(true);
  });

  it("listCollected 直接 delegate 给 collector.list(限制 limit / cursor 透传)", async () => {
    const { XhsReferenceAdapter } = await import("./adapters/xhs");
    const items: CollectedItem[] = [
      { platformNoteId: "a".repeat(24), platformUrl: "u1", title: "t1", collectedAt: 1 },
      { platformNoteId: "b".repeat(24), platformUrl: "u2", title: "t2", collectedAt: 2 },
    ];
    const collector = makeMockCollector(items);
    const adapter = new XhsReferenceAdapter(collector);
    const out = await adapter.listCollected("acc-1", { limit: 5 });
    expect(out.items).toEqual(items);
    expect(out.nextCursor).toBeNull();
    expect(collector.list).toHaveBeenCalledWith("xiaohongshu", "acc-1", { limit: 5 });
  });

  it("getDetail 命中时返 collector 的 list 匹配项", async () => {
    const { XhsReferenceAdapter } = await import("./adapters/xhs");
    const target: CollectedItem = {
      platformNoteId: "c".repeat(24),
      platformUrl: "u",
      title: "t",
      collectedAt: 9,
    };
    const collector = makeMockCollector([
      { platformNoteId: "a".repeat(24), platformUrl: "u1", title: "t1", collectedAt: 1 },
      target,
      { platformNoteId: "d".repeat(24), platformUrl: "u2", title: "t2", collectedAt: 2 },
    ]);
    const adapter = new XhsReferenceAdapter(collector);
    const detail = await adapter.getDetail("acc-1", target.platformNoteId);
    expect(detail).toEqual(target);
  });

  it("抖音 adapter 走 douyin 平台", async () => {
    const { DouyinReferenceAdapter } = await import("./adapters/douyin");
    const collector = makeMockCollector([]);
    const adapter = new DouyinReferenceAdapter(collector);
    await adapter.listCollected("acc-dy", { limit: 10 });
    expect(collector.list).toHaveBeenCalledWith("douyin", "acc-dy", { limit: 10 });
    expect(await adapter.healthcheck("acc-dy")).toEqual({ ok: true });
  });

  it("getDetail 未命中返 null", async () => {
    const { XhsReferenceAdapter } = await import("./adapters/xhs");
    const collector = makeMockCollector([
      { platformNoteId: "a".repeat(24), platformUrl: "u", title: "t", collectedAt: 1 },
    ]);
    const adapter = new XhsReferenceAdapter(collector);
    const detail = await adapter.getDetail("acc-1", "f".repeat(24));
    expect(detail).toBeNull();
  });
});
