import {beforeEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({rows:[] as any[],plan:vi.fn(),adapt:vi.fn()}));
vi.mock('@/lib/db/client',()=>({getPool:()=>({query:async(sql:string,a:any[])=>{
 if(sql.includes('INSERT INTO public.production_preparations')){
  if(m.rows.some(r=>r.request_key===a[4]))return {rows:[],rowCount:0};
  const row={id:a[0],user_id:a[1],profile_id:a[2],task_id:a[3],request_key:a[4],input_hash:a[5],status:a[6],packet_encrypted:a[7],version:null,updated_at:new Date()};m.rows.push(row);return {rows:[row],rowCount:1};
 }
 if(sql.startsWith('UPDATE')){const row=m.rows.find(r=>r.id===a[0]);Object.assign(row,{status:a[1],packet_encrypted:a[2],version:a[3],error_code:a[4],updated_at:new Date()});return {rows:[row],rowCount:1};}
 if(sql.includes('WHERE id=$1 AND user_id=$2'))return {rows:m.rows.filter(r=>r.id===a[0]&&r.user_id===a[1]&&r.profile_id===a[2]&&r.task_id===a[3])};
 if(sql.includes('request_key=$2'))return {rows:m.rows.filter(r=>r.request_key===a[1])};
 return {rows:m.rows.filter(r=>r.id!==a[3]).reverse()};
}})}));
vi.mock('../config',()=>({seal:(_:string,v:unknown)=>JSON.stringify(v),unseal:(_:string,v:string)=>JSON.parse(v),digest:(v:unknown)=>JSON.stringify(v)}));
vi.mock('@gravity/core',async original=>({...await original<any>(),planProductionVideo:m.plan,adaptProductionBoard:m.adapt}));
import {prepareProduction,preparationView} from './preparation';
const input={userId:'u',profileId:'p',taskId:'t',requestKey:'request',brief:{intent:'复刻参考',duration:8,ratio:'16:9',audio:'native'}};
const video='data:video/mp4;base64,'+Buffer.from([0,0,0,16,102,116,121,112,105,115,111,109,0,0,0,0]).toString('base64');
const reference={duration:8,hasAudio:false,segments:[{id:'one',start:0,end:8,picture:'门外看见女子走出木门',camera:'external',action:'走出',speech:'',sound:'',uncertainty:''}]};
const deps=()=>({provider:{} as any,analyze:vi.fn().mockResolvedValue(JSON.stringify(reference)),normalize:vi.fn().mockResolvedValue({data:video,duration:8,hasAudio:false}),compile:vi.fn().mockResolvedValue({creativePacket:{intent:'复刻'},shots:[]})});
beforeEach(()=>{m.rows=[];vi.clearAllMocks();m.plan.mockResolvedValue({shots:[]});m.adapt.mockImplementation(async(_provider,_brief,board)=>board);});
it('先返回持久任务编号，响应后的调度才调用模型；同键重放不会二次调度',async()=>{
 const scheduled:Function[]=[];const d={...deps(),schedule:(work:Function)=>scheduled.push(work)};
 const row=await prepareProduction(input,d);expect(row.id).toBeTruthy();expect(row.status).toBe('script');expect(m.plan).not.toHaveBeenCalled();
 const replay=await prepareProduction(input,d);expect(replay.id).toBe(row.id);expect(scheduled).toHaveLength(1);
 await scheduled[0]();expect(m.rows[0].status).toBe('ready');expect(m.plan).toHaveBeenCalledTimes(1);
});
it('只修订脚本时复用相同来源和选区的参考观察',async()=>{
 const d=deps();await prepareProduction({...input,referenceVideo:video},d);
 await prepareProduction({...input,requestKey:'revision',referenceVideo:video,brief:{...input.brief,intent:'只修正开门方向'}},d);
 expect(d.analyze).toHaveBeenCalledTimes(1);expect(d.normalize).toHaveBeenCalledTimes(1);expect(m.plan).toHaveBeenCalledTimes(2);
});
it('核对失败保留原因，不启动视频，也不把失败记录变成通过',async()=>{
 m.plan.mockRejectedValue(Error('专业脚本尚未通过检查：开门方向与参考不一致'));
 const row=await prepareProduction(input,deps());expect(row.status).toBe('failed');
 expect(preparationView(row).failure).toContain('开门方向与参考不一致');expect(row.version).toBeNull();
});
it('只有完全相同输入的失败草稿才用于继续核对；修改要求后重新规划',async()=>{
 const d=deps();m.plan.mockImplementationOnce(async(...args:any[])=>{await args[5].checkpoint({candidate:'{"shots":[]}'});throw Error('interrupted');});
 await prepareProduction({...input,referenceVideo:video},d);
 await prepareProduction({...input,referenceVideo:video,requestKey:'retry'},d);
 expect(m.plan.mock.calls[1][5].initialCandidate).toBe('{"shots":[]}');
 await prepareProduction({...input,referenceVideo:video,requestKey:'changed',brief:{...input.brief,intent:'新要求'}},d);
 expect(m.plan.mock.calls[2][5].initialCandidate).toBeUndefined();
});

