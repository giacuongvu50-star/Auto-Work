import { beforeEach, expect, it, vi } from "vitest";
import type { ChatMessage, LLMRequest, Plan, PlanTask, Strategy, Profile } from "@gravity/core";
const state = vi.hoisted(() => ({ messages: [] as ChatMessage[], requests: [] as LLMRequest[], strategy: null as Strategy | null, plan: null as Plan | null, tasks: [] as PlanTask[], calls: [] as string[], activeProfile: null as Profile | null }));
const profile = vi.hoisted(() => ({ id: "p", kind: "personal", name: "测试", background: "摄影", strengths: "街拍", interests: "摄影", timeBudgetHoursPerWeek: 4, resources: "相机", monetizationGoal: "作品集", createdAt: 1, updatedAt: 1 }));
vi.mock("../events", () => ({ emitToRenderer: vi.fn() }));
vi.mock("../comments/analysis/commentInsight", () => ({ buildActiveProfileCommentInsight: async () => null }));
vi.mock("../planning/tasks/planPreferences", () => ({ requestPlanPreferences: vi.fn(() => { throw new Error("已有排期不应重新询问偏好"); }) }));
vi.mock("../chat/memory/chatMemory", () => ({ chatMemoryContext: () => "ctx", checkChatMemory: async () => ({ messages: [], memory: { revision: 0, enabled: true, archives: [] } }) }));
vi.mock("../repo", () => ({
  ensureActiveSession: async () => "s", getActiveProfile: async () => state.activeProfile ?? profile,
  getLatestStrategy: async () => state.strategy,
  getActivePlanBundle: async () => state.plan ? {plan:state.plan,tasks:state.tasks} : null,
  getWorkbenchSnapshot: async () => ({ line: "personal", profile, strategy: state.strategy, diagnosis: { trackRecommendations: [{ trackName: "摄影" }] }, activePlan: state.plan ? { plan: state.plan, tasks: state.tasks } : null }),
  listMessages: async () => state.messages,
  addChatMessage: async (_s: string, role: ChatMessage["role"], content: string) => { state.messages.push({ id: String(state.messages.length), sessionId: "s", role, content, createdAt: 1 }); },
  updateStrategy: async (_id: string, s: Strategy) => { state.strategy = s; state.calls.push("update"); },
  saveStrategy: async (s: Strategy) => { state.strategy = s; state.calls.push("save"); },
  confirmStrategy: async () => { state.strategy!.confirmedAt = 123; state.calls.push("confirm"); },
  savePlan: async (plan: Plan, tasks: PlanTask[]) => { state.plan = plan; state.tasks = tasks; state.calls.push("plan"); },
}));
const discussed = { trackName: "情绪摄影", persona: "通过雾天的街头照片表达情绪", differentiation: "安静的视觉叙事", benchmarks: [], contentPillars: ["雾天"], channelPriority: ["xiaohongshu"], goals30d: [{ metric: "发布", target: "4篇" }], cadence: [{ channel: "xiaohongshu", perWeek: 1 }] };
vi.mock("../llmProvider", () => ({ currentProvider: () => ({ name: "fake", complete: async (req: LLMRequest) => {
  if (!req.tools) throw new Error("保存讨论稿不能调用第二个模型重新设计策略或排期");
  state.requests.push(structuredClone({ ...req, signal: undefined, onDelta: undefined, onReasoningDelta: undefined }));
  const round = state.requests.length;
  const names = ["update_strategy", "confirm_strategy", "plan_month"];
  const args = [discussed, {}, { tasks: [{ date: "2026-11-01", channel: "xiaohongshu", topic: "雾天里的情绪", format: "note", goal: "表达" }] }];
  return round <= 3 ? { content: "", toolCalls: [{ id: `t${round}`, name: names[round-1], argumentsJson: JSON.stringify(args[round-1]) }], finishReason: "tool_calls" } : { content: "计划已保存", toolCalls: [], finishReason: "stop" };
} }) }));
import { sendMessage } from "./service";
import { executeTool } from "./tools";
import type { LLMProvider } from "@gravity/core";
beforeEach(() => { state.messages = []; state.requests = []; state.strategy = null; state.plan = null; state.tasks = []; state.calls = []; state.activeProfile = null; });
it.each([false, true])("把讨论稿保存、确认并整月落库（已有错误策略=%s）", async existing => {
  if (existing) state.strategy = { ...discussed, kind: "personal", id: "old", profileId: "p", persona: "系统自己推断的定位", createdAt: 1 } as Strategy;
  await sendMessage("帮我按讨论好的策略把上面的计划保存到计划看板");
  expect(state.requests[0].tools?.map(t => t.name)).toEqual(expect.arrayContaining(["update_strategy", "confirm_strategy", "plan_month"]));
  expect(state.calls).toEqual([existing ? "update" : "save", "confirm", "plan"]);
  expect(state.strategy).toMatchObject({ persona: discussed.persona, confirmedAt: 123 });
  expect(state.tasks).toMatchObject([{ date: "2026-11-01", topic: "雾天里的情绪", status: "todo" }]);
  expect(state.plan?.strategyId).toBe(state.strategy?.id);
});
it("首次保存缺少字段时不创建不完整策略", async () => {
  const result = await executeTool("update_strategy", JSON.stringify({ persona: "尚未讨论完整" }), {} as LLMProvider, new AbortController().signal);
  expect(result.ok).toBe(false);
  expect(state.strategy).toBeNull();
  expect(state.calls).toEqual([]);
});
it.each(["2026-02-30", "not-a-date"])("非法日期不写入部分计划：%s", async date => {
  state.strategy = { ...discussed, kind: "personal", id: "s", profileId: "p", createdAt: 1, confirmedAt: 1 } as Strategy;
  const result = await executeTool("plan_month", JSON.stringify({ tasks: [
    { date: "2026-11-01", channel: "xiaohongshu", topic: "有效任务" },
    { date, channel: "xiaohongshu", topic: "无效任务" },
  ] }), {} as LLMProvider, new AbortController().signal);
  expect(result.ok).toBe(false);
  expect(state.plan).toBeNull();
  expect(state.calls).toEqual([]);
});
it("取消操作后不确认策略", async () => {
  state.strategy = { ...discussed, kind: "personal", id: "s", profileId: "p", createdAt: 1 } as Strategy;
  const controller = new AbortController();
  controller.abort();
  await expect(executeTool("confirm_strategy", "{}", {} as LLMProvider, controller.signal)).rejects.toThrow();
  expect(state.strategy.confirmedAt).toBeUndefined();
  expect(state.calls).toEqual([]);
});
it.each([
  { channel: 'xiaohongshu', format: 'article' },
  { channel: 'zhihu', format: 'note' },
  { channel: 'douyin', format: 'answer' },
  { channel: 'bilibili', format: 'article' },
])('不保存渠道不支持的内容格式：%j', async task => {
  state.strategy = { ...discussed, kind: 'personal', id: 's', profileId: 'p', createdAt: 1, confirmedAt: 1 } as Strategy;
  const result = await executeTool('plan_month', JSON.stringify({ tasks: [{ date: '2026-11-01', topic: '测试', ...task }] }), {} as LLMProvider, new AbortController().signal);
  expect(result.ok).toBe(false);
  expect(state.plan).toBeNull();
  expect(state.calls).toEqual([]);
});

