vi.mock('./videoReferenceFrames',()=>({prepareReferenceFrames:async(_s:string,_d:string,times:number[])=>[...new Set(times)].map(time=>({time,path:`/ref-${time}.png`,sha256:'hash',width:720,height:720}))}));
import { beforeEach, expect, it, vi } from 'vitest';
const selection={start:0,end:6,focus:'camera'};
let guard:(job:any)=>Promise<void>;
const h=vi.hoisted(()=>({handlers:new Map<string,Function>(),assets:[] as any[],content:undefined as any,profile:'p',task:{id:'t',topic:'石像',channel:'douyin',format:'video_script'},guidance:{platform:'douyin',goal:'悬疑场景'},jobs:[] as any[],outline:{perspective:{camera:'external',narration:'none',basis:'测试外部机位'},understanding:'悬疑',changes:'借鉴光线',continuity:'石像静止',match:{look:'冷灰低光',camera:'远景缓慢靠近',action:'工人站定',limits:'不包含声音'},shots:[{speech:null,camera:'external',title:'远景',picture:'石像',prompt:'缓慢推进',referenceFrameTimes:[0,3]},{speech:null,camera:'external',title:'近景',picture:'布带',prompt:'停留',referenceFrameTimes:[3]}]},complete:vi.fn(),start:vi.fn(),resume:vi.fn(),cancel:vi.fn()}));
vi.mock('electron',()=>({app:{getPath:()=>'/tmp'}}));
vi.mock('node:fs',()=>({readFileSync:()=>Buffer.from('video'),mkdirSync:vi.fn(),existsSync:()=>true}));
vi.mock('../../ipcSecurity',()=>({secureHandle:(name:string,fn:Function)=>h.handlers.set(name,fn)}));
vi.mock('../../repo',()=>({getActiveProfileId:()=>h.profile,getPlanTask:async()=>h.task,listAssets:async()=>h.assets,addAsset:async(a:any)=>h.assets.push(a),getContent:async()=>h.content}));
vi.mock('../../sessionWork',()=>({assertSessionWork:()=>{}}));
vi.mock('../../agent/draftTaskGuard',()=>({draftTaskError:async()=>null}));
vi.mock('../../assets/library/assetOpen',()=>({checkedAssetPath:async(_r:string,p:string)=>{if(!p)throw Error('文件不存在');return p;}}));
vi.mock('./explainerRender',()=>({runVideoEncoder:vi.fn()}));
vi.mock('./reaVideo',()=>({sampleReaVideo:vi.fn(async()=>({data:'data:image/png;base64,x',frames:[{time:0,path:'/a.png'},{time:3,path:'/b.png'}],evidence:{engine:'rea',version:'6.5.0',evidenceId:'evidence-test',analysisVersion:'shot-evidence-v2',sourceSha256:'0cab1c9617404faf2b24e221e189ca5945813e14d3f766345b09ca13bbe28ffc',recordPath:'/evidence.json',limitations:[]}}))}));
vi.mock('../reference/referenceCreative',()=>({readCreativeGuidance:()=>h.guidance,vision:vi.fn(async()=>({hook:'石像',composition:'冷灰',rhythm:'未知',selling:'无',limits:'只读两帧',evidence:['0秒石像'],frameEvidence:[{time:0,facts:'石像',uncertainty:'无'},{time:3,facts:'石像',uncertainty:'无'}],palette:'dark'}))}));
vi.mock('../../secrets',()=>({getMiniMaxKey:()=> 'test-key'}));
vi.mock('../../llmProvider',()=>({currentProvider:()=>({complete:(req:any)=>req.messages[0].content.includes('本次先统一视频制作目标')?Promise.resolve({content:JSON.stringify({action:'original',goal:'石像场景',subject:'石像',referenceFocus:'构图',keep:['石像'],change:[],avoid:[],needsReferenceUnderstanding:false,question:''}),finishReason:'stop'}):req.messages[0].content.includes('核对最终视频方案')?Promise.resolve({content:JSON.stringify({matches:true,issues:[]}),finishReason:'stop'}):req.messages[0].content.startsWith('从提供的参考观察')?Promise.resolve({content:JSON.stringify({points:[{kind:'visual',title:'低机位构图',evidenceIds:['frame-1'],why:'保留主体的体积感',borrow:'借鉴低机位构图'}]}),finishReason:'stop'}):h.complete(req)}),hasRealProvider:()=>true}));
vi.mock('../usage/generationActivity',()=>({trackGeneration:(fn:Function)=>fn}));
vi.mock('./videoEffectMedia',()=>({prepareEffectClip:async()=>({path:'/clip.mp4',sha256:'0cab1c9617404faf2b24e221e189ca5945813e14d3f766345b09ca13bbe28ffc',duration:6}),videoEffectHash:()=>'',effectComparisonSheet:vi.fn()}));
vi.mock('../reference/replicaAnalysis',()=>({videoAnalysisAvailability:async()=>({available:false}),analyzeReplicaVideo:vi.fn()}));
vi.mock('../reference/replicaMedia',()=>({analysisReplicaMedia:vi.fn(),probeReplicaVideo:vi.fn()}));
import { vision } from '../reference/referenceCreative';
import { sampleReaVideo } from './reaVideo';
import {registerGuidedVideoIpc} from './guidedVideo';
const call=(name:string,...args:unknown[])=>{if(name==='plan'&&!args[3]){args[5]??=selection;}return h.handlers.get('guided-video:'+name)!(null,...args);};
beforeEach(()=>{h.outline.shots.forEach(s=>Object.assign(s,{referenceUse:'借鉴参考的低机位，人物按本任务改编',referenceEvidenceIds:['frame-1']}));vi.clearAllMocks();h.profile='p';h.content=undefined;delete (h.task as any).contentId;h.task.topic='石像';h.assets=[{id:'ref',source:'reference',type:'video',filePath:'/video.mp4',tags:[]}];h.jobs=[];h.complete.mockResolvedValue({content:JSON.stringify(h.outline),finishReason:'stop'});h.start.mockImplementation((_p,r)=>({id:'job',profileId:'p',...r}));guard=registerGuidedVideoIpc(()=>({list:()=>h.jobs,start:h.start,resume:h.resume,cancel:h.cancel,reconcile:vi.fn()}) as any);});
it('自动制作试片仅返回当前档案任务已保存的视频，不伪造本地镜头任务',async()=>{
 const trial={id:'delivered',profileId:'p',taskId:'t',kind:'generated',type:'video',title:'8 秒试片',filePath:'/trial.mp4',tags:['production-trial'],createdAt:10};
 h.assets.push(trial,{...trial,id:'another-task',taskId:'other'},{...trial,id:'another-profile',profileId:'other'},{...trial,id:'no-file',filePath:undefined},{...trial,id:'reference',kind:'real'});
 const state=await call('state','t');
 expect(state.productionTrials.map((a:any)=>a.id)).toEqual(['delivered']);
 expect(state.jobs).toEqual([]);expect(state.plan).toBeUndefined();expect(h.start).not.toHaveBeenCalled();
});
it('准备只保存可回看的分析与方案；明确点击试片才创建单镜头门控批次',async()=>{
 const plan=await call('plan','t','ref','喜欢缓慢靠近');
 expect(h.start).not.toHaveBeenCalled();expect(plan.frames).toHaveLength(2);expect(plan.referenceEvidence.engine).toBe('rea');
 const job=await call('start','t',plan.id);
 expect(job.pages[0].input.guidedReferenceImages.map((f:any)=>f.time)).toEqual([0,3]);expect(job.sampleIndex).toBe(0);expect(job.pages).toHaveLength(2);expect(job.pages[0].input.guidedPlanId).toBe(plan.id);expect(job.pages[0].input.guidedReferencePath).toBe('/clip.mp4');
 h.jobs=[job];expect((await call('start','t',plan.id)).id).toBe(job.id);expect(h.start).toHaveBeenCalledTimes(1);
});
it('单独拆解不会编排或生成；分镜失败后仍保存分析供重试复用',async()=>{
 const record=await call('inspect-reference','t','ref',selection);
 expect(record.brief.points).toHaveLength(1);expect(h.complete).not.toHaveBeenCalled();expect(h.start).not.toHaveBeenCalled();
 expect((await call('state','t')).referenceAnalyses).toHaveLength(1);
 h.complete.mockRejectedValueOnce(Error('分镜服务暂不可用'));
 await expect(call('plan','t','ref','保留低机位')).rejects.toThrow('分镜服务暂不可用');
 const plan=await call('plan','t','ref','保留低机位');
 expect(plan.referenceBrief).toEqual(record.brief);expect(sampleReaVideo).toHaveBeenCalledTimes(1);expect(vision).toHaveBeenCalledTimes(1);
 expect(h.start).not.toHaveBeenCalled();
});
it('试片成功但未明确认可时后端也阻断继续，且拒绝跨任务批次',async()=>{
 const plan=await call('plan','t','ref','慢一点');const job=await call('start','t',plan.id);
 job.pages[0].state='succeeded';job.pages[0].result={ok:true,assetId:'sample',filePath:'/sample.mp4'};h.jobs=[job];h.assets.push({id:'sample',taskId:'t',type:'video',filePath:'/sample.mp4'});
 await expect(call('continue','t',plan.id,'job',false)).rejects.toThrow('先播放');expect(h.resume).not.toHaveBeenCalled();
 await expect(call('continue','t',plan.id,'job',true)).rejects.toThrow('逐项对照');
 await call('judge','t',plan.id,'job','look','close');await call('judge','t',plan.id,'job','camera','close');await call('judge','t',plan.id,'job','action','uncertain');
 await expect(guard(job)).rejects.toThrow('逐项对照');
 await call('judge','t',plan.id,'job','action','close');await guard(job);
 await call('continue','t',plan.id,'job',true);expect(h.resume).toHaveBeenCalledWith('p','job');
 await call('judge','t',plan.id,'job','camera','different');await expect(guard(job)).rejects.toThrow('逐项对照');
 await call('judge','t',plan.id,'job','camera','close');job.pages[0].result.assetId='sample-new';h.assets.push({id:'sample-new',taskId:'t',type:'video',filePath:'/new.mp4'});await expect(guard(job)).rejects.toThrow('逐项对照');
 job.taskId='other';await expect(call('continue','t',plan.id,'job',true)).rejects.toThrow('重新载入');
});
it('任务改名或新方案替代旧方案时不能生成旧稿',async()=>{
 const first=await call('plan','t','ref','缓慢');const second=await call('plan','t','ref','缓慢',first.id,'人别动');
 await expect(call('start','t',first.id)).rejects.toThrow('方案已改变');
 h.task.topic='不同任务';await expect(call('start','t',second.id)).rejects.toThrow('方案已改变');expect(h.start).not.toHaveBeenCalled();
});
it('想法更新后阻止旧方案制作，但允许沿用旧稿按新要求修订',async()=>{
 const first=await call('plan','t','ref','缓慢');
 h.assets.push({id:'intent',profileId:'p',taskId:'t',kind:'real',tags:['task-creative-intent'],body:'自拍与主观混合',createdAt:Date.now()});
 await expect(call('start','t',first.id)).rejects.toThrow('创作想法已改变');
 const next=await call('plan','t','ref','缓慢',first.id,'按最新想法调整');
 expect(next.creativeContext).toContain('自拍与主观混合');expect(h.start).not.toHaveBeenCalled();
});
it('只有链接不能跳过真实文件分析；模型等待期间切换空间不会落入新空间',async()=>{
 await expect(call('plan','t','missing','慢')).rejects.toThrow('文件不存在');
 h.complete.mockImplementation(async()=>{h.profile='other';return {content:JSON.stringify(h.outline),finishReason:'stop'};});
 await expect(call('plan','t','ref','慢')).rejects.toThrow('工作空间已切换');
 expect(h.assets.filter(a=>!a.tags?.includes('guided-reference-analysis'))).toHaveLength(1);
});