it('无参考视频的失败草稿也能继续核对，并向界面提供核对阶段',async()=>{
 const d=deps();m.plan.mockImplementationOnce(async(...args:any[])=>{await args[5].checkpoint({candidate:'{"shots":[]}',stage:'checking'});throw Error('脚本核对未完成');});
 const row=await prepareProduction(input,d);expect(preparationView(row)).toMatchObject({canResume:true});
 await prepareProduction({...input,requestKey:'resume-no-reference'},d);
 expect(m.plan.mock.calls[1][5].initialCandidate).toBe('{"shots":[]}');expect(d.analyze).not.toHaveBeenCalled();
});

it('核对阶段和耗时起点可读取，未通过前没有可生成版本',async()=>{
 const scheduled:Function[]=[];const d={...deps(),schedule:(work:Function)=>scheduled.push(work)};
 m.plan.mockImplementationOnce(async(...args:any[])=>{
  await args[5].checkpoint({candidate:'{"shots":[]}',stage:'checking'});
  expect(preparationView(m.rows[0])).toMatchObject({status:'script',stage:'checking',startedAt:expect.any(Number),version:null});
  throw Error('脚本核对未完成');
 });
 await prepareProduction(input,d);await scheduled[0]();expect(preparationView(m.rows[0]).canResume).toBe(true);
});
it('旧版本保存的截断稿不能遮住同一输入的上一份完整草稿',async()=>{
 const d=deps();
 m.plan.mockImplementationOnce(async(...args:any[])=>{await args[5].checkpoint({candidate:'{"shots":[]}'});throw Error('脚本核对未完成');});
 await prepareProduction(input,d);
 m.plan.mockImplementationOnce(async(...args:any[])=>{await args[5].checkpoint({candidate:'{"shots":['});throw Error('专业脚本未完整返回');});
 await prepareProduction({...input,requestKey:'old-broken'},d);
 await prepareProduction({...input,requestKey:'recover-complete'},d);
 expect(m.plan.mock.calls[2][5].initialCandidate).toBe('{"shots":[]}');
});

