import { beforeEach, describe, expect, it, vi } from "vitest";
import { initialWorkspace } from "@gravity/core";

/**
 * `generate_content` / `revise_content` —— 合伙人**会写库**的两个工具(docs/43 P4)。
 *
 * 它们被允许直接动手,前提只有一个:**可撤销**(决定 2)。所以这里盯的是那个前提本身,
 * 以及两条边界 —— 改稿必须重跑合规(旧结论是针对旧文本的)、生成完必须停在「待审核」
 * (发布永远是用户自己点)。
 */

const repo = vi.hoisted(() => ({
  getActiveProfile: vi.fn(async () => null),
  getContent: vi.fn(),
  getPlanTask: vi.fn(),
  getActivePlanBundle: vi.fn(async () => ({ tasks: [{ id: "t1" }] })),
  listJobsByStatus: vi.fn(async () => [] as { taskId: string; status: string }[]),
  setTaskStatus: vi.fn(async () => {}),
  updateContent: vi.fn(async (_contentId: string, _patch: unknown) => {}),
  listMediaAccounts: vi.fn(async () => []),
  listPublishOverview: vi.fn(async () => []),
  getLastPageText: vi.fn(async () => ""),
  getLatestDiagnosis: vi.fn(async () => null),
  getLatestStrategy: vi.fn(async () => null),
  saveDiagnosis: vi.fn(),
  savePlan: vi.fn(),
  saveProfile: vi.fn(),
  saveStrategy: vi.fn(),
  setLastPageText: vi.fn(),
}));
const service = vi.hoisted(() => ({ generateContentForTask: vi.fn() }));
const events = vi.hoisted(() => ({ emitToRenderer: vi.fn() }));

vi.mock("../repo", () => repo);
vi.mock("./service", () => service);
vi.mock("../events", () => events);
vi.mock("../fetcher", () => ({ fetchPageText: vi.fn() }));
vi.mock("../comments/analysis/commentInsight", () => ({ buildActiveProfileCommentInsight: vi.fn(async () => null) }));

const { executeTool, TOOL_DEFS } = await import("./tools");

/** mock provider:core 的 completeStructured 见到 name==="mock" 会直接返回 mockFallback */
const provider = { name: "mock" } as never;
const signal = new AbortController().signal;

const run = (name: string, args: Record<string, unknown>) =>
  executeTool(name, JSON.stringify(args), provider, signal);

it("待完善空间的零小时不当作用户回答，补全后沿用原 ID", async () => {
  const draft = initialWorkspace({ line: "personal", requestId: "pending-workspace" }, 123).profile;
  repo.getActiveProfile.mockResolvedValueOnce(draft as never);
  expect((await run("save_personal_profile", { name: "咨询号" })).ok).toBe(false);
  expect(repo.saveProfile).not.toHaveBeenCalled();
  repo.getActiveProfile.mockResolvedValueOnce(draft as never);
  expect((await run("save_personal_profile", { name: "咨询号", background: "咨询顾问", interests: "咨询经验", monetizationGoal: "先探索", timeBudgetHoursPerWeek: 4 })).ok).toBe(true);
  expect(repo.saveProfile).toHaveBeenCalledWith(expect.objectContaining({ id: draft.id, createdAt: 123, timeBudgetHoursPerWeek: 4 }));
  expect((repo.saveProfile.mock.calls[0][0] as { setupStatus?: string }).setupStatus).toBeUndefined();
});

it.each(["product", "personal"] as const)("%s 待完善空间不能用占位名称或空白完成建档", async line => {
  const draft = initialWorkspace({ line, requestId: "pending-name" }, 123).profile;
  for (const name of [undefined, "   "]) {
    repo.getActiveProfile.mockResolvedValueOnce(draft as never);
    expect((await run(`save_${line}_profile`, { name, timeBudgetHoursPerWeek: 4 })).ok).toBe(false);
    expect(repo.saveProfile).not.toHaveBeenCalled();
  }
  repo.getActiveProfile.mockResolvedValueOnce(draft as never);
  expect((await run(`save_${line}_profile`, { name: "  真实名称  ", problem: "整理资料", targetUsers: "学生", background: "设计师", interests: "设计经验", monetizationGoal: "先探索", timeBudgetHoursPerWeek: 4 })).ok).toBe(true);
  expect(repo.saveProfile).toHaveBeenCalledWith(expect.objectContaining({ id: draft.id, name: "真实名称" }));
});