it('同素材同片段同版本复用观察，版本改变则重新采样',async()=>{
 await call('plan','t','ref','缓慢');
 await call('plan','t','ref','稍快');
 expect(sampleReaVideo).toHaveBeenCalledTimes(1);
 for(const a of h.assets.filter(a=>a.tags?.some((t:string)=>['guided-video-plan','guided-reference-analysis'].includes(t)))) {
   const p=JSON.parse(a.body);p.referenceEvidence.analysisVersion='old';a.body=JSON.stringify(p);
 }
 await call('plan','t','ref','保留低机位');
 expect(sampleReaVideo).toHaveBeenCalledTimes(2);
 await call('plan','t','ref','换片段',undefined,undefined,{start:1,end:6,focus:'camera'});
 expect(sampleReaVideo).toHaveBeenCalledTimes(3);
});

it('漏帧只重新核对一次，连续遗漏不提交方案或视频',async()=>{
 const incomplete={hook:'石像',composition:'低机位',rhythm:'未知',selling:'无',limits:'未知',evidence:['0秒石像'],palette:'dark'} as any;
 vi.mocked(vision).mockResolvedValueOnce(incomplete);
 await call('plan','t','ref','低机位');expect(vision).toHaveBeenCalledTimes(2);
 h.assets=h.assets.filter(a=>!a.tags?.some((t:string)=>['guided-video-plan','guided-reference-analysis'].includes(t)));
 vi.mocked(vision).mockResolvedValueOnce(incomplete).mockResolvedValueOnce(incomplete);
 await expect(call('plan','t','ref','低机位')).rejects.toThrow('逐帧观察');
 expect(h.assets.filter(a=>!a.tags?.includes('guided-reference-analysis'))).toHaveLength(1);expect(h.start).not.toHaveBeenCalled();
});

