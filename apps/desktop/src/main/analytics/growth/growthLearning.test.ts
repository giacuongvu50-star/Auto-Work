import { growthExperimentContext } from '@gravity/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const h=vi.hoisted(()=>({context:'p',settings:new Map<string,string>(),assets:[] as any[],works:[] as any[],tasks:[] as any[],profile:{id:'p',kind:'personal'} as any,accounts:[] as any[],analyze:vi.fn(),read:vi.fn(),save:vi.fn(),real:true}));
vi.mock('@gravity/core',async importOriginal=>({...await importOriginal<any>(),analyzeGrowthLearning:h.analyze}));
vi.mock('../../storage',()=>({getSetting:(k:string)=>h.settings.get(k),setSetting:(k:string,v:string)=>h.settings.set(k,v)}));
vi.mock('../../chat/memory/chatMemory',()=>({chatMemoryContext:()=>h.context}));
vi.mock('../../events',()=>({emitToRenderer:vi.fn()}));
vi.mock('../../llmProvider',()=>({currentProvider:()=>({name:'test'}),hasRealProvider:()=>h.real,NO_PROVIDER_MSG:'请配置真实模型'}));
vi.mock('../../collection/commentCollector',()=>({readCommentsViaExtension:h.read}));
vi.mock('../../repo',()=>({
  getActiveProfile:async()=>h.profile,getActiveProfileId:()=>h.profile.id,getLatestStrategy:async()=>({id:'s',confirmedAt:1}),
  getActivePlanBundle:async()=>({plan:{id:'plan',profileId:'p',strategyId:'s',startDate:'2026-10-01',days:30,createdAt:1},tasks:h.tasks}),
  getPlanTask:async(id:string)=>h.tasks.find(t=>t.id===id)??null,listAssets:async()=>h.assets,listPublishOverview:async()=>h.works,listMediaAccounts:async()=>h.accounts,listMetricEntries:async(id:string)=>h.works.find(w=>w.record.id===id)?.latestMetric?[h.works.find(w=>w.record.id===id).latestMetric]:[],listContents:async()=>[],listComments:async()=>[],
  saveSinglePlannedTask:async(plan:any,task:any)=>{await h.save(plan,task);if(!h.tasks.some(t=>t.id===task.id))h.tasks.push(task);},
  addAsset:async(a:any)=>{if(!h.assets.some(x=>x.id===a.id))h.assets.push(a);},
}));
import { adoptGrowthIdea, controlGrowthLearning, readGrowthLearning, tickGrowthLearning } from './growthLearning';
const now=Date.parse('2026-10-28T10:00:00Z'),hour=3_600_000;
beforeEach(()=>{
  vi.useFakeTimers();vi.setSystemTime(now);vi.resetAllMocks();h.settings.clear();h.assets=[];h.tasks=[];h.context='p';h.profile={id:'p',kind:'personal'};h.real=true;
  h.accounts=[{id:'a',profileId:'p',channel:'douyin',profileUrl:'https://www.douyin.com/user/self'}];
  h.works=[{record:{id:'r',taskId:'origin',profileId:'p',accountId:'a',channel:'douyin',title:'晚饭',url:'https://www.douyin.com/video/1234567890',publishedAt:now-48*hour},task:{id:'origin',profileId:'p',format:'video_script',topic:'晚饭'},latestMetric:{id:'m',publishRecordId:'r',profileId:'p',capturedAt:now,views:2500}}];
  h.read.mockImplementation(async(scope:any)=>{await scope.check();return {profileId:'p',accountId:'a',publishRecordId:'r',capturedAt:Date.now(),items:[{id:'c',text:'能分享做法吗？',author:'读者'}],complete:false};});
  const idea={id:'idea_1',hypothesisId:'hypothesis_1',topic:'一人早餐',audience:'新人',hook:'出门前',outline:['过程'],keep:'真实预算',change:'从晚饭改早餐'};
  h.analyze.mockResolvedValue({summary:'读者想看方法，可以小范围验证',hypotheses:[{id:'hypothesis_1',title:'方法需求',explanation:'评论提问',alternative:'也可能发布时间',evidenceIds:['metrics']}],ideas:[idea,{...idea,id:'idea_2',topic:'周末做饭'}]});
});
afterEach(()=>vi.useRealTimers());
it('主动复盘接受低播放真实快照，但不称为表现突出；只处理指定作品',async()=>{
  h.works[0].latestMetric.views=1;
  await tickGrowthLearning();expect(h.analyze).not.toHaveBeenCalled();
  await tickGrowthLearning('r');
  expect(h.analyze).toHaveBeenCalledOnce();expect(h.analyze.mock.calls[0][1].signal.views).toBe(1);
  expect(h.analyze.mock.calls[0][1].notices.join('')).toContain('不代表达到高播放');
});
it('主动复盘不以缺失指标补零，也不采纳不属于当前空间的作品',async()=>{
  h.works[0].latestMetric.views=null;
  await tickGrowthLearning('r');expect(h.analyze).not.toHaveBeenCalled();expect((await readGrowthLearning('p')).error).toContain('精确');
  await tickGrowthLearning('foreign');expect(h.analyze).not.toHaveBeenCalled();
});
it('个人和产品空间都复盘；保留评论原话、缺失边界，不自动创建任务',async()=>{
  h.profile.kind='product';await tickGrowthLearning();const state=await readGrowthLearning('p');
  expect(state.insights).toHaveLength(1);expect(state.insights[0].sources.some(s=>s.kind==='comment'&&s.text==='能分享做法吗？')).toBe(true);
  expect(state.insights[0].notices.join()).toContain('话题热度');expect(h.save).not.toHaveBeenCalled();
  await tickGrowthLearning();expect(h.analyze).toHaveBeenCalledOnce();
});
it('重复刷新不绕过六小时模型冷却，重读状态可恢复已保存复盘',async()=>{
  await tickGrowthLearning();vi.advanceTimersByTime(6*60_000);await tickGrowthLearning();
  expect(h.analyze).toHaveBeenCalledOnce();expect((await readGrowthLearning('p')).insights[0].signal.views).toBe(2500);
});
it('旧版报告即使未满六小时也会升级原因分析，新输入保留计算出的互动证据',async()=>{
  h.works[0].latestMetric.favorites=50;
  await tickGrowthLearning();const asset=h.assets.find(a=>a.tags.includes('growth-insight')),old=JSON.parse(asset.body);delete old.analysisVersion;old.inputKey='legacy';old.id='legacy-id';asset.id=old.id;asset.body=JSON.stringify(old);
  vi.advanceTimersByTime(6*60_000);await tickGrowthLearning();
  expect(h.analyze).toHaveBeenCalledTimes(2);
  expect(h.analyze.mock.calls[1][1].sources.some((s:any)=>s.id==='rate_favorites'&&s.text.includes('2.00%'))).toBe(true);
});
it('没有真实模型时明确报错，不保存假复盘',async()=>{h.real=false;await tickGrowthLearning();expect((await readGrowthLearning('p')).error).toContain('真实模型');expect(h.assets.some(a=>a.tags.includes('growth-insight'))).toBe(false);});
it('无指标、归属不明、停用账号不读评论和调用模型',async()=>{h.accounts[0].autoDisabled=true;await tickGrowthLearning();expect(h.read).not.toHaveBeenCalled();expect(h.analyze).not.toHaveBeenCalled();});
it('评论读取失败仍分析已有指标，公开说明缺少评论',async()=>{h.read.mockRejectedValue(Error('请先连接插件'));await tickGrowthLearning();const state=await readGrowthLearning('p');expect(state.insights).toHaveLength(1);expect(state.insights[0].notices.join()).toContain('插件');expect(state.insights[0].sources.some(s=>s.kind==='comment')).toBe(false);});
it('切换空间后丢弃在途模型返回，不写入复盘',async()=>{h.analyze.mockImplementation(async()=>{h.context='q';h.profile={id:'q',kind:'personal'};return {};});await tickGrowthLearning();expect(h.assets.some(a=>a.tags.includes('growth-insight'))).toBe(false);});
it('暂停会撤销在途模型的保存资格，并持久保留暂停',async()=>{
  let release!:(v:any)=>void;h.analyze.mockImplementation(()=>new Promise(r=>release=r));const pending=tickGrowthLearning();await vi.waitFor(()=>expect(h.analyze).toHaveBeenCalled());
  await controlGrowthLearning('p','pause');release({});await pending;expect((await readGrowthLearning('p')).enabled).toBe(false);expect(h.assets.some(a=>a.tags.includes('growth-insight'))).toBe(false);
});
async function proposal(){await tickGrowthLearning();const insight=(await readGrowthLearning('p')).insights[0];return {profileId:'p',insightId:insight.id,ideaId:insight.ideas[0].id,topic:'我的早餐',date:'2026-10-29',format:'video_script' as const};}
it('确认才追加一条任务，重试幂等，保留来源和生成约束',async()=>{
  const input=await proposal();const first=await adoptGrowthIdea(input),second=await adoptGrowthIdea(input);
  expect(first).toEqual(second);expect(h.save).toHaveBeenCalledOnce();expect(h.tasks[0]).toMatchObject({planId:'plan',topic:'我的早餐',status:'todo'});
  const experiment=h.assets.find(a=>a.tags.includes('growth-experiment'));expect(JSON.parse(experiment.body)).toMatchObject({taskId:first.taskId,sourceRecordId:'r',keep:'真实预算'});
  expect(JSON.parse(experiment.body).measurement).toMatchObject({metric:'views',traffic:'unknown',sourceIds:['metrics']});
  expect(growthExperimentContext(h.assets,'p',first.taskId)).toContain('回看约定');
  expect(growthExperimentContext(h.assets,'q',first.taskId)).toBe('');
  expect((await readGrowthLearning('p')).followups[0].status).toBe('unpublished');
  await expect(adoptGrowthIdea({...input,topic:'另一条'})).rejects.toThrow('不同安排');
});
it('任务保存失败后按同一确认重试，不丢失来源也不复制任务',async()=>{
  const input=await proposal();h.save.mockRejectedValueOnce(Error('暂时离线'));await expect(adoptGrowthIdea(input)).rejects.toThrow('离线');
  const result=await adoptGrowthIdea(input);expect(h.tasks).toHaveLength(1);expect(h.assets.filter(a=>a.tags.includes('growth-experiment'))).toHaveLength(1);expect(result.taskId).toBe(h.tasks[0].id);
});
it('已删除的延伸任务不自动复活；错误渠道形式和越权均拒绝',async()=>{
  const input=await proposal();await expect(adoptGrowthIdea({...input,format:'article'})).rejects.toThrow('形式');
  await expect(adoptGrowthIdea({...input,profileId:'q'})).rejects.toThrow('空间');
  await adoptGrowthIdea(input);h.tasks=[];await expect(adoptGrowthIdea(input)).rejects.toThrow('删除');
});
it('已发布延伸作品进入比较，并在后续复盘中回传结果',async()=>{
  const input=await proposal(),{taskId}=await adoptGrowthIdea(input);
  const next={record:{...h.works[0].record,id:'next',taskId,url:'https://www.douyin.com/video/987654321'},task:h.tasks[0],latestMetric:{...h.works[0].latestMetric,id:'m2',publishRecordId:'next',views:2700}};h.works.push(next);
  expect((await readGrowthLearning('p')).followups[0]).toMatchObject({status:'comparable',reached:true});
  vi.advanceTimersByTime(6*hour);await tickGrowthLearning();
  // Highest candidate may be the descendant itself; subsequent pass checks the source.
  vi.advanceTimersByTime(6*60_000);await tickGrowthLearning();
  expect(h.analyze.mock.calls.some(call=>call[1].sources.some((s:any)=>s.kind==='followup'))).toBe(true);
});
