import { beforeEach, expect, it, vi } from "vitest";
vi.mock("../chat/memory/chatMemory", () => ({}));
const repo = vi.hoisted(() => ({
  getPlanTask: vi.fn(), getContent: vi.fn(), getActiveProfile: vi.fn(), getLatestStrategy: vi.fn(),
  getActivePlanBundle: vi.fn(), listJobsByStatus: vi.fn(), listAssets: vi.fn(), setTaskStatus: vi.fn(), saveContent: vi.fn(), saveWeeklyReview: vi.fn(),
}));
const engine = vi.hoisted(() => ({ generateVariants: vi.fn(), reviewComplianceVariants: vi.fn(), draftWeeklyReview: vi.fn(), understandCreativeRequest:vi.fn(), checkCreativeAlignment:vi.fn() }));
const growth = vi.hoisted(() => ({ readGrowthData: vi.fn() }));
vi.mock("../repo", () => repo);
vi.mock("./growthData", () => ({ ...growth, localDate: () => "2026-10-08" }));
vi.mock("../events", () => ({ emitToRenderer: vi.fn() }));
vi.mock("../llmProvider", () => ({ currentProvider: () => ({ name: "test" }) }));
vi.mock("../comments/analysis/commentInsight", () => ({ buildActiveProfileCommentInsight: async () => null }));
vi.mock("@gravity/core", async importOriginal => ({ ...await importOriginal<typeof import("@gravity/core")>(), ...engine }));
import { generateContentForTask, generateWeeklyReview } from "./service";
const original = { id: "old", title: "原方案", body: "原稿正文", hashtags: [] };
const generated = { id: "new", title: "新方案", body: "新的教程正文", hashtags: [] };
it.each(["bilibili", "douyin"])("%s 图文生成使用所选形式，不混入原视频方案和外部素材", async channel => {
  let task = { id: "t", contentId: "c", channel, format: "video_script", status: "review" };
  repo.getPlanTask.mockImplementation(async () => ({ ...task }));
  repo.setTaskStatus.mockImplementation(async (_id, status, contentId) => { task = { ...task, status, ...(contentId ? { contentId } : {}) }; });
  repo.getContent.mockResolvedValue({ id: "c", format: "video_script", variants: [original], usedAssetIds: ["foreign"] });
  repo.listAssets.mockResolvedValue([{ id: "foreign", kind: "real", filePath: "/foreign.png" }]);
  expect((await generateContentForTask("t", { format: "note" })).ok).toBe(true);
  expect(engine.generateVariants.mock.calls[0][3]).toMatchObject({ id: "t", format: "note" });
  expect(repo.saveContent.mock.calls[0][0]).toMatchObject({ format: "note", variants: [generated], usedAssetIds: [] });
});
beforeEach(() => {
  vi.resetAllMocks();
  let task = { id: "t", contentId: "c", status: "ready", date: "2026-10-09", channel: "xiaohongshu", format: "note" };
  repo.getPlanTask.mockImplementation(async () => ({...task}));
  repo.setTaskStatus.mockImplementation(async (_id, status, contentId) => {task = {...task, status, ...(contentId === undefined ? {} : {contentId})};});
  repo.getActivePlanBundle.mockResolvedValue({tasks:[{id:"t"}]}); repo.listJobsByStatus.mockResolvedValue([]);
  repo.getContent.mockResolvedValue({ id: "c", variants: [original], usedAssetIds:["old-generated-image"] }); repo.getActiveProfile.mockResolvedValue({ id: "p" }); repo.getLatestStrategy.mockResolvedValue({ id: "s" });
  repo.listAssets.mockResolvedValue([]); engine.generateVariants.mockResolvedValue({ variants: [generated] }); engine.reviewComplianceVariants.mockImplementation(async (_p, variants) => variants);
  engine.understandCreativeRequest.mockResolvedValue({action:'original',goal:'按用户要求写当前任务',subject:'当前任务',referenceFocus:'',keep:[],change:[],avoid:[],needsReferenceUnderstanding:false,question:''});
  engine.checkCreativeAlignment.mockResolvedValue({matches:true,issues:[]});
  growth.readGrowthData.mockResolvedValue({ profileId: "p", data: { weekStart: "2026-10-05", published: [], observedWorks: [{ topic: "历史作品", metrics: { views: 120, source: "浏览器插件采集" } }] }, reviews: [{ summary: "教程值得继续" }] });
  engine.draftWeeklyReview.mockResolvedValue({ summary: "本周观察", findings: ["采集证据"], decisions: [], nextWeekFocus: "继续验证" });
});
it("injects data and reports into generation and replaces all previous variants", async () => {
  const result = await generateContentForTask("t", { instruction: "更具体", useGrowthData: true });
  expect(result.ok).toBe(true);
  expect(engine.generateVariants.mock.calls[0][7]).toMatchObject({ instruction: expect.stringContaining("更具体"), evidence: expect.stringContaining("教程值得继续") });
  expect(repo.saveContent.mock.calls[0][0].variants).toEqual([generated]);
  expect(repo.setTaskStatus).toHaveBeenLastCalledWith("t", "review", result.contentId);
});
it("failed generation restores the old draft link and status", async () => {
  engine.generateVariants.mockRejectedValue(new Error("模型暂不可用"));
  expect((await generateContentForTask("t", { useGrowthData: true })).ok).toBe(false);
  expect(repo.saveContent).not.toHaveBeenCalled(); expect(repo.setTaskStatus).toHaveBeenLastCalledWith("t", "ready", "c");
});
it("weekly review uses plugin evidence even when no works were published this week", async () => {
  expect((await generateWeeklyReview()).ok).toBe(true);
  const data = engine.draftWeeklyReview.mock.calls[0][3];
  expect(data.published).toEqual([]); expect(data.observedWorks[0].metrics.source).toBe("浏览器插件采集"); expect(repo.saveWeeklyReview).toHaveBeenCalledOnce();
});
it("does not save generated copy into a different profile after an in-flight switch", async () => {
  engine.generateVariants.mockImplementation(async () => { repo.getActiveProfile.mockResolvedValue({ id: "other" }); return { variants: [generated] }; });
  expect((await generateContentForTask("t", { useGrowthData: true })).ok).toBe(false); expect(repo.saveContent).not.toHaveBeenCalled();
});
it("failed evidence reads leave existing reports untouched", async () => {
  growth.readGrowthData.mockRejectedValue(new Error("数据中心不可用"));
  expect(await generateWeeklyReview()).toMatchObject({ ok: false, error: "数据中心不可用" }); expect(repo.saveWeeklyReview).not.toHaveBeenCalled();
});