it('保存参考和未应用意见只持久化草稿，不触发分析或视频生成',async()=>{
 const workspace={referenceId:'ref',preference:'自然一点',selection,planFeedback:'镜头慢一点',trialFeedback:''};
 await call('save-workspace','t',workspace);
 expect((await call('state','t')).workspace).toEqual(workspace);
 expect(h.complete).not.toHaveBeenCalled();expect(h.start).not.toHaveBeenCalled();
 await expect(call('save-workspace','t',{...workspace,referenceId:'missing'})).rejects.toThrow('参考已不可用');
 await expect(call('save-workspace','t',{...workspace,preference:'字'.repeat(2001)})).rejects.toThrow('2000字');
});
it('任务已有脚本带入分镜编排，其他任务内容不会被继承',async()=>{
 (h.task as any).contentId='content';h.content={taskId:'t',profileId:'p',variants:[{id:'variant',title:'下班后',body:'先放下包，再做晚饭。',mediaPlan:['门口远景','厨房近景']}]};
 await call('plan','t','ref','保留柔光');
 const payload=JSON.parse(h.complete.mock.calls[0][0].messages[1].content);
 expect(payload.script).toEqual({title:'下班后',body:'先放下包，再做晚饭。',mediaPlan:['门口远景','厨房近景']});
 expect((await call('state','t')).script.body).toBe('先放下包，再做晚饭。');
 h.content.taskId='other';expect((await call('state','t')).script).toBeUndefined();
});

