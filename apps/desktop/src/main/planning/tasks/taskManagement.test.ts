import { beforeEach, expect, it, vi } from 'vitest';
import { planTaskRevision } from '@gravity/core';
const m = vi.hoisted(() => ({ profile: { id:'p',kind:'personal',name:'程序员' }, task: {} as any, jobs: [] as any[], assets: [] as any[], session:'one', provider:true, output: {topic:'新主题',angle:'展示一个交付步骤',goal:'帮助初次外包的客户确认需求'}, complete:vi.fn(), mutate:vi.fn(),revise:vi.fn() }));
vi.mock('../../repo', () => ({ getActiveProfile:async()=>m.profile,getActivePlanBundle:async()=>({plan:{id:'plan'},tasks:[m.task]}),listJobsByStatus:async()=>m.jobs,getLatestStrategy:async()=>({}),listAssets:async()=>m.assets,mutateSingleTask:m.mutate,revisePlanTasks:m.revise }));
vi.mock('../../llmProvider',()=>({hasRealProvider:()=>m.provider,currentProvider:()=>({complete:m.complete}),NO_PROVIDER_MSG:'未连接创作服务'}));
vi.mock('../../chat/memory/chatMemory',()=>({chatMemoryContext:()=>m.session}));
vi.mock('../../events',()=>({emitToRenderer:vi.fn()}));
import { manageSingleTask, reviseSingleTask, proposeReplacementTask, setTaskManagementActivityReader } from './taskManagement';
beforeEach(()=>{vi.clearAllMocks();m.task={id:'t',planId:'plan',date:'2026-10-26',channel:'xiaohongshu',format:'note',topic:'原主题',goal:'获客',status:'todo'};m.jobs=[];m.assets=[];m.session='one';m.provider=true;m.complete.mockImplementation(async()=>({content:JSON.stringify(m.output),usage:{inputTokens:1,outputTokens:1}}));m.mutate.mockResolvedValue({});setTaskManagementActivityReader(()=>false);});
it('生成新选题只返回待确认结果，确认后才写单条替换',async()=>{
 const draft=await proposeReplacementTask('t',planTaskRevision(m.task));
 expect(draft.replacement).toMatchObject(m.output);expect(m.mutate).not.toHaveBeenCalled();
 await manageSingleTask(draft);expect(m.mutate).toHaveBeenCalledWith(draft);
});
it('换题读取最新的本任务想法与表达选择，其他任务和内部草稿不混入素材',async()=>{
 m.task.format='video_script';
 const asset={profileId:'p',taskId:'t',type:'text',title:'想法',createdAt:1};
 const guidance={purpose:'account',platform:'xiaohongshu',background:'一个人生活',audience:'同龄人',goal:'记录自己的生活',resources:'手机',presence:'hands',direction:'record',effect:'empathy',preferences:'保留环境声'};
 m.assets=[
  ...Array.from({length:13},(_,i)=>({...asset,id:`other-${i}`,taskId:'another',body:'别人的教程要求',tags:['task-creative-intent']})),
  {...asset,id:'old',body:'之前的想法',tags:['task-creative-intent']},
  {...asset,id:'new',body:'单人vlog，只想记录自己的生活，不做教程',tags:['task-creative-intent'],createdAt:2},
  {...asset,id:'deleted',body:'已删除的想法',tags:['task-creative-intent'],createdAt:3,deletedAt:4},
  {...asset,id:'foreign',profileId:'other',body:'其他档案',tags:['task-creative-intent'],createdAt:5},
  {...asset,id:'g',tags:['creative-guidance','video'],body:JSON.stringify(guidance)},
  {...asset,id:'draft',tags:['creative-draft'],body:'旧教程草稿'},
  {...asset,id:'reference',source:'reference',body:'参考作者经历'},
  {...asset,id:'own',title:'自己的素材',body:'我拍的门口片段',tags:['creative-material']},
 ];
 await proposeReplacementTask('t',planTaskRevision(m.task),'换成做饭的片段');
 const request=m.complete.mock.calls[0][0];
 const input=JSON.parse(request.messages.find((x:any)=>x.role==='user').content);
 expect(input.creative).toEqual({intent:'单人vlog，只想记录自己的生活，不做教程',guidance});
 expect(input.materials).toEqual([{title:'自己的素材',text:'我拍的门口片段'}]);
 expect(input.preference).toBe('换成做饭的片段');expect(m.mutate).not.toHaveBeenCalled();
});
it('用户明确想做教程时，表达选择和本次要求原样交给换题模型',async()=>{
 const guidance={purpose:'account',platform:'xiaohongshu',background:'剪辑经验',audience:'初学者',goal:'教剪辑',resources:'屏幕录制',presence:'voice',direction:'teach',effect:'steps',preferences:'讲操作'};
 m.assets=[{profileId:'p',taskId:'t',tags:['creative-guidance','image'],body:JSON.stringify(guidance),createdAt:1}];
 await proposeReplacementTask('t',planTaskRevision(m.task),'这次讲怎么加字幕');
 const input=JSON.parse(m.complete.mock.calls[0][0].messages.find((x:any)=>x.role==='user').content);
 expect(input.creative.guidance.direction).toBe('teach');expect(input.preference).toBe('这次讲怎么加字幕');
});
it('没有真实服务、模型失败均不修改原任务',async()=>{
 m.provider=false;await expect(proposeReplacementTask('t',planTaskRevision(m.task))).rejects.toThrow('创作服务');
 m.provider=true;m.complete.mockRejectedValue(Error('模型离线'));await expect(proposeReplacementTask('t',planTaskRevision(m.task))).rejects.toThrow();expect(m.mutate).not.toHaveBeenCalled();
});
it('生成期间任务改变或会话切换，不返回可采用的旧提案',async()=>{
 const rev=planTaskRevision(m.task);m.complete.mockImplementation(async()=>{m.task.topic='外部修改';return {content:JSON.stringify(m.output)}});
 await expect(proposeReplacementTask('t',rev)).rejects.toThrow('已变更');
 m.complete.mockImplementation(async()=>{m.session='two';return {content:JSON.stringify(m.output)}});
 await expect(proposeReplacementTask('t',planTaskRevision(m.task))).rejects.toThrow('工作空间');expect(m.mutate).not.toHaveBeenCalled();
});
it('删除拒绝正在制作、发布和已过期的确认',async()=>{
 const input={taskId:'t',expectedRevision:planTaskRevision(m.task)};
 setTaskManagementActivityReader(()=>true);await expect(manageSingleTask(input)).rejects.toThrow('制作');setTaskManagementActivityReader(()=>false);
 m.jobs=[{taskId:'t',status:'queued'}];await expect(manageSingleTask(input)).rejects.toThrow('发布');m.jobs=[];
 m.task.topic='已改';await expect(manageSingleTask(input)).rejects.toThrow('已变更');expect(m.mutate).not.toHaveBeenCalled();
});
it('原任务修改走当前档案和原计划，不调用换题或内容生成',async()=>{
 const input={taskId:'t',expectedRevision:planTaskRevision(m.task),changes:{topic:'展示使用过程',date:'2026-11-04'}};
 await reviseSingleTask(input);
 expect(m.revise).toHaveBeenCalledExactlyOnceWith('plan','p',[input]);expect(m.mutate).not.toHaveBeenCalled();expect(m.complete).not.toHaveBeenCalled();
});
it('原任务修改拒绝越权字段、过期版本、制作中和发布中的任务',async()=>{
 const input={taskId:'t',expectedRevision:planTaskRevision(m.task),changes:{goal:'解释使用方法'}};
 await expect(reviseSingleTask({...input,changes:{channel:'douyin'}})).rejects.toThrow('仅可修改');
 setTaskManagementActivityReader(()=>true);await expect(reviseSingleTask(input)).rejects.toThrow('制作');setTaskManagementActivityReader(()=>false);
 m.jobs=[{taskId:'t',status:'queued'}];await expect(reviseSingleTask(input)).rejects.toThrow('发布');m.jobs=[];
 m.task.topic='新的选题';await expect(reviseSingleTask(input)).rejects.toThrow('已变更');expect(m.revise).not.toHaveBeenCalled();
});
it.each(['published','skipped','generating'])('原任务修改拒绝 %s 状态',async status=>{
 m.task.status=status;
 await expect(reviseSingleTask({taskId:'t',expectedRevision:planTaskRevision(m.task),changes:{goal:'新目标'}})).rejects.toThrow();
 expect(m.revise).not.toHaveBeenCalled();
});
