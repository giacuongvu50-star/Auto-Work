import {beforeEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({context:'a',profile:null as any,strategy:null as any,bundle:null as any,assets:[] as any[],saveTask:vi.fn(),saveStrategy:vi.fn(),add:vi.fn(),profileRead:vi.fn()}));
vi.mock('../../chat/memory/chatMemory',()=>({chatMemoryContext:()=>m.context}));
vi.mock('../../events',()=>({emitToRenderer:vi.fn()}));
vi.mock('../../repo',()=>({
 getActiveProfile:()=>m.profileRead(),listAssets:async()=>m.assets,getLatestStrategy:async()=>m.strategy,getActivePlanBundle:async()=>m.bundle,
 getPlanTask:async(id:string)=>m.bundle?.tasks.find((t:any)=>t.id===id)||null,
 saveProfile:async(p:any)=>{m.profile=p;},saveStrategy:(s:any)=>m.saveStrategy(s),saveSinglePlannedTask:(p:any,t:any)=>m.saveTask(p,t),addAsset:(a:any)=>m.add(a),
}));
import {createAccountTask} from './accountTask';
const input={profileId:'p',requestId:'request',topic:'讲清一个步骤',experience:'整理作品集',audience:'应届生',resources:'旧截图',minutes:15,date:'2026-10-23',platform:'xiaohongshu',presence:'hands'};
beforeEach(()=>{vi.resetAllMocks();m.context='a';m.profile={id:'p',kind:'personal',name:'我的账号',background:'',resources:'',setupStatus:'pending'};m.strategy=null;m.bundle=null;m.assets=[];
 m.profileRead.mockImplementation(async()=>m.profile);
 m.saveStrategy.mockImplementation(async(s:any)=>{m.strategy=s;});
 m.saveTask.mockImplementation(async(p:any,t:any)=>{m.bundle={plan:p,tasks:[...(m.bundle?.tasks??[]),t]};});
 m.add.mockImplementation(async(a:any)=>{if(!m.assets.some(b=>b.id===a.id))m.assets.push(a);});
});
it('新个人空间直接保存单篇试做、明确方向和制作条件，不生成整月计划',async()=>{
 const r=await createAccountTask(input);expect(m.bundle.tasks).toHaveLength(1);expect(m.bundle.plan.days).toBe(1);expect(m.strategy.trackName).toContain('待验证');expect(m.strategy.cadence).toEqual([]);expect(m.profile.setupStatus).toBeUndefined();
 const g=JSON.parse(m.assets.find(a=>a.tags.includes('creative-guidance')).body);expect(g.preferences).toContain('15 分钟');expect(g.goal).toBe(input.topic);expect(r.taskId).toBe(m.bundle.tasks[0].id);
});
it('重试复用同一任务，已完成后不重复写入',async()=>{const a=await createAccountTask(input),n=m.add.mock.calls.length;const b=await createAccountTask(input);expect(b).toEqual({...a,reused:true});expect(m.saveTask).toHaveBeenCalledTimes(1);expect(m.add).toHaveBeenCalledTimes(n);});
it('部分保存失败后补齐条件，不再创建任务',async()=>{
 const original=m.add.getMockImplementation()!;let failed=false;m.add.mockImplementation(async(a:any)=>{if(a.tags.includes('creative-guidance')&&!failed){failed=true;throw Error('网络中断');}return original(a);});
 await expect(createAccountTask(input)).rejects.toThrow('网络中断');await createAccountTask(input);expect(m.saveTask).toHaveBeenCalledTimes(1);expect(m.assets.filter(a=>a.tags.includes('creative-guidance'))).toHaveLength(1);
});
it('同一确认请求不能换内容后重放',async()=>{await createAccountTask(input);await expect(createAccountTask({...input,topic:'偷偷换了主题'})).rejects.toThrow('内容已改变');expect(m.bundle.tasks).toHaveLength(1);});
it('已有计划只追加一条，不覆盖已发布作品；新任务关联来源观察',async()=>{
 m.strategy={id:'s',confirmedAt:1};m.bundle={plan:{id:'plan',strategyId:'s',profileId:'p'},tasks:[{id:'old',profileId:'p',status:'published'}]};
 await createAccountTask({...input,sourceTaskId:'old',experiment:'answer',observation:'没经验时放什么？'});
 expect(m.saveStrategy).not.toHaveBeenCalled();expect(m.bundle.tasks).toHaveLength(2);expect(m.bundle.tasks[0].status).toBe('published');expect(m.assets.find(a=>a.tags.includes('creative-reflection')).body).toContain('来源任务：old');
});
it('不确认或覆盖已有的未确认方向',async()=>{m.strategy={id:'s'};await expect(createAccountTask(input)).rejects.toThrow('待确认方向');expect(m.saveTask).not.toHaveBeenCalled();expect(m.saveStrategy).not.toHaveBeenCalled();});
it('空间不匹配、来源任务不存在时禁止写入',async()=>{
 await expect(createAccountTask({...input,profileId:'other'})).rejects.toThrow('工作空间已切换');
 await expect(createAccountTask({...input,sourceTaskId:'foreign'})).rejects.toThrow('来源任务');expect(m.add).not.toHaveBeenCalled();
});
it('异步期间切换空间后停止，不继续保存',async()=>{m.profileRead.mockImplementation(async()=>{m.context='b';return m.profile;});await expect(createAccountTask(input)).rejects.toThrow('工作空间已切换');expect(m.add).not.toHaveBeenCalled();});

it('复用长经验保存完整来源；不允许其他空间的经验注入任务',async()=>{
 const body='完整经验'.repeat(1400);m.assets=[{id:'knowledge_own',profileId:'p',tags:['account-knowledge'],title:'自己的经验',body:JSON.stringify({body})},{id:'knowledge_other',profileId:'other',tags:['account-knowledge'],title:'其他空间',body:'不应带入'}];
 await expect(createAccountTask({...input,ideaSourceId:'knowledge_other'})).rejects.toThrow('不属于当前空间');expect(m.saveTask).not.toHaveBeenCalled();
 await createAccountTask({...input,ideaSourceId:'knowledge_own',observation:body.slice(0,2000)});const saved=JSON.parse(m.assets.find(a=>a.tags.includes('account-task-inspiration')).body);expect(JSON.parse(saved.body).body).toBe(body);
});
