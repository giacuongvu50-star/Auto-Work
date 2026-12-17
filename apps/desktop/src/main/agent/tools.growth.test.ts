import { beforeEach, expect, it, vi } from "vitest";
const repo = vi.hoisted(() => ({ revisePlanTasks: vi.fn(), addPlanTask: vi.fn(), getActivePlanBundle: vi.fn(), getActiveProfile: vi.fn(), getLatestStrategy: vi.fn(), savePlan: vi.fn() }));
const growth = vi.hoisted(() => ({ readGrowthData: vi.fn() }));
const events = vi.hoisted(() => ({ emitToRenderer: vi.fn() }));
vi.mock("../repo", () => repo);
vi.mock("./growthData", () => growth);
vi.mock("../events", () => events);
vi.mock("../fetcher", () => ({ fetchPageText: vi.fn() }));
vi.mock("../comments/analysis/commentInsight", () => ({ buildActiveProfileCommentInsight: vi.fn() }));
import { executeTool } from "./tools";
const input = { date: "2026-10-09", channel: "xiaohongshu", format: "note", topic: "具体教程", goal: "验证收藏反馈" };
const run = (name: string, args: unknown, signal = new AbortController().signal) => executeTool(name, JSON.stringify(args), {} as never, signal);
beforeEach(() => {
  vi.resetAllMocks(); growth.readGrowthData.mockResolvedValue({ profileId: "p", tasks: [], reviews: [{ summary: "教程值得继续" }], data: { observedWorks: [{ topic: "历史作品" }] } });
  repo.getActivePlanBundle.mockResolvedValue({ plan: { id: "existing-plan" }, tasks: [] });
  repo.getActiveProfile.mockResolvedValue({ id: "p" }); repo.getLatestStrategy.mockResolvedValue({ id: "s", confirmedAt: 1 });
  repo.addPlanTask.mockImplementation(async data => ({ ...data, id: "new-task", status: "todo" }));
});
it("reads saved observations, reports and a specific day's tasks", async () => {
  const out = await run("read_growth_context", { date: input.date });
  expect(growth.readGrowthData).toHaveBeenCalledWith(input.date);
  expect(JSON.parse(out.resultForLLM).reviews[0].summary).toBe("教程值得继续"); expect(out.stateChanged).toBe(false);
});
it("adds exactly one task and returns its usable id without rebuilding the month", async () => {
  const out = await run("add_plan_task", input);
  expect(repo.addPlanTask).toHaveBeenCalledWith({ ...input, angle: undefined }, {planId:"existing-plan",profileId:"p"});
  expect(JSON.parse(out.resultForLLM).task.id).toBe("new-task"); expect(out.stateChanged).toBe(true);
});
it("reuses matching tasks on repeated requests", async () => {
  growth.readGrowthData.mockResolvedValue({ tasks: [{ ...input, id: "existing", status: "review" }] });
  const result = JSON.parse((await run("add_plan_task", input)).resultForLLM);
  expect(result.task.id).toBe("existing"); expect(result.reused).toBe(true); expect(repo.addPlanTask).not.toHaveBeenCalled();
});
it("can create only one day without first creating a 30-day plan", async () => {
  repo.getActivePlanBundle.mockResolvedValue(null);
  const out = await run("add_plan_task", input);
  expect(out.ok).toBe(true); expect(repo.addPlanTask).not.toHaveBeenCalled();
  expect(repo.savePlan.mock.calls[0][0]).toMatchObject({ days: 1, startDate: input.date, profileId: "p" });
  expect(repo.savePlan.mock.calls[0][1]).toHaveLength(1);
});
it("rejects impossible dates, wrong channel formats and missing objectives", async () => {
  for (const bad of [{ date: "2026-02-30" }, { channel: "unknown" }, { format: "article" }, { goal: "" }]) expect((await run("add_plan_task", { ...input, ...bad })).ok).toBe(false);
  expect(repo.addPlanTask).not.toHaveBeenCalled();
});
it("does not write a task after cancellation", async () => {
  const abort = new AbortController(); abort.abort();
  await expect(run("add_plan_task", input, abort.signal)).rejects.toThrow(); expect(repo.addPlanTask).not.toHaveBeenCalled();
});

it("same topic on the same channel is not reused across content formats",async()=>{
 const request={...input,channel:"douyin",format:"video_script"};
 growth.readGrowthData.mockResolvedValue({profileId:"p",tasks:[{...request,id:"note",format:"note",status:"review"}]});
 expect((await run("add_plan_task",request)).stateChanged).toBe(true);
 expect(repo.addPlanTask).toHaveBeenCalledOnce();
});
it("a profile switch after reading evidence cannot append to another profile's plan",async()=>{
 repo.getActivePlanBundle.mockImplementation(async()=>{repo.getActiveProfile.mockResolvedValue({id:"other"});return {plan:{id:"other-plan"},tasks:[]};});
 expect((await run("add_plan_task",input)).ok).toBe(false);
 expect(repo.addPlanTask).not.toHaveBeenCalled();expect(repo.savePlan).not.toHaveBeenCalled();
});

it("profile changes while loading the confirmed strategy cannot create a new plan",async()=>{
 repo.getActivePlanBundle.mockResolvedValue(null);
 repo.getLatestStrategy.mockImplementation(async()=>{repo.getActiveProfile.mockResolvedValue({id:"other"});return {id:"s",confirmedAt:1};});
 expect((await run("add_plan_task",input)).ok).toBe(false);expect(repo.savePlan).not.toHaveBeenCalled();
});

it("revises original tasks without adding tasks or rebuilding a plan",async()=>{
 const updates=[{taskId:'existing',expectedRevision:'version',changes:{topic:'更贴合产品的选题'}}];
 const result=await run('revise_plan_tasks',{planId:'existing-plan',profileId:'p',updates});
 expect(result.ok).toBe(true);
 expect(repo.revisePlanTasks).toHaveBeenCalledWith('existing-plan','p',updates);
 expect(repo.addPlanTask).not.toHaveBeenCalled();expect(repo.savePlan).not.toHaveBeenCalled();
 expect(events.emitToRenderer).toHaveBeenCalledWith('plan:event',{type:'changed'});
});
it("plan conflicts never claim saved",async()=>{
 repo.revisePlanTasks.mockRejectedValue(new Error('任务已变更'));
 const result=await run('revise_plan_tasks',{planId:'existing-plan',profileId:'p',updates:[{taskId:'t',expectedRevision:'v',changes:{topic:'new'}}]});
 expect(result.ok).toBe(false);expect(result.stateChanged).toBe(false);
 expect(events.emitToRenderer).not.toHaveBeenCalled();
});