it('连续改稿保存用户原话历史，后续局部修改不丢失此前的背景纠正',async()=>{
 h.assets.push({id:'intent',profileId:'p',taskId:'t',tags:['task-creative-intent'],body:'参考门外巷子的镜头',createdAt:1});
 const first=await call('plan','t','ref','自己拿手机拍');
 const correction='用户没有指定早晚和上/下班，只保留从屋内出门到巷子的动作';
 const second=await call('plan','t','ref','自己拿手机拍',first.id,correction);
 const third=await call('plan','t','ref','自己拿手机拍',second.id,'镜头慢一点');
 expect(third.userRevisions).toEqual([correction,'镜头慢一点']);
 const payload=JSON.parse(h.complete.mock.calls.at(-1)![0].messages[1].content);
 expect(payload.userRevisions).toEqual([correction]);
 expect(payload.latestFeedback).toBe('镜头慢一点');
 expect(payload.taskIntentAndPreference).toBe('参考门外巷子的镜头\n自己拿手机拍');
 expect(payload).not.toHaveProperty('previouslyConfirmed');
 expect((await call('state','t')).plan.userRevisions).toEqual(third.userRevisions);
 expect(h.start).not.toHaveBeenCalled();
 // A fresh plan does not inherit the previous chain's user revisions.
 const fresh=await call('plan','t','ref','换个想法');
 expect(fresh.userRevisions).toEqual([]);
});

it('旧版只有latestFeedback时迁移原话，连续重复提交不重复追加',async()=>{
 const first=await call('plan','t','ref','慢慢靠近');
 const asset=h.assets.find(a=>a.id===first.id);
 const legacy=JSON.parse(asset.body);delete legacy.userRevisions;legacy.latestFeedback='未指定时间和出门目的';asset.body=JSON.stringify(legacy);
 const duplicate=await call('plan','t','ref','慢慢靠近',first.id,legacy.latestFeedback);
 expect(duplicate.id).toBe(first.id);expect(h.complete).toHaveBeenCalledTimes(1);
 const next=await call('plan','t','ref','慢慢靠近',first.id,'加一句台词');
 expect(next.userRevisions).toEqual([legacy.latestFeedback,'加一句台词']);
 const payload=JSON.parse(h.complete.mock.calls.at(-1)![0].messages[1].content);
 expect(payload.userRevisions).toEqual([legacy.latestFeedback]);
});

