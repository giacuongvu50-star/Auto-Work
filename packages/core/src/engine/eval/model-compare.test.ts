import { describe, expect, it } from "vitest";
import { createMockProvider, type LLMProvider, type LLMRequest, type LLMTier } from "../../providers";
import { completeStructured } from "../structured";
import {
  atTier,
  buildCompareCases,
  formatCompareReport,
  PRODUCT_FIXTURE,
  runModelCompare,
  type ModelCompareInputs,
} from "./model-compare";
import type { PersonalProfile } from "../../types";

/**
 * pro ↔ flash 对比 harness 的测试。
 *
 * 重点不是「报告长得对不对」,而是**它真的换了档位** —— 一个对比 harness 最危险的失效
 * 形态是「两次其实跑的是同一个档位」,报告照样生成、耗时字符数也像模像样,而结论完全是错的。
 * 所以这里把「覆写生效」和「mock 短路没被绕开」都钉住。
 */

const PERSONAL: PersonalProfile = {
  kind: "personal",
  id: "eval_personal",
  name: "林知野",
  background: "前互联网产品经理",
  strengths: "用户访谈 / 需求拆解",
  interests: "宠物行为观察",
  timeBudgetHoursPerWeek: 20,
  resources: "MacBook Pro;养了一只英短一只金毛",
  monetizationGoal: "3 个月到 1 万粉后接宠物品牌软广",
  createdAt: 0,
  updatedAt: 0,
};

const INPUTS: ModelCompareInputs = { personalProfile: PERSONAL, trackName: "宠物", trackId: "pets" };

/** 回显档位的假 provider(名字**不能**叫 mock,否则会走 completeStructured 的短路) */
const echoProvider = (sink: LLMTier[]): LLMProvider => ({
  name: "echo",
  complete: async (req: LLMRequest) => {
    sink.push(req.tier);
    return { content: JSON.stringify({ tier: req.tier }), toolCalls: [], finishReason: "stop" };
  },
});

describe("atTier —— harness 的地基", () => {
  it("覆写 req.tier:引擎传 pro,provider 收到 flash", async () => {
    const seen: LLMTier[] = [];
    await atTier(echoProvider(seen), "flash").complete({ tier: "pro", messages: [] });
    expect(seen).toEqual(["flash"]);
  });

  it("引擎硬编码的 tier 会被真正换掉(走 completeStructured 全链路)", async () => {
    const seen: LLMTier[] = [];
    const out = await completeStructured<{ tier: string }>({
      provider: atTier(echoProvider(seen), "flash"),
      tier: "pro", // 模拟引擎自己写死的 pro
      system: "s",
      user: "u",
      mockFallback: { tier: "never" },
    });
    expect(seen).toEqual(["flash"]); // 真送到 provider 的是 flash
    expect(out.tier).toBe("flash");
  });

  it("**保留原 name** —— 否则会绕开 completeStructured 的 mock 短路(踩过的坑)", () => {
    const mock = createMockProvider();
    expect(atTier(mock, "pro").name).toBe("mock");

    // 短路生效的直接证据:mock 下不调 LLM,直接返 mockFallback
    return completeStructured({
      provider: atTier(mock, "pro"),
      tier: "pro",
      system: "s",
      user: "u",
      mockFallback: { fromMockFallback: true },
    }).then((r) => expect(r).toEqual({ fromMockFallback: true }));
  });
});

describe("runModelCompare —— 用例编排", () => {
  it("四个用例 × 两个档位都跑到,且记下成败与耗时", async () => {
    const results = await runModelCompare(createMockProvider(), INPUTS);
    expect(results.map((r) => r.caseId)).toEqual(["diagnose", "strategy", "tracks", "positioning"]);
    for (const r of results) {
      expect(r.runs.map((x) => x.tier)).toEqual(["pro", "flash"]);
      for (const run of r.runs) {
        expect(run.ok).toBe(true);
        expect(run.output.length).toBeGreaterThan(0);
      }
    }
  });

  it("provider 挂了 → 如实记 ok=false,不伪装成成功", async () => {
    const boom: LLMProvider = {
      name: "boom",
      complete: () => Promise.reject(new Error("上游挂了")),
    };
    const results = await runModelCompare(boom, INPUTS);
    for (const r of results) {
      for (const run of r.runs) {
        expect(run.ok).toBe(false);
        expect(run.output).toBe("");
      }
    }
  });

  it("用例自带的 why 会被带进报告(免得几个月后没人知道为什么跑它)", () => {
    const cases = buildCompareCases(INPUTS);
    expect(cases.every((c) => c.why.length > 0)).toBe(true);
    expect(cases.find((c) => c.id === "strategy")?.label).toContain("策略");
  });
});

describe("formatCompareReport", () => {
  it("含摘要表与每个档位的产出小节", async () => {
    const results = await runModelCompare(createMockProvider(), INPUTS);
    const md = formatCompareReport(results, { providerLabel: "mock", personalProfileName: "林知野" });

    expect(md).toContain("## 摘要");
    expect(md).toContain("| 用例 | pro | flash |");
    expect(md).toContain("## 产品策略(A 线)");
    expect(md).toContain("### pro");
    expect(md).toContain("### flash");
    // 没有自动质量分这件事必须写在报告里,免得有人拿字符数当质量分
    expect(md).toContain("没有自动质量分");
  });

  it("失败档位在报告里是失败,不是空白", async () => {
    const boom: LLMProvider = { name: "boom", complete: () => Promise.reject(new Error("上游挂了")) };
    const md = formatCompareReport(await runModelCompare(boom, INPUTS), {
      providerLabel: "deepseek",
      personalProfileName: "林知野",
    });
    expect(md).toContain("**失败**");
    expect(md).toContain("失败：上游挂了");
  });
});

describe("A 线用例固定输入", () => {
  it("产品 fixture 字段齐全(诊断引擎要读这些)", () => {
    expect(PRODUCT_FIXTURE.kind).toBe("product");
    for (const k of ["name", "problem", "targetUsers", "scenarios", "differentiation", "pricing"] as const) {
      expect(PRODUCT_FIXTURE[k].length).toBeGreaterThan(0);
    }
  });
});
