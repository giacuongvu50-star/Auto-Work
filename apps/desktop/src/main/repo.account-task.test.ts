import {beforeEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({api:false,profile:{id:'p'},bundle:null as any,task:null as any,append:vi.fn(),save:vi.fn(),remote:vi.fn()}));
vi.mock('./apiClient',()=>({apiMode:()=>m.api,apiV1:{getContextKey:()=> 'session',getActiveProfile:async()=>({profile:m.profile}),savePlan:m.remote}}));
vi.mock('./localRepo',()=>({getActiveProfile:()=>m.profile,getActivePlanBundle:()=>m.bundle,getPlanTask:()=>m.task,addPlanTask:m.append,savePlan:m.save,mirrorActiveProfile:vi.fn()}));
vi.mock('./chat/memory/chatMirror',()=>({captureChatMirror:()=>({}),assertChatMirror:()=>{}}));
vi.mock('./assets/library/assetDelete',()=>({cleanupAssetFile:vi.fn()}));
vi.mock('./events',()=>({emitToRenderer:vi.fn()}));
import {saveSinglePlannedTask} from './repo';
const plan={id:'plan',strategyId:'s',profileId:'p'} as any,task={id:'t',planId:'plan',profileId:'p'} as any;
beforeEach(()=>{vi.clearAllMocks();m.api=false;m.profile={id:'p'};m.bundle=null;m.task=null;});
it('首次创建计划，已有计划只追加，不重复插入同一计划',async()=>{
 await saveSinglePlannedTask(plan,task);expect(m.save).toHaveBeenCalledWith(plan,[task]);
 m.bundle={plan,tasks:[]};await saveSinglePlannedTask(plan,task);expect(m.append).toHaveBeenCalledWith(task);expect(m.save).toHaveBeenCalledTimes(1);
});
it('任务已存在时不再插入；计划或空间改变时拒绝写入',async()=>{
 m.bundle={plan};m.task=task;await saveSinglePlannedTask(plan,task);expect(m.append).not.toHaveBeenCalled();
 m.bundle={plan:{id:'other'}};await expect(saveSinglePlannedTask(plan,task)).rejects.toThrow('计划已改变');
 m.profile={id:'other'};await expect(saveSinglePlannedTask(plan,task)).rejects.toThrow('工作空间');
});
it('API模式使用服务端的幂等计划与任务保存',async()=>{m.api=true;await saveSinglePlannedTask(plan,task);expect(m.remote).toHaveBeenCalledWith(plan,[task]);expect(m.save).not.toHaveBeenCalled();});
