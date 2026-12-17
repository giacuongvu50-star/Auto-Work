import {beforeEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({handlers:new Map<string,Function>(),profile:'p',request:vi.fn(),add:vi.fn(),assets:[] as any[]}));
vi.mock('electron',async()=>({app:{getPath:(await import('node:os')).tmpdir}}));
vi.mock('../../ipcSecurity',()=>({secureHandle:(name:string,fn:Function)=>m.handlers.set(name,fn)}));
vi.mock('../../sessionWork',()=>({assertSessionWork:()=>{},runSessionWork:(fn:Function)=>fn()}));
vi.mock('../../apiClient',()=>({getApiToken:()=> 'session'}));
vi.mock('./productionApi',()=>({productionRequest:m.request}));
vi.mock('../../repo',()=>({nameIndependentCreationFromIntent:vi.fn(),getActiveProfileId:()=>m.profile,getPlanTask:async(id:string)=>({id,format:'video_script'}),listAssets:async()=>m.assets,addAsset:m.add}));
vi.mock('../../agent/draftTaskGuard',()=>({draftTaskError:async()=>null}));
vi.mock('../../assets/library/assetOpen',()=>({checkedAssetPath:vi.fn()}));
vi.mock('../../media/reference/replicaMedia',()=>({analysisReplicaMedia:vi.fn(),probeReplicaVideo:vi.fn()}));
import {registerProductionVideoIpc} from './productionVideo';
const call=(action:string,...args:any[])=>m.handlers.get('production-video:'+action)!(null,...args);
const ready={enabled:true,preparation:{id:'prep',version:'version',executor:'xiangong-h3',brief:{modelId:'MiniMax-H3',intent:'窗边自拍',duration:10,ratio:'9:16',audio:'native'}},jobs:[]};
beforeEach(()=>{vi.clearAllMocks();m.profile='p';m.assets=[];m.request.mockResolvedValue(ready);registerProductionVideoIpc();});
it('API 可用时自动路由方案沿用相同的服务端制作入口',async()=>{
 m.request.mockResolvedValue({...ready,preparation:{...ready.preparation,executor:'h3-auto'},routing:{nextExecutor:'minimax-api'}});
 await call('start','task','prep','version');
 expect(m.request).toHaveBeenLastCalledWith('jobs',{taskId:'task',kind:'trial',preparationId:'prep',version:'version',requestKey:'desktop-trial:prep'});
});
it('同一方案的提交使用固定幂等键，不允许渲染层传入模型提示词',async()=>{
 await call('start','task','prep','version');await call('start','task','prep','version');
 expect(m.request.mock.calls.filter(([path])=>path==='jobs').map(([,body])=>body)).toEqual(Array(2).fill({taskId:'task',kind:'trial',preparationId:'prep',version:'version',requestKey:'desktop-trial:prep'}));
});
it('切换工作空间后不发送生成请求',async()=>{
 m.request.mockImplementation(async()=>{m.profile='another';return ready;});
 await expect(call('start','task','prep','version')).rejects.toThrow('工作空间已切换');
 expect(m.request).toHaveBeenCalledTimes(1);
});
it('旧版本和其他任务的试片不能确认成片',async()=>{
 m.request.mockResolvedValue({...ready,jobs:[{id:'trial',kind:'trial',version:'older',delivered:true}]});
 await expect(call('approve','task','trial','older',true)).rejects.toThrow('当前版本');
 await expect(call('approve','task','foreign','version',true)).rejects.toThrow('当前版本');
 expect(m.request.mock.calls.every(([path])=>path.startsWith('workspace?'))).toBe(true);
});
it('下载结果摘要不符时不写入素材或确认交付',async()=>{
 m.request.mockImplementation(async(path:string)=>path.startsWith('workspace?')?{...ready,jobs:[{id:'trial',kind:'trial',status:'succeeded',artifact:{mime:'video/mp4',bytes:5,sha256:'wrong'}}]}:Buffer.from('video'));
 await expect(call('receive','task','trial')).rejects.toThrow('校验未通过');
 expect(m.add).not.toHaveBeenCalled();expect(m.request).toHaveBeenCalledTimes(2);
});
it('恢复只操作当前任务已有编号，不创建新生成请求',async()=>{
 m.request.mockResolvedValue({...ready,jobs:[{id:'trial',status:'uncertain'}]});
 await call('resume','task','trial');
 expect(m.request).toHaveBeenLastCalledWith('jobs/trial',{action:'resume'});
 await expect(call('resume','task','another')).rejects.toThrow('核对任务状态');
});