it('只出剧本在剧本完成后停止，再制作视频时沿用同一剧本并把美术定稿交给分镜',async()=>{
 const complete=vi.fn().mockResolvedValueOnce({content:JSON.stringify({mode:'given',concept:'选定创意'})}).mockResolvedValueOnce({content:'完整剧本'}).mockResolvedValueOnce({content:'美术设定'});
 const renderArt=vi.fn(async()=>'data:image/jpeg;base64,/9j/');
 const d={...deps(),provider:{complete} as any,renderArt};
 const request={...input,brief:{...input.brief,workflow:'studio'}};
 const draft=await prepareProduction({...request,scope:'screenplay'},d);
 expect(preparationView(draft)).toMatchObject({status:'ready',scope:'screenplay',version:null,hasArtReference:false,development:{concept:'选定创意',screenplay:'完整剧本'},brief:{style:'自然写实',modelId:'MiniMax-H3-Lite',resolution:'480P'}});
 expect(renderArt).not.toHaveBeenCalled();expect(m.plan).not.toHaveBeenCalled();expect(d.compile).not.toHaveBeenCalled();
 await prepareProduction({...request,requestKey:'full'},d);
 expect(complete).toHaveBeenCalledTimes(3);
 expect(complete.mock.calls[2][0].messages[1].content).toContain('完整剧本');
 expect(renderArt).toHaveBeenCalledTimes(1);
 expect(m.plan.mock.calls[0][5].development).toEqual({concept:'选定创意',screenplay:'完整剧本',artDirection:'美术设定'});
 expect(d.compile.mock.calls[0]).toEqual([expect.objectContaining({artImage:'data:image/jpeg;base64,/9j/'})]);
});

it('原片审核拒绝后从创意和剧本上下文移除不相关作品',async()=>{
 const complete=vi.fn().mockResolvedValueOnce({content:'{"match":false,"evidence":""}'})
   .mockResolvedValueOnce({content:JSON.stringify({mode:'given',concept:'原创构思'})}).mockResolvedValueOnce({content:'原创剧本'});
 const row=await prepareProduction({...input,brief:{...input.brief,workflow:'studio',intent:'找回忘记的备用钥匙'},scope:'screenplay',
   referenceId:'unrelated',inspirationOnly:true,sourceNotes:'产品资料\n参考作品：防盗口播',referenceVideo:video},{...deps(),provider:{complete} as any});
 const view=preparationView(row);
 expect(view.status).toBe('ready');expect(view.reference).toBeNull();expect(view.referenceId).toBeUndefined();
 expect(view.sourceNotes).toContain('原创');expect(complete.mock.calls[1][0].messages[1].content).not.toContain('防盗口播');
 expect(m.plan).not.toHaveBeenCalled();
});

it.each(['story','demo'] as const)('剧本和分镜都按 %s 选择编剧服务，并沿用文字阶段的剧本',async scriptType=>{
 const complete=vi.fn(async(req:any)=>({content:req.messages[0].content.includes('你是剧本编辑')?'{"edits":[]}':req.messages[0].content.includes('你为短视频编剧选题')?JSON.stringify({mode:'given',concept:'原构思'}):'Gravity 定稿'}));
 const gravity={name:'gravity',complete};
 const d={...deps(),provider:gravity as any,renderArt:vi.fn().mockResolvedValue('art')};
 const request={...input,brief:{...input.brief,workflow:'studio',scriptType}};
 const first=await prepareProduction({...request,scope:'screenplay'},d);
 expect(preparationView(first).development?.screenplay).toBe('Gravity 定稿');
 expect(complete).toHaveBeenCalledTimes(scriptType==='story'?3:2);
 expect(d.renderArt).not.toHaveBeenCalled();
 await prepareProduction({...request,requestKey:'full',scope:'storyboard'},d);
 expect(m.plan.mock.calls[0][0]).toBe(gravity);
 expect(m.plan.mock.calls[0][5].development.screenplay).toBe('Gravity 定稿');
});

it('修改首镜站位沿用剧本，并向分镜校对传入已锁定的后续镜头',async()=>{
 const provider={name:'writer',complete:vi.fn().mockResolvedValueOnce({content:JSON.stringify({mode:'given',concept:'正文'})}).mockResolvedValue({content:'正文'})};
 const d={...deps(),provider:provider as any,renderArt:vi.fn().mockResolvedValue('art')};
 const request={...input,brief:{...input.brief,workflow:'studio'}};
 const first=await prepareProduction(request,d);
 const plan=preparationView(first);
 const count=provider.complete.mock.calls.length;
 await prepareProduction({...request,requestKey:'blocking',brief:{...plan.brief,revisions:['针对上一版试片修改：妈妈留在桌角。']}},d);
 expect(provider.complete.mock.calls.length-count).toBe(1);
 expect(m.plan.mock.lastCall?.[5]).toMatchObject({lockedAfterOpening:plan.script,development:plan.development});
});

