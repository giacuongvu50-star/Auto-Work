import {beforeEach,it,expect,vi} from 'vitest';
const h=vi.hoisted(()=>({handlers:new Map<string,Function>(),assets:[] as any[],jobs:[] as any[],profile:'p',task:{id:'t',topic:'咖啡',format:'video_script',channel:'douyin'},hash:'source-hash',analyze:vi.fn(),render:vi.fn(),compose:vi.fn(),start:vi.fn(),resume:vi.fn(),cancel:vi.fn(),saveContent:vi.fn(),apiKey:'key',setting:new Map<string,string>()}));
vi.mock('electron',()=>({app:{getPath:()=>'/tmp'},nativeImage:{}}));
vi.mock('node:fs',()=>({mkdirSync:vi.fn(),writeFileSync:vi.fn(),readFileSync:vi.fn()}));
vi.mock('../../ipcSecurity',()=>({secureHandle:(name:string,fn:Function)=>h.handlers.set(name,fn)}));
vi.mock('../../repo',()=>({getActiveProfileId:()=>h.profile,getPlanTask:async()=>h.task,listAssets:async()=>h.assets,addAsset:async(a:any)=>h.assets.push(a),saveContent:h.saveContent}));
vi.mock('../../sessionWork',()=>({assertSessionWork:()=>{}}));
vi.mock('../../agent/draftTaskGuard',()=>({draftTaskError:async()=>null}));
vi.mock('../usage/generationActivity',()=>({trackGeneration:(f:Function)=>f}));
vi.mock('../../assets/library/assetOpen',()=>({checkedAssetPath:async(_r:string,path:string)=>{if(!path)throw Error('文件不存在');return path;}}));
vi.mock('./referenceVideoPreview',()=>({referenceVideoPreview:async(_r:string,p:string)=>p}));
vi.mock('../../storage',()=>({getSetting:(key:string)=>h.setting.get(key),setSetting:(key:string,value:string)=>h.setting.set(key,value)}));
vi.mock('../../secrets',()=>({getMiniMaxKey:()=>h.apiKey}));
vi.mock('./replicaAnalysis',()=>({analyzeReplicaVideo:h.analyze,reviewReplicaVideo:vi.fn(),videoAnalysisAvailability:async()=>({available:true})}));
vi.mock('./replicaMedia',()=>({replicaHash:(path:string)=>path==='/source.mp4'?h.hash:'output-hash',probeReplicaVideo:async()=>({duration:6,hasAudio:true}),analysisReplicaMedia:async()=>'/analysis.mp4',generationReplicaMedia:async()=>({path:'/clip.mp4',sha256:'clip-hash'}),renderReplicaShot:h.render,composeReplicaMedia:h.compose}));
import {DEFAULT_REPLICA_OPTIONS} from '@gravity/core';
import {registerReferenceReplicaIpc} from './referenceReplica';
const call=(method:string,...args:unknown[])=>h.handlers.get('replica:'+method)!(null,...args);
const options=()=>structuredClone(DEFAULT_REPLICA_OPTIONS);
beforeEach(()=>{vi.clearAllMocks();h.setting.clear();h.setting.set('qwen_video_base_url','https://test.cn-beijing.maas.aliyuncs.com/compatible-mode/v1');h.profile='p';h.hash='source-hash';h.apiKey='key';h.task.topic='咖啡';h.assets=[{id:'ref',taskId:'t',type:'video',source:'reference',filePath:'/source.mp4',tags:[],createdAt:0}];h.jobs=[];h.render.mockResolvedValue('/output.mp4');h.compose.mockResolvedValue('/final.mp4');
 h.start.mockImplementation((profileId,r)=>{const job={...r,id:'job-'+h.jobs.length,profileId,state:'queued',createdAt:Date.now()+h.jobs.length,pages:r.pages.map((p:any)=>({...p,state:'queued'}))};h.jobs.push(job);return job;});h.cancel.mockImplementation((_p,id)=>{h.jobs.find(j=>j.id===id).state='cancelled';});
 registerReferenceReplicaIpc(()=>({list:()=>h.jobs,start:h.start,resume:h.resume,cancel:h.cancel,reconcile:vi.fn()}) as any);
});
async function manual(mode:'edit'|'rebuild'='rebuild'){return call('plan','t','ref',{...options(),mode},true,4);}
function finish(job:any){job.state='succeeded';job.pages[0].state='succeeded';job.pages[0].result={ok:true,assetId:'generated-'+job.id,filePath:'/generated.mp4'};h.assets.push({id:'generated-'+job.id,taskId:'t',type:'video',filePath:'/generated.mp4',tags:['media-job:'+job.id]});}
it('手动制作单不假装完成分析，生成只提交当前一镜且重复点击幂等',async()=>{const p=await manual();expect(p.analysis.kind).toBe('manual');expect(h.analyze).not.toHaveBeenCalled();const job=await call('generate','t',p.id,p.shots[0].id);expect(job.pages).toHaveLength(1);expect(job.pages[0].input.guidedReferencePath).toBe('/clip.mp4');await call('generate','t',p.id,p.shots[0].id);expect(h.start).toHaveBeenCalledTimes(1);});
it('缺少服务、文件、跨任务参考或分析失败不写成功制作单',async()=>{h.analyze.mockRejectedValueOnce(Error('服务暂不可用'));await expect(call('plan','t','ref',options(),false)).rejects.toThrow('服务暂不可用');h.assets[0].taskId='other';await expect(manual()).rejects.toThrow('完整参考');h.assets[0].taskId='t';h.analyze.mockRejectedValueOnce(Error('分析失败'));await expect(call('plan','t','ref',options(),false,4)).rejects.toThrow('分析失败');expect(h.assets).toHaveLength(1);});
it('分析期间切换空间不能把结果保存到新空间',async()=>{h.analyze.mockImplementation(async()=>{h.profile='other';return {};});await expect(call('plan','t','ref',options(),false,4)).rejects.toThrow('工作空间已切换');expect(h.assets).toHaveLength(1);});
it('源文件改变或旧制作单不能继续生成',async()=>{const p=await manual();h.hash='changed';await expect(call('generate','t',p.id,p.shots[0].id)).rejects.toThrow('参考文件');h.hash='source-hash';await manual();await expect(call('generate','t',p.id,p.shots[0].id)).rejects.toThrow('制作单');});
it('保留原画面只本地制作，未确认不能合成；合成和保存内容可重试',async()=>{const p=await manual('edit');const out=await call('render','t',p.id,p.shots[0].id);expect(h.start).not.toHaveBeenCalled();expect((await call('render','t',p.id,p.shots[0].id)).id).toBe(out.id);expect(h.render).toHaveBeenCalledTimes(1);await expect(call('compose','t',p.id)).rejects.toThrow('确认');await call('judge','t',p.id,p.shots[0].id,out.id,true);h.saveContent.mockRejectedValueOnce(Error('保存中断'));await expect(call('compose','t',p.id)).rejects.toThrow('保存中断');const asset=await call('compose','t',p.id);expect(asset.filePath).toBe('/final.mp4');expect(h.compose).toHaveBeenCalledTimes(1);expect(h.saveContent.mock.calls[0]![0].id).toBe(h.saveContent.mock.calls[1]![0].id);});
it('修订当前镜头使旧输出失效，观察事实不能被篡改',async()=>{const p=await manual('edit'),out=await call('render','t',p.id,p.shots[0].id);await call('judge','t',p.id,p.shots[0].id,out.id,true);const edit=structuredClone(p);edit.shots[0].target.subtitle='新的字幕';edit.shots[0].observed.speech='假对白';const next=await call('revise','t',p.id,edit);expect(next.shots[0].observed.speech).toBe('');const state=await call('state','t');expect(state.outputs).toHaveLength(0);expect(state.accepted).toHaveLength(0);});
it('有任务编号恢复同一平台任务；无编号必须先核对，不能自动重复提交',async()=>{const p=await manual(),job=await call('generate','t',p.id,p.shots[0].id);job.state='interrupted';job.pages[0].state='interrupted';await expect(call('resume','t',p.id,job.id)).rejects.toThrow('核对');expect(h.resume).not.toHaveBeenCalled();job.pages[0].input.videoProviderTaskId='remote-id';await call('resume','t',p.id,job.id);expect(h.resume).toHaveBeenCalledWith('p',job.id);expect(h.start).toHaveBeenCalledTimes(1);});
it('确认平台未提交才能另起一次，重复调用恢复不重复创建',async()=>{const p=await manual(),job=await call('generate','t',p.id,p.shots[0].id);job.state='interrupted';job.pages[0].state='interrupted';await call('resume','t',p.id,job.id,true);expect(h.cancel).toHaveBeenCalled();expect(h.start).toHaveBeenCalledTimes(2);});
it('重做只针对当前成果，重做开始立即撤销旧成果的合成资格',async()=>{const p=await manual(),job=await call('generate','t',p.id,p.shots[0].id);finish(job);const out=await call('render','t',p.id,p.shots[0].id);await call('judge','t',p.id,p.shots[0].id,out.id,true);expect((await call('state','t')).accepted).toEqual([out.id]);const redo=await call('generate','t',p.id,p.shots[0].id,out.id);expect((await call('state','t')).accepted).toEqual([]);await expect(call('compose','t',p.id)).rejects.toThrow('等当前镜头');await call('generate','t',p.id,p.shots[0].id,out.id);expect(h.start).toHaveBeenCalledTimes(2);expect(redo.pages).toHaveLength(1);});
it('占位视频不能进入真实成果与验收',async()=>{const p=await manual(),job=await call('generate','t',p.id,p.shots[0].id);finish(job);job.pages[0].result.placeholder=true;await expect(call('render','t',p.id,p.shots[0].id)).rejects.toThrow('真实生成');});
it('客户端仅返回服务可用状态，不提供凭据或配置入口',async()=>{
 const config=await call('configuration');expect(config).toEqual({available:true,generationConfigured:true});expect(h.handlers.has('replica:configure')).toBe(false);
});
it('新制作单记录服务端返回的实际模型，历史制作单保持不变',async()=>{
 const draft=await manual();h.analyze.mockImplementationOnce(async()=>({outline:{summary:draft.summary,continuity:draft.continuity,shots:draft.shots},model:'qwen3.8-omni-flash'}));
 const p=await call('plan','t','ref',options(),false);expect(p.analysis).toMatchObject({provider:'qwen',model:'qwen3.8-omni-flash',hasAudio:true});expect(p.analysis).not.toHaveProperty('fps');expect(h.analyze.mock.calls[0]![0]).not.toHaveProperty('key');
});
