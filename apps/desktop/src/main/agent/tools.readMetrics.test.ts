import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `read_metrics` —— 第一个吃「当前视图」的工具(docs/43 P3)。
 *
 * 它只读,所以风险不在「写坏数据」,而在**说错话**:把没采过的说成 0、把三周前的快照
 * 说成现在、把 20 条里 2 条的合计说成全部。这三件事都不会报错,只会让用户照着一个
 * 错数字做决定 —— 所以这里逐条盯住。
 */

const repo = vi.hoisted(() => ({
  listPublishOverview: vi.fn(),
  listMediaAccounts: vi.fn(),
  getActiveProfile: vi.fn(async () => null),
  getLastPageText: vi.fn(async () => ""),
  getLatestDiagnosis: vi.fn(async () => null),
  getLatestStrategy: vi.fn(async () => null),
  saveDiagnosis: vi.fn(),
  savePlan: vi.fn(),
  saveProfile: vi.fn(),
  saveStrategy: vi.fn(),
  setLastPageText: vi.fn(),
}));
vi.mock("../repo", () => repo);
vi.mock("../events", () => ({ emitToRenderer: vi.fn() }));
vi.mock("../fetcher", () => ({ fetchPageText: vi.fn() }));
vi.mock("../comments/analysis/commentInsight", () => ({ buildActiveProfileCommentInsight: vi.fn(async () => null) }));

const { executeTool, TOOL_DEFS } = await import("./tools");

const provider = {} as never;
const signal = new AbortController().signal;

function run(args: Record<string, unknown>) {
  return executeTool("read_metrics", JSON.stringify(args), provider, signal);
}

function record(id: string, opts: { title?: string; metric?: Record<string, number> } = {}) {
  return {
    record: { id, channel: "xiaohongshu", url: `https://x/${id}`, publishedAt: 1700000000000 },
    task: { topic: opts.title ?? `作品 ${id}` },
    latestMetric: opts.metric ? { capturedAt: 1700000900000, ...opts.metric } : null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  repo.listPublishOverview.mockResolvedValue([]);
  repo.listMediaAccounts.mockResolvedValue([]);
});

describe("工具注册", () => {
  it("read_metrics 在 TOOL_DEFS 里,且两个参数都可选(不给就是要汇总)", () => {
    const def = TOOL_DEFS.find((t) => t.name === "read_metrics");
    expect(def).toBeTruthy();
    expect(def?.parameters.required ?? []).toEqual([]);
  });
});

describe("读单条作品", () => {
  it("有数据:带上数值与采集时间,并注明这是快照", async () => {
    repo.listPublishOverview.mockResolvedValue([record("r1", { title: "三个坑", metric: { views: 1200, likes: 30 } })]);
    const out = await run({ recordId: "r1" });
    const payload = JSON.parse(out.resultForLLM);
    expect(out.ok).toBe(true);
    expect(payload.metrics).toMatchObject({ views: 1200, likes: 30, capturedAt: 1700000900000 });
    expect(payload.note).toContain("快照");
    expect(out.uiSummary).toContain("三个坑");
  });

  /** 没采过 ≠ 0。写成 0 会被上层当成「发了没人看」,而事实是「还没去看过」 */
  it("没采过:metrics 是 null,并告诉用户去哪采 —— 不写 0", async () => {
    repo.listPublishOverview.mockResolvedValue([record("r1", { title: "三个坑" })]);
    const payload = JSON.parse((await run({ recordId: "r1" })).resultForLLM);
    expect(payload.metrics).toBeNull();
    expect(payload.note).toContain("数据中心");
    expect(JSON.stringify(payload)).not.toContain('"views":0');
  });

  it("id 不在当前档案里:失败并说清可能的原因,不退回汇总", async () => {
    repo.listPublishOverview.mockResolvedValue([record("r1")]);
    const out = await run({ recordId: "别人的记录" });
    expect(out.ok).toBe(false);
    expect(out.uiSummary).toContain("找不到");
  });
});

describe("读账号", () => {
  it("刷新过:给四个数与 capturedAt", async () => {
    repo.listMediaAccounts.mockResolvedValue([
      { id: "a1", displayName: "我的号", channel: "zhihu", followerCount: 120, followingCount: 8, noteCount: null, totalLikes: 300, lastStatsSyncAt: 1700000000000 },
    ]);
    const payload = JSON.parse((await run({ accountId: "a1" })).resultForLLM);
    expect(payload.stats).toMatchObject({ followerCount: 120, totalLikes: 300, noteCount: null });
    expect(payload.capturedAt).toBe(1700000000000);
  });

  it("从没刷新过:明说没数据 + 怎么刷,而不是给一排 0", async () => {
    repo.listMediaAccounts.mockResolvedValue([
      { id: "a1", displayName: "我的号", channel: "zhihu", followerCount: null, followingCount: null, noteCount: null, totalLikes: null, lastStatsSyncAt: null },
    ]);
    const out = await run({ accountId: "a1" });
    const payload = JSON.parse(out.resultForLLM);
    expect(payload.note).toContain("媒体账号中心");
    expect(out.uiSummary).toContain("还没有数据");
  });

  it("账号不存在 → 失败", async () => {
    const out = await run({ accountId: "a9" });
    expect(out.ok).toBe(false);
  });
});

describe("汇总(两个参数都不给)", () => {
  /**
   * 合计只包含采过的那几条,而**这件事必须说出来** —— 20 条里 2 条的合计,
   * 与 20 条全采过的合计是两个完全不同的数字,模型看不出区别就会当成后者。
   */
  it("报出「几条里有几条有数据」,合计只算有数据的", async () => {
    repo.listPublishOverview.mockResolvedValue([
      record("r1", { metric: { views: 100, likes: 5 } }),
      record("r2", { metric: { views: 200, likes: 7 } }),
      record("r3"),
    ]);
    const out = await run({});
    const payload = JSON.parse(out.resultForLLM);
    expect(payload.recordCount).toBe(3);
    expect(payload.withMetricsCount).toBe(2);
    expect(payload.totals).toMatchObject({ views: 300, likes: 12 });
    expect(payload.note).toContain("只有 2 条");
    expect(out.uiSummary).toContain("2/3");
  });

  it("一条作品都没有:说清是「还没登记」,totals 为 null", async () => {
    const payload = JSON.parse((await run({})).resultForLLM);
    expect(payload.recordCount).toBe(0);
    expect(payload.totals).toBeNull();
    expect(payload.note).toContain("还没有登记");
  });

  it("汇总里每条都带 hasMetrics —— 模型据此分得清「0」和「没采」", async () => {
    repo.listPublishOverview.mockResolvedValue([record("r1", { metric: { views: 0, likes: 0 } }), record("r2")]);
    const payload = JSON.parse((await run({})).resultForLLM);
    expect(payload.recent[0]).toMatchObject({ hasMetrics: true, views: 0 });
    expect(payload.recent[1]).toMatchObject({ hasMetrics: false, views: null });
  });
});

describe("只读", () => {
  it("永远不改工作台状态(stateChanged 恒为 false)", async () => {
    repo.listPublishOverview.mockResolvedValue([record("r1", { metric: { views: 1 } })]);
    for (const args of [{}, { recordId: "r1" }]) {
      expect((await run(args)).stateChanged).toBe(false);
    }
    expect(repo.saveProfile).not.toHaveBeenCalled();
    expect(repo.savePlan).not.toHaveBeenCalled();
  });
});