it('模型切换与适配失败重试沿用定稿，用户改动内容才重排',async()=>{
 const d=deps();
 const board={shots:[{id:'family',start:0,end:8,initialState:'母子同框',endState:'儿子仍在门内'}]};
 m.plan.mockResolvedValueOnce(board);
 m.adapt.mockRejectedValueOnce(Error('执行提示校对失败'));
 const first=await prepareProduction(input,d);
 expect(preparationView(first)).toMatchObject({status:'failed',script:board,canResume:true});
 const wan={...input,requestKey:'wan',brief:{...input.brief,modelId:'wan3.0-video'}};
 const next=await prepareProduction(wan,d);
 expect(next.status).toBe('ready');
 expect(m.plan).toHaveBeenCalledTimes(1);
 expect(m.adapt.mock.lastCall?.slice(1,3)).toEqual([expect.objectContaining({modelId:'wan3.0-video'}),board]);
 expect(m.plan.mock.calls[0][1]).not.toHaveProperty('modelId');
 await prepareProduction({...wan,requestKey:'new-story',brief:{...wan.brief,intent:'换成父子对话'}},d);
 expect(m.plan).toHaveBeenCalledTimes(2);
});

it('通用分镜定稿后交接，原画、执行提示和试片留给制作端',async()=>{
 const complete=vi.fn().mockResolvedValueOnce({content:JSON.stringify({mode:'given',concept:'创意'})}).mockResolvedValueOnce({content:'剧本'});
 const d={...deps(),provider:{complete} as any,renderArt:vi.fn()};
 const row=await prepareProduction({...input,scope:'storyboard',brief:{...input.brief,workflow:'studio'}},d);
 expect(preparationView(row)).toMatchObject({scope:'storyboard',status:'ready',hasArtReference:false,development:{screenplay:'剧本'}});
 expect(row.version).toBeTruthy();expect(d.renderArt).not.toHaveBeenCalled();expect(d.compile).not.toHaveBeenCalled();expect(m.adapt).not.toHaveBeenCalled();
});

it('按指定剧本版本局部改稿，未修改的句子在分镜输入中原样保留',async()=>{
 const complete=vi.fn().mockResolvedValueOnce({content:'车门打开。司机递还红手套。车门合上。'})
   .mockResolvedValueOnce({content:'{"edits":[]}'})
   .mockRejectedValueOnce(new Error('临时中断'))
   .mockResolvedValueOnce({content:'{"edits":[{"before":"红手套","after":"蓝手套"}]}'});
 const d={...deps(),provider:{complete} as any};
 const request={...input,brief:{...input.brief,workflow:'studio',scriptType:'story',directing:{mode:'original',synopsis:'末班车遗失物',scenes:[],characters:[],shots:[]}}};
 const first=await prepareProduction({...request,scope:'screenplay'},d);
 const original=preparationView(first);
 const brief={...original.brief,revisions:['针对本版剧本修改：把手套改为蓝色']};
 const failed=await prepareProduction({...request,brief,requestKey:'edit-failed',scope:'screenplay',revisionOf:first.id},d);
 expect(preparationView(failed)).toMatchObject({status:'failed',revisionOf:first.id});
 const second=await prepareProduction({...request,brief,requestKey:'edit',scope:'screenplay',revisionOf:first.id},d);
 expect(preparationView(second).development?.screenplay).toBe('车门打开。司机递还蓝手套。车门合上。');
 expect(preparationView(first).development?.screenplay).toContain('红手套');
 await prepareProduction({...request,brief,requestKey:'next',scope:'storyboard'},d);
 expect(complete).toHaveBeenCalledTimes(4);
 expect(m.plan.mock.calls[0][5].development.screenplay).toContain('蓝手套');
});
