import { expect, it, vi } from "vitest";
import { complianceRejectMessage, findContextualBlockingIssues } from "./publishGuard";
const state = vi.hoisted(() => ({ verdict: "appropriate", fail: false }));
vi.mock("../../llmProvider", () => ({ currentProvider: () => ({ name: "test", complete: async (request: { messages: { content: string }[] }) => {
  if (state.fail) throw new Error("offline");
  const { findings } = JSON.parse(request.messages[1].content);
  return { content: JSON.stringify({ items: findings.map((f: {id: string}) => ({ id: f.id, verdict: state.verdict, explanation: "结合上下文的判断", rewrite: "补充条件" })) }), toolCalls: [], finishReason: "stop" };
} }) }));
it("发布前由主进程按实际载荷复核正常语境", async () => {
  state.verdict = "appropriate"; state.fail = false;
  expect(await findContextualBlockingIssues({ title: "建议", body: "最好先备份。", hashtags: [] }, "zhihu")).toEqual([]);
});
it("风险会阻断，AI 故障说明未完成检查而非认定违规", async () => {
  state.verdict = "risk"; state.fail = false;
  expect((await findContextualBlockingIssues({ title: "推广", body: "行业第一", hashtags: [] }, "zhihu"))[0].kind).toBe("risky_claim");
  state.fail = true;
  const issues = await findContextualBlockingIssues({ title: "建议", body: "最好先备份。", hashtags: [] }, "zhihu");
  expect(complianceRejectMessage(issues)).toContain("不代表关键词违规");
  state.fail = false;
});

it("候选超过审阅额度时发布仍暂停，即使已审部分均正常", async () => {
  state.verdict = "appropriate"; state.fail = false;
  const body = Array.from({ length: 25 }, (_, i) => `建议 ${i}：最好先核对。`).join("\n");
  const issues = await findContextualBlockingIssues({ title: "建议", body, hashtags: [] }, "zhihu");
  expect(issues.some(issue => issue.kind === "soft_ad_risk")).toBe(true);
});
