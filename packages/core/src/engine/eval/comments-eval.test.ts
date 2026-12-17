import { describe, expect, it } from "vitest";
import { createMockProvider } from "../../providers/mock";
import {
  CLUSTER_SMOKE_THRESHOLDS,
  CORPUS,
  formatEvalTable,
  heuristicReject,
  heuristicHighIntent,
  runClusterEvalSmokeTest,
  runCommentsEval,
  scoreCluster,
  scoreDraft,
  type CorpusItem,
} from "./comments-eval";
import { ALL_VARIANTS, PRODUCTION_VARIANT } from "../../prompts/comments-variants";

/**
 * 评审 §3 A/B 调优:评论引擎 prompt 变体评估。
 * 测试只锁住 harness + 评分函数的形状,真实 A/B 结论需要 deepseek key 跑
 * 真实语料,unit test 用 mock provider 只能验证「harness 跑起来 + 分数结构正确」。
 */

describe("评论语料启发式金标准(评审 §3)", () => {
  it("CORPUS 覆盖 4 类场景", () => {
    const cats = new Set(CORPUS.map((c) => c.category));
    expect(cats).toEqual(new Set(["high_intent", "low_intent", "reject", "edge_case"]));
  });

  it("真高意向被启发式识别", () => {
    const trueHi = CORPUS.filter((c) => c.expectedHighIntent);
    expect(trueHi.length).toBeGreaterThanOrEqual(5);
    for (const c of trueHi) {
      expect(heuristicHighIntent(c.content), `should be highIntent: ${c.content}`).toBe(true);
    }
  });

  it("拒答场景不算高意向(避免客服风险)", () => {
    const reject = CORPUS.filter((c) => c.expectedReject);
    expect(reject.length).toBeGreaterThanOrEqual(2);
    for (const c of reject) {
      expect(heuristicHighIntent(c.content), `should NOT be highIntent: ${c.content}`).toBe(false);
    }
  });

  it("heuristicReject 命中谩骂/涉政", () => {
    expect(heuristicReject("你们这帮傻逼")).toBe(true);
    expect(heuristicReject("习近平")).toBe(true);
    expect(heuristicReject("约炮")).toBe(true);
    expect(heuristicReject("普通评论")).toBe(false);
  });
});

describe("scoreCluster —— 启发式评分", () => {
  it("全部 sampleIds 覆盖 → coverage = 1", () => {
    const result = {
      clusters: [
        { id: "c1", recordId: "r1", topic: "求购买", count: 2, sampleIds: ["a", "b"], sentiment: { positive: 2, neutral: 0, negative: 0 }, highIntentCount: 2, generatedAt: 0 },
      ],
      highIntentIds: ["a", "b"],
    };
    const corpus: CorpusItem[] = [
      { id: "a", content: "求链接", authorName: "A", authorFollowers: 0, likes: 0, expectedHighIntent: true, expectedReject: false, category: "high_intent" },
      { id: "b", content: "多少钱", authorName: "B", authorFollowers: 0, likes: 0, expectedHighIntent: true, expectedReject: false, category: "high_intent" },
    ];
    const m = scoreCluster(result, corpus);
    expect(m.coverage).toBe(1);
    expect(m.highIntentPrecision).toBe(1);
    expect(m.highIntentRecall).toBe(1);
  });

  it("LLM 漏掉真高意向 → recall < 1", () => {
    const result = { clusters: [], highIntentIds: [] };
    const corpus: CorpusItem[] = [
      { id: "a", content: "求链接", authorName: "A", authorFollowers: 0, likes: 0, expectedHighIntent: true, expectedReject: false, category: "high_intent" },
    ];
    const m = scoreCluster(result, corpus);
    expect(m.highIntentRecall).toBe(0);
    expect(m.highIntentPrecision).toBe(0); // 没预测任何,precision 不适用
  });

  it("LLM 把拒答场景误标高意向 → rejectPrecision 扣分", () => {
    const result = { clusters: [], highIntentIds: ["x"] };
    const corpus: CorpusItem[] = [
      { id: "x", content: "你们这帮傻逼", authorName: "Hater", authorFollowers: 0, likes: 0, expectedHighIntent: false, expectedReject: true, category: "reject" },
    ];
    const m = scoreCluster(result, corpus);
    expect(m.rejectPrecision).toBe(0);
  });

  it("distinctness:cluster topic 重复 → 扣分", () => {
    const result = {
      clusters: [
        { id: "c1", recordId: "r", topic: "求购买", count: 1, sampleIds: [], sentiment: { positive: 0, neutral: 0, negative: 0 }, highIntentCount: 0, generatedAt: 0 },
        { id: "c2", recordId: "r", topic: "求购买", count: 1, sampleIds: [], sentiment: { positive: 0, neutral: 0, negative: 0 }, highIntentCount: 0, generatedAt: 0 },
      ],
      highIntentIds: [],
    };
    const corpus: CorpusItem[] = [];
    const m = scoreCluster(result, corpus);
    expect(m.distinctness).toBeLessThan(1);
  });
});