it.each(["product", "personal"] as const)("%s 资料不足时保留待完善状态，不凭名称提前完成建档", async line => {
  const draft = initialWorkspace({ line, requestId: "pending-facts" }, 123).profile;
  repo.getActiveProfile.mockResolvedValueOnce(draft as never);
  expect((await run(`save_${line}_profile`, { name: "真实名称", timeBudgetHoursPerWeek: 4 })).ok).toBe(false);
  expect(repo.saveProfile).not.toHaveBeenCalled();
});

it.each(["recommend_tracks", "draft_positioning", "plan_month"])("资料待完善时不会提前执行 %s", async name => {
  repo.getActiveProfile.mockResolvedValueOnce(initialWorkspace({ line: "personal", requestId: "pending-workspace" }, 1).profile as never);
  const result = await run(name, {});
  expect(result.ok).toBe(false);
  expect(result.resultForLLM).toContain("完善");
});

it("重做现有产品档案保留 ID、创建时间及未修改字段", async () => {
  const existing = { id: "original-product", kind: "product", name: "旧名称", problem: "旧问题", targetUsers: "设计师", scenarios: "做演示", differentiation: "本地运行", pricing: "免费", url: "https://example.com", createdAt: 123, updatedAt: 124 };
  repo.getActiveProfile.mockResolvedValueOnce(existing as never);
  expect((await run("save_product_profile", { name: "新名称", problem: "新问题" })).ok).toBe(true);
  expect(repo.saveProfile).toHaveBeenCalledWith(expect.objectContaining({ ...existing, name: "新名称", problem: "新问题", updatedAt: expect.any(Number) }));
  expect(existing.name).toBe("旧名称");
});

it.each([undefined, null, -1, 200, "2"])("personal profile rejects missing or invalid weekly time %s", async hours => {
  repo.getActiveProfile.mockResolvedValueOnce(null);
  repo.saveProfile.mockClear();
  expect((await run("save_personal_profile", { name: "个人探索档案", timeBudgetHoursPerWeek: hours })).ok).toBe(false);
  expect(repo.saveProfile).not.toHaveBeenCalled();
});

function variant(id: string, body: string) {
  return { id, title: `标题 ${id}`, body, hashtags: ["#测试"] };
}

beforeEach(() => {
  vi.clearAllMocks();
  repo.getPlanTask.mockResolvedValue({ id: "t1", contentId:"c1", status:"review", topic: "三个坑", channel: "xiaohongshu", format: "note" });
  repo.getContent.mockResolvedValue({
    id: "c1",
    taskId: "t1",
    channel: "xiaohongshu",
    format: "note",
    variants: [variant("v1", "原始正文,第二段有点硬。")],
    usedAssetIds: [],
    createdAt: 1,
  });
  service.generateContentForTask.mockResolvedValue({ ok: true, contentId: "c1" });
});

describe("工具注册", () => {
  it("两个工具都在,必填参数写死了", () => {
    const gen = TOOL_DEFS.find((t) => t.name === "generate_content");
    const rev = TOOL_DEFS.find((t) => t.name === "revise_content");
    expect(gen?.parameters.required).toEqual(["taskId"]);
    expect(rev?.parameters.required).toEqual(["contentId", "instruction"]);
  });

  /** 发布类工具**不该存在**(docs/43 决定 5 / §6)。位开了就会有人调 */
  it("没有任何发布 / 入队工具", () => {
    const names = TOOL_DEFS.map((t) => t.name);
    expect(names).not.toContain("publish_content");
    expect(names).not.toContain("schedule_publish");
    expect(names).not.toContain("enqueue_publish");
  });
});