it("preserves task assets when replacing copy variants",async()=>{
 await generateContentForTask("t");
 expect(repo.saveContent.mock.calls[0][0].usedAssetIds).toContain("old-generated-image");
});
it("does not overwrite or roll back a task that was published during generation",async()=>{
 engine.generateVariants.mockImplementation(async()=>{repo.getPlanTask.mockResolvedValue({id:"t",contentId:"c",status:"published"});return {variants:[generated]};});
 expect((await generateContentForTask("t")).ok).toBe(false);
 expect(repo.saveContent).not.toHaveBeenCalled();expect(repo.setTaskStatus).toHaveBeenCalledTimes(1);
});
it("does not overwrite a draft edited while the model was running",async()=>{
 engine.generateVariants.mockImplementation(async()=>{repo.getContent.mockResolvedValue({id:"c",variants:[{...original,body:"用户刚刚修改的正文"}]});return {variants:[generated]};});
 expect((await generateContentForTask("t")).ok).toBe(false);expect(repo.saveContent).not.toHaveBeenCalled();
});
it("a publishing job started during generation prevents saving the new draft",async()=>{
 engine.generateVariants.mockImplementation(async()=>{repo.listJobsByStatus.mockResolvedValue([{taskId:"t",status:"uploading"}]);return {variants:[generated]};});
 expect((await generateContentForTask("t")).ok).toBe(false);expect(repo.saveContent).not.toHaveBeenCalled();
});
it('文案生成只使用当前任务的创作想法和参考，不把别的任务想法混作真实素材',async()=>{
 const assets=[{id:'intent',profileId:'p',taskId:'t',kind:'real',type:'text',tags:['task-creative-intent'],body:'保留环境声，不露脸',createdAt:2},{id:'other',profileId:'p',taskId:'other',kind:'real',type:'text',tags:['task-creative-intent'],body:'其他任务想法',createdAt:3},{id:'ref',taskId:'t',source:'reference'},{id:'foreign-ref',taskId:'other',source:'reference'}];
 repo.listAssets.mockResolvedValue(assets);await generateContentForTask('t');
 const args=engine.generateVariants.mock.calls[0];expect(args[7].instruction).toContain('保留环境声，不露脸');expect(args[7].instruction).not.toContain('其他任务想法');expect(args[4]).toEqual([]);expect(args[5]).toEqual([assets[2]]);
});

