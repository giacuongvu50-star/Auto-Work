import { beforeEach, expect, it, vi } from "vitest";
import type { ChatMessage, LLMRequest, Profile, WorkspaceStartInput } from "@gravity/core";
import { initialWorkspace } from "@gravity/core";

const state = vi.hoisted(() => ({
  profile: null as Profile | null, sessionId: "old", account: "account", line: "personal",
  messages: {} as Record<string, ChatMessage[]>, requests: [] as LLMRequest[], events: [] as any[], save: false,
}));
const createWorkspace = vi.hoisted(() => vi.fn());
const executeTool = vi.hoisted(() => vi.fn());
vi.mock("../chat/memory/chatMemory", () => ({
  chatMemoryContext: () => JSON.stringify([state.account, state.profile?.id ?? null]),
  sameMemoryAccount: (a: string, b: string) => JSON.parse(a)[0] === JSON.parse(b)[0],
  checkChatMemory: async (id: string) => ({ messages: structuredClone(state.messages[id] ?? []), memory: { revision: 0, enabled: true, archives: [] } }),
}));
vi.mock("../events", () => ({ emitToRenderer: (_: string, event: unknown) => state.events.push(event) }));
vi.mock("../repo", () => ({
  getActiveProfile: async () => state.profile, getActiveLine: async () => state.line,
  ensureActiveSession: async () => state.sessionId, createWorkspace,
  getWorkbenchSnapshot: async () => ({ line: state.line, profile: state.profile }),
  listMessages: async (id: string) => state.messages[id] ?? [],
  addChatMessage: async (id: string, role: ChatMessage["role"], content: string, toolName?: string, viewContext?: any) => {
    const row = { id: `m${Object.values(state.messages).flat().length}`, sessionId: id, role, content, toolName, viewContext, createdAt: Date.now() };
    (state.messages[id] ??= []).push(row); return row;
  },
}));
vi.mock("./tools", () => ({
  TOOL_DEFS: [{ name: "save_personal_profile" }, { name: "save_product_profile" }], TOOL_LABELS: {}, executeTool,
}));
vi.mock("../llmProvider", () => ({ currentProvider: () => ({ name: "fake", complete: async (req: LLMRequest) => {
  state.requests.push(structuredClone({ ...req, signal: undefined, onDelta: undefined, onReasoningDelta: undefined }));
  return state.save && state.requests.length === 1
    ? { content: "", toolCalls: [{ id: "save", name: "save_personal_profile", argumentsJson: JSON.stringify({ name: "摄影", background: "摄影师", interests: "拍摄技巧", monetizationGoal: "分享经验", timeBudgetHoursPerWeek: 4 }) }], finishReason: "tool_calls" }
    : { content: "我们直接在这里聊清资料并保存。", toolCalls: [], finishReason: "stop" };
} }) }));
import { sendMessage } from "./service";

beforeEach(() => {
  state.profile = { id: "existing", kind: "personal", name: "旧档案", background: "旧背景" } as Profile;
  state.sessionId = "old"; state.account = "account"; state.line = "personal";
  state.messages = { old: [{ id: "old-msg", sessionId: "old", role: "user", content: "原空间私有资料", createdAt: 1 }] };
  state.requests = []; state.events = []; state.save = false;
  createWorkspace.mockReset().mockImplementation(async (input: WorkspaceStartInput) => {
    const w = initialWorkspace(input, Date.now());
    state.profile = w.profile; state.sessionId = w.session.id; state.line = input.line;
    state.messages[w.session.id] ??= [w.greeting]; return w;
  });
  executeTool.mockReset().mockImplementation(async (name: string, args: string) => {
    if (name === "recommend_tracks") return { ok: true, stateChanged: true, uiSummary: "已推荐", resultForLLM: "{}" };
    state.profile = { ...state.profile, ...JSON.parse(args), setupStatus: undefined };
    return { ok: true, stateChanged: true, uiSummary: "已保存", resultForLLM: JSON.stringify({ profile: state.profile }) };
  });
});

