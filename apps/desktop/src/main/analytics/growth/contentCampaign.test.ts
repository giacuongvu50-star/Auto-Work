import { beforeEach, expect, it, vi } from 'vitest';
const h=vi.hoisted(()=>({profile:'p',assets:[] as any[],tasks:[] as any[],jobs:[] as any[],works:[] as any[],generate:vi.fn(),read:vi.fn(),save:vi.fn()}));
vi.mock('../../repo',()=>({getActiveProfileId:()=>h.profile,getActivePlanBundle:async()=>({plan:{id:'plan',profileId:h.profile},tasks:h.tasks}),getPlanTask:async(id:string)=>h.tasks.find(t=>t.id===id),getContent:async()=>({variants:[{title:'原稿',body:'原稿正文'}]}),listAssets:async()=>h.assets,addAsset:async(a:any)=>{if(!h.assets.some(v=>v.id===a.id))h.assets.push(a);},listPublishJobs:async()=>h.jobs,listPublishOverview:async()=>h.works,listMediaAccounts:async()=>[{id:'a',profileId:'p',channel:'zhihu',profileUrl:'https://www.zhihu.com/people/owner'}],saveSinglePlannedTask:async(_p:any,t:any)=>{await h.save(t);if(!h.tasks.some(v=>v.id===t.id))h.tasks.push(t);}}));
vi.mock('../../chat/memory/chatMemory',()=>({chatMemoryContext:()=>h.profile}));
vi.mock('../../agent/service',()=>({generateContentForTask:h.generate}));
vi.mock('./growthLearning',()=>({readGrowthLearning:vi.fn(),tickGrowthLearning:vi.fn()}));
vi.mock('../../events',()=>({emitToRenderer:vi.fn()}));
vi.mock('../../ipcSecurity',()=>({secureHandle:vi.fn()}));
vi.mock('../../collection/commentCollector',()=>({readCommentsViaExtension:h.read}));
vi.mock('../../accounts/automation/accountAutomation',()=>({matchingCommentAccount:(_r:any,a:any[])=>a[0]}));
import { prepareCampaign, readCampaign, generateCampaignDraft, refreshCampaignComments, validateCampaignTargets } from './contentCampaign';
const root={id:'root',profileId:'p',planId:'plan',channel:'zhihu',format:'article',date:'2026-11-16',topic:'外包交付',goal:'解释实际经验',status:'review',contentId:'content'};
const target={channel:'xiaohongshu',format:'note',date:'2026-11-17'};
beforeEach(()=>{vi.resetAllMocks();h.profile='p';h.assets=[];h.tasks=[{...root}];h.jobs=[];h.works=[];h.generate.mockResolvedValue({ok:true});});
it('creates independent channel tasks with shared provenance and preserves original copy',async()=>{
  const result=await prepareCampaign('root',[target]);expect(result.rows).toHaveLength(2);
  const child=result.rows.find(r=>r.task.channel==='xiaohongshu')!.task;
  expect(child).toMatchObject({status:'todo',date:'2026-11-17',topic:root.topic});expect(child.contentId).toBeUndefined();expect(h.tasks[0]).toEqual(root);
  expect(h.assets.find(a=>a.taskId===child.id&&a.tags.includes('task-creative-intent')).body).toContain('独立创作');
  expect((await readCampaign(child.id)).rootTaskId).toBe('root');
});
it('retry never duplicates tasks or regenerates the successful channel',async()=>{
  const one=await prepareCampaign('root',[target]);const child=one.rows[1].task;child.contentId='ready';child.status='review';
  const two=await prepareCampaign('root',[target]);expect(two.rows).toHaveLength(2);expect(h.save).toHaveBeenCalledTimes(1);
  await expect(generateCampaignDraft(child.id)).rejects.toThrow('已有稿件');expect(h.generate).not.toHaveBeenCalled();
});
it('recovers partial creation using stable task and evidence ids',async()=>{
  h.save.mockRejectedValueOnce(Error('网络中断'));await expect(prepareCampaign('root',[target])).rejects.toThrow('网络');
  expect(h.assets).toHaveLength(2);const result=await prepareCampaign('root',[target]);expect(result.rows).toHaveLength(2);expect(h.assets).toHaveLength(2);
});
it('scopes status, failure and work links to the exact campaign and workspace',async()=>{
  await prepareCampaign('root',[target]);h.jobs=[{id:'j',profileId:'p',taskId:'root',createdAt:1},{id:'other',profileId:'q',taskId:'root',createdAt:2},{id:'unrelated',profileId:'p',taskId:'else',createdAt:3}];
  h.works=[{record:{id:'r',profileId:'p',taskId:'root',url:'https://zhuanlan.zhihu.com/p/123456789'}}];
  const s=await readCampaign('root');expect(s.rows[0].jobs.map(j=>j.id)).toEqual(['j']);expect(s.rows[1].records).toEqual([]);
});
it('rejects stale workspace before creating or generating',async()=>{h.profile='q';await expect(prepareCampaign('root',[target])).rejects.toThrow();expect(h.save).not.toHaveBeenCalled();await expect(generateCampaignDraft('root')).rejects.toThrow();});
it.each([{targets:[target,target]},{targets:[{...target,date:'2026-02-30'}]},{targets:[{...target,format:'article'}]},{targets:[]}])('validates targets before mutation %j',({targets})=>expect(()=>validateCampaignTargets(targets)).toThrow());
it('stores channel-specific generation failures for later retry',async()=>{const s=await prepareCampaign('root',[target]);h.generate.mockResolvedValue({ok:false,error:'模型暂不可用'});await generateCampaignDraft(s.rows[1].task.id);expect((await readCampaign('root')).rows[1].error).toBe('模型暂不可用');});
it('persists exact comment evidence against the selected published work',async()=>{
  h.works=[{record:{id:'r',profileId:'p',taskId:'root',channel:'zhihu',accountId:'a',url:'https://zhuanlan.zhihu.com/p/123456789'}}];
  h.read.mockResolvedValue({items:[{id:'c',author:'读者',text:'想看报价模板',publishedAt:null}],capturedAt:Date.now(),complete:false});
  await refreshCampaignComments('root','r');const s=await readCampaign('root');expect(s.rows[0].comments?.items[0].text).toBe('想看报价模板');
});
it('drops in-flight comment result after switching profile',async()=>{h.works=[{record:{id:'r',profileId:'p',taskId:'root',channel:'zhihu',accountId:'a',url:'https://zhuanlan.zhihu.com/p/123456789'}}];h.read.mockImplementation(async()=>{h.profile='q';return {items:[],complete:true};});await expect(refreshCampaignComments('root','r')).rejects.toThrow('工作空间');expect(h.assets).toEqual([]);});
