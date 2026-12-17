import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
const mock=vi.hoisted(()=>({query:vi.fn(),owned:vi.fn(),mark:vi.fn(),reserve:vi.fn(),read:vi.fn()}));
vi.mock('@/lib/db/client',()=>({getPool:()=>({query:mock.query})}));
vi.mock('@/lib/ai/mediaUsage',()=>({ownedMedia:mock.owned,markMedia:mock.mark,reserveMedia:mock.reserve}));
vi.mock('node:fs/promises',()=>({readFile:mock.read}));
vi.mock('../config',()=>({seal:(_:string,v:unknown)=>JSON.stringify(v),unseal:(_:string,v:string)=>JSON.parse(v)}));
vi.mock('../jobs/billing',()=>({productionVideoUnit:async()=>({key:'trial',phase:'trial'})}));
import {buildCloudH3Graph,cloudH3Origin} from './cloudH3Graph';
import {cloudH3Operation} from './cloudH3';
const origin='https://instance123-8188.container.x-gpu.com';
const config={enabled:true,origin,model:'h3-reference.safetensors',clip:'qwen.safetensors',steps:20};
const id='11111111-1111-4111-8111-111111111111';
const body={model:'MiniMax-H3',resolution:'768P',ratio:'9:16',duration:8,content:[{type:'text',text:'selfie to POV; native ambience'},{type:'video_url',role:'reference_video',video_url:{url:'data:video/mp4;base64,YWJj'}}]};
const job={id,user_id:'user',kind:'trial'} as any;
const spec={path:'/v2/video_generation',body};
describe('cloud H3 execution boundaries',()=>{
 beforeEach(()=>{vi.clearAllMocks();mock.query.mockResolvedValue({rows:[],rowCount:1});mock.read.mockResolvedValue(JSON.stringify(config));mock.reserve.mockResolvedValue('request');});
 afterEach(()=>vi.unstubAllGlobals());
 it('keeps an eight-second native AV output and sends reference frames without importing reference sound',()=>{
  const graph=buildCloudH3Graph(config,body,id,[{type:'video',name:'reference.mp4'}]);
  expect(graph['6'].inputs).toMatchObject({length:192,width:640,height:1152,'ref_videos.ref_video_0':['30',0]});
  expect(graph['6'].inputs).not.toHaveProperty('ref_video_audios.ref_video_audio_0');
  expect(graph['14'].inputs.audio).toEqual(['13',0]);
  expect(graph['14'].inputs.save_metadata).toBe(false);
 });
 it.each(['http://instance123-8188.container.x-gpu.com','https://127.0.0.1','https://instance123-8188.container.x-gpu.com@evil.test','https://instance123-8188.container.x-gpu.com/?token=x'])('rejects an unapproved endpoint: %s',url=>expect(()=>cloudH3Origin(url)).toThrow());
 it('rejects unsupported first-frame roles rather than silently treating them as references',()=>{
  expect(()=>buildCloudH3Graph(config,{...body,content:[body.content[0],{type:'image_url',role:'first_frame'}]},id,[{type:'image',name:'first.png'}])).toThrow('REFERENCE_UNSUPPORTED');
 });
 it('trims padded latent frames to requested duration and excludes audio for a silent brief',()=>{
  const graph=buildCloudH3Graph(config,{...body,duration:6},id,[{type:'video',name:'reference.mp4'}],false);
  expect(graph['6'].inputs.length).toBeGreaterThanOrEqual(144);
  expect(graph['15'].inputs).toEqual({image:['12',0],batch_index:0,length:144});
  expect(graph['14'].inputs.images).toEqual(['15',0]);expect(graph['14'].inputs).not.toHaveProperty('audio');
 });
 it('resumes the persisted task without any POST even if operator configuration is unavailable',async()=>{
  const checkpoint={origin,taskId:id,requestId:'request'};
  mock.query.mockResolvedValue({rows:[{response_encrypted:JSON.stringify(checkpoint)}]});
  mock.owned.mockResolvedValue({id:'request',base_url:origin});
  const fetch=vi.fn().mockResolvedValue(Response.json({[id]:{status:{completed:true},outputs:{14:{gifs:[{type:'output',subfolder:'gravity',filename:id+'_00001.mp4'}]}}}}));vi.stubGlobal('fetch',fetch);
  const result=await cloudH3Operation(job,0,'query',spec);
  expect((await result.json()).task.status).toBe('succeeded');
  expect(fetch).toHaveBeenCalledTimes(1);expect(fetch.mock.calls[0][0]).toBe(origin+'/history/'+id);
  expect(mock.read).not.toHaveBeenCalled();expect(mock.reserve).not.toHaveBeenCalled();
 });
 it('persists the task ID before a submission timeout and recovers without resubmitting',async()=>{
  const graph=buildCloudH3Graph(config,body,id,[{type:'video',name:'reference.mp4'}]);
  const nodes=Object.fromEntries(Object.values(graph).map(n=>[n.class_type,{}]));
  Object.assign(nodes,{UNETLoader:{input:{required:{unet_name:[[config.model]]}}},CLIPLoader:{input:{required:{clip_name:[[config.clip]]}}}});
  let checkpoint:any;
  mock.query.mockImplementation(async(sql:string,args:any[])=>{
   if(sql.startsWith('SELECT'))return {rows:checkpoint?[{response_encrypted:JSON.stringify(checkpoint)}]:[]};
   if(sql.startsWith('INSERT'))checkpoint=JSON.parse(args[2]);return {rows:[],rowCount:1};
  });
  const fetch=vi.fn(async(url:string,init:any)=>{
   if(url.endsWith('/object_info'))return Response.json(nodes);
   if(url.endsWith('/upload/image'))return Response.json({name:init.body.get('image').name,subfolder:''});
   expect(checkpoint.taskId).toBeTruthy();expect(mock.mark).toHaveBeenCalledWith('request','submitted',checkpoint.taskId);
   throw Error('timeout');
  });vi.stubGlobal('fetch',fetch);
  expect((await (await cloudH3Operation(job,0,'submit',spec)).json()).code).toBe('MEDIA_SUBMISSION_UNKNOWN');
  expect((await (await cloudH3Operation(job,0,'submit',spec)).json()).task_id).toBe(checkpoint.taskId);
  expect(fetch.mock.calls.filter(([url])=>url.endsWith('/prompt'))).toHaveLength(1);
  expect(mock.mark).not.toHaveBeenCalledWith('request','rejected');
 });
});
it('纯文字镜头构造 H3 声画图，不读取任何参考媒体',()=>{
 const graph=buildCloudH3Graph(config,{...body,content:[body.content[0]]},id,[]);
 expect(graph['6'].inputs.prompt).toBe(body.content[0].text);
 expect(Object.keys(graph['6'].inputs).some(key=>key.startsWith('ref_videos.')||key.startsWith('ref_images.'))).toBe(false);
 expect(graph['14'].inputs.audio).toEqual(['13',0]);
});
