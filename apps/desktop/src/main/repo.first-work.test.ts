import { beforeEach, expect, it, vi } from 'vitest';
const m=vi.hoisted(()=>({profile:{id:'p'} as any,strategy:{id:'s',confirmedAt:1} as any,bundle:null as any,saveStrategy:vi.fn(),save:vi.fn(),append:vi.fn()}));
vi.mock('./apiClient',()=>({apiMode:()=>false}));
vi.mock('./localRepo',()=>({getActiveProfile:()=>m.profile,getLatestStrategy:()=>m.strategy,getActivePlanBundle:()=>m.bundle,getPlanTask:()=>null,savePlan:m.save,saveStrategy:m.saveStrategy,addPlanTask:m.append}));
vi.mock('./assets/library/assetDelete',()=>({cleanupAssetFile:vi.fn()}));
vi.mock('./events',()=>({emitToRenderer:vi.fn()}));
import {addPlanTask} from './repo';
const input={date:'2026-11-13',channel:'xiaohongshu' as const,format:'note' as const,topic:'窗边的雨',angle:'固定机位',goal:'记录生活'};
beforeEach(()=>{vi.clearAllMocks();m.profile={id:'p'};m.strategy={id:'s',confirmedAt:1};m.bundle=null;});
it('已确认方向可以先建单篇，不要求整月计划',async()=>{
 const task=await addPlanTask(input);
 expect(m.save).toHaveBeenCalledWith(expect.objectContaining({days:1,profileId:'p',strategyId:'s'}),[task]);
 expect(task).toMatchObject({...input,status:'todo',profileId:'p'});
});
it('已有计划只追加，保留现有作品',async()=>{
 m.bundle={plan:{id:'existing'},tasks:[]};const task=await addPlanTask(input);
 expect(m.append).toHaveBeenCalledWith(task);expect(task.planId).toBe('existing');expect(m.save).not.toHaveBeenCalled();
});
it('手动任务不要求确认已有方向，但拒绝失效计划上下文',async()=>{
 m.strategy={id:'s'};await expect(addPlanTask(input)).resolves.toMatchObject({topic:input.topic});expect(m.saveStrategy).not.toHaveBeenCalled();m.save.mockClear();
 await expect(addPlanTask(input,{planId:'old',profileId:'p'})).rejects.toThrow('计划已改变');
 expect(m.save).not.toHaveBeenCalled();
});

it('没有策略也能手动建任务，不伪造策略确认',async()=>{
 m.profile={id:'p',kind:'product'};m.strategy=null;
 const task=await addPlanTask(input);
 expect(task.topic).toBe(input.topic);expect(m.saveStrategy).toHaveBeenCalledOnce();
 expect(m.saveStrategy.mock.calls[0][0]).not.toHaveProperty('confirmedAt');
 expect(m.save).toHaveBeenCalledWith(expect.objectContaining({days:1}),[task]);
});