it("已有档案时在对话新建待完善空间，旧资料不进入新模型上下文", async () => {
  const oldProfile = state.profile;
  await sendMessage("帮我重新生成一个档案", [], { page: "review", selection: { kind: "content", id: "old-content", label: "旧作品" } });
  expect(createWorkspace).toHaveBeenCalledOnce();
  expect(state.profile).toMatchObject({ setupStatus: "pending", kind: "personal" });
  expect(oldProfile).toMatchObject({ id: "existing", name: "旧档案" });
  expect(state.messages.old[0].content).toBe("原空间私有资料");
  const req = state.requests[0];
  expect(req.messages.some(m => m.content.includes("原空间私有资料"))).toBe(false);
  expect(req.messages[0].content).not.toContain("old-content");
  expect(req.tools?.map(t => t.name)).toContain("save_personal_profile");
  expect(state.events.find(e => e.type === "workspace-started")).toMatchObject({ sessionId: state.sessionId });
});
it("一轮完整资料就能保存；后续普通回答继续留在同一建档空间", async () => {
  state.save = true;
  await sendMessage("新建一个个人档案，我做摄影，分享拍摄经验，每周4小时，不想露脸");
  expect(executeTool.mock.calls.map(call => call[0])).toEqual(["save_personal_profile", "recommend_tracks"]);
  const id = state.profile!.id;
  expect(state.profile!.setupStatus).toBeUndefined();
  expect(state.messages[state.sessionId].some(m => m.role === "tool")).toBe(true);
  state.save = false;
  await sendMessage("偏向分享拍摄过程");
  expect(createWorkspace).toHaveBeenCalledOnce(); expect(state.profile!.id).toBe(id);
});
it("普通建档回答无需固定问答轮数，也可使用保存工具", async () => {
  state.profile = initialWorkspace({ line: "personal", requestId: "already-pending" }, 1).profile;
  await sendMessage("我做摄影，希望分享拍摄经验，每周4小时");
  expect(state.requests[0].tools?.map(t => t.name)).toContain("save_personal_profile");
  expect(state.requests[0].tools?.map(t => t.name)).not.toContain("save_product_profile");
  expect(createWorkspace).not.toHaveBeenCalled();
});
it("未选轨道时只问产品或个人，用户回答后继续原建档请求", async () => {
  state.profile = null; state.line = "";
  await sendMessage("帮我新建一个档案");
  expect(createWorkspace).not.toHaveBeenCalled();
  expect(state.messages.old.at(-1)!.content).toContain("产品推广档案，还是个人起号档案");
  await sendMessage("个人");
  expect(createWorkspace).toHaveBeenCalledOnce();
  expect(state.profile!.kind).toBe("personal");
  expect(state.messages[state.sessionId].filter(m => m.role === "user").map(m => m.content)).toEqual(["帮我新建一个档案", "个人"]);
});
it("重做当前档案保留 ID，不创建或切换空间", async () => {
  state.save = true;
  await sendMessage("请重新生成当前档案");
  expect(createWorkspace).not.toHaveBeenCalled(); expect(executeTool.mock.calls.map(call => call[0])).toEqual(["save_personal_profile", "recommend_tracks"]);
  expect(state.profile!.id).toBe("existing"); expect(state.sessionId).toBe("old");
});
it.each(["不要新建档案", "如果新建一个档案会怎样", '别人说“帮我新建一个档案”'])("非执行消息不会切换或保存：%s", async text => {
  await sendMessage(text);
  expect(createWorkspace).not.toHaveBeenCalled(); expect(executeTool).not.toHaveBeenCalled();
});
it("创建失败保留原空间及用户消息，重试沿用创建请求 ID", async () => {
  const create = createWorkspace.getMockImplementation()!;
  createWorkspace.mockRejectedValueOnce(new Error("暂时断网"));
  await sendMessage("新建一个产品档案");
  expect(state.profile!.id).toBe("existing"); expect(state.sessionId).toBe("old");
  expect(state.messages.old.at(-1)!.content).toBe("新建一个产品档案");
  createWorkspace.mockImplementation(create);
  await sendMessage("新建一个产品档案");
  expect(createWorkspace.mock.calls[0][0]).toEqual(createWorkspace.mock.calls[1][0]);
  expect(state.profile!.kind).toBe("product");
});
it("在新空间重试原请求不会重复创建空间", async () => {
  await sendMessage("帮我新建一个档案");
  await sendMessage("帮我新建一个档案");
  expect(createWorkspace).toHaveBeenCalledOnce();
});
it("服务端已创建但回包丢失后，重试仍使用原创建请求 ID", async () => {
  const create = createWorkspace.getMockImplementation()!;
  createWorkspace.mockImplementationOnce(async (input: WorkspaceStartInput) => {
    await create(input); throw new Error("响应丢失");
  });
  await sendMessage("新建一个产品档案");
  await sendMessage("新建一个产品档案");
  expect(createWorkspace.mock.calls[0][0]).toEqual(createWorkspace.mock.calls[1][0]);
});
it("素材生成未结束时不切空间，保留用户原话并报告原因", async () => {
  await sendMessage("帮我新建一个档案", [], undefined, () => { throw new Error("素材仍在生成"); });
  expect(createWorkspace).not.toHaveBeenCalled();
  expect(state.events.at(-1)).toMatchObject({ type: "error", message: "素材仍在生成" });
});

it.each(["断网", "素材任务"])("待完善的旧空间中新建被%s阻止后，重试仍创建目标空间", async reason => {
  state.profile = initialWorkspace({ line: "personal", requestId: `old-pending-${reason}` }, 1).profile;
  const oldId = state.profile.id;
  if (reason === "断网") createWorkspace.mockRejectedValueOnce(new Error("暂时断网"));
  await sendMessage("新建一个产品档案", [], undefined, () => {
    if (reason === "素材任务") throw new Error("素材仍在生成");
  });
  expect(state.profile.id).toBe(oldId);
  await sendMessage("新建一个产品档案");
  expect(state.profile).toMatchObject({ kind: "product", setupStatus: "pending" });
  expect(state.profile!.id).not.toBe(oldId);
  if (reason === "断网") expect(createWorkspace.mock.calls[0][0]).toEqual(createWorkspace.mock.calls[1][0]);
  expect(state.events.some(e => e.type === "workspace-started")).toBe(true);
});

it("选择轨道后创建失败，重试选择仍携带原始建档请求并复用 ID", async () => {
  state.profile = null; state.line = "";
  await sendMessage("帮我新建一个档案");
  createWorkspace.mockRejectedValueOnce(new Error("暂时断网"));
  await sendMessage("个人");
  await sendMessage("个人");
  expect(createWorkspace).toHaveBeenCalledTimes(2);
  expect(createWorkspace.mock.calls[0][0]).toEqual(createWorkspace.mock.calls[1][0]);
  expect(state.profile).toMatchObject({ kind: "personal", setupStatus: "pending" });
  expect(state.messages[state.sessionId].filter(m => m.role === "user").map(m => m.content)).toEqual(["帮我新建一个档案", "个人"]);
});

it("档案保存失败不会先用旧资料生成推荐", async () => {
 state.save = true;
 executeTool.mockResolvedValueOnce({ ok: false, stateChanged: false, uiSummary: "保存失败", resultForLLM: '{"ok":false}' });
 await sendMessage("请重新生成当前档案");
 expect(executeTool.mock.calls.map(call => call[0])).toEqual(["save_personal_profile"]);
});
