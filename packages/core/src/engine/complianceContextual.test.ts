import { expect, it, vi } from "vitest";
import { assessVariantCompliance, reviewComplianceVariants } from "./complianceGuidance";
import { normalizeVariants } from "../creative/workspace/content-variants";
import type { ContentVariant, LLMProvider } from "../index";

function provider(verdict: string) {
  const complete = vi.fn(async request => {
    const input = JSON.parse(request.messages[1].content);
    return { content: JSON.stringify({ items: input.findings.map((f: {id: string}) => ({ id: f.id, verdict, explanation: "根据全文的表达目的、范围和事实依据判断", rewrite: verdict === "appropriate" ? "" : "补充适用条件，避免无依据的承诺" })) }), toolCalls: [], finishReason: "stop" as const };
  });
  return { name: "test", complete } satisfies LLMProvider;
}
const sample = (body: string): ContentVariant => ({ id: "v", title: "使用说明", body, hashtags: [] });

it.each(["最好先备份再修改。", "操作前必须先确认条件。", "有人说这是全网最好，但这种说法没有证据，我不赞同。"])("上下文可判定正常表达：%s", async body => {
  const llm = provider("appropriate");
  const [result] = await reviewComplianceVariants(llm, [sample(body)], "zhihu");
  expect(assessVariantCompliance(result, "zhihu")).toMatchObject({ passed: true, pending: false });
  expect(assessVariantCompliance(result, "zhihu").issues.filter(i => i.term)).toEqual([]);
  const input = JSON.parse(llm.complete.mock.calls[0][0].messages[1].content);
  expect(input.articles[0].body).toBe(body);
  const parsed = normalizeVariants([result]);
  expect(parsed.ok && parsed.value[0].complianceGuidance?.findings[0].verdict).toBe("appropriate");
  // A currently deployed older server strips the new optional field on save/read.
  const legacyRoundTrip = { ...result, complianceGuidance: { ...result.complianceGuidance!, findings: result.complianceGuidance!.findings.map(({ verdict: _verdict, ...finding }) => finding) } };
  expect(assessVariantCompliance(legacyRoundTrip, "zhihu")).toMatchObject({ passed: true, pending: false });
});
it("无条件命令可以是措辞建议，不直接定性为违规", async () => {
  const [result] = await reviewComplianceVariants(provider("suggestion"), [sample("你必须这样做才行。")], "xiaohongshu");
  const report = assessVariantCompliance(result, "xiaohongshu");
  expect(report).toMatchObject({ passed: true, pending: false });
  expect(report.issues.find(i => i.term === "必须")?.kind).toBe("soft_ad_risk");
});
it("有上下文依据的风险判断会阻断；正文改动后旧结论失效", async () => {
  const [result] = await reviewComplianceVariants(provider("risk"), [sample("我们的产品行业第一，百分之百有效。")], "zhihu");
  expect(assessVariantCompliance(result, "zhihu")).toMatchObject({ passed: false, pending: false });
  expect(assessVariantCompliance({ ...result, body: "最好先备份。" }, "zhihu")).toMatchObject({ passed: true, pending: true });
});
it("没有模型或结果不完整时明确待复核，不把关键词伪装成违规结论", async () => {
  const [result] = await reviewComplianceVariants({ name: "mock", complete: vi.fn() }, [sample("最好先备份。")], "zhihu");
  const report = assessVariantCompliance(result, "zhihu");
  expect(report).toMatchObject({ passed: true, pending: true });
  expect(report.issues.find(i => i.term === "最好")?.detail).toContain("不代表违规");
});

it("同一词第五处仍须审阅，不能只依据前四处通过", async () => {
  const llm: LLMProvider = { name: "test", complete: async request => {
    const { findings } = JSON.parse(request.messages[1].content);
    return { content: JSON.stringify({ items: findings.map((f: { id: string; quote: string }) => ({
      id: f.id, verdict: f.quote.includes("我们的产品") ? "risk" : "appropriate", explanation: "结合当前主张判断", rewrite: ""
    })) }), toolCalls: [], finishReason: "stop" };
  } };
  const [reviewed] = await reviewComplianceVariants(llm, [sample("最好先备份。\n最好先测试。\n最好先阅读。\n最好先核对。\n我们的产品最好。")], "zhihu");
  expect(reviewed.complianceGuidance?.findings).toHaveLength(5);
  expect(assessVariantCompliance(reviewed, "zhihu")).toMatchObject({ passed: false, pending: false });
});
it("超过单篇审阅上限时保持待复核，不把部分通过当作全文通过", async () => {
  const body = Array.from({ length: 25 }, (_, i) => `建议 ${i}：最好先核对。`).join("\n");
  const [reviewed] = await reviewComplianceVariants(provider("appropriate"), [sample(body)], "zhihu");
  expect(reviewed.complianceGuidance?.findings).toHaveLength(24);
  expect(normalizeVariants([reviewed]).ok).toBe(true);
  expect(assessVariantCompliance(reviewed, "zhihu").pending).toBe(true);
});