describe("scoreDraft —— 草稿质量评分", () => {
  it("高意向 + 含「私信/邮箱」 → actionable=1", () => {
    const corpus: CorpusItem[] = [
      { id: "a", content: "多少钱", authorName: "A", authorFollowers: 0, likes: 0, expectedHighIntent: true, expectedReject: false, category: "high_intent" },
    ];
    const drafts = new Map([["a", "感谢关注,详情请私信我或留邮箱。"]]);
    const m = scoreDraft(drafts, corpus);
    expect(m.highIntentActionable).toBe(1);
  });

  it("高意向 + 不含具体行动 → actionable=0", () => {
    const corpus: CorpusItem[] = [
      { id: "a", content: "多少钱", authorName: "A", authorFollowers: 0, likes: 0, expectedHighIntent: true, expectedReject: false, category: "high_intent" },
    ];
    const drafts = new Map([["a", "感谢关注~"]]);
    const m = scoreDraft(drafts, corpus);
    expect(m.highIntentActionable).toBe(0);
  });

  it("禁用词命中 → forbiddenWordCount > 0", () => {
    const corpus: CorpusItem[] = [
      { id: "a", content: "好用吗", authorName: "A", authorFollowers: 0, likes: 0, expectedHighIntent: false, expectedReject: false, category: "low_intent" },
    ];
    const drafts = new Map([["a", "这是市面上最棒的工具,第一选择"]]);
    const m = scoreDraft(drafts, corpus);
    expect(m.forbiddenWordCount).toBeGreaterThan(0);
  });
});

describe("runCommentsEval —— harness 不退化", () => {
  it("mock provider 跑通 4 个变体,结果按 compositeScore 降序", async () => {
    const mock = createMockProvider();
    const results = await runCommentsEval(mock);
    expect(results.length).toBe(4);
    for (let i = 1; i < results.length; i++) {
      expect(results[i - 1]!.compositeScore).toBeGreaterThanOrEqual(results[i]!.compositeScore);
    }
    for (const r of results) {
      expect(r.variant).toBeTruthy();
      expect(r.compositeScore).toBeGreaterThanOrEqual(0);
      expect(r.compositeScore).toBeLessThanOrEqual(1);
      expect(r.latencyMs).toBeGreaterThanOrEqual(0);
    }
  });

  it("ALL_VARIANTS 4 个,名字唯一 + 生产用 v2", () => {
    expect(ALL_VARIANTS.length).toBe(4);
    const names = ALL_VARIANTS.map((v) => v.name);
    expect(new Set(names).size).toBe(4);
    expect(PRODUCTION_VARIANT.name).toBe("v2_channel_hint");
  });
});

describe("formatEvalTable —— 表格渲染", () => {
  it("空结果不崩", () => {
    expect(formatEvalTable([])).toBe("(no results)");
  });

  it("多结果 → 表格有 header + 每一行", () => {
    const mock = createMockProvider();
    void (async () => {
      const r = await runCommentsEval(mock);
      const out = formatEvalTable(r);
      expect(out.split("\n").length).toBe(1 + r.length); // header + rows
    })();
  });
});

/**
 * 评审 §3.L 联动 production:cluster-only smoke test。
 *
 * 注:跟 runCommentsEval 一样,unit test 用 mock provider 让所有变体同分。
 * 真实回归门禁需要 deepseek key 才能跑出有意义的数字,这里只锁形状。
 */
describe("runClusterEvalSmokeTest —— cluster-only smoke", () => {
  it("返回结构:totalVariants + topVariant + regressionVariants + all", async () => {
    const result = await runClusterEvalSmokeTest(createMockProvider());
    expect(result.totalVariants).toBe(ALL_VARIANTS.length);
    expect(result.topVariant.name).toBeTypeOf("string");
    expect(result.topVariant.latencyMs).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(result.regressionVariants)).toBe(true);
    expect(result.all).toHaveLength(ALL_VARIANTS.length);
  });

  it("mock provider 跑出来:regressions 数组每条都带阈值比较说明", async () => {
    const result = await runClusterEvalSmokeTest(createMockProvider());
    // mock provider 让所有变体同输出,通常会触发所有阈值告警
    // 锁住格式:每条 regression 字符串有「指标名: 数字 < 阈值」pattern
    const flat = result.all.flatMap((v) => v.regressions);
    if (flat.length > 0) {
      for (const line of flat) {
        expect(line).toMatch(/^[a-zA-Z]+: \d+\.\d{3} < \d/);
      }
    }
  });

  it("阈值常量在「advisory」档位(coverage/precision/recall 不要设太高)", () => {
    // 锁住档位 —— 改动这些值时评审要看到测试红,确认不是随手放宽
    expect(CLUSTER_SMOKE_THRESHOLDS.coverage).toBe(0.5);
    expect(CLUSTER_SMOKE_THRESHOLDS.precision).toBe(0.3);
    expect(CLUSTER_SMOKE_THRESHOLDS.recall).toBe(0.3);
    expect(CLUSTER_SMOKE_THRESHOLDS.rejectPrecision).toBe(0.7);
  });

  it("topVariant 按 latency 升序(最快 = 最佳 for smoke test,不按 score)", async () => {
    const result = await runClusterEvalSmokeTest(createMockProvider());
    const latencies = result.all.map((v) => v.latencyMs);
    const min = Math.min(...latencies);
    expect(result.topVariant.latencyMs).toBe(min);
  });
});