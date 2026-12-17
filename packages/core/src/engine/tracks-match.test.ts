import { expect, it, vi } from "vitest";
import { recommendTracks } from "./tracks-match";
import type { PersonalProfile } from "../types";
import type { LLMRequest } from "../providers/types";
const result = { summary: "从熟悉的工作经验切入", recommendations: [{ trackName: "表格教学", reason: "用日常整理表格的案例讲解", fitScore: 90, risks: "避免展示公司数据" }, { trackName: "办公效率", reason: "记录每周亲自验证的工作方法", fitScore: 80, risks: "避免泛泛而谈" }] };
const profile = { kind: "personal", background: "行政", timeBudgetHoursPerWeek: 6 } as PersonalProfile;
it("keeps Pro, applies the smaller budget on retries, and measures attempts without profile text", async () => {
 const log = vi.spyOn(console, "info").mockImplementation(()=>{});
 const complete = vi.fn(async (_req: LLMRequest) => ({ content: complete.mock.calls.length===1 ? '{"summary":"x","recommendations":[]}' : JSON.stringify(result), toolCalls: [], finishReason: "stop" }));
 try {
  expect((await recommendTracks({name:"deepseek",complete},profile)).recommendations).toHaveLength(2);
  expect(complete).toHaveBeenCalledTimes(2);
  for(const [req] of complete.mock.calls) expect(req).toMatchObject({tier:"pro",maxTokens:4096});
  const events=log.mock.calls.filter(c=>c[0]==="[gravity:timing]").map(c=>JSON.parse(c[1]));
  expect(events).toMatchObject([{attempt:1,status:"invalid"},{attempt:2,status:"ok"}]);
  expect(JSON.stringify(events)).not.toContain("行政");
 } finally {log.mockRestore();}
});
it("never presents an empty or malformed recommendation as success",async()=>{
 const complete=vi.fn(async()=>({content:'{"summary":"x","recommendations":[]}',toolCalls:[],finishReason:"stop"}));
 await expect(recommendTracks({name:"deepseek",complete},profile)).rejects.toThrow("结果结构");
 expect(complete).toHaveBeenCalledTimes(3);
});