describe("generate_content", () => {
  it("passes specific instructions to data-informed generation", async () => {
    await run("generate_content", { taskId: "t1", instruction: "结合周报，写明天的实操教程" });
    expect(service.generateContentForTask).toHaveBeenCalledWith("t1", expect.objectContaining({ instruction: "结合周报，写明天的实操教程", useGrowthData: true }));
  });
  it("does not replace published or queued work", async () => {
    repo.getPlanTask.mockResolvedValue({ id: "t1", status: "published" });
    expect((await run("generate_content", { taskId: "t1" })).ok).toBe(false);
    repo.getPlanTask.mockResolvedValue({ id: "t1", status: "ready" });
    repo.listJobsByStatus.mockResolvedValueOnce([{ taskId: "t1", status: "queued" }]);
    expect((await run("generate_content", { taskId: "t1" })).ok).toBe(false);
    expect(service.generateContentForTask).not.toHaveBeenCalled();
  });
  it("rejects a task from another profile or an archived plan", async () => {
    repo.getActivePlanBundle.mockResolvedValueOnce({ tasks: [{ id: "different" }] });
    expect((await run("generate_content", { taskId: "t1" })).ok).toBe(false);
    expect(service.generateContentForTask).not.toHaveBeenCalled();
  });
  it("复用界面那条链路,不另写一套", async () => {
    const out = await run("generate_content", { taskId: "t1" });
    expect(service.generateContentForTask).toHaveBeenCalledWith("t1", { instruction: undefined, useGrowthData: true, signal });
    expect(out.ok).toBe(true);
    expect(out.stateChanged).toBe(true);
  });

  /** 生成完停在「待审核」—— 这句话要明确进到给模型的结果里,否则它会顺口说「已发布」 */
  it("结果里写明「要用户自己确认发布」", async () => {
    const payload = JSON.parse((await run("generate_content", { taskId: "t1" })).resultForLLM);
    expect(payload.note).toContain("待审核");
    expect(payload.note).toContain("不能代发");
  });

  it("任务不属于当前档案 → 直接拒,不去生成", async () => {
    repo.getPlanTask.mockResolvedValue(null);
    const out = await run("generate_content", { taskId: "别人的任务" });
    expect(out.ok).toBe(false);
    expect(service.generateContentForTask).not.toHaveBeenCalled();
  });

  it("生成失败原样把原因带出去,不吞", async () => {
    service.generateContentForTask.mockResolvedValue({ ok: false, error: "缺少档案或策略" });
    const out = await run("generate_content", { taskId: "t1" });
    expect(out.ok).toBe(false);
    expect(out.uiSummary).toContain("缺少档案或策略");
  });

  it("合规拦截项跟着结果一起给模型(不藏)", async () => {
    repo.getContent.mockResolvedValue({
      id: "c1", taskId: "t1", channel: "xiaohongshu", format: "note", usedAssetIds: [], createdAt: 1,
      variants: [variant("v1", "正文")],
      compliance: { passed: false, issues: [{ kind: "banned_word", term: "最", detail: "命中极限词「最」" }] },
    });
    const out = await run("generate_content", { taskId: "t1" });
    const payload = JSON.parse(out.resultForLLM);
    expect(payload.complianceBlocking[0]).toContain("极限词");
    expect(out.uiSummary).toContain("合规");
  });
});

describe("revise_content", () => {
  /** 可撤销是「AI 能直接动手」的前提:旧版必须还在 */
  it("改稿写成新的一版,原版原样留着", async () => {
    const out = await run("revise_content", { contentId: "c1", instruction: "第二段太硬,改口语点" });
    expect(out.ok).toBe(true);
    // mock 的调用签名是 (contentId, patch);vi.fn() 默认推成空元组,这里显式取形
    const patch = repo.updateContent.mock.calls[0][1] as { variants: { id: string; body: string }[] };
    expect(patch.variants).toHaveLength(2);
    expect(patch.variants[1]).toMatchObject({ id: "v1", body: "原始正文,第二段有点硬。" });
    expect(patch.variants[0].id).not.toBe("v1");
    const payload = JSON.parse(out.resultForLLM);
    expect(payload.basedOnVariantId).toBe("v1");
    expect(payload.note).toContain("原来那版还在");
  });

  it("可以指定改哪一版;版本不存在时拒绝而不是默默改第一版", async () => {
    repo.getContent.mockResolvedValue({
      id: "c1", taskId: "t1", channel: "xiaohongshu", format: "note", usedAssetIds: [], createdAt: 1,
      variants: [variant("v1", "第一版"), variant("v2", "第二版")],
    });
    await run("revise_content", { contentId: "c1", instruction: "改短点", variantId: "v2" });
    expect(JSON.parse((await run("revise_content", { contentId: "c1", instruction: "改短点", variantId: "v2" })).resultForLLM).basedOnVariantId).toBe("v2");
    const out = await run("revise_content", { contentId: "c1", instruction: "改短点", variantId: "不存在" });
    expect(out.ok).toBe(false);
  });

  it("没说怎么改 → 拒绝(别让模型自己编一个要求)", async () => {
    const out = await run("revise_content", { contentId: "c1", instruction: "   " });
    expect(out.ok).toBe(false);
    expect(repo.updateContent).not.toHaveBeenCalled();
  });

  it("内容不属于当前档案 → 拒绝", async () => {
    repo.getContent.mockResolvedValue(null);
    const out = await run("revise_content", { contentId: "c9", instruction: "改短点" });
    expect(out.ok).toBe(false);
    expect(repo.updateContent).not.toHaveBeenCalled();
  });

  /** 改完不重跑合规的话,库里留着的是**针对旧文本**的结论 —— 比没有结论更危险 */
  it("改完重跑合规，模型未完成判断时报告待复核", async () => {
    repo.getContent.mockResolvedValue({
      id: "c1", taskId: "t1", channel: "xiaohongshu", format: "note", usedAssetIds: [], createdAt: 1,
      variants: [variant("v1", "这是全网最好的方法,绝对有效")],
    });
    const out = await run("revise_content", { contentId: "c1", instruction: "更口语" });
    const payload = JSON.parse(out.resultForLLM);
    expect(payload.complianceBlocking).toEqual([]);
    expect(payload.compliancePending).toBe(true);
    expect(out.uiSummary).toContain("合规");
  });

  it("界面要能立刻看到改动(发 plan:event)", async () => {
    await run("revise_content", { contentId: "c1", instruction: "更口语" });
    expect(events.emitToRenderer).toHaveBeenCalledWith("plan:event", { type: "changed" });
  });
});

