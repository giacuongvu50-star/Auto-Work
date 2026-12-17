import { describe, expect, it, vi } from "vitest";
import type { ContentVariant, LLMProvider } from "../index";
import { locateComplianceForVariant, reviewComplianceVariants } from "./complianceGuidance";

/**
 * 样本原先是「第一**步**调整曝光」—— 那是**序号**,不是排名宣称,极限词规则命中它属于
 * 误报(2026-09-24 加了语境豁免后不再命中,见 compliance.context.test.ts)。
 * 这几条测的是**命中词定位到哪一行**,所以换成一处真的排名宣称,定位的职责不变。
 */
const variant: ContentVariant = {
  id: "v1",
  title: "新手修图指南",
  body: "先整理素材。\n这套方法行业第一，再观察变化。",
  hashtags: ["#修图"],
};

describe("文案合规原文定位", () => {
  it("客户的第一句不会产生误报解释或改写建议，但保留真实排名命中", async () => {
    const body = "客户加过来第一句：做个小程序多少钱？我经常答不上来——不是不想报，是要做的根本不是一种东西。";
    const complete = vi.fn();
    const reviewed = await reviewComplianceVariants({ name: "test", complete } satisfies LLMProvider, [{ ...variant, body }], "xiaohongshu");
    expect(reviewed[0].body).toBe(body);
    expect(reviewed[0].complianceGuidance?.findings).toEqual([]);
    expect(complete).not.toHaveBeenCalled();
    const mixed = locateComplianceForVariant({ ...variant, body: body + "\n我们的产品行业第一。" }, "xiaohongshu");
    expect(mixed.findings.filter(f => f.term === "第一").map(f => f.location)).toEqual(["正文第 2 行"]);
  });
  it("指出命中词所在正文行，并保留可核对的原文", () => {
    const review = locateComplianceForVariant(variant, "xiaohongshu");
    expect(review.findings).toEqual([
      expect.objectContaining({
        term: "第一",
        location: "正文第 2 行",
        quote: "这套方法行业第一，再观察变化。",
      }),
    ]);
  });

  it("模型只能解释既有命中，不能增加位置或改变规则结果", async () => {
    const complete = vi.fn(async () => ({
      content: JSON.stringify({ items: [
        { id: "v0:f0", explanation: "「行业第一」是排名宣称，广告法下要有依据。", rewrite: "这套方法我用了三年，再观察变化。" },
        { id: "not-in-copy", explanation: "虚构位置", rewrite: "不应出现" },
      ] }),
      toolCalls: [],
      finishReason: "stop",
    }));
    const reviewed = await reviewComplianceVariants({ name: "test", complete } satisfies LLMProvider, [variant], "xiaohongshu");
    expect(complete).toHaveBeenCalledOnce();
    expect(reviewed[0].complianceGuidance?.findings).toEqual([
      expect.objectContaining({
        location: "正文第 2 行",
        quote: "这套方法行业第一，再观察变化。",
        aiExplanation: "「行业第一」是排名宣称，广告法下要有依据。",
        aiRewrite: "这套方法我用了三年，再观察变化。",
      }),
    ]);
  });

  it("模型失败时仍返回精确位置，不丢失已经生成的文案", async () => {
    const complete = vi.fn(async () => { throw new Error("网络不可用"); });
    const reviewed = await reviewComplianceVariants({ name: "test", complete } satisfies LLMProvider, [variant], "xiaohongshu");
    expect(reviewed[0].body).toBe(variant.body);
    expect(reviewed[0].complianceGuidance?.findings[0]).toMatchObject({ location: "正文第 2 行", term: "第一" });
    expect(reviewed[0].complianceGuidance?.findings[0].aiExplanation).toBeUndefined();
  });

  it("同一个词同时命中两类规则时只输出一条(47 个极限词里 12 个会被风险模式重复命中)", () => {
    // checkCompliance 是逐条规则给 issue 的:「100%有效」「根治」既在极限词表里，
    // 又被 RISKY_PATTERNS 命中，逐条定位会把同一段原文输出两遍。
    const dup: ContentVariant = {
      id: "v2",
      title: "全网第一的祛痘方案",
      body: "100%有效，根治痘痘，三天见效。",
      hashtags: [],
    };
    const review = locateComplianceForVariant(dup, "xiaohongshu");

    const keys = review.findings.map((f) => `${f.location}|${f.term}|${f.quote}`);
    expect(new Set(keys).size, "同一(位置|词|引文)不该出现两次").toBe(keys.length);
    expect(review.findings.filter((f) => f.term === "100%有效")).toHaveLength(1);
    expect(review.findings.filter((f) => f.term === "根治")).toHaveLength(1);
    // 去重不该把其他命中一起吃掉
    expect(review.findings.map((f) => f.term)).toContain("第一");
  });

  it("没有阻断命中时不增加模型调用", async () => {
    const complete = vi.fn();
    const safe = { ...variant, body: "先整理素材，再调整曝光。" };
    const reviewed = await reviewComplianceVariants({ name: "test", complete } satisfies LLMProvider, [safe], "xiaohongshu");
    expect(reviewed[0].complianceGuidance?.findings).toEqual([]);
    expect(complete).not.toHaveBeenCalled();
  });
});

it("同一篇有排名宣称时，不把正常序号的第一一起定位为问题", () => {
  const review = locateComplianceForVariant({ ...variant, body: "第一步整理素材。\n第一点是先观察。\n第一次尝试。\n这套方法行业第一。" }, "bilibili");
  expect(review.findings.filter(f => f.term === "第一").map(f => f.location)).toEqual(["正文第 4 行"]);
});
