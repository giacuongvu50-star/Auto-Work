import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CollectedItem, ListOptions } from "./referenceAdapter";
import type { ReferenceListCollector } from "./referenceCollector";

// 隔离 referenceManager 对 ../repo 的依赖(避免测试启动时打 DB)。
// 本组测试只关心 adapter 注入路径,不验证 addAsset / getActiveProfileId 写表行为。
vi.mock("../repo", () => ({
  addAsset: vi.fn(async () => undefined),
  getActiveProfileId: vi.fn(async () => "profile-test"),
}));

function makeMockCollector(items: CollectedItem[]) {
  return {
    list: vi.fn(async (_platform: string, _accountId: string, _opts?: ListOptions) => ({ items, nextCursor: null })),
    status: vi.fn(() => ({ referenceListSupported: true, referenceListPlatforms: ["xiaohongshu", "douyin"] })),
    connect: vi.fn(),
    disconnect: vi.fn(),
    receive: vi.fn(),
  } as unknown as ReferenceListCollector & {
    list: ReturnType<typeof vi.fn>;
  };
}

async function fresh() {
  vi.resetModules();
  return await import("./referenceManager");
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("referenceManager — collector 注入", () => {
  it("未注入 collector 时不返回假数据", async () => {
    const { getReferenceAdapter, listAdapters } = await fresh();
    expect(getReferenceAdapter("xiaohongshu")).toBeNull();
    expect(getReferenceAdapter("douyin")).toBeNull();
    expect(listAdapters()).toEqual([]);
  });

  it("注入后小红书和抖音都走真实 collector", async () => {
    const { getReferenceAdapter, setReferenceCollectorForAdapters } = await fresh();
    const items: CollectedItem[] = [
      { platformNoteId: "a".repeat(24), platformUrl: "u", title: "real", collectedAt: 1 },
    ];
    const collector = makeMockCollector(items);
    setReferenceCollectorForAdapters(collector);

    const xhs = getReferenceAdapter("xiaohongshu");
    const douyin = getReferenceAdapter("douyin");
    expect(xhs).not.toBeNull();
    expect(douyin).not.toBeNull();
    const out = await xhs!.listCollected("acc-1");
    expect(out.items).toEqual(items);
    expect(collector.list).toHaveBeenCalledWith("xiaohongshu", "acc-1", { limit: undefined, cursor: undefined });
    await douyin!.listCollected("acc-1");
    expect(collector.list).toHaveBeenLastCalledWith("douyin", "acc-1", { limit: undefined, cursor: undefined });
  });

  it("重复 getReferenceAdapter 复用同一 adapter 实例(不每次 new)", async () => {
    const { getReferenceAdapter, setReferenceCollectorForAdapters } = await fresh();
    setReferenceCollectorForAdapters(makeMockCollector([]));
    expect(getReferenceAdapter("xiaohongshu")).toBe(getReferenceAdapter("xiaohongshu"));
    expect(getReferenceAdapter("douyin")).toBe(getReferenceAdapter("douyin"));
  });

  it("重注入新 collector 后旧缓存失效", async () => {
    const { getReferenceAdapter, setReferenceCollectorForAdapters } = await fresh();
    const c1 = makeMockCollector([{ platformNoteId: "a".repeat(24), platformUrl: "u1", title: "from-c1", collectedAt: 1 }]);
    const c2 = makeMockCollector([{ platformNoteId: "b".repeat(24), platformUrl: "u2", title: "from-c2", collectedAt: 2 }]);
    setReferenceCollectorForAdapters(c1);
    await getReferenceAdapter("xiaohongshu")!.listCollected("acc-1");
    expect(c1.list).toHaveBeenCalledTimes(1);
    setReferenceCollectorForAdapters(c2);
    const out = await getReferenceAdapter("xiaohongshu")!.listCollected("acc-1");
    expect(out.items[0]?.title).toBe("from-c2");
    expect(c2.list).toHaveBeenCalledTimes(1);
    expect(c1.list).toHaveBeenCalledTimes(1);
  });

  it("healthcheck 使用 collector 的平台能力", async () => {
    const { getReferenceAdapter, setReferenceCollectorForAdapters } = await fresh();
    const collector = makeMockCollector([]);
    setReferenceCollectorForAdapters(collector);
    expect(await getReferenceAdapter("xiaohongshu")!.healthcheck("acc-1")).toEqual({ ok: true });
    expect(await getReferenceAdapter("douyin")!.healthcheck("acc-1")).toEqual({ ok: true });
  });

  it("微博/知乎/B站仍不支持", async () => {
    const { getReferenceAdapter, setReferenceCollectorForAdapters } = await fresh();
    setReferenceCollectorForAdapters(makeMockCollector([]));
    expect(getReferenceAdapter("zhihu")).toBeNull();
    expect(getReferenceAdapter("bilibili")).toBeNull();
    expect(getReferenceAdapter("weibo" as never)).toBeNull();
  });

  it("listAdapters 返回两个平台的真实 adapter", async () => {
    const { listAdapters, setReferenceCollectorForAdapters } = await fresh();
    setReferenceCollectorForAdapters(makeMockCollector([]));
    expect(listAdapters().map(adapter => adapter.platform)).toEqual(["xiaohongshu", "douyin"]);
  });
});

describe("参考导入的保存结果", () => {
  it("编号按空间隔离，重复导入计为跳过，图文不冒充视频，统计写入 sourceMeta", async () => {
    const repo = await import("../repo");
    let profile = "p-a"; const saved = new Map<string, any>();
    vi.mocked(repo.getActiveProfileId).mockImplementation(() => profile);
    vi.mocked(repo.addAsset).mockImplementation(async asset => {
      const inserted = !saved.has(asset.id);
      saved.set(asset.id, asset);
      return { inserted };
    });
    const manager = await fresh();
    manager.setReferenceCollectorForAdapters(makeMockCollector([{
      platformNoteId: "a".repeat(24),
      platformUrl: `https://www.xiaohongshu.com/explore/${"a".repeat(24)}`,
      title: "收藏",
      kind: "image",
      thumbnailUrl: "https://example.com/cover.jpg",
      stats: { likes: 12, collects: 3, comments: 1 },
      collectedAt: 1,
    }]));
    const ids = ["a".repeat(24)];
    expect(await manager.collectReferences("xiaohongshu", "account", ids)).toMatchObject({ inserted: 1, skipped: 0 });
    expect(await manager.collectReferences("xiaohongshu", "account", ids)).toMatchObject({ inserted: 0, skipped: 1 });
    profile = "p-b";
    expect(await manager.collectReferences("xiaohongshu", "account", ids)).toMatchObject({ inserted: 1, skipped: 0 });
    expect(saved.size).toBe(2);
    for (const asset of saved.values()) {
      expect(asset).not.toHaveProperty("filePath");
      expect(asset).toMatchObject({
        type: "image",
        source: "reference",
        sourceMeta: { thumbnailUrl: "https://example.com/cover.jpg", stats: { likes: 12, collects: 3, comments: 1 } },
      });
    }
  });
});
