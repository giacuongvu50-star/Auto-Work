import { beforeEach, expect, it, vi } from 'vitest';
const repo=vi.hoisted(()=>({getActiveProfile:vi.fn(),getActivePlanBundle:vi.fn(),getLatestStrategy:vi.fn(),listSessions:vi.fn(),listMessages:vi.fn(),listContents:vi.fn(),getContent:vi.fn(),savePlan:vi.fn(),addPlanTask:vi.fn(),saveContent:vi.fn(),updateContent:vi.fn(),setTaskStatus:vi.fn()}));
const state=vi.hoisted(()=>({context:'p',blocked:null as string|null}));
vi.mock('../repo',()=>repo);
vi.mock('../chat/memory/chatMemory',()=>({chatMemoryContext:()=>state.context}));
vi.mock('./draftTaskGuard',()=>({draftTaskError:async()=>state.blocked}));
vi.mock('../events',()=>({emitToRenderer:vi.fn()}));
import { acceptContentHandoff } from './contentHandoff';
const draft={date:'2026-10-16',channel:'xiaohongshu',format:'note',topic:'上线检查',goal:'收藏',title:'上线前检查五件事',body:'已经确认的正文',hashtags:['开发'],coverIdea:'检查清单',mediaKind:'images',mediaPlan:['第一张：功能范围']};
const task={id:'t',planId:'plan',profileId:'p',date:draft.date,channel:draft.channel,format:draft.format,topic:draft.topic,status:'todo'};
beforeEach(()=>{
 vi.resetAllMocks();state.context='p';state.blocked=null;
 repo.getActiveProfile.mockResolvedValue({id:'p'});repo.listSessions.mockResolvedValue([{id:'s'}]);
 repo.listMessages.mockResolvedValue([{id:'m',role:'tool',toolName:'prepare_content_handoff',content:JSON.stringify({schema:'gravity.content-handoff.v1',profileId:'p',draft})}]);
 repo.getActivePlanBundle.mockResolvedValue({plan:{id:'plan',profileId:'p'},tasks:[]});repo.listContents.mockResolvedValue([]);repo.getContent.mockResolvedValue(null);
 repo.addPlanTask.mockResolvedValue(task);repo.getLatestStrategy.mockResolvedValue({id:'strategy',confirmedAt:1});
});
it('确认后创建一条任务并带入标题正文与素材构思，不调用模型',async()=>{
 const result=await acceptContentHandoff('s','m');expect(result).toMatchObject({taskId:'t',variantId:'guided_m'});
 expect(repo.saveContent.mock.calls[0][0].variants[0]).toMatchObject({title:draft.title,body:draft.body,mediaPlan:draft.mediaPlan});
 expect(repo.setTaskStatus).toHaveBeenLastCalledWith('t','review','guided_content_m');
});
it('历史卡片的小红书视频恢复为视频任务并保留原文',async()=>{
 repo.listMessages.mockResolvedValue([{id:'m',role:'tool',toolName:'prepare_content_handoff',content:JSON.stringify({schema:'gravity.content-handoff.v1',profileId:'p',draft:{...draft,mediaKind:'video'}})}]);
 repo.addPlanTask.mockResolvedValue({...task,format:'video_script'});
 await acceptContentHandoff('s','m');
 expect(repo.addPlanTask).toHaveBeenCalledWith(expect.objectContaining({format:'video_script'}),expect.objectContaining({profileId:'p'}));
 expect(repo.saveContent).toHaveBeenCalledWith(expect.objectContaining({format:'video_script',variants:[expect.objectContaining({mediaKind:'video',body:draft.body})]}));
});
it('已有文案追加方案并使用版本检测，原文不被覆盖',async()=>{
 repo.getActivePlanBundle.mockResolvedValue({plan:{id:'plan'},tasks:[{...task,contentId:'c'}]});
 repo.getContent.mockResolvedValue({id:'c',taskId:'t',revision:'r1',variants:[{id:'old',title:'原题',body:'手写正文',hashtags:[]}]});
 await acceptContentHandoff('s','m');expect(repo.addPlanTask).not.toHaveBeenCalled();
 expect(repo.updateContent).toHaveBeenCalledWith('c',expect.objectContaining({expectedRevision:'r1',variants:[{id:'old',title:'原题',body:'手写正文',hashtags:[]},expect.objectContaining({id:'guided_m'})]}));
});
it('重复打开恢复已保存且可能修改过的方案，不重新保存',async()=>{
 repo.listContents.mockResolvedValue([{id:'c',taskId:'t',variants:[{id:'guided_m',body:'后来改过'}]}]);
 repo.getActivePlanBundle.mockResolvedValue({plan:{id:'plan'},tasks:[{...task,contentId:'c'}]});
 expect((await acceptContentHandoff('s','m')).reused).toBe(true);
 expect(repo.saveContent).not.toHaveBeenCalled();expect(repo.updateContent).not.toHaveBeenCalled();expect(repo.addPlanTask).not.toHaveBeenCalled();
});
it('内容已保存但任务关联失败，重试只补齐关联',async()=>{
 repo.listContents.mockResolvedValue([{id:'guided_content_m',taskId:'t',variants:[{id:'guided_m'}]}]);
 repo.getActivePlanBundle.mockResolvedValue({plan:{id:'plan'},tasks:[task]});
 await acceptContentHandoff('s','m');expect(repo.setTaskStatus).toHaveBeenCalledWith('t','review','guided_content_m');expect(repo.saveContent).not.toHaveBeenCalled();
});
it('没有计划时必须先确认策略',async()=>{
 repo.getActivePlanBundle.mockResolvedValue(null);repo.getLatestStrategy.mockResolvedValue({id:'strategy'});
 expect(await acceptContentHandoff('s','m')).toMatchObject({blocked:'strategy-confirmation',profileId:'p'});expect(repo.savePlan).not.toHaveBeenCalled();
 repo.getLatestStrategy.mockResolvedValue({id:'strategy',confirmedAt:1});await acceptContentHandoff('s','m');expect(repo.savePlan.mock.calls[0][0]).toMatchObject({days:1});
});
it('拒绝其他工作空间或非工具消息，不能伪造草稿写入',async()=>{
 repo.listSessions.mockResolvedValue([]);await expect(acceptContentHandoff('s','m')).rejects.toThrow('工作空间');
 repo.listSessions.mockResolvedValue([{id:'s'}]);repo.listMessages.mockResolvedValue([{id:'m',role:'user',toolName:'prepare_content_handoff',content:JSON.stringify({schema:'gravity.content-handoff.v1',profileId:'p',draft})}]);
 await expect(acceptContentHandoff('s','m')).rejects.toThrow('失效');expect(repo.saveContent).not.toHaveBeenCalled();
});
it('读取期间切换账号或档案后不写入',async()=>{
 repo.listMessages.mockImplementation(async()=>{state.context='other';return [];});
 await expect(acceptContentHandoff('s','m')).rejects.toThrow('切换');expect(repo.addPlanTask).not.toHaveBeenCalled();
});
it('发布中任务拒绝修改，丢失的已接受任务也不重复创建',async()=>{
 repo.getActivePlanBundle.mockResolvedValue({plan:{id:'plan'},tasks:[task]});state.blocked='已有发布流程';
 await expect(acceptContentHandoff('s','m')).rejects.toThrow('发布流程');expect(repo.saveContent).not.toHaveBeenCalled();
 repo.listContents.mockResolvedValue([{id:'c',taskId:'deleted',variants:[{id:'guided_m'}]}]);
 await expect(acceptContentHandoff('s','m')).rejects.toThrow('移出');expect(repo.addPlanTask).not.toHaveBeenCalled();
});
it('双击不并发保存；保存失败后可以重试',async()=>{
 let finish!:()=>void;repo.saveContent.mockImplementationOnce(()=>new Promise<void>(resolve=>{finish=resolve;}));
 const first=acceptContentHandoff('s','m');await vi.waitFor(()=>expect(repo.saveContent).toHaveBeenCalledOnce());
 await expect(acceptContentHandoff('s','m')).rejects.toThrow('稍候');finish();await first;
 repo.saveContent.mockRejectedValueOnce(new Error('offline'));await expect(acceptContentHandoff('s','m')).rejects.toThrow('offline');
 await acceptContentHandoff('s','m');
});
it('区分尚无策略与待确认，不创建计划或覆盖草稿',async()=>{
 repo.getActivePlanBundle.mockResolvedValue(null);repo.getLatestStrategy.mockResolvedValue(null);
 expect(await acceptContentHandoff('s','m')).toMatchObject({blocked:'strategy-missing',profileId:'p'});
 expect(repo.savePlan).not.toHaveBeenCalled();expect(repo.saveContent).not.toHaveBeenCalled();
 repo.getLatestStrategy.mockResolvedValue({id:'strategy'});
 expect(await acceptContentHandoff('s','m')).toMatchObject({blocked:'strategy-confirmation'});
});