it("改稿期间任务进入发布状态时，不更新原稿或倒退任务状态",async()=>{
 repo.getPlanTask.mockResolvedValueOnce({id:"t1",contentId:"c1",status:"review"}).mockResolvedValueOnce({id:"t1",contentId:"c1",status:"published"});
 expect((await run("revise_content",{contentId:"c1",instruction:"改开头"})).ok).toBe(false);
 expect(repo.updateContent).not.toHaveBeenCalled();expect(repo.setTaskStatus).not.toHaveBeenCalled();
});
it("改稿期间用户更新了同一内容编号的正文时，不覆盖新内容",async()=>{
 repo.getContent.mockResolvedValueOnce({id:"c1",taskId:"t1",channel:"xiaohongshu",variants:[variant("v1","原始正文")]}).mockResolvedValueOnce({id:"c1",taskId:"t1",channel:"xiaohongshu",variants:[variant("v1","用户更新后的正文")]});
 expect((await run("revise_content",{contentId:"c1",instruction:"改开头"})).ok).toBe(false);
 expect(repo.updateContent).not.toHaveBeenCalled();
});

it('品牌资料按档案与版本保存；普通档案更新不丢失资料',async()=>{
 const profile={id:'p-brand',kind:'product',name:'工具',problem:'整理',targetUsers:'作者',createdAt:1,updatedAt:2};
 const marketing={voice:'直接',preferredTerms:[],avoidedTerms:[],examples:[],claims:[]};
 repo.getActiveProfile.mockResolvedValue(profile as never);
 expect((await run('save_marketing_profile',{profileId:'other',expectedUpdatedAt:2,marketing})).ok).toBe(false);
 expect((await run('save_marketing_profile',{profileId:profile.id,expectedUpdatedAt:1,marketing})).ok).toBe(false);
 expect(repo.saveProfile).not.toHaveBeenCalled();
 expect((await run('save_marketing_profile',{profileId:profile.id,expectedUpdatedAt:2,marketing})).ok).toBe(true);
 const saved=repo.saveProfile.mock.calls[0][0];expect(saved.marketing).toMatchObject({...marketing,version:1});
 repo.getActiveProfile.mockResolvedValue(saved as never);repo.saveProfile.mockClear();
 await run('save_product_profile',{name:'新名'});expect(repo.saveProfile.mock.calls[0][0].marketing).toEqual(saved.marketing);
});
it('品牌资料保存期间切换档案不写入',async()=>{
 repo.getActiveProfile.mockResolvedValueOnce({id:'a',updatedAt:2} as never).mockResolvedValueOnce({id:'b',updatedAt:2} as never);
 expect((await run('save_marketing_profile',{profileId:'a',expectedUpdatedAt:2,marketing:{voice:'',preferredTerms:[],avoidedTerms:[],examples:[],claims:[]}})).ok).toBe(false);
 expect(repo.saveProfile).not.toHaveBeenCalled();
});