const replicaUnderstanding={action:'reference_replica',goal:'复刻参考视频下方 Astra+Seedance 那一版成片',subject:'下方版本的复刻成片',referenceFocus:'下方 Astra+Seedance 那版',keep:[],change:[],avoid:['不要变成拍摄剪辑教程'],needsReferenceUnderstanding:true,question:''};
it('识别复刻成片后返回拆解路径，不调用普通文案引擎也不替换原稿',async()=>{
 engine.understandCreativeRequest.mockResolvedValue(replicaUnderstanding);
 const result=await generateContentForTask('t',{instruction:'我想复刻下面那版astra+seedance的视频'});
 expect(result).toMatchObject({ok:false,nextAction:'reference_replica',understanding:replicaUnderstanding});expect(engine.generateVariants).not.toHaveBeenCalled();expect(repo.saveContent).not.toHaveBeenCalled();expect(repo.setTaskStatus).toHaveBeenLastCalledWith('t','ready','c');
});
it('用户新主题覆盖本次生成主题，原任务记录不被改写',async()=>{
 engine.understandCreativeRequest.mockResolvedValue({...replicaUnderstanding,action:'original',goal:'讲自己的第一次夜班感受',subject:'第一次夜班',needsReferenceUnderstanding:false});
 expect((await generateContentForTask('t',{instruction:'改写我第一次值夜班的感受'})).ok).toBe(true);
 expect(engine.generateVariants.mock.calls[0][3]).toMatchObject({topic:'第一次夜班',goal:'讲自己的第一次夜班感受'});expect(engine.generateVariants.mock.calls[0][7].instruction).toContain('本次已解析');
});
it('第一次跑偏会重写并复核，第二次仍跑偏则保留原稿',async()=>{
 engine.checkCreativeAlignment.mockResolvedValue({matches:false,issues:['候选1变成了剪辑教程']});
 const result=await generateContentForTask('t',{instruction:'写我的夜班生活'});
 expect(result.ok).toBe(false);expect(engine.generateVariants).toHaveBeenCalledTimes(2);expect(engine.generateVariants.mock.calls[1][7].instruction).toContain('候选1变成了剪辑教程');expect(repo.saveContent).not.toHaveBeenCalled();
});
it('修正后的候选通过目标核对才保存',async()=>{
 engine.checkCreativeAlignment.mockResolvedValueOnce({matches:false,issues:['主体仍是旧产品']}).mockResolvedValueOnce({matches:true,issues:[]});
 expect((await generateContentForTask('t',{instruction:'改写我自己的经历'})).ok).toBe(true);expect(repo.saveContent).toHaveBeenCalledTimes(1);expect(engine.generateVariants).toHaveBeenCalledTimes(2);
});
it.each(['理解失败','请求取消'])('理解接口失败 %s 不退回旧主题生成',async message=>{
 engine.understandCreativeRequest.mockRejectedValue(Error(message));const result=await generateContentForTask('t',{instruction:'照原片的动作做'});expect(result.ok).toBe(false);expect(engine.generateVariants).not.toHaveBeenCalled();expect(repo.saveContent).not.toHaveBeenCalled();
});
it('目标核对服务失败不保存未经核对的新稿',async()=>{
 engine.checkCreativeAlignment.mockRejectedValue(Error('核对不可用'));expect((await generateContentForTask('t',{instruction:'讲自己的体验'})).ok).toBe(false);expect(repo.saveContent).not.toHaveBeenCalled();
});
it('理解期间用户修改想法，旧结果不能进入生成',async()=>{
 const asset={id:'intent',profileId:'p',taskId:'t',tags:['task-creative-intent'],body:'旧想法',createdAt:1};repo.listAssets.mockResolvedValue([asset]);engine.understandCreativeRequest.mockImplementation(async()=>{repo.listAssets.mockResolvedValue([{...asset,body:'新想法'}]);return replicaUnderstanding;});
 expect(await generateContentForTask('t')).toMatchObject({ok:false,error:expect.stringContaining('想法已更新')});expect(engine.generateVariants).not.toHaveBeenCalled();expect(repo.saveContent).not.toHaveBeenCalled();
});
it('用户未明确目标时返回一个澄清问题，不写猜测文案',async()=>{
 engine.understandCreativeRequest.mockResolvedValue({...replicaUnderstanding,action:'clarify',question:'你指的是哪一版？'});expect(await generateContentForTask('t',{instruction:'做成那个样子'})).toMatchObject({nextAction:'clarify',error:'你指的是哪一版？'});expect(engine.generateVariants).not.toHaveBeenCalled();
});
it('取消生成后迟到的草稿不会保存，并恢复原状态',async()=>{
 const controller=new AbortController();
 engine.generateVariants.mockImplementation(async()=>{controller.abort(Error('已停止生成'));return {variants:[generated]};});
 const result=await generateContentForTask('t',{signal:controller.signal});
 expect(result).toMatchObject({ok:false,error:'已停止生成'});
 expect(repo.saveContent).not.toHaveBeenCalled();expect(repo.setTaskStatus).toHaveBeenLastCalledWith('t','ready','c');
});

it('等待素材期间释放生成状态，跳过后只保存最终草稿', async () => {
  const {DraftMaterialQuestion} = await import('@gravity/core');
  let status = 'todo';
  repo.getPlanTask.mockImplementation(async()=>({id:'t',topic:'按反馈重录报表',channel:'xiaohongshu',format:'video_script',status}));
  repo.setTaskStatus.mockImplementation(async(_id,next)=>{status=next;});
  const question='能贴一下让你重录的那条反馈吗？';
  engine.generateVariants.mockRejectedValueOnce(new DraftMaterialQuestion(question));
  expect(await generateContentForTask('t',{askForMaterial:true})).toEqual({ok:false,materialQuestion:question});
  expect(status).toBe('todo');
  expect(repo.saveContent).not.toHaveBeenCalled();
  const materialReply={question,answer:''};
  expect((await generateContentForTask('t',{askForMaterial:true,materialReply})).ok).toBe(true);
  expect(engine.generateVariants.mock.lastCall?.at(-1)).toMatchObject({materialReply});
  expect(repo.saveContent).toHaveBeenCalledTimes(1);
});