it("普通计划请求不允许模型自行修改或确认未认可的策略", async () => {
  state.strategy = { ...discussed, kind: "personal", id: "s", profileId: "p", createdAt: 1 } as Strategy;
  await sendMessage("帮我生成30天计划");
  expect(state.calls).toEqual([]);
  expect(state.strategy.confirmedAt).toBeUndefined();
  expect(state.plan).toBeNull();
});
it("产品讨论稿直接保存、确认并保留排期及渠道默认格式", async () => {
  state.activeProfile = { id: "product", kind: "product", name: "测试产品" } as Profile;
  const provider = {} as LLMProvider, signal = new AbortController().signal;
  const draft = { positioning: "讨论确定的工具", personas: ["创作者"], sellingPoints: ["整理资料"], topicDirections: ["使用教程"], channelPriority: ["zhihu", "douyin"], goals30d: [{metric: "发布", target: "2篇"}], cadence: [{channel: "zhihu", perWeek: 1}] };
  expect((await executeTool("update_strategy", JSON.stringify(draft), provider, signal)).ok).toBe(true);
  expect((await executeTool("confirm_strategy", "{}", provider, signal)).ok).toBe(true);
  expect((await executeTool("plan_month", JSON.stringify({ tasks: [
    {date: "2026-11-03", channel: "douyin", topic: "具体演示", format: "video_script"},
    {date: "2026-11-01", channel: "zhihu", topic: "具体教程"},
  ] }), provider, signal)).ok).toBe(true);
  expect(state.calls).toEqual(["save", "confirm", "plan"]);
  expect(state.strategy).toMatchObject({ ...draft, kind: "product", profileId: "product" });
  expect(state.tasks).toMatchObject([
    {date: "2026-11-01", channel: "zhihu", topic: "具体教程", format: "article", profileId: "product"},
    {date: "2026-11-03", channel: "douyin", topic: "具体演示", format: "video_script", profileId: "product"},
  ]);
  expect(state.plan?.strategyId).toBe(state.strategy?.id);
});

it.each(['update_strategy', 'confirm_strategy', 'plan_month'])("最终档案检查期间取消也不写入：%s", async tool => {
  const repo = await import('../repo');
  const controller = new AbortController();
  state.strategy = { ...discussed, kind: 'personal', id: 's', profileId: 'p', createdAt: 1, ...(tool === 'plan_month' ? { confirmedAt: 1 } : {}) } as Strategy;
  const getActive = vi.spyOn(repo, 'getActiveProfile')
    .mockResolvedValueOnce(profile as Profile)
    .mockImplementationOnce(async () => { controller.abort(); return profile as Profile; });
  const args = tool === 'update_strategy' ? { persona: '修改定位' } : tool === 'plan_month' ? { tasks: [{ date: '2026-11-01', channel: 'xiaohongshu', topic: '测试' }] } : {};
  try {
    await expect(executeTool(tool, JSON.stringify(args), {} as LLMProvider, controller.signal)).rejects.toThrow();
    expect(state.calls).toEqual([]);
  } finally { getActive.mockRestore(); }
});