it('先保存台词候选，用户确认才覆盖脚本；保持方案和视频批次不变',async()=>{
 const plan=await call('plan','t','ref','自拍转主观');
 const job=await call('start','t',plan.id);job.state='paused';h.jobs=[job];h.start.mockClear();
 await expect(call('draft-speech','t',plan.id,0,{idea:'',tone:'casual',kind:'dialogue'})).rejects.toThrow('先说说');
 h.complete.mockResolvedValueOnce({content:'{"options":["出门啦。","走，出去啦。"]}'});
 const draft=await call('draft-speech','t',plan.id,0,{idea:'只说出门',tone:'casual',kind:'dialogue'});
 expect(draft.id).toBe(plan.id);expect(draft.outline.shots[0].speech).toBeNull();expect(draft.speechStates[0].status).toBe('draft');
 const confirmed=await call('confirm-speech','t',plan.id,0,draft.speechStates[0].id,'走吧，出门了。');
 expect(confirmed.outline.shots[0].speech.text).toBe('走吧，出门了。');expect(confirmed.speechConfirmed).toEqual([0]);
 expect(confirmed.outline.shots[1].speech).toBeNull();expect((await call('state','t')).jobs[0].id).toBe(job.id);expect(h.start).not.toHaveBeenCalled();
 expect(confirmed.outline.shots[0].picture).toBe(plan.outline.shots[0].picture);
 const count=h.assets.length;
 await call('confirm-speech','t',plan.id,0,draft.speechStates[0].id,'走吧，出门了。');expect(h.assets).toHaveLength(count);
 const silent=await call('confirm-speech','t',plan.id,0,null,null);
 expect(silent.outline.shots[0].speech).toBeNull();expect(silent.speechStates[0].text).toBe('');
});

it('新候选替代旧候选后拒绝过期确认；未确认时不覆盖原已确认台词',async()=>{
 const plan=await call('plan','t','ref','自拍');
 h.complete.mockResolvedValue({content:'{"options":["出门啦。"]}'});
 const first=await call('draft-speech','t',plan.id,0,{idea:'出门',tone:'casual',kind:'dialogue'});
 await call('confirm-speech','t',plan.id,0,first.speechStates[0].id,'出门啦。');
 const next=await call('draft-speech','t',plan.id,0,{idea:'换个简短说法',tone:'plain',kind:'dialogue'});
 expect(next.outline.shots[0].speech.text).toBe('出门啦。');
 await expect(call('confirm-speech','t',plan.id,0,first.speechStates[0].id,'走了。')).rejects.toThrow('候选已改变');
 await expect(call('confirm-speech','t',plan.id,4,null,null)).rejects.toThrow('镜头已改变');
 h.jobs=[{taskId:'t',state:'running',pages:[]}];
 await expect(call('draft-speech','t',plan.id,0,{idea:'出门',tone:'casual',kind:'dialogue'})).rejects.toThrow('当前镜头完成');
});

it('台词生成失败保留已保存方案和候选，不写入半成品',async()=>{
 const plan=await call('plan','t','ref','自拍');const count=h.assets.length;
 h.complete.mockRejectedValueOnce(Error('服务不可用'));
 await expect(call('draft-speech','t',plan.id,0,{idea:'出门',tone:'casual',kind:'dialogue'})).rejects.toThrow('服务不可用');
 expect(h.assets).toHaveLength(count);expect(h.start).not.toHaveBeenCalled();
});

it('legacy unconfirmed dialogue is removed from state and cannot start a paid trial; revision remains possible',async()=>{
 const plan=await call('plan','t','ref','按参考混合机位，不露脸');
 const asset=h.assets.find(a=>a.id===plan.id),stored=JSON.parse(asset.body);
 stored.outline.shots[0]={...stored.outline.shots[0],picture:'下巴以下',prompt:'口型自然，伸手开门',speech:{kind:'dialogue',speaker:'我',text:'今天下班晚了'}};
 asset.body=JSON.stringify(stored);const original=asset.body;
 const state=await call('state','t');expect(state.plan.outline.shots[0].speech).toBe(null);expect(state.plan.repairIssues).toHaveLength(2);
 expect(asset.body).toBe(original);
 await expect(call('start','t',plan.id)).rejects.toThrow('旧稿');expect(h.start).not.toHaveBeenCalled();
 const revised=await call('plan','t','ref','按参考混合机位，不露脸',plan.id,'清理旧稿冲突');expect(revised.id).not.toBe(plan.id);
});
it('a changed saved reference region blocks old trial plans at the main-process boundary',async()=>{
 const plan=await call('plan','t','ref','按参考');
 await call('save-workspace','t',{referenceId:'ref',selection:{...selection,region:{x:0,y:.5,width:1,height:.5}},preference:'按参考',planFeedback:'',trialFeedback:'',planId:plan.id});
 await expect(call('start','t',plan.id)).rejects.toThrow('参考选区或片段已改变');expect(h.start).not.toHaveBeenCalled();
});