it('无参考准备只提交文字要求，不读取或转码媒体，也不启动视频',async()=>{
 const {checkedAssetPath}=await import('../../assets/library/assetOpen');const {probeReplicaVideo,analysisReplicaMedia}=await import('../../media/reference/replicaMedia');
 const brief={modelId:'MiniMax-H3',intent:'窗边自拍，自然微笑',duration:10,ratio:'9:16',audio:'native',revisions:[],confirmedSpeech:[]};
 await call('prepare','task',{requestKey:'original-1',brief,referenceVideo:'不允许渲染层透传的字节'});
 expect(m.request).toHaveBeenCalledExactlyOnceWith('prepare',{taskId:'task',requestKey:'original-1',brief,executor:'h3-auto'});
 expect(checkedAssetPath).not.toHaveBeenCalled();expect(probeReplicaVideo).not.toHaveBeenCalled();expect(analysisReplicaMedia).not.toHaveBeenCalled();
});
it('无参考不能携带裁剪选区，空描述也不能提交',async()=>{
 const brief={intent:'窗边自拍',duration:10,ratio:'9:16',audio:'native',referenceRegion:{x:0,y:0,width:.5,height:.5}};
 await expect(call('prepare','task',{requestKey:'original-2',brief})).rejects.toThrow('没有参考视频');
 await expect(call('prepare','task',{requestKey:'original-2',brief:{...brief,intent:''}})).rejects.toThrow('制作说明');
 expect(m.request).not.toHaveBeenCalled();
});
it('明确选择参考时，不会把失效或其他任务的参考悄悄变成纯文字生成',async()=>{
 const brief={intent:'借鉴镜头',duration:10,ratio:'9:16',audio:'native'};
 for(const asset of [{id:'ref',taskId:'other',source:'reference',type:'video'},{id:'ref',taskId:'task',source:'reference',type:'video',deletedAt:1}]){
  m.assets=[asset];await expect(call('prepare','task',{referenceId:'ref',requestKey:'reference',brief})).rejects.toThrow('找不到这条任务');
 }
 expect(m.request).not.toHaveBeenCalled();
});

it('Wan 准备检查服务能力并且不携带 H3 执行器',async()=>{
 const brief={modelId:'wan3.0-video',intent:'窗边自拍',duration:10,ratio:'9:16',audio:'native',revisions:[],confirmedSpeech:[]};
 m.request.mockResolvedValueOnce({wan:{available:false,reason:'Wan 尚未配置'}});
 await expect(call('prepare','task',{requestKey:'wan-unavailable',brief})).rejects.toThrow('Wan 尚未配置');
 expect(m.request).toHaveBeenCalledExactlyOnceWith('services');
 m.request.mockClear();m.request.mockResolvedValueOnce({wan:{available:true}}).mockResolvedValueOnce({id:'prep'});
 await call('prepare','task',{requestKey:'wan-ready',brief});
 expect(m.request).toHaveBeenLastCalledWith('prepare',{taskId:'task',requestKey:'wan-ready',brief});
});
it('Wan 试片检查当前服务状态，只允许当前方案且不混入 H3 执行器',async()=>{
 const preparation={...ready.preparation,executor:undefined,brief:{...ready.preparation.brief,modelId:'wan3.0-video'}};
 m.request.mockImplementation(async path=>path==='services'?{wan:{available:true}}:{...ready,enabled:false,preparation});
 await call('start','task','prep','version');
 expect(m.request).toHaveBeenLastCalledWith('jobs',{taskId:'task',kind:'trial',preparationId:'prep',version:'version',requestKey:'desktop-trial:prep'});
 m.request.mockClear();m.request.mockImplementation(async path=>path==='services'?{wan:{available:false}}:{...ready,preparation});
 await expect(call('start','task','prep','version')).rejects.toThrow('方案已经变化');
 expect(m.request.mock.calls.some(([path])=>path==='jobs')).toBe(false);
});
