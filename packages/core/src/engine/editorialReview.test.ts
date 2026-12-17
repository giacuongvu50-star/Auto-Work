import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { reviewXhsVariants } from "./editorialReview";
import { generateVariants } from "./generate";
import { reviseVariant } from "./revise";
import { HUMANIZER_EDITING_RULES } from "../prompts/humanizer-zh/skillContent.generated";
import type { ContentVariant, PlanTask, Profile, Strategy } from "../types";
import type { LLMProvider, LLMRequest } from "../providers/types";

const draft: ContentVariant = { id: "v1", title: "计划怎么执行", body: "赋能工作，迈向新高度。支持拆解任务。", hashtags: ["#计划"], coverIdea: "真实操作截图" };
const reviewed = { ...draft, body: "可以把计划拆成任务。", changes: ["删除空泛赞美"], remainingIssues: [] };
function provider(reply: unknown, requests: LLMRequest[] = []): LLMProvider {
  return { name: "test", async complete(request) {
    requests.push(request);
    return { content: JSON.stringify(reply), toolCalls: [], finishReason: "stop" };
  } };
}

describe("小红书独立文案审校", () => {
  it("内嵌约束来自固定版本技能原文", () => {
    const source = readFileSync(new URL("../prompts/humanizer-zh/SKILL.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    expect(source).toContain(HUMANIZER_EDITING_RULES);
    expect(HUMANIZER_EDITING_RULES).toContain("不把相关改成因果");
  });
  it("修订正文并保留身份、配图、标签及原稿，展示具体修改", async () => {
    const requests: LLMRequest[] = [];
    const signal = new AbortController().signal;
    const result = await reviewXhsVariants(provider({ reviews: [reviewed] }, requests), [draft], "只确认拆解任务功能", signal);
    expect(result[0]).toMatchObject({ ...draft, body: reviewed.body });
    expect(result[0]!.notes).toContain("删除空泛赞美");
    expect(draft.body).toContain("赋能");
    expect(requests[0]!.signal).toBe(signal);
    expect(requests[0]!.messages[1]!.content).toContain("只确认拆解任务功能");
  });
  it.each([
    { reviews: [] },
    { reviews: [{ ...reviewed, id: "other" }] },
    { reviews: [reviewed, reviewed] },
    { reviews: [{ ...reviewed, title: "长".repeat(21) }] },
    { reviews: [{ ...reviewed, body: "[素材:截图]" }] },
    { reviews: [{ ...reviewed, body: "文".repeat(1001) }] },
    { reviews: [{ ...reviewed, changes: "通过" }] },
    null,
  ])("缺失或错误审校结果不静默返回初稿：%j", async reply => {
    await expect(reviewXhsVariants(provider(reply), [draft], "")).rejects.toThrow("文案审校未完成");
  });
  it("未解决的事实缺口阻止成功返回", async () => {
    await expect(reviewXhsVariants(provider({ reviews: [{ ...reviewed, remainingIssues: ["缺少亲测依据"] }] }), [draft], ""))
      .rejects.toThrow("缺少亲测依据");
  });
  it("取消不发起请求，网络失败不回退成通过", async () => {
    const controller = new AbortController(); controller.abort();
    const requests: LLMRequest[] = [];
    await expect(reviewXhsVariants(provider({}, requests), [draft], "", controller.signal)).rejects.toThrow("取消");
    expect(requests).toHaveLength(0);
    await expect(reviewXhsVariants({ name: "test", async complete() { throw new Error("离线"); } }, [draft], "")).rejects.toThrow("离线");
  });
  it("模拟模式明确不是真实审校", async () => {
    expect((await reviewXhsVariants({ name: "mock" } as LLMProvider, [draft], ""))[0]!.notes).toContain("未实际执行");
  });
  it.each(["generate", "revise"])("%s 必须经历第二次模型调用并采用修订结果", async mode => {
    const requests: LLMRequest[] = [];
    const p: LLMProvider = { name: "test", async complete(request) {
      requests.push(request);
      const isReview = request.messages[0]!.content.startsWith("你是小红书文案审校编辑");
      if(request.messages[0]!.content.startsWith("你是改稿要求核对员")) return {content:JSON.stringify({satisfied:true,violations:[]}),toolCalls:[],finishReason:"stop"};
      const reply = isReview
        ? { reviews: JSON.parse(request.messages[1]!.content).drafts.map((v: ContentVariant) => ({ ...reviewed, id: v.id })) }
        : mode === "generate" ? { variants: [draft] } : draft;
      return { content: JSON.stringify(reply), toolCalls: [], finishReason: "stop" };
    } };
    const result = mode === "generate"
      ? (await generateVariants(p, { kind: "product", name: "工具" } as Profile,
        { kind: "product", sellingPoints: ["拆解任务"] } as Strategy,
        { channel: "xiaohongshu", topic: "计划", format: "note" } as PlanTask, [], [], undefined, { evidence: "仅有功能资料" })).variants[0]!
      : await reviseVariant(p, { channel: "xiaohongshu", variant: draft, instruction: "去掉空话", evidence: "仅有功能资料" });
    expect(requests).toHaveLength(mode === "revise" ? 3 : 2);
    if(mode === "revise") expect(requests[2]!.messages[1]!.content).toContain(reviewed.body);
    expect(requests[1]!.messages[1]!.content).toContain("仅有功能资料");
    expect(result.body).toBe(reviewed.body);
    expect(result.notes).toContain("删除空泛赞美");
  });
});
