import {afterEach,expect,it,vi} from 'vitest';
import {draftProvider,draftRunState,draftRunStage,interruptedDraftRestore,runDraftGeneration,stopDraftRun,DRAFT_TIMEOUT_MS} from './draftGeneration';
import {hasActiveGenerations} from '../../media/usage/generationActivity';
afterEach(()=>vi.useRealTimers());
it('同任务并发拒绝，阶段可读，成功后释放更新保护',async()=>{
 let finish!:(v:string)=>void;
 const work=runDraftGeneration('t',undefined,()=>new Promise<string>(r=>finish=r));
 expect(hasActiveGenerations()).toBe(true);draftRunStage('t','正在检查');expect(draftRunState('t')).toMatchObject({running:true,stage:'正在检查'});
 await expect(runDraftGeneration('t',undefined,async()=>'' )).rejects.toThrow('正在生成');
 finish('done');expect(await work).toBe('done');expect(draftRunState('t').running).toBe(false);expect(hasActiveGenerations()).toBe(false);
});
it('供应商不响应取消时五分钟也结束等待，迟到结果不被交付',async()=>{
 vi.useFakeTimers();let finish!:(v:any)=>void;const saved=vi.fn();
 const work=runDraftGeneration('t',undefined,async signal=>{
  const provider=draftProvider({name:'test',complete:()=>new Promise(r=>finish=r)},signal);
  const result=await provider.complete({messages:[]} as any);saved(result);
 });
 const failure=expect(work).rejects.toThrow('超过 5 分钟');
 await vi.advanceTimersByTimeAsync(DRAFT_TIMEOUT_MS);await failure;
 finish({content:'迟到结果'});await Promise.resolve();expect(saved).not.toHaveBeenCalled();expect(draftRunState('t').running).toBe(false);
});
it('停止与外部取消都中止模型请求，不遗留运行状态',async()=>{
 for(const parent of [undefined,new AbortController()]){
  const work=runDraftGeneration('t',parent?.signal,signal=>draftProvider({name:'test',complete:()=>new Promise(()=>{})},signal).complete({messages:[]} as any));
  const failure=expect(work).rejects.toThrow();
  if(parent)parent.abort(Error('会话取消'));else expect(stopDraftRun('t')).toBe(true);
  await failure;expect(draftRunState('t').running).toBe(false);
 }
 expect(stopDraftRun('missing')).toBe(false);
});
it('恢复历史任务:没有草稿、草稿读不到或不属于本任务时回 todo,且不携带 contentId',async()=>{
 const getContent=vi.fn(async(id:string)=>({id,taskId:'other'}));
 expect(await interruptedDraftRestore({id:'t'},getContent)).toEqual({status:'todo'});
 expect(getContent).not.toHaveBeenCalled();
 expect(await interruptedDraftRestore({id:'t',contentId:'c'},async()=>null)).toEqual({status:'todo'});
 expect(await interruptedDraftRestore({id:'t',contentId:'c'},getContent)).toEqual({status:'todo'});
});
it('恢复历史任务:草稿还在时回 review,并带上真实的 contentId',async()=>{
 expect(await interruptedDraftRestore({id:'t',contentId:'c'},async id=>({id,taskId:'t'}))).toEqual({status:'review',contentId:'c'});
});
