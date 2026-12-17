import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({config:vi.fn(),api:vi.fn(),fetch:vi.fn(),decision:null as any,started:false,query:vi.fn(),release:vi.fn()}));
vi.mock('./cloudH3',()=>({cloudH3Config:m.config}));
vi.mock('@/lib/ai/serviceConfig',()=>({resolveAIService:m.api}));
vi.mock('@/lib/db/client',()=>({getPool:()=>({connect:async()=>({query:m.query,release:m.release}),query:m.query})}));
vi.mock('../config',()=>({seal:(_:string,v:unknown)=>JSON.stringify(v),unseal:(_:string,v:string)=>JSON.parse(v)}));
import {availableH3,h3Availability,jobH3Route,registerH3Routing,inheritH3Routing} from './h3Routing';
import {buildCloudH3Graph} from './cloudH3Graph';
const config={origin:'https://example123-8188.container.x-gpu.com',model:'h3.safetensors',clip:'clip.safetensors',steps:20};
const spec={path:'/v2/video_generation',body:{model:'MiniMax-H3',duration:8,ratio:'16:9',resolution:'768P',content:[{type:'text',text:'reference action'},{type:'video_url',role:'reference_video'}]}};
const payload={creativePacket:{source:'professional-workflow',videoExecutor:'h3-auto'},shots:[spec]};
const job={id:'job',user_id:'user',kind:'trial'} as any;
function nodes(){
 const graph=buildCloudH3Graph(config,spec.body,'00000000-0000-0000-0000-000000000000',[{type:'video',name:'ref'}]);
 const n:any=Object.fromEntries(Object.values(graph).map(v=>[v.class_type,{}]));
 n.UNETLoader={input:{required:{unet_name:[[config.model]]}}};n.CLIPLoader={input:{required:{clip_name:[[config.clip]]}}};
 n.VAELoader={input:{required:{vae_name:[['minimax_h3_video_vae_fp16.safetensors','minimax_h3_audio_vae_fp32.safetensors']]}}};return n;
}
beforeEach(()=>{
 vi.clearAllMocks();m.started=false;m.decision={policy:'compute-first'};
 m.config.mockResolvedValue(config);m.api.mockResolvedValue({key:'never-output',baseUrl:'https://api.minimaxi.com'});
 m.fetch.mockImplementation(async()=>Response.json(nodes()));vi.stubGlobal('fetch',m.fetch);
 m.query.mockImplementation(async(sql:string,args:any[])=>{
  if(sql.includes('FOR UPDATE'))return {rows:m.decision?[{response_encrypted:JSON.stringify(m.decision)}]:[],rowCount:m.decision?1:0};
  if(sql.includes("operation LIKE 'submit:%'"))return {rows:m.started?[{}]:[],rowCount:m.started?1:0};
  if(sql.startsWith('UPDATE'))m.decision=JSON.parse(args[2]);
  return {rows:[],rowCount:1};
 });
});
afterEach(()=>vi.unstubAllGlobals());
it('prefers live compute and checks nodes/models without submitting a prompt',async()=>{
 expect(await jobH3Route(job,payload,'submit')).toEqual({executor:'xiangong-h3',config});
 expect(m.api).not.toHaveBeenCalled();expect(m.fetch).toHaveBeenCalledTimes(1);
 expect(m.fetch.mock.calls[0][0]).toBe(config.origin+'/object_info');
 expect(m.decision.route.executor).toBe('xiangong-h3');
});
it.each(['offline','model','node','vae'])('falls back to H3 API when compute is unavailable: %s',async reason=>{
 if(reason==='offline')m.fetch.mockRejectedValue(Error('offline'));
 else {const n=nodes();if(reason==='model')n.UNETLoader.input.required.unet_name=[[]];if(reason==='node')delete n.ImageFromBatch;if(reason==='vae')n.VAELoader.input.required.vae_name=[[]];m.fetch.mockResolvedValue(Response.json(n));}
 expect(await jobH3Route(job,payload,'submit')).toEqual({executor:'minimax-api'});
});
it('missing deployment still permits API and exposes only safe availability fields',async()=>{
 m.config.mockRejectedValue(Error('not configured'));
 expect(await h3Availability()).toEqual({policy:'compute-first',computeAvailable:false,apiConfigured:true,nextExecutor:'minimax-api'});
 expect(m.fetch).not.toHaveBeenCalled();
});
it('pins compute through restarts, offline queries, and later shots',async()=>{
 await jobH3Route(job,payload,'submit');m.fetch.mockRejectedValue(Error('offline'));m.config.mockRejectedValue(Error('changed'));
 for(const op of ['query','submit','file'] as const)expect((await jobH3Route(job,payload,op))?.executor).toBe('xiangong-h3');
 expect(m.fetch).toHaveBeenCalledTimes(1);expect(m.api).not.toHaveBeenCalled();
});
it('does not switch an API job when compute comes back',async()=>{
 m.fetch.mockRejectedValueOnce(Error('offline'));await jobH3Route(job,payload,'submit');
 expect((await jobH3Route(job,payload,'submit'))?.executor).toBe('minimax-api');expect(m.fetch).toHaveBeenCalledTimes(1);
});
it('does not guess a route for an uncertain submission or a query without a decision',async()=>{
 m.started=true;await expect(jobH3Route(job,payload,'submit')).rejects.toThrow('PROVIDER_SUBMISSION_UNKNOWN');
 await expect(jobH3Route(job,payload,'query')).rejects.toThrow('PROVIDER_TASK_MISSING');expect(m.fetch).not.toHaveBeenCalled();
});
it('retains the legacy provider for jobs created before automatic routing',async()=>{
 m.decision=null;
 expect(await jobH3Route(job,{...payload,creativePacket:{videoExecutor:'xiangong-h3',executorConfig:config}},'query')).toEqual({executor:'xiangong-h3',config});
 expect(await jobH3Route(job,{...payload,creativePacket:{}},'query')).toEqual({executor:'minimax-api'});expect(m.fetch).not.toHaveBeenCalled();
});
it('leaves the route undecided if neither service is configured',async()=>{
 m.fetch.mockRejectedValue(Error('offline'));m.api.mockResolvedValue(null);
 await expect(jobH3Route(job,payload,'submit')).rejects.toThrow('MEDIA_SERVICE_NOT_READY');expect(m.decision.route).toBeUndefined();
});
it('does not register automatic H3 routing for Wan or images',async()=>{
 const db={query:m.query} as any;
 await registerH3Routing(db,'job',{...payload,shots:[{path:'/v1/wan/video',body:{model:'wan3.0-video'}}]});expect(m.query).not.toHaveBeenCalled();
 await registerH3Routing(db,'job',payload);expect(m.query).toHaveBeenCalledTimes(1);
 expect(JSON.parse(m.query.mock.calls[0][1][2])).toEqual({policy:'compute-first'});
});
it('unsupported native shot format selects the API without rewriting the script',async()=>{
 const shots=[{...spec,body:{...spec.body,duration:4}}];
 expect(await availableH3(shots)).toBeNull();expect(shots[0].body.duration).toBe(4);
});

it.each(['xiangong-h3','minimax-api'])('inherits the actual trial route without checking current availability: %s',async executor=>{
 const decision={policy:'compute-first',route:executor==='xiangong-h3'?{executor,config}:{executor}};
 const db={query:vi.fn().mockResolvedValueOnce({rows:[{response_encrypted:JSON.stringify(decision)}]}).mockResolvedValue({rows:[]})} as any;
 await inheritH3Routing(db,job,'child',payload);
 expect(JSON.parse(db.query.mock.calls[1][1][2])).toEqual(decision);
 expect(db.query.mock.calls[1][1][0]).toBe('child');expect(m.fetch).not.toHaveBeenCalled();expect(m.config).not.toHaveBeenCalled();expect(m.api).not.toHaveBeenCalled();
});
it('refuses continuation when a trial never recorded its executor',async()=>{
 const db={query:vi.fn().mockResolvedValue({rows:[{response_encrypted:JSON.stringify({policy:'compute-first'})}]})} as any;
 await expect(inheritH3Routing(db,job,'child',payload)).rejects.toThrow('TRIAL_EXECUTOR_NOT_RECORDED');expect(db.query).toHaveBeenCalledTimes(1);
});
